/**
 * Re-export shim: the per-scope operation-log mutex lives in `@keres/charon/client` (phase 4).
 * One module instance must serve every caller in a process (the chains are module state), so
 * this file must re-export, never re-implement.
 */
export { withOpLogLock } from '@keres/charon/client';
