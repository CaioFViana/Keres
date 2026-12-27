import { CheckoutRequestWireSchema, PlayVerifyRequestSchema } from '@keres/shared';
import {
  cancelSubscription,
  checkoutStatus,
  confirmReturn,
  connectorInfo,
  createCheckout,
  listMethods,
  mockDecision,
  mockRenewal,
  playNotificationEventsFlow,
  providerWebhook,
  subscriptionEvents,
  verifyPlay,
  type OperationResult,
} from './checkouts';
import { safeEqual, signResponseHeaders, verifyRequest } from './protocol/signing';
import { providerFor } from './providers';
import { mockPage, MOCK_METHOD_ID } from './providers/mock';
import type { Provider } from './providers/types';
import { createServices, warn, type Services } from './services';
import { storefrontPage, storeResultPage } from './storefront';

export const createState = createServices;

/**
 * HTTP and signing only: dispatch, Keres-signature verification, signed answers and pages. The
 * provider operations live in `checkouts.ts`, the state in `services.ts` (the same split as the
 * age-verification connector).
 */

function signedJson(
  state: Services,
  requestNonce: string,
  status: number,
  payload: unknown,
): Response {
  const text = JSON.stringify(payload);
  const headers = signResponseHeaders(state.config.keresSecrets[0], {
    requestNonce,
    status,
    body: text,
  });
  return new Response(text, {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function failure(state: Services, requestNonce: string, status: number, message: string): Response {
  return signedJson(state, requestNonce, status, { message });
}

/** A service operation's answer, signed: its payload on success, its coded refusal otherwise. */
function answer<T>(state: Services, requestNonce: string, result: OperationResult<T>): Response {
  return result.ok
    ? signedJson(state, requestNonce, 200, result.value)
    : failure(state, requestNonce, result.status, result.message);
}

/** Verifies a Keres-signed `/v1/*` call. The logical path (with query) is what was signed. */
async function verified(
  state: Services,
  request: Request,
  logicalPath: string,
): Promise<{ nonce: string; bodyText: string } | Response> {
  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  const bodyText = request.method === 'GET' ? '' : await request.text();
  const verdict = verifyRequest({
    method: request.method,
    path: logicalPath,
    headers,
    body: bodyText,
    secrets: state.config.keresSecrets,
    nonces: state.nonces,
    now: state.now(),
  });
  if (!verdict.ok) {
    return new Response(JSON.stringify({ message: 'Refused.' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  return { nonce: headers['x-keres-nonce'] as string, bodyText };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function resultPage(title: string, message: string, status = 200): Response {
  return new Response(storeResultPage(title, message, 'Back to the store'), {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

/** Shared browser return hop: the provider sent the person back, confirm and report if paid. */
async function providerReturn(
  state: Services,
  reference: string,
  provider: Provider | undefined,
): Promise<Response> {
  if (!provider?.getStatus) return new Response('Not enabled.', { status: 404 });
  if (!reference) return new Response('Missing reference.', { status: 400 });
  try {
    const outcome = await confirmReturn(state, provider, reference);
    return outcome === 'confirmed'
      ? resultPage('Payment confirmed', 'The payment was confirmed.')
      : resultPage('Payment pending', 'The provider has not confirmed the payment yet.');
  } catch (error) {
    warn('Return page could not confirm a payment', error);
    return resultPage('Payment error', 'The payment could not be confirmed.', 502);
  }
}

async function paypalReturn(state: Services, url: URL): Promise<Response> {
  if (url.searchParams.get('cancelled') === '1') {
    return resultPage('Payment cancelled', 'The payment was cancelled.');
  }
  // PayPal sends the person back with the subscription id as `subscription_id`; its `token` and
  // `ba_token` are billing-agreement handles, not something the subscription can be looked up by.
  return providerReturn(
    state,
    url.searchParams.get('subscription_id') ?? '',
    providerFor(state.providers, 'paypal'),
  );
}

async function stripeReturn(state: Services, url: URL): Promise<Response> {
  if (url.searchParams.get('cancelled') === '1') {
    return resultPage('Payment cancelled', 'The payment was cancelled.');
  }
  return providerReturn(
    state,
    url.searchParams.get('session_id') ?? '',
    providerFor(state.providers, 'googlepay'),
  );
}

async function mockPay(state: Services, request: Request, url: URL): Promise<Response> {
  const html = (title: string, message: string): Response =>
    new Response(storeResultPage(title, message, 'Back to the store'), {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  const registered = providerFor(state.providers, MOCK_METHOD_ID);
  if (!registered) return new Response('Not enabled.', { status: 404 });
  if (request.method === 'GET') {
    const checkoutId = url.searchParams.get('checkoutId') ?? '';
    const record = state.store.recall(checkoutId);
    if (!checkoutId || !record) return new Response('Unknown checkout.', { status: 404 });
    return new Response(
      mockPage({
        checkoutId,
        tierName: record.tierName ?? record.providerReference,
        amountCents: record.amountCents ?? 0,
        currency: record.currency ?? 'USD',
      }),
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  }
  if (request.method === 'POST') {
    const form = await request.formData().catch(() => null);
    const checkoutId = String(form?.get('checkoutId') ?? '');
    const verdict = form?.get('verdict');
    if (verdict !== 'confirmed' && verdict !== 'rejected') {
      return new Response('Invalid decision.', { status: 400 });
    }
    const decision = await mockDecision(state, checkoutId, verdict);
    if (decision === 'unknown') return new Response('Invalid decision.', { status: 400 });
    return decision === 'confirmed'
      ? html('Payment confirmed', 'The mock provider confirmed the payment. Keres was notified.')
      : html('Payment failed', 'The mock provider rejected the payment.');
  }
  return new Response('Method not allowed.', { status: 405 });
}

async function playVerify(state: Services, request: Request): Promise<Response> {
  const play = state.config.play;
  if (!play) return Response.json({ message: 'Not enabled.' }, { status: 404 });
  const authorization = request.headers.get('authorization') ?? '';
  if (!safeEqual(authorization, `Bearer ${play.endpointSecret}`)) {
    return Response.json({ message: 'Refused.' }, { status: 401 });
  }
  const parsed = PlayVerifyRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ message: 'Invalid request.' }, { status: 400 });
  try {
    const verification = await verifyPlay(state, parsed.data);
    if (!verification.active) return Response.json({ ok: true, active: false });
    return Response.json({ ok: true, active: true, orderId: verification.orderId });
  } catch (error) {
    warn('Play verification failed', error);
    return Response.json(
      { message: error instanceof Error ? error.message : 'Verification failed.' },
      { status: 502 },
    );
  }
}

/**
 * Pub/Sub delivers again until it gets a 2xx, so what can never succeed (a message that is not ours
 * to read) is answered 200 and dropped, and what may succeed later (Google or Keres unreachable) is
 * answered 502 so it is delivered again.
 */
async function playNotification(state: Services, request: Request, url: URL): Promise<Response> {
  const play = state.config.play;
  if (!play?.notificationSecret) {
    return Response.json({ message: 'Not enabled.' }, { status: 404 });
  }
  if (!safeEqual(url.searchParams.get('token') ?? '', play.notificationSecret)) {
    return Response.json({ message: 'Refused.' }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  try {
    await playNotificationEventsFlow(state, body);
    return Response.json({ ok: true });
  } catch (error) {
    warn('Play notification failed', error);
    return Response.json(
      { message: error instanceof Error ? error.message : 'Notification failed.' },
      { status: 502 },
    );
  }
}

export function createApp(state: Services): { fetch: (request: Request) => Promise<Response> } {
  const { config } = state;

  return {
    fetch: async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      const logicalPath = `${url.pathname}${url.search}`;

      if (request.method === 'GET' && url.pathname === '/health') {
        return Response.json({ ok: true });
      }

      if (request.method === 'GET' && url.pathname === '/') {
        const page = storefrontPage({
          keresBaseUrl: config.keresBaseUrl,
          displayName: config.connectorDisplayName,
          mockMode: providerFor(state.providers, MOCK_METHOD_ID) !== undefined,
        });
        return new Response(page, {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }

      // Provider webhooks carry the provider's own proof, handled inside each provider.
      if (request.method === 'POST' && url.pathname === '/v1/paypal/webhook') {
        return providerWebhookRoute(state, 'paypal', request, 'PayPal webhook refused');
      }
      if (request.method === 'POST' && url.pathname === '/v1/stripe/webhook') {
        return providerWebhookRoute(state, 'googlepay', request, 'Stripe webhook refused');
      }

      // Browser return hops after an approval at the provider.
      if (request.method === 'GET' && url.pathname === '/v1/paypal/return') {
        return paypalReturn(state, url);
      }
      if (request.method === 'GET' && url.pathname === '/v1/stripe/return') {
        return stripeReturn(state, url);
      }

      // Mobile Play Billing verification, behind its own bearer secret.
      if (request.method === 'POST' && url.pathname === '/v1/play/verify') {
        return playVerify(state, request);
      }
      // Google's real-time notifications (Pub/Sub push), behind a secret in the push address.
      if (request.method === 'POST' && url.pathname === '/v1/play/notifications') {
        return playNotification(state, request, url);
      }

      // Mock approval page (development only; the provider is absent unless mock-enabled).
      // Development only, like the page above: the fake bank charges a renewal and does not tell Keres.
      if (request.method === 'POST' && url.pathname === '/v1/mock/renew') {
        const reference = url.searchParams.get('reference') ?? '';
        const renewal = mockRenewal(state, reference);
        if (!renewal.ok) return new Response(renewal.message, { status: renewal.status });
        return Response.json({ eventId: renewal.value });
      }
      if (url.pathname === '/v1/mock/pay') {
        return mockPay(state, request, url);
      }

      if (!url.pathname.startsWith('/v1/')) {
        return Response.json({ message: 'Not found.' }, { status: 404 });
      }
      const auth = await verified(state, request, logicalPath);
      if (auth instanceof Response) return auth;
      const { nonce, bodyText } = auth;

      try {
        if (request.method === 'GET' && url.pathname === '/v1/info') {
          return answer(state, nonce, connectorInfo(state));
        }

        if (request.method === 'GET' && url.pathname === '/v1/methods') {
          const currency = url.searchParams.get('currency') ?? '';
          if (!/^[A-Z]{3}$/.test(currency)) {
            return failure(state, nonce, 400, 'Invalid currency.');
          }
          return answer(state, nonce, listMethods(state, currency));
        }

        if (request.method === 'POST' && url.pathname === '/v1/checkouts') {
          const parsed = CheckoutRequestWireSchema.safeParse(parseJson(bodyText));
          if (!parsed.success) return failure(state, nonce, 400, 'Invalid checkout request.');
          return answer(state, nonce, await createCheckout(state, parsed.data));
        }

        const checkoutMatch = /^\/v1\/checkouts\/([^/]+)$/.exec(url.pathname);
        if (request.method === 'GET' && checkoutMatch) {
          const checkoutId = decodeURIComponent(checkoutMatch[1]);
          const providerReference = url.searchParams.get('providerReference') ?? '';
          if (!providerReference) return failure(state, nonce, 400, 'Missing provider reference.');
          return answer(state, nonce, await checkoutStatus(state, checkoutId, providerReference));
        }

        // What the provider charged a subscription since a date: the safety net for a notice that never came.
        const eventsMatch = /^\/v1\/subscriptions\/([^/]+)\/events$/.exec(url.pathname);
        if (request.method === 'GET' && eventsMatch) {
          const reference = decodeURIComponent(eventsMatch[1]);
          const since = new Date(url.searchParams.get('since') ?? '');
          if (Number.isNaN(since.getTime())) return failure(state, nonce, 400, 'Invalid since.');
          return answer(state, nonce, await subscriptionEvents(state, reference, since));
        }

        const cancelMatch = /^\/v1\/subscriptions\/([^/]+)\/cancel$/.exec(url.pathname);
        if (request.method === 'POST' && cancelMatch) {
          const reference = decodeURIComponent(cancelMatch[1]);
          return answer(state, nonce, await cancelSubscription(state, reference));
        }

        // No `/v1/subscriptions/due` here: none of this connector's providers needs nudging when a
        // period lapses (their renewals and retries are their own), so the `due` capability is
        // never announced in `/v1/info` and the server never calls it. A connector that does
        // implement the capability serves the endpoint itself.
        return failure(state, nonce, 404, 'Not found.');
      } catch (error) {
        warn('A Keres call failed at the provider', error);
        return failure(
          state,
          nonce,
          502,
          error instanceof Error ? error.message : 'The provider failed.',
        );
      }
    },
  };
}

async function providerWebhookRoute(
  state: Services,
  providerMethodId: string,
  request: Request,
  refusedWhat: string,
): Promise<Response> {
  try {
    const result = await providerWebhook(state, providerMethodId, request);
    if (!result.ok) {
      return Response.json({ message: result.message }, { status: result.status });
    }
    return Response.json({ ok: true });
  } catch (error) {
    warn(refusedWhat, error);
    return Response.json(
      { message: error instanceof Error ? error.message : 'Webhook rejected.' },
      { status: 400 },
    );
  }
}
