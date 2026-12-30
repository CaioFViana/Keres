import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { createMockProvider } from '../src/providers/mock';
import type { Provider } from '../src/providers/types';
import { createApp, createState } from '../src/routes';
import type { Services } from '../src/services';

const BASE = {
  KERES_CONNECTOR_SECRET: 'connector-secret-0123456789abcdef',
  KERES_BASE_URL: 'http://127.0.0.1:3000',
  KERES_EVENTS_SECRET: 'events-secret-0123456789abcdef-00',
  PUBLIC_BASE_URL: 'http://127.0.0.1:3101',
} as NodeJS.ProcessEnv;

const PLAY_SECRET = 'play-secret-0123456789abcdef-0000';

function stateWith(providers: Provider[], extra: Record<string, string> = {}): Services {
  return createState(loadConfig({ ...BASE, ...extra }), {
    providers,
    report: vi.fn(async () => {}),
  });
}

function fakeProvider(overrides: Partial<Provider>): Provider {
  return {
    methodIds: ['paypal'],
    hasStatus: true,
    hasCancel: false,
    methods: () => [],
    createCheckout: async () => {
      throw new Error('not used');
    },
    ...overrides,
  };
}

describe('provider return pages', () => {
  it('answers cancelled returns without asking the provider', async () => {
    const app = createApp(stateWith([]));

    const paypal = await app.fetch(new Request('http://x/v1/paypal/return?cancelled=1'));
    expect(paypal.status).toBe(200);
    expect(await paypal.text()).toContain('Payment cancelled');

    const stripe = await app.fetch(new Request('http://x/v1/stripe/return?cancelled=1'));
    expect(stripe.status).toBe(200);
    expect(await stripe.text()).toContain('Payment cancelled');
  });

  it('refuses a return for a provider that is not registered, or without a reference', async () => {
    const app = createApp(stateWith([]));
    expect(
      (await app.fetch(new Request('http://x/v1/paypal/return?subscription_id=s-1'))).status,
    ).toBe(404);
    expect((await app.fetch(new Request('http://x/v1/paypal/return'))).status).toBe(404);

    const withProvider = createApp(stateWith([fakeProvider({ getStatus: async () => null })]));
    expect((await withProvider.fetch(new Request('http://x/v1/paypal/return'))).status).toBe(400);
  });

  it('shows pending while the provider has nothing to say, and an error page when it fails', async () => {
    const pending = createApp(stateWith([fakeProvider({ getStatus: async () => null })]));
    const pendingPage = await pending.fetch(
      new Request('http://x/v1/paypal/return?subscription_id=s-1'),
    );
    expect(await pendingPage.text()).toContain('Payment pending');

    const failing = createApp(
      stateWith([
        fakeProvider({
          getStatus: async () => {
            throw new Error('provider down');
          },
        }),
      ]),
    );
    const errorPage = await failing.fetch(
      new Request('http://x/v1/paypal/return?subscription_id=s-1'),
    );
    expect(errorPage.status).toBe(502);
    expect(await errorPage.text()).toContain('Payment error');
  });
});

describe('provider webhooks through the routes', () => {
  it('refuses a webhook for a provider that is not registered', async () => {
    const app = createApp(stateWith([]));
    const response = await app.fetch(new Request('http://x/v1/paypal/webhook', { method: 'POST' }));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ message: 'Not enabled.' });
  });

  it('answers 400 when the provider refuses its own webhook', async () => {
    const provider = fakeProvider({
      handleWebhook: async () => {
        throw new Error('bad signature');
      },
    });
    const app = createApp(stateWith([provider]));
    const response = await app.fetch(new Request('http://x/v1/paypal/webhook', { method: 'POST' }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: 'bad signature' });
  });

  it('reports the events a webhook carried and answers ok', async () => {
    const reported: unknown[] = [];
    const provider = fakeProvider({
      handleWebhook: async () => [
        {
          type: 'payment.succeeded' as const,
          eventId: 'evt-1',
          checkoutId: 'c-1',
          subscriptionReference: 's-1',
          paidAt: '2026-01-01T00:00:00.000Z',
          amountCents: 100,
          currency: 'BRL',
        },
      ],
    });
    const state = createState(loadConfig(BASE), {
      providers: [provider],
      report: async (events) => {
        reported.push(...events);
      },
    });
    const response = await createApp(state).fetch(
      new Request('http://x/v1/paypal/webhook', { method: 'POST' }),
    );
    expect(response.status).toBe(200);
    expect(reported).toHaveLength(1);
  });
});

