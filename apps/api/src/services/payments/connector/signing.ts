import { createSigning } from '../../connector/signing';
import type {
  RequestParts as CoreRequestParts,
  VerifyRequestInput as CoreVerifyRequestInput,
} from '../../connector/signing';

/**
 * The payments scheme (`KERES-CONNECT-V1`) bound to the shared signing core in
 * `services/connector/signing.ts` - the scheme is documented in `docs/compliance/payments.md`;
 * a connector implements it on its own, in any language.
 */
export type Direction = 'keres-to-connector' | 'connector-to-keres';

export type RequestParts = CoreRequestParts<Direction>;
export type VerifyRequestInput = CoreVerifyRequestInput<Direction>;
export type {
  Rejection,
  ResponseParts,
  Verdict,
  VerifyResponseInput,
} from '../../connector/signing';
export {
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  MAX_CLOCK_SKEW_SECONDS,
  NonceCache,
  SIGNATURE_PREFIX,
  newNonce,
  sha256Hex,
  withinWindow,
} from '../../connector/signing';

const signing = createSigning<Direction>('KERES-CONNECT-V1');

export const SIGNATURE_SCHEME = signing.SIGNATURE_SCHEME;
export const canonicalRequest = signing.canonicalRequest;
export const canonicalResponse = signing.canonicalResponse;
export const sign = signing.sign;
export const signatureMatches = signing.signatureMatches;
export const verifyRequest = signing.verifyRequest;
export const verifyResponse = signing.verifyResponse;
export const signRequestHeaders = signing.signRequestHeaders;
export const signResponseHeaders = signing.signResponseHeaders;
