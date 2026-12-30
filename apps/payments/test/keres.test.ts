import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { pushEventsToKeres } from '../src/keres';
import type { PaymentEventWire } from '../src/wire';

const config = loadConfig({
  KERES_CONNECTOR_SECRET: 'connector-secret-0123456789abcdef',
  KERES_BASE_URL: 'http://127.0.0.1:3000',
  KERES_EVENTS_SECRET: 'events-secret-0123456789abcdef-00',
  PUBLIC_BASE_URL: 'http://127.0.0.1:3101',
} as NodeJS.ProcessEnv);

const event: PaymentEventWire = {
  type: 'payment.succeeded',
  eventId: 'evt-1',
  checkoutId: 'checkout-1',
  subscriptionReference: 'sub-1',
  paidAt: '2026-01-01T00:00:00.000Z',
  amountCents: 2500,
  currency: 'BRL',
};

describe('pushEventsToKeres', () => {
  it('posts the events signed to the Keres path', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));

    await pushEventsToKeres(config, [event], fetchImpl as unknown as typeof fetch);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:3000/api/payments/events');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ events: [event] });
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBe('application/json');
    expect(headers['x-keres-signature']).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(headers['x-keres-nonce']).toBeTruthy();
    expect(headers['x-keres-timestamp']).toBeTruthy();
  });

  it('throws when Keres refuses the push, with the status', async () => {
    const fetchImpl = vi.fn(async () => new Response('no', { status: 503 }));

    await expect(
      pushEventsToKeres(config, [event], fetchImpl as unknown as typeof fetch),
    ).rejects.toThrow('Keres refused the events push (503).');
  });
});
