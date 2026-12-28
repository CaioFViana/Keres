/**
 * The client engine's view of the local database: every statement the push/pull/apply cycle
 * needs, named after its purpose and free of any dialect type. Transactions are opaque
 * (`unknown`): the adapter/host decides what the handle really is and passes it back to the
 * port methods that accept one. Host-only state (derived lookups, scope-list stores) stays
 * with the host, behind its own hooks.
 */

/** A row of the local operation journal as the engine reads it. `payload` is the stored JSON. */
export interface LocalOperationRow {
  readonly id: string;
  readonly scopeId: string;
  readonly userId: string;
  readonly operationVersion: number;
  readonly operationType: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly payload: string;
  readonly createdAt: Date;
  readonly isSynced: boolean;
  readonly serverOperationVersion: number | null;
  readonly conflictState: string | null;
}

/** The scope row's sync state: cursors plus whatever host fields the cycle reads. */
export interface ScopeSyncState {
  readonly id: string;
  readonly version: number;
  readonly lastServerSyncedLog: number | null;
  readonly extrasCursor: number | null;
  readonly myRole?: string | null;
  /** Host-owned sync fields the adapter was configured to carry (capability snapshots, ...). */
  readonly [field: string]: unknown;
}

/** A pending conflict row, as the engine reads it. */
export interface PendingConflictRow {
  readonly id: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly localOperationType: string;
  readonly localOperationIds: string;
  readonly serverValues: string | null;
  readonly serverVersion: number | null;
  readonly reason: string;
  readonly message: string | null;
}

/** A remote operation to append to the local journal after it was applied. */
export interface RemoteOperationWrite {
  readonly id?: string;
  readonly scopeId: string;
  readonly userId: string;
  readonly operationType: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly payload: unknown;
  readonly operationTime?: string;
  readonly serverOperationVersion: number;
}

/** A roster checksum: row count plus highest version over a scope's rows of one entity. */
export interface ScopeFingerprint {
  readonly count: number;
  readonly maxVersion: number;
}

export interface ClientDatabasePort {
  scope(scopeId: string): Promise<ScopeSyncState | undefined>;
  writeScopeSyncState(
    scopeId: string,
    values: {
      lastServerSyncedLog?: number;
      extrasCursor?: number;
      myRole?: string;
      /** Host-owned fields the adapter was configured to carry. */
      readonly [field: string]: unknown;
    },
  ): Promise<void>;

  readPushable(scopeId: string): Promise<LocalOperationRow[]>;
  readPendingForEntity(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<LocalOperationRow[]>;
  readById(id: string): Promise<LocalOperationRow | undefined>;
  readIncorporatedOperations(
    scopeId: string,
    afterServerVersion: number,
  ): Promise<LocalOperationRow[]>;
  hasServerEcho(
    scopeId: string,
    serverOperationVersion: number,
    entityType: string,
    entityId: string,
  ): Promise<boolean>;
  maxServerVersionForEntity(scopeId: string, entityType: string, entityId: string): Promise<number>;

  markApplied(id: string, serverOperationVersion: number): Promise<void>;
  markBatchApplied(ids: readonly string[], firstServerVersion: number): Promise<void>;
  setConflictState(id: string, state: 'conflicted' | 'abandoned' | null): Promise<void>;
  markAbandoned(ids: readonly string[]): Promise<void>;
  setPayload(id: string, payload: Record<string, unknown>): Promise<void>;
  appendRemote(operation: RemoteOperationWrite, tx?: unknown): Promise<void>;
  trim(scopeId: string): Promise<void>;
  transaction<T>(run: (tx: unknown) => Promise<T>): Promise<T>;

  entityExists(entityType: string): boolean;
  entityHasScopeColumn(entityType: string): boolean;
  entityColumns(entityType: string, values: Record<string, unknown>): Record<string, unknown>;
  readEntity(
    entityType: string,
    id: string,
    tx?: unknown,
  ): Promise<Record<string, unknown> | undefined>;
  writeEntityFields(
    entityType: string,
    id: string,
    fields: Record<string, unknown>,
    tx?: unknown,
  ): Promise<void>;
  scopeFingerprint(scopeId: string): Promise<ScopeFingerprint>;

  readPendingConflicts(
    scopeId: string,
    entityType?: string,
    entityId?: string,
  ): Promise<PendingConflictRow[]>;
  detachLandedOperation(scopeId: string, operationId: string): Promise<boolean>;
  raiseConflictsServerVersion(
    scopeId: string,
    entityType: string,
    entityId: string,
    version: number | null | undefined,
  ): Promise<void>;
  anyOperationPending(ids: readonly string[]): Promise<boolean>;
}
