import type { SyncErrorCategory } from './ClientSyncEngineTypes';

/**
 * How a thrown sync error is categorized, and the predicates the cycle phases branch on.
 * The host classifier wins; the default knows only aborts (an `AbortError` is already
 * distinguishable without host help).
 */

const defaultClassifyError = (error: unknown): SyncErrorCategory =>
  error instanceof Error && error.name === 'AbortError' ? 'abort' : 'other';

export interface SyncErrorClassifier {
  categoryOf(error: unknown): SyncErrorCategory;
  isAbortError(error: unknown): boolean;
  isOfflineError(error: unknown): boolean;
  isNotFoundError(error: unknown): boolean;
  isProtocolMismatchError(error: unknown): boolean;
  isPolicyHoldError(error: unknown): boolean;
  isTransientServerError(error: unknown): boolean;
}

export function createErrorClassifier(
  classifyError: ((error: unknown) => SyncErrorCategory) | undefined,
): SyncErrorClassifier {
  const categoryOf = (error: unknown): SyncErrorCategory =>
    classifyError?.(error) ?? defaultClassifyError(error);
  return {
    categoryOf,
    isAbortError: (error) => categoryOf(error) === 'abort',
    isOfflineError: (error) => categoryOf(error) === 'offline',
    isNotFoundError: (error) => categoryOf(error) === 'not_found',
    isProtocolMismatchError: (error) => categoryOf(error) === 'protocol_mismatch',
    isPolicyHoldError: (error) => categoryOf(error) === 'policy_hold',
    isTransientServerError: (error) => categoryOf(error) === 'transient',
  };
}
