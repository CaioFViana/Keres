import type { PaymentsConfig } from '@/config';
import { pushEventsToKeres } from '@/keres';
import { logger } from '@/logger';
import type { PlayConfig } from '@/playbilling';
import { activeProviders } from '@/providers';
import { CheckoutStore, type Provider, type ProviderContext } from '@/providers/types';
import type { PaymentEventWire } from '@/wire';
import { NonceCache } from '@/protocol/signing';

/**
 * What the routes and the checkout operations act on: the configuration, the providers, the
 * remembered checkouts, the nonce cache and the clock. Mirrors `Services` in the
 * age-verification connector: state construction lives here, HTTP in `routes.ts`, and the
 * provider operations in `checkouts.ts`.
 */
export interface Services {
  config: PaymentsConfig;
  providers: Provider[];
  store: CheckoutStore;
  nonces: NonceCache;
  fetchImpl: typeof fetch;
  now: () => number;
  report: (events: PaymentEventWire[]) => Promise<void>;
}

/** How long a call to a provider, to Google or to Keres may take before it is given up on. */
export const OUTBOUND_TIMEOUT_MS = 15_000;

function withTimeout(inner: typeof fetch): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    inner(input, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    })) as typeof fetch;
}

export function warn(what: string, error: unknown): void {
  logger.warn(`${what}: ${error instanceof Error ? error.message : 'failed'}`);
}

export function createServices(
  config: PaymentsConfig,
  overrides: Partial<Pick<Services, 'fetchImpl' | 'now' | 'report' | 'providers'>> = {},
): Services {
  const fetchImpl = overrides.fetchImpl ?? withTimeout(fetch);
  return {
    config,
    providers: overrides.providers ?? activeProviders(config),
    store: new CheckoutStore(),
    nonces: new NonceCache(),
    fetchImpl,
    now: overrides.now ?? Date.now,
    report: overrides.report ?? ((events) => pushEventsToKeres(config, events, fetchImpl)),
  };
}

/** The slice of the services a provider operation receives. */
export function providerContext(services: Services): ProviderContext {
  return {
    config: services.config,
    store: services.store,
    fetchImpl: services.fetchImpl,
    report: services.report,
  };
}

/** What the Play code needs of the configuration: the key to Google, and the rules about whose purchase counts. */
export function playConfigOf(services: Services): PlayConfig {
  const play = services.config.play;
  return {
    serviceAccountJson: play?.serviceAccountJson ?? '',
    mock: play?.mock ?? false,
    packageName: play?.packageName ?? null,
    acceptTestPurchases: play?.acceptTestPurchases ?? false,
  };
}
