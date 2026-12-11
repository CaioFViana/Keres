/**
 * Per-scope promise chains serializing operation-log version assignment.
 *
 * Recording a local operation sequences `operationVersion` as read-counter → insert →
 * bump-scope over several awaits; two concurrent writers read the same counter and insert the
 * same version. Callers wrap that section in `withOpLogLock` with the scope id as key, so
 * versions stay a dense per-scope sequence. No dependencies, so no caller can form an import
 * cycle through this module. One module instance must serve every caller in a process: the
 * chains are the state.
 */
const tails = new Map<string, Promise<unknown>>();

const swallow = () => {};

/** Runs `fn` after every previously queued section for the same scope has settled. */
export function withOpLogLock<T>(scopeId: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(scopeId) ?? Promise.resolve();
  // The chain entry swallows rejections so one failed write never stalls the scope's
  // later writes; the caller's own promise still rejects with the real error.
  const next = previous.catch(swallow).then(fn);
  const tail = next.catch(swallow);
  tails.set(scopeId, tail);
  void tail.then(() => {
    if (tails.get(scopeId) === tail) tails.delete(scopeId);
  });
  return next;
}

/** Scope-named alias of `withOpLogLock`. */
export const withScopeLock = withOpLogLock;
