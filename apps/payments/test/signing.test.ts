import { describe, expect, it } from 'vitest';
import {
  canonicalEventPush,
  canonicalRequest,
  canonicalResponse,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  NonceCache,
  sha256Hex,
  sign,
  signEventPushHeaders,
  signatureMatches,
  verifyRequest,
  type Rejection,
  type Verdict,
} from '../src/protocol/signing';

function reasonOf(verdict: Verdict): Rejection {
  expect(verdict.ok).toBe(false);
  if (verdict.ok) throw new Error('unreachable');
  return verdict.reason;
}

/**
 * Conformance with `KERES-CONNECT-V1`. The first vector below was computed outside this
 * service (node:crypto, fixed inputs) and is pinned: if the canonical string or the HMAC
 * ever change shape, this fails before any Keres server talks to us.
 */
describe('connector signing', () => {
  it('pins the canonical request string and its HMAC', () => {
    const body = '{"methods":[]}';
    expect(sha256Hex(body)).toBe(
      '12b075d6cc7d142a4abe22c6c30f9d04d0f32f9e6c49feea459f3fc80110b0f1',
    );
    const canonical = canonicalRequest({
      method: 'GET',
      path: '/v1/methods?currency=BRL',
      timestamp: 1700000000,
      nonce: 'abcdefghijklmnopqrstuvwx',
      body,
    });
    expect(canonical).toBe(
      [
        'KERES-CONNECT-V1',
        'keres-to-connector',
        'GET',
        '/v1/methods?currency=BRL',
        '1700000000',
        'abcdefghijklmnopqrstuvwx',
        '12b075d6cc7d142a4abe22c6c30f9d04d0f32f9e6c49feea459f3fc80110b0f1',
      ].join('\n'),
    );
    expect(sign('test-secret-0123456789abcdef-test', canonical)).toBe(
      'v1=119dbb170630d6cd90bace641da5381757f92c5e16654c3ee94e810567330b7f',
    );
  });

  it('binds answers to the request nonce', () => {
    const canonical = canonicalResponse({
      requestNonce: 'request-nonce-12345678',
      status: 200,
      timestamp: 1700000000,
      body: '{"ok":true}',
    });
    expect(canonical.split('\n')).toEqual([
      'KERES-CONNECT-V1',
      'response',
      'request-nonce-12345678',
      '200',
      '1700000000',
      sha256Hex('{"ok":true}'),
    ]);
  });

  it('accepts the previous secret while one is being replaced', () => {
    const canonical = canonicalRequest({
      method: 'POST',
      path: '/v1/checkouts',
      timestamp: 1700000000,
      nonce: 'abcdefghijklmnopqrstuvwx',
      body: '{}',
    });
    const header = sign('previous-secret-0123456789abcdef', canonical);
    expect(
      signatureMatches(
        ['current-secret-0123456789abcdef', 'previous-secret-0123456789abcdef'],
        canonical,
        header,
      ),
    ).toBe(true);
    expect(signatureMatches(['current-secret-0123456789abcdef'], canonical, header)).toBe(false);
  });

  it('rejects missing, stale, forged and replayed requests in order', () => {
    const now = 1700000000 * 1000;
    const base = {
      method: 'GET',
      path: '/v1/info',
      body: '',
      secrets: ['test-secret-0123456789abcdef-test'],
      nonces: new NonceCache(),
      now,
    };
    expect(reasonOf(verifyRequest({ ...base, headers: {} }))).toBe('missing');
    const stale: Record<string, string> = {
      'x-keres-timestamp': '1600000000',
      'x-keres-nonce': 'abcdefghijklmnopqrstuvwx',
      'x-keres-signature': 'v1=00',
    };
    expect(reasonOf(verifyRequest({ ...base, headers: stale }))).toBe('stale');
    const forged: Record<string, string> = {
      'x-keres-timestamp': '1700000000',
      'x-keres-nonce': 'abcdefghijklmnopqrstuvwx',
      'x-keres-signature': 'v1=00',
    };
    expect(reasonOf(verifyRequest({ ...base, headers: forged }))).toBe('signature');
    const nonce = 'abcdefghijklmnopqrstuvwx';
    const headers: Record<string, string> = {
      'x-keres-timestamp': '1700000000',
      'x-keres-nonce': nonce,
      'x-keres-signature': sign(
        'test-secret-0123456789abcdef-test',
        canonicalRequest({
          method: 'GET',
          path: '/v1/info',
          timestamp: 1700000000,
          nonce,
          body: '',
        }),
      ),
    };
    expect(verifyRequest({ ...base, headers }).ok).toBe(true);
    expect(reasonOf(verifyRequest({ ...base, headers }))).toBe('replay');
  });

  it('rejects malformed timestamps and nonces before anything else', () => {
    const base = {
      method: 'GET',
      path: '/v1/info',
      body: '',
      secrets: ['test-secret-0123456789abcdef-test'],
      nonces: new NonceCache(),
      now: 1700000000 * 1000,
    };
    const malformedTimestamp = {
      'x-keres-timestamp': 'soon',
      'x-keres-nonce': 'abcdefghijklmnopqrstuvwx',
      'x-keres-signature': 'v1=00',
    };
    expect(reasonOf(verifyRequest({ ...base, headers: malformedTimestamp }))).toBe('malformed');
    const shortNonce = {
      'x-keres-timestamp': '1700000000',
      'x-keres-nonce': 'short',
      'x-keres-signature': 'v1=00',
    };
    expect(reasonOf(verifyRequest({ ...base, headers: shortNonce }))).toBe('malformed');
  });

  it('refuses an age-verification signature: the same key and fields under KERES-AGE-V1 are not valid here', () => {
    const body = '{"methods":[]}';
    const ageVerification = [
      'KERES-AGE-V1',
      'keres-to-verifier',
      'GET',
      '/v1/info',
      '1700000000',
      'abcdefghijklmnopqrstuvwx',
      sha256Hex(body),
    ].join('\n');
    expect(
      reasonOf(
        verifyRequest({
          method: 'GET',
          path: '/v1/info',
          body,
          secrets: ['test-secret-0123456789abcdef-test'],
          nonces: new NonceCache(),
          now: 1700000000 * 1000,
          headers: {
            'x-keres-timestamp': '1700000000',
            'x-keres-nonce': 'abcdefghijklmnopqrstuvwx',
            'x-keres-signature': sign('test-secret-0123456789abcdef-test', ageVerification),
          },
        }),
      ),
    ).toBe('signature');
  });

  it('refuses a request signed for the other direction (an event push replayed as a request)', () => {
    const body = '{"events":[]}';
    const push = [
      'KERES-CONNECT-V1',
      'connector-to-keres',
      'POST',
      '/v1/checkouts',
      '1700000000',
      'abcdefghijklmnopqrstuvwx',
      sha256Hex(body),
    ].join('\n');
    expect(
      reasonOf(
        verifyRequest({
          method: 'POST',
          path: '/v1/checkouts',
          body,
          secrets: ['test-secret-0123456789abcdef-test'],
          nonces: new NonceCache(),
          now: 1700000000 * 1000,
          headers: {
            'x-keres-timestamp': '1700000000',
            'x-keres-nonce': 'abcdefghijklmnopqrstuvwx',
            'x-keres-signature': sign('test-secret-0123456789abcdef-test', push),
          },
        }),
      ),
    ).toBe('signature');
  });

  it('forgets a nonce once it is outside the window', () => {
    const nonces = new NonceCache();
    const now = 1700000000 * 1000;
    expect(nonces.replayed('abcdefghijklmnopqrstuvwx', now)).toBe(false);
    expect(nonces.replayed('abcdefghijklmnopqrstuvwx', now + 1000)).toBe(true);
    expect(nonces.replayed('abcdefghijklmnopqrstuvwx', now + 1000 * 60 * 60)).toBe(false);
  });

  it('evicts the oldest nonce when the cache is full', () => {
    const nonces = new NonceCache(60_000, 2);
    expect(nonces.replayed('nonce-one-00000001', 1000)).toBe(false);
    expect(nonces.replayed('nonce-two-00000002', 1000)).toBe(false);
    expect(nonces.replayed('nonce-three-0000003', 1000)).toBe(false);
    // The oldest was evicted to make room, so it is accepted as new again.
    expect(nonces.replayed('nonce-one-00000001', 1000)).toBe(false);
    expect(nonces.replayed('nonce-three-0000003', 1000)).toBe(true);
  });

  it('signs an event push the verifier of the other direction accepts', () => {
    const secret = 'events-secret-0123456789abcdef-00';
    const headers = signEventPushHeaders(
      secret,
      { method: 'POST', path: '/api/payments/events', body: '{"events":[]}' },
      1700000000 * 1000,
    );

    expect(headers[HEADER_TIMESTAMP]).toBe('1700000000');
    expect(headers[HEADER_NONCE]).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    const expected = sign(
      secret,
      canonicalEventPush(
        'POST',
        '/api/payments/events',
        1700000000,
        headers[HEADER_NONCE],
        '{"events":[]}',
      ),
    );
    expect(headers[HEADER_SIGNATURE]).toBe(expected);
    expect(
      signatureMatches(
        [secret],
        canonicalEventPush(
          'POST',
          '/api/payments/events',
          1700000000,
          headers[HEADER_NONCE],
          '{"events":[]}',
        ),
        headers[HEADER_SIGNATURE],
      ),
    ).toBe(true);
  });
});
