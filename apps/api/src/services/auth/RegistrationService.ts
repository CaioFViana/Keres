import { withWriteTransaction } from '@/db';
import { userService } from '@/services/accounts/UserService';
import {
  ageVerificationService,
  type RequestedSending,
} from '@/services/age-verification/AgeVerificationService';
import { recoveryCodeService } from './RecoveryCodeService';
import { termsAcceptanceService } from './TermsAcceptanceService';

export interface RegistrationInput {
  id: string;
  username: string;
  hashedPassword: string;
  defaultTierId: string | null;
}

export interface RegisteredAccount {
  id: string;
  username: string;
  tag: string;
}

export type RegistrationOutcome =
  | { user: RegisteredAccount; recoveryCodes: string[]; pending: boolean }
  | 'taken';

const isSqliteBusyError = (error: unknown): boolean =>
  (error as { code?: unknown })?.code === 'SQLITE_BUSY' ||
  /SQLITE_BUSY/i.test(error instanceof Error ? error.message : String(error ?? ''));

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const BUSY_ATTEMPTS = 8;
const BUSY_BASE_DELAY_MS = 25;

/**
 * The transactional core of registration: the account, its recovery-code batch, its two legal
 * acceptances and (in `required` mode) its pending verification sending are written in ONE
 * transaction - all of it or none of it. The route keeps the request handling around it (rate
 * limit, open/closed gate, the sending request to the verification service, tokens, cookies);
 * what must not be left half-made lives here.
 *
 * The sending itself is requested by the service before this runs and cannot join the
 * transaction (it is a service call, not a write): when the transaction cannot complete, or
 * the username turns out taken, the sending is cancelled again so nothing is left half-made.
 *
 * The recovery codes are hashed BEFORE the transaction opens (bcrypt is slow, and a SQLite
 * write transaction held across it makes a concurrent registration fail with SQLITE_BUSY
 * instead of a clean `taken`); the write transaction then only holds fast statements, and a
 * bounded retry absorbs a busy that still escapes. Retrying is safe: every attempt recomputes
 * from the same input and a rolled-back attempt wrote nothing.
 */
export async function registerAccount(
  input: RegistrationInput,
  sending: RequestedSending | null,
): Promise<RegistrationOutcome> {
  const preparedCodes = await recoveryCodeService.prepareCodes(input.id);

  const cancelSending = async () => {
    if (!sending) return;
    try {
      await ageVerificationService.cancelSending(sending);
    } catch {
      // Best effort already in spirit: an unanswered cancel leaves the submission to expire.
    }
  };

  let outcome: RegistrationOutcome;
  let attempt = 0;
  for (;;) {
    try {
      outcome = await withWriteTransaction(async (tx) => {
        const created = sending
          ? await userService.createAccount({ ...input, verificationStatus: 'pending' }, tx)
          : await userService.createAccount(input, tx);
        if (created === 'taken') return 'taken' as const;

        await recoveryCodeService.storeCodes(created.id, preparedCodes.rows, tx);

        // The account is born under the current texts: the gate on the client showed them, and
        // these rows are the server's own proof of who accepted which version when. Recorded
        // here, not trusted from the request - a client could claim any version.
        await termsAcceptanceService.recordAcceptance(created.id, 'tos', 'registration', tx);
        await termsAcceptanceService.recordAcceptance(created.id, 'privacy', 'registration', tx);

        // Joins this transaction (see AgeVerificationService.recordPending).
        if (sending) await ageVerificationService.recordPending(sending, 1);

        // Read back inside the transaction, not assumed from the mode.
        const pending = await userService.isPendingVerification(created.id, tx);
        return { user: created, recoveryCodes: preparedCodes.plainCodes, pending };
      });
      break;
    } catch (error) {
      attempt += 1;
      if (!isSqliteBusyError(error) || attempt >= BUSY_ATTEMPTS) {
        await cancelSending();
        throw error;
      }
      await delay(Math.min(BUSY_BASE_DELAY_MS * 2 ** (attempt - 1), 400));
    }
  }

  if (outcome === 'taken') await cancelSending();
  return outcome;
}
