import type { ScopeId } from '../registry/EntityDefinition';
import type { ScopeRole } from './PolicyPort';

/**
 * Trivial, injectable runtime services. The engine never reads the wall clock, generates an id or
 * schedules a timer directly, so tests are deterministic and hosts can supply their platform.
 */

export interface ClockPort {
  now(): number;
  isoNow(): string;
}

export interface IdPort {
  next(): string;
}

export interface TimerPort {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface EventPort {
  emit(event: string, payload?: unknown): void;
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

/** A post-cycle hook, not a protocol concern. */
export interface MediaPort {
  reconcile(context: { scopeId: ScopeId; signal: AbortSignal }): Promise<boolean>;
}
