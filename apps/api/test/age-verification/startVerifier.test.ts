import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAgeVerifier, resetAgeVerifier } from '@/services/age-verification/AgeVerifierRegistry';
import type { VerifierConfig } from '@/services/age-verification/connector/config';
import { HEADER_NONCE, signResponseHeaders } from '@/services/age-verification/connector/signing';
import { startAgeVerifier } from '@/services/age-verification/connector/startVerifier';

/**
 * The background connector: it keeps trying until the service answers, registers it when it does,
 * and stops trying (and unregisters) on shutdown. The service at the other end is the same signed
 * double as `httpVerifier.test.ts`, reduced to the one call connecting makes. The retry clock is
 * fake, so the backoff is asserted by advancing it.
 */

const KEY = 'k'.repeat(40);
const CONFIG: VerifierConfig = {
  url: 'https://verify.acme.test/base',
  secrets: [KEY],
  timeoutMs: 2000,
};
const INFO = {
  apiVersion: 1,
  id: 'acme-age',
  displayName: 'Acme Verify',
  capabilities: ['status', 'cancel'],
};

type Fetch = typeof fetch;

/** Answers `/v1/info`, signed as the service signs; `gate` holds the answer until released. */
function infoFetch(info: Record<string, unknown>, gate?: Promise<void>): Fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    void input;
    if (gate) await gate;
    const headers = new Headers(init?.headers);
    const text = JSON.stringify(info);
    const signed = signResponseHeaders(KEY, {
      requestNonce: headers.get(HEADER_NONCE) ?? '',
      status: 200,
      body: text,
    });
    return new Response(text, {
      status: 200,
      headers: { 'content-type': 'application/json', ...signed },
    });
  }) as Fetch;
}

/** Lets the in-flight attempt settle without moving the fake clock. */
async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  resetAgeVerifier();
});

afterEach(() => {
  resetAgeVerifier();
  vi.useRealTimers();
});

describe('startAgeVerifier', () => {
  it('does nothing when no service is configured, from the environment or explicitly', async () => {
    const fetchImpl = vi.fn(async (): Promise<Response> => {
      throw new Error('must not be called');
    });

    // The test environment has no AGE_VERIFICATION_URL, so the environment answer is null too.
    const stopDefault = startAgeVerifier();
    const stopNull = startAgeVerifier({ config: null, fetchImpl: fetchImpl as unknown as Fetch });
    stopDefault();
    stopNull();
    await settle();

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(getAgeVerifier()).toBeNull();
  });

  it('registers the service when it answers and unregisters on stop', async () => {
    const onConnected = vi.fn();
    const stop = startAgeVerifier({ config: CONFIG, fetchImpl: infoFetch(INFO), onConnected });
    await settle();

    expect(onConnected).toHaveBeenCalledOnce();
    expect(onConnected.mock.calls[0][0].id).toBe('acme-age');
    expect(getAgeVerifier()?.id).toBe('acme-age');

    stop();
    expect(getAgeVerifier()).toBeNull();
  });

  it('connects without the callback and reports a service with no optional parts', async () => {
    const stop = startAgeVerifier({
      config: CONFIG,
      fetchImpl: infoFetch({ ...INFO, capabilities: [] }),
    });
    await settle();

    expect(getAgeVerifier()?.capabilities).toEqual([]);
    stop();
  });

  it('does not register a service that answers after the stop', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onConnected = vi.fn();

    const stop = startAgeVerifier({
      config: CONFIG,
      fetchImpl: infoFetch(INFO, gate),
      onConnected,
    });
    stop();
    release?.();
    await settle();

    expect(onConnected).not.toHaveBeenCalled();
    expect(getAgeVerifier()).toBeNull();
  });

  it('keeps trying with a doubling backoff until told to stop', async () => {
    const fetchImpl = vi.fn(async (): Promise<Response> => {
      throw new Error('ECONNREFUSED');
    });

    const stop = startAgeVerifier({ config: CONFIG, fetchImpl: fetchImpl as unknown as Fetch });
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_999);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // The next wait doubles: four seconds, not two.
    await vi.advanceTimersByTimeAsync(3_999);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not retry a failure that lands after the stop', async () => {
    let fail: ((error: unknown) => void) | undefined;
    const gate = new Promise<Response>((_resolve, reject) => {
      fail = reject;
    });
    const fetchImpl = vi.fn(async () => gate);

    const stop = startAgeVerifier({ config: CONFIG, fetchImpl: fetchImpl as unknown as Fetch });
    stop();
    fail?.(new Error('ECONNREFUSED'));
    await settle();
    await vi.advanceTimersByTimeAsync(120_000);
    await settle();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