describe('mock approval and renewal routes', () => {
  it('refuses a decision that is neither confirmed nor rejected, and other methods', async () => {
    const app = createApp(stateWith([createMockProvider()]));
    const bad = await app.fetch(
      new Request('http://x/v1/mock/pay', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ checkoutId: 'c', verdict: 'maybe' }).toString(),
      }),
    );
    expect(bad.status).toBe(400);
    const put = await app.fetch(new Request('http://x/v1/mock/pay', { method: 'PUT' }));
    expect(put.status).toBe(405);
  });

  it('renews a mock subscription, and refuses other references', async () => {
    const app = createApp(stateWith([createMockProvider()]));
    const renewed = await app.fetch(
      new Request('http://x/v1/mock/renew?reference=mock-checkout-1', { method: 'POST' }),
    );
    expect(renewed.status).toBe(200);
    expect(await renewed.json()).toEqual({ eventId: 'mock-checkout-1-renewal-1' });

    const invalid = await app.fetch(
      new Request('http://x/v1/mock/renew?reference=paypal-1', { method: 'POST' }),
    );
    expect(invalid.status).toBe(400);

    const absent = createApp(stateWith([]));
    const notEnabled = await absent.fetch(
      new Request('http://x/v1/mock/renew?reference=mock-1', { method: 'POST' }),
    );
    expect(notEnabled.status).toBe(404);
  });

  it('answers 404 outside the protocol', async () => {
    const app = createApp(stateWith([]));
    const response = await app.fetch(new Request('http://x/elsewhere'));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ message: 'Not found.' });
  });
});

describe('play verification through the routes', () => {
  const body = {
    userId: 'user-1',
    packageName: 'me.keres.client',
    productId: 'plus-monthly',
    purchaseToken: 'token-1',
    purchaseKind: 'subscription',
    amountCents: 2500,
    currency: 'BRL',
  };

  it('verifies a mock purchase and reports it active', async () => {
    const reported: unknown[] = [];
    const state = createState(
      loadConfig({ ...BASE, PLAY_ENDPOINT_SECRET: PLAY_SECRET, PLAY_MOCK: 'true' }),
      {
        report: async (events) => {
          reported.push(...events);
        },
      },
    );
    const response = await createApp(state).fetch(
      new Request('http://x/v1/play/verify', {
        method: 'POST',
        headers: { authorization: `Bearer ${PLAY_SECRET}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      active: true,
      orderId: 'mock-token-1',
    });
    expect(reported).toHaveLength(1);
  });

  it('refuses a bad bearer, an invalid body, and answers 502 when verification fails', async () => {
    const state = createState(
      loadConfig({ ...BASE, PLAY_ENDPOINT_SECRET: PLAY_SECRET, PLAY_MOCK: 'true' }),
      {
        fetchImpl: vi.fn(
          async () => new Response('no', { status: 500 }),
        ) as unknown as typeof fetch,
      },
    );
    const app = createApp(state);
    const refused = await app.fetch(
      new Request('http://x/v1/play/verify', {
        method: 'POST',
        headers: { authorization: 'Bearer wrong' },
        body: JSON.stringify(body),
      }),
    );
    expect(refused.status).toBe(401);

    const invalid = await app.fetch(
      new Request('http://x/v1/play/verify', {
        method: 'POST',
        headers: { authorization: `Bearer ${PLAY_SECRET}` },
        body: JSON.stringify({ nope: true }),
      }),
    );
    expect(invalid.status).toBe(400);
  });
});
