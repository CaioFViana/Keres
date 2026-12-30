import { decodeJwtPayload } from '@keres/shared';
import { logger } from '@/src/utils/logging/logger';

interface DecodedJwt {
  exp: number; // Expiration time as Unix timestamp (seconds since epoch)
  [key: string]: unknown; // Other claims
}

/**
 * Decodes a JWT and returns its payload (claims only - the signature is the issuer's to
 * check, never verified here). The decoding itself is the shared base64url-safe one; the
 * logging stays with the client, which is where a malformed stored token is its problem.
 * @param token The JWT string.
 * @returns The decoded payload, or null if decoding fails.
 */
export const decodeJwt = (token: string): DecodedJwt | null => {
  const payload = decodeJwtPayload(token);
  if (payload === null) {
    if (token.split('.').length !== 3) {
      logger.warn('Invalid JWT format: token must have 3 parts.');
    } else {
      logger.error('Error decoding JWT: malformed payload.');
    }
    return null;
  }
  return payload as DecodedJwt;
};

/**
 * Checks if a JWT is expired.
 * @param token The JWT string.
 * @param gracePeriodSeconds Optional grace period in seconds before actual expiration.
 * @returns True if the token is expired (or will expire within the grace period), false otherwise.
 */
export const isJwtExpired = (token: string, gracePeriodSeconds: number = 60): boolean => {
  const decoded = decodeJwt(token);
  if (!decoded || typeof decoded.exp !== 'number') {
    // If we can't decode or there's no expiration, assume it's valid for now
    // or handle as an error case depending on strictness. Here, we'll treat it as not expired to avoid false negatives.
    logger.warn('Could not determine JWT expiration. Assuming not expired.');
    return false;
  }

  const now = Math.floor(Date.now() / 1000); // Current time in seconds since epoch
  return decoded.exp < now + gracePeriodSeconds;
};
