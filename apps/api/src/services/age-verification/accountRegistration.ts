import { AppError } from '@/utils/errors';
import {
  ageVerificationService,
  type RequestedSending,
  VerificationUnavailableError,
} from './AgeVerificationService';

/**
 * The sending half of registration in `required` mode (see `docs/compliance/age_verification.md`):
 * the verification service is asked for a sending before the account exists, so no account is
 * made unless the service accepted one. Recording that sending together with the account is
 * RegistrationService's transaction; cancelling it again when that transaction cannot complete
 * is its compensation.
 */

const VERIFICATION_UNAVAILABLE_MESSAGE =
  'Account creation is unavailable on this server right now.';

/** Refused because the verification service cannot take a sending right now. Nothing was created. */
export function verificationUnavailable(): AppError {
  return new AppError(503, VERIFICATION_UNAVAILABLE_MESSAGE, 'verification_unavailable');
}

/** Asks the verification service for a sending of a new account; a service that cannot take it refuses the registration. */
export async function requestSendingFor(
  userId: string,
  username: string,
  language: string,
): Promise<RequestedSending> {
  try {
    return await ageVerificationService.requestFromVerifier({ userId, username, language });
  } catch (error) {
    if (error instanceof VerificationUnavailableError) throw verificationUnavailable();
    throw error;
  }
}
