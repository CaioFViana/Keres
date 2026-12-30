import { createSigning } from '@/services/connector/signing';

/**
 * The payments scheme (`KERES-CONNECT-V1`) bound to the shared signing core in
 * `services/connector/signing.ts` - the scheme is documented in `docs/compliance/payments.md`;
 * a connector implements it on its own, in any language.
 */
export type Direction = 'keres-to-connector' | 'connector-to-keres';

export {
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  MAX_CLOCK_SKEW_SECONDS,
  NonceCache,
  newNonce,
  sha256Hex,
} from '@/services/connector/signing';

const signing = createSigning<Direction>('KERES-CONNECT-V1');

export const canonicalRequest = signing.canonicalRequest;
export const canonicalResponse = signing.canonicalResponse;
export const sign = signing.sign;
export const signatureMatches = signing.signatureMatches;
export const verifyRequest = signing.verifyRequest;
export const verifyResponse = signing.verifyResponse;
export const signRequestHeaders = signing.signRequestHeaders;
export const signResponseHeaders = signing.signResponseHeaders;
