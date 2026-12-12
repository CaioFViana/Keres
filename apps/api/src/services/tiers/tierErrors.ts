/**
 * Refusal of an operation for exceeding the user's plan ceiling. Each call site decides how to
 * translate this into the appropriate error format (SyncConflictError in the sync pipeline, AppError
 * on import, a plain 403 on media upload).
 */
export class TierLimitExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TierLimitExceededError';
  }
}

/** An upload of bytes no attachment of the post declares. */
export class NewsBlobNotReferencedError extends Error {
  constructor(hash: string) {
    super(`No image of this post refers to ${hash}; save the attachment metadata first.`);
    this.name = 'NewsBlobNotReferencedError';
  }
}
