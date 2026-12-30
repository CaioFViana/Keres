import type { VerificationConfig } from './config';
import type { NonceCache } from './protocol/signing';
import type { Stores } from './store/stores';

/**
 * What the decisions, the routes and the outbox act on: the configuration, the stores and the clock. The clock is a
 * function so the tests can fix "now" (the age rule and the expiry depend on it) without touching the real one.
 */
export interface Services {
  config: VerificationConfig;
  stores: Stores;
  /** Milliseconds since the epoch. */
  clock: () => number;
}

/**
 * A page the service serves beside the protocol. Returns `undefined` when the request is not
 * its. The type lives here, with the port the pages act on, so `pages/` never imports the
 * protocol adapter (`routes.ts`) that tries the pages in order.
 */
export type PageRoute = (
  request: Request,
  url: URL,
  state: ServiceState,
) => Promise<Response | undefined> | Response | undefined;

export interface ServiceState extends Services {
  nonces: NonceCache;
  pages: readonly PageRoute[];
}
