import type { ScopeId } from '../registry/EntityDefinition';
import type { ScopeRole } from './PolicyPort';

/**
 * Trivial, injectable runtime services: ids, timers, logging and notifications. The engine does
 * not generate an id directly, and scheduling goes through `TimerPort` - the scheduler's
 * platform-global default is announced at construction, never used silently.
 */

export interface IdPort {
  next(): string;
}

export interface TimerPort {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LoggerPort {
  debug(message: string, meta?: unknown): void;
  info(message: string, meta?: unknown): void;
  warn(message: string, meta?: unknown): void;
  error(message: string, meta?: unknown): void;
}

/** Optional UI callbacks. A headless host leaves every method out. */
export interface NotifierPort {
  pushedUpdates?(count: number): void;
  conflictsDetected?(count: number): void;
}

/** One scope a user may access, with the role it carries there. */
export interface ScopeDirectoryEntry {
  readonly scopeId: ScopeId;
  readonly role: ScopeRole;
  /** The scope's current server operation counter, when the host tracks it. */
  readonly lastOperationVersion?: number;
  readonly meta?: unknown;
}

/** Which scopes to sync. Host data, not an operation (a synced-scope preview list maps here). */
export interface ScopeDirectoryPort<TMeta = unknown> {
  list(): Promise<Array<{ scopeId: ScopeId; meta?: TMeta }>>;
  /** The scopes one user may access (ownership included), for the preview listing. */
  listForUser?(userId: string): Promise<ScopeDirectoryEntry[]>;
}
