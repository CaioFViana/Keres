import {
  CheckoutResultWireSchema,
  CheckoutStatusResponseSchema,
  ConnectorInfoSchema,
  ConnectorMethodsResponseSchema,
  type PlayVerifyRequestSchema,
  SubscriptionEventsResponseSchema,
} from '@keres/shared';
import type { z } from 'zod';
import {
  cancelPlaySubscription,
  PlayCancelUnsupported,
  playBillingMethods,
  playNotificationEvents,
  playSucceededEvent,
  verifyPlayPurchase,
} from './playbilling';
import { connectorCapabilities, providerFor } from './providers';
import { mockDecide, mockRenew, MOCK_METHOD_ID } from './providers/mock';
import type { Provider } from './providers/types';
import { playConfigOf, providerContext, type Services } from './services';
import type { CheckoutRequestWire, CheckoutResultWire, PaymentEventWire } from './wire';

type ConnectorInfo = z.infer<typeof ConnectorInfoSchema>;
type ConnectorMethodsResponse = z.infer<typeof ConnectorMethodsResponseSchema>;
type CheckoutStatusResponse = z.infer<typeof CheckoutStatusResponseSchema>;
type SubscriptionEventsResponse = z.infer<typeof SubscriptionEventsResponseSchema>;

/**
 * The provider-facing operations of the connector: what `/v1/*` asks for, minus the HTTP and the
 * signing, which stay in `routes.ts`. Each operation answers a validated payload or a coded
 * refusal (`OperationResult`); unexpected failures throw and the route maps them, exactly as the
 * inline handlers did. Mirrors `verifications.ts` in the age-verification connector.
 */
export type OperationResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; message: string };

function ok<T>(value: T): OperationResult<T> {
  return { ok: true, value };
}

function refuse<T>(status: number, message: string): OperationResult<T> {
  return { ok: false, status, message };
}

export function connectorInfo(services: Services): OperationResult<ConnectorInfo> {
  const info = {
    apiVersion: 1 as const,
    id: services.config.connectorId,
    displayName: services.config.connectorDisplayName,
    capabilities: connectorCapabilities(services.providers, services.config),
  };
  const checked = ConnectorInfoSchema.safeParse(info);
  if (!checked.success) return refuse(500, 'Invalid connector info.');
  return ok(checked.data);
}

export function listMethods(
  services: Services,
  currency: string,
): OperationResult<ConnectorMethodsResponse> {
  const methods = [
    ...services.providers.flatMap((provider) => provider.methods(currency)),
    ...playBillingMethods(services.config.play, currency),
  ];
  const checked = ConnectorMethodsResponseSchema.safeParse({ methods });
  if (!checked.success) return refuse(500, 'Invalid methods.');
  return ok(checked.data);
}

export async function createCheckout(
  services: Services,
  data: CheckoutRequestWire,
): Promise<OperationResult<CheckoutResultWire>> {
  const provider = providerFor(services.providers, data.methodId);
  if (!provider) return refuse(400, 'Unknown payment method.');
  const result = await provider.createCheckout(data, providerContext(services));
  const checked = CheckoutResultWireSchema.safeParse(result);
  if (!checked.success) return refuse(502, 'Invalid provider answer.');
  return ok(checked.data);
}

export async function checkoutStatus(
  services: Services,
  checkoutId: string,
  providerReference: string,
): Promise<OperationResult<CheckoutStatusResponse>> {
  const record = services.store.recall(checkoutId);
  const candidates = record
    ? [providerFor(services.providers, record.methodId)].filter(
        (candidate): candidate is Provider => !!candidate,
      )
    : // Remembered nothing (this service restarted): the reference says whose it is.
      services.providers.filter(
        (provider) =>
          provider.hasStatus && (provider.ownsCheckoutReference?.(providerReference) ?? true),
      );
  for (const provider of candidates) {
    const event = await provider.getStatus?.(
      checkoutId,
      providerReference,
      providerContext(services),
    );
    if (event) {
      const checked = CheckoutStatusResponseSchema.safeParse({ event });
      if (!checked.success) return refuse(502, 'Invalid provider answer.');
      return ok(checked.data);
    }
  }
  return ok({ event: null });
}

export async function subscriptionEvents(
  services: Services,
  reference: string,
  since: Date,
): Promise<OperationResult<SubscriptionEventsResponse>> {
  // The reference says whose it is; one nobody here owns (a store token) has nothing to list.
  const provider = services.providers.find(
    (candidate) => candidate.hasReconcile && candidate.ownsSubscription?.(reference),
  );
  const events = provider?.listSubscriptionEvents
    ? await provider.listSubscriptionEvents(reference, since, providerContext(services))
    : [];
  const checked = SubscriptionEventsResponseSchema.safeParse({ events });
  if (!checked.success) return refuse(502, 'Invalid provider answer.');
  return ok(checked.data);
}

