import type { ClientDatabasePort } from '../ports/ClientDatabasePort';
import type { ConflictRecorderPort } from '../ports/ConflictRecorderPort';
import type { TransportPort } from '../ports/TransportPort';

/** The diagnostics sink the client cycle emits through; silent by default in the engine. */
export interface ClientSyncLogger {
  debug(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export const silentClientSyncLogger: ClientSyncLogger = {
  debug: () => {},
  warn: () => {},
  error: () => {},
};

/**
 * What went wrong in one failed sync phase, in the engine's own vocabulary: where it failed,
 * for which scope, and the failure's own words (HTTP status when the error carries one).
 * A failure the host shows always carries this — never a bare "failed".
 */
export interface SyncFailureDetail {
  phase: 'pull' | 'push' | 'cycle';
  scopeId: string;
  message: string;
}

/**
 * Presentation boundary for the client cycle: the engine reports what happened, the host
 * decides how it reaches the user. Every method is optional; a headless host stays silent.
 */
export interface ClientNotifierPort {
  remoteUpdatesReceived?(count: number, entities: readonly string[]): void;
  remoteUpdatesFailed?(entities: readonly string[]): void;
  conflictsDetected?(count: number): void;
  pushedUpdates?(count: number): void;
  protocolMismatch?(): void;
  scopeNotFound?(): void;
  syncFailed?(detail?: SyncFailureDetail): void;
  pushFailed?(detail?: SyncFailureDetail): void;
}

/** UI refresh events after applying remote changes. Event names are the host's vocabulary. */
export interface ClientEventPort {
  emit(event: string, ...args: unknown[]): void;
}

/**
 * Everything the client push/pull/apply cycle needs from its host, resolved per active cycle
 * through getters so a context switch cannot redirect an in-flight cycle. `TExtras` is the
 * host's pull side-channel type (cursors, role reads, public snapshots).
 */
export interface ClientSyncContext<TExtras = unknown> {
  scopeId(): string;
  database(): ClientDatabasePort;
  /**
   * The host's raw database handle for the active cycle, for host strategies (duplicate
   * folds) that write through their own data layer. Opaque to the engine itself.
   */
  databaseHandle?(): unknown;
  transport: () => TransportPort<TExtras>;
  conflictService(): ConflictRecorderPort;
  notifier(): ClientNotifierPort;
  events: ClientEventPort;
  /** Aborted when the scheduler stops the active cycle (context switch / stopAndWait). */
  abortSignal(): AbortSignal;
  logger: ClientSyncLogger;
}
