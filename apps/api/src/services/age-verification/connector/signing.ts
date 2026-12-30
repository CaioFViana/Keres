import { createSigning } from '@/services/connector/signing';

/**
 * The age-verification scheme (`KERES-AGE-V1`) bound to the shared signing core in
 * `services/connector/signing.ts`: the scheme of the payment connector with its own tag, so a
 * payments signature is never valid here, and the other way round, even under the same key.
 * The scheme is documented in `docs/compliance/age_verification.md`; a service implements it
 * on its own, in any language.
 */
export type Direction = 'keres-to-verifier' | 'verifier-to-keres';

export {
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  MAX_CLOCK_SKEW_SECONDS,
  NonceCache,
  newNonce,
  sha256Hex,
} from '@/services/connector/signing';

const signing = createSigning<Direction>('KERES-AGE-V1');

export const canonicalRequest = signing.canonicalRequest;
export const canonicalResponse = signing.canonicalResponse;
export const sign = signing.sign;
export const signatureMatches = signing.signatureMatches;
export const verifyRequest = signing.verifyRequest;
export const verifyResponse = signing.verifyResponse;
export const signRequestHeaders = signing.signRequestHeaders;
export const signResponseHeaders = signing.signResponseHeaders;