export async function cancelSubscription(
  services: Services,
  reference: string,
): Promise<OperationResult<Record<string, never>>> {
  // Only the provider that owns the reference may cancel it: asking another one would stop
  // nothing and still answer "done" (a store purchase token belongs to none of them).
  const provider = services.providers.find(
    (candidate) => candidate.hasCancel && candidate.ownsSubscription?.(reference),
  );
  if (provider?.cancelSubscription) {
    await provider.cancelSubscription(reference, providerContext(services));
    return ok({});
  }
  // A reference no provider here owns is a store purchase token, when the store is set up.
  if (services.config.play) {
    try {
      await cancelPlaySubscription(playConfigOf(services), reference, services.fetchImpl);
      return ok({});
    } catch (error) {
      if (error instanceof PlayCancelUnsupported) {
        return refuse(400, error.message);
      }
      throw error;
    }
  }
  return refuse(400, 'Cancellation is not supported for this subscription.');
}

/** Runs a provider webhook and reports what it carried. Throws when the provider refuses it. */
export async function providerWebhook(
  services: Services,
  providerMethodId: string,
  request: Request,
): Promise<OperationResult<PaymentEventWire[]>> {
  const provider = providerFor(services.providers, providerMethodId);
  if (!provider?.handleWebhook) return refuse(404, 'Not enabled.');
  const events = await provider.handleWebhook(request, providerContext(services));
  if (events.length > 0) await services.report(events);
  return ok(events);
}

/**
 * Shared browser return hop: the provider sent the person back, confirm and report if paid.
 * Nothing is looked up in memory: the provider's own data says which attempt this is, so a return
 * page works the same after this service restarted as before.
 */
export async function confirmReturn(
  services: Services,
  provider: Provider,
  reference: string,
): Promise<'confirmed' | 'pending'> {
  const getStatus = provider.getStatus;
  if (!getStatus)
    throw new Error(`Provider ${provider.methodIds.join(', ')} cannot report status.`);
  const event = await getStatus(reference, reference, providerContext(services));
  if (event && event.type === 'payment.succeeded') {
    await services.report([event]);
    return 'confirmed';
  }
  return 'pending';
}

/** The fake bank's renewal (development only); the caller has already checked the mock provider exists. */
export function mockRenewal(services: Services, reference: string): OperationResult<string> {
  if (!providerFor(services.providers, MOCK_METHOD_ID)) return refuse(404, 'Not enabled.');
  if (!reference.startsWith('mock-')) return refuse(400, 'Invalid reference.');
  return ok(mockRenew(reference));
}

/**
 * The mock approval decision: records it, and on confirmation asks the mock provider for the
 * event and reports it like a real return would. `'unknown'` when there is nothing to decide on.
 */
export async function mockDecision(
  services: Services,
  checkoutId: string,
  verdict: 'confirmed' | 'rejected',
): Promise<'confirmed' | 'rejected' | 'unknown'> {
  const record = services.store.recall(checkoutId);
  if (!checkoutId || !record) return 'unknown';
  mockDecide(checkoutId, verdict);
  if (verdict === 'confirmed') {
    const provider = providerFor(services.providers, MOCK_METHOD_ID);
    const event = await provider?.getStatus?.(
      checkoutId,
      record.providerReference,
      providerContext(services),
    );
    if (event) await services.report([event]);
  }
  return verdict;
}

export type PlayVerifyData = z.infer<typeof PlayVerifyRequestSchema>;

/** Verifies a Play purchase and, when it is active, reports the succeeded event to Keres. */
export async function verifyPlay(
  services: Services,
  data: PlayVerifyData,
): Promise<{ active: boolean; orderId?: string }> {
  const verification = await verifyPlayPurchase(playConfigOf(services), data, services.fetchImpl);
  if (!verification.active) return { active: false };
  const event = playSucceededEvent(data, verification.orderId);
  await services.report([event]);
  return { active: true, orderId: verification.orderId };
}

/** Translates one Pub/Sub notification into events and reports them. Throws when Google cannot be read. */
export async function playNotificationEventsFlow(services: Services, body: unknown): Promise<void> {
  const events = await playNotificationEvents(playConfigOf(services), body, services.fetchImpl);
  if (events.length > 0) await services.report(events);
}
