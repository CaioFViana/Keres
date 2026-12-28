import type { ClientDatabasePort } from '../ports/ClientDatabasePort';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler';
import type { ConflictRecorderPort } from '../ports/ConflictRecorderPort';
import type { TransportPort } from '../ports/TransportPort';
import type { ClientNotifierPort, ClientSyncLogger } from './ClientSyncContext';
import type { SyncPullOptions } from './Pull';
import type { SyncPushOptions } from './Push';

/**
 * The host-facing vocabulary of the client sync engine: who a scope activates against, how a
 * session is carried, and every option the host wires in. Split from the engine so the engine
 * file stays about running cycles; re-exported from there so import paths do not move.
 */

/** The target a scope is activated against: a host server record (id + base URL). */
export interface SyncScopeTarget {
  readonly id: string;
  readonly url?: string;
}

/** One activation's transport session. `handle` is host state (its HTTP client). */
export interface SyncEngineSession<TExtras = unknown> {
  readonly transport: () => TransportPort<TExtras>;
  readonly hasServer: boolean;
  readonly handle?: unknown;
}

/** How a cycle error is classified for the engine's recovery decisions. */
export type SyncErrorCategory =
  | 'abort'
  | 'offline'
  | 'not_found'
  | 'protocol_mismatch'
  | 'policy_hold'
  | 'transient'
  | 'other';

/** The media hook: reconciles files after the metadata cycle. */
export interface SyncMediaHook<TTarget extends SyncScopeTarget = SyncScopeTarget> {
  sync(args: {
    scopeId: string;
    target: TTarget | null;
    handle: unknown;
    db: unknown;
  }): Promise<boolean>;
  reset?(): void;
}

/** What a host's pull-extras import receives: the decoded extras plus the engine's applier. */
export interface PullExtrasImportArgs<TExtras = unknown> {
  readonly scopeId: string;
  readonly extras: TExtras;
  readonly handlers: ReadonlyMap<string, ClientEntityHandler>;
  readonly applyRemoteCreate: (
    operation: import('../protocol/SyncOperation').SyncOperation,
    handler: ClientEntityHandler,
  ) => Promise<void>;
  readonly events: import('./ClientSyncContext').ClientEventPort;
  /** The engine's database port, for host state the import itself owns (snapshots, purges). */
  readonly database: ClientDatabasePort;
}

export interface ClientSyncEngineOptions<
  TExtras = unknown,
  TTarget extends SyncScopeTarget = SyncScopeTarget,
  TPreview = unknown,
> {
  readonly notifier: ClientNotifierPort;
  readonly events: import('./ClientSyncContext').ClientEventPort;
  readonly logger?: ClientSyncLogger;
  /** Creates the transport session for a target (or the initial, target-less session). */
  readonly createSession: (target?: TTarget) => SyncEngineSession<TExtras>;
  readonly createEntityHandlers: () => Map<string, ClientEntityHandler>;
  readonly createConflictRecorder: (db: unknown) => ConflictRecorderPort;
  readonly createDatabase: (db: unknown) => ClientDatabasePort;
  /** Database-bound host wiring (auth token resolution), run on every (re)bind. */
  readonly onBindDatabase?: (db: unknown) => void;
  /** Activation wiring on the session (token provider, active server), on every activation. */
  readonly onActivate?: (target: TTarget, session: SyncEngineSession<TExtras>) => void;
  /** After a cycle reached the server: stamps the target's last-sync marker. */
  readonly onSyncSucceeded?: (db: unknown, target: TTarget) => Promise<void> | void;
  /** Classifies a cycle error. Default: `AbortError` name is abort, anything else other. */
  readonly classifyError?: (error: unknown) => SyncErrorCategory;
  readonly media?: SyncMediaHook<TTarget>;
  readonly fetchScopePreviews?: (target: TTarget) => Promise<TPreview[]>;
  /** `null` when the target could not be asked. */
  readonly fetchScopePreviewsOrNull?: (target: TTarget) => Promise<TPreview[] | null>;
  readonly downloadAndImportScope?: (
    db: unknown,
    queriedTargetId: string,
    scopeId: string,
    userId: string,
    role: string,
  ) => Promise<void>;
  readonly uploadNewScope?: (
    db: unknown,
    scopeId: string,
    target: TTarget,
    userId: string,
    options?: { replaceOldCopy?: boolean },
  ) => Promise<unknown>;
  /** Imports what a pull carried beside the operations (for example a host snapshot). */
  readonly importPullExtras?: (args: PullExtrasImportArgs<TExtras>) => Promise<void>;
  /**
   * Computes the fingerprint a pull sends with its first page, or `null` to send none.
   * When sending one is worthwhile is the host's call (sharing behavior, roster size, ...).
   */
  readonly extrasFingerprint?: (
    scopeId: string,
    database: import('../ports/ClientDatabasePort').ClientDatabasePort,
  ) => Promise<import('../ports/ClientDatabasePort').ScopeFingerprint | null>;
  /** Reads the caller's role from a pull's response extras, to persist with the cursors. */
  readonly readRoleFromExtras?: (extras: TExtras) => string | undefined;
  /**
   * Request-extras overrides for one scope pull, merged over the pull hooks' built extras:
   * how a host sends what it already applied (a capability epoch, a hidden-types list), read
   * from its own persisted state at cycle time.
   */
  readonly requestExtrasForScope?: (
    scopeId: string,
    database: ClientDatabasePort,
  ) => Promise<Partial<TExtras> | undefined>;
  /** The entity that is the scope itself, for its create guard and held-save report. */
  readonly scopeEntityName?: string;
  /** Push hooks (validation, folds), forwarded to `SyncPush`. */
  readonly pushOptions?: Omit<SyncPushOptions, 'maxRounds' | 'arranged'> & {
    arranged?: SyncPushOptions['arranged'];
  };
  /** Pull loop hooks (extras cursor/build/merge), forwarded to `SyncPull`. */
  readonly pullHooks?: Omit<SyncPullOptions<TExtras>, 'context' | 'rebasePendingOperations'>;
  /** Remote-operation preparation + batch publication, forwarded to `SyncPullApply`. */
  readonly prepareRemoteOperation?: (
    update: import('../protocol/SyncOperation').SyncOperation,
  ) => import('../protocol/SyncOperation').SyncOperation;
  readonly publishApplied?: (info: import('./PullApply').AppliedBatchInfo) => Promise<void> | void;
}

export type ClientSyncEngineLifecycle = 'unbound' | 'idle' | 'active' | 'running';

/** Alias kept for hosts that used the old engine/lifecycle names. */
export type SyncEngineLifecycle = ClientSyncEngineLifecycle;
