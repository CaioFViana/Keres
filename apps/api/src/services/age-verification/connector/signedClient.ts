import {
  MAX_RESPONSE_BYTES,
  SignedClientCore,
  type SignedClientOptions,
  type SignedFailure,
} from '@/services/connector/signedClient';
import {
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  signRequestHeaders,
  verifyResponse,
} from './signing';

export { MAX_RESPONSE_BYTES };
export type { SignedClientOptions };

/** What went wrong in a call to the service, in a few kinds the callers can tell apart. */
export type VerifierFailure = SignedFailure;

export class VerifierError extends Error {
  constructor(
    message: string,
    readonly failure: VerifierFailure,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'VerifierError';
  }
}

/**
 * Calls an age-verification service the way the contract says, on the shared signed-client core
 * (`@/services/connector/signedClient`) bound to this scheme, direction, noun and error type.
 */
export class SignedClient extends SignedClientCore<'keres-to-verifier' | 'verifier-to-keres'> {
  constructor(options: SignedClientOptions) {
    super(options, {
      scheme: {
        signRequestHeaders,
        verifyResponse,
        headerNonce: HEADER_NONCE,
        headerTimestamp: HEADER_TIMESTAMP,
        headerSignature: HEADER_SIGNATURE,
      },
      direction: 'keres-to-verifier',
      noun: 'age-verification service',
      makeError: (message, failure, status) => new VerifierError(message, failure, status),
    });
  }
}
