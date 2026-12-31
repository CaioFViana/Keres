import {
  createSigning,
  type NonceCache,
  type Rejection,
  type Verdict,
} from '@keres/shared/utils/signing';

/**
 * The service side of `KERES-AGE-V1`, bound to the shared signing core in
 * `@keres/shared/utils/signing` - the same core the API binds for its side, so the two
 * sides cannot drift: this file only pins the scheme tag and the direction words
 * (`keres-to-verifier`, `verifier-to-keres`). The protocol itself (canonical strings,
 * window, nonce rule) is documented once, there.
 */

export type Direction = 'keres-to-verifier' | 'verifier-to-keres';

const signing = createSigning<Direction>('KERES-AGE-V1');

export const SIGNATURE_SCHEME = signing.SIGNATURE_SCHEME;
export {
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  MAX_CLOCK_SKEW_SECONDS,
  newNonce,
  NonceCache,
  safeEqual,
  sha256Hex,
  SIGNATURE_PREFIX,
} from '@keres/shared/utils/signing';
export type { Rejection, Verdict };

export interface RequestParts {
  method: string;
  /** The logical path with its query string, exactly as the contract names it. */
  path: string;
  timestamp: number;
  nonce: string;
  body: string | Uint8Array;
}

export function canonicalRequest(parts: RequestParts): string {
  return signing.canonicalRequest({ ...parts, direction: 'keres-to-verifier' });
}

export interface ResponseParts {
  requestNonce: string;
  status: number;
  timestamp: number;
  body: string | Uint8Array;
}

export const canonicalResponse = signing.canonicalResponse;

/** An event push to Keres: a request in the other direction, under the events key. */
export function canonicalEventPush(
  method: string,
  path: string,
  timestamp: number,
  nonce: string,
  body: string | Uint8Array,
): string {
  return signing.canonicalRequest({
    direction: 'verifier-to-keres',
    method,
    path,
    timestamp,
    nonce,
    body,
  });
}

export const sign = signing.sign;
export const signatureMatches = signing.signatureMatches;

interface VerifyInput {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string | Uint8Array;
  secrets: readonly string[];
  nonces: NonceCache;
  now?: number;
}

/** Checks a request from the Keres server (its `/v1/*` calls). */
export function verifyRequest(input: VerifyInput): Verdict {
  return signing.verifyRequest({ ...input, direction: 'keres-to-verifier' });
}

/**
 * Checks an event push as the Keres server verifies it: the same headers, under the events key and the other
 * direction. The service itself never receives one; the fake Keres of the outbox tests uses this to prove what the
 * service signs.
 */
export function verifyEventPush(input: VerifyInput): Verdict {
  return signing.verifyRequest({ ...input, direction: 'verifier-to-keres' });
}

/** The headers of an answer to the Keres server, signed with the current Keres key. */
export const signResponseHeaders = signing.signResponseHeaders;

/** The headers of an event push to the Keres server, signed with the events key. */
export function signEventPushHeaders(
  secret: string,
  parts: { method: string; path: string; body: string | Uint8Array },
  now = Date.now(),
): Record<string, string> {
  return signing.signRequestHeaders(secret, { ...parts, direction: 'verifier-to-keres' }, now);
}
