import type { EntityName, Row, ScopeId } from '../registry/EntityDefinition.js';
import type { UnitOfWork } from './EntityStore.js';

/** One operation in the local journal, as the engine reads it. */
export interface LocalOperation {
  readonly id: string;
  readonly storyId: ScopeId;
  readonly userId: string;
  /** Strictly increasing within a scope; defines push order. */
  readonly operationVersion: number;
  readonly operationType: 'create' | 'update' | 'delete';
  readonly entityType: EntityName;
  readonly entityId: string;
  /** The written fields, or `null` when the stored payload could not be parsed. */
  readonly payload: Row | null;
  readonly createdAt: Date;
  readonly isSynced: boolean;
  /** The server's log position once accepted, or null/0 while still local. */
  readonly serverOperationVersion: number | null;
  readonly conflictState: 'conflicted' | 'abandoned' | null;
}

/** A remote operation to append to the local journal after it was applied. */
export interface RemoteOperationRecord {
  readonly id: string;
  readonly scopeId: ScopeId;
  readonly userId: string;
  readonly operationType: 'create' | 'update' | 'delete';
  readonly entityType: EntityName;
  readonly entityId: string;
  readonly payload: Row;
  readonly operationTime: string | undefined;
  readonly serverOperationVersion: number;
}

/** What the push answer says happened to an accepted operation. */
export interface AppliedOperationResult {
  readonly operationId?: string;
  readonly operationVersion: number;
  readonly entityVersion?: number;
}

/**
 * The local operation journal: the engine's queue and its history.
 *
 * All methods are expressed in domain terms so the engine can move to another database without
 * changing a call site. A host implements this once, over its own tables.
 */
export interface OperationLogPort {
  /** Unsynced operations with no conflict, oldest first. */
  readPushable(scopeId: ScopeId): Promise<LocalOperation[]>;

  /** Every unsynced operation of one entity, including the ones parked in a conflict. */
  readPendingForEntity(
    scopeId: ScopeId,
    entity: EntityName,
    entityId: string,
  ): Promise<LocalOperation[]>;

  readById(id: string): Promise<LocalOperation | undefined>;

  /** Whether a synced row already holds this server version for the entity (an echo). */
  hasServerEcho(
    scopeId: ScopeId,
    serverOperationVersion: number,
    entity: EntityName,
    entityId: string,
  ): Promise<boolean>;

  /** Synced rows above `afterServerVersion`, used to mask lagging remote updates. */
  readSyncedSince(scopeId: ScopeId, afterServerVersion: number): Promise<LocalOperation[]>;

  /** The highest server version recorded for one entity, or 0. */
  maxServerVersionForEntity(
    scopeId: ScopeId,
    entity: EntityName,
    entityId: string,
  ): Promise<number>;

  /** Marks accepted operations synced with the server version that came back. */
  markApplied(ids: readonly string[], result: AppliedOperationResult): Promise<void>;

  /**
   * Marks a whole legacy batch accepted: the server did not report per-operation results, so the
   * versions are counted back from the batch maximum in push order.
   */
  markBatchApplied(ids: readonly string[], firstServerVersion: number): Promise<void>;

  /** Parks (`conflicted`) or releases (`null`) an operation. */
  setConflictState(id: string, state: 'conflicted' | 'abandoned' | null): Promise<void>;

  /** Marks operations that a decision discarded; kept as history only. */
  markAbandoned(ids: readonly string[]): Promise<void>;

  /** Rewrites an operation payload (used to rebase a pending chain). */
  setPayload(id: string, payload: Row): Promise<void>;

  /** The next local version for a scope, without consuming it. */
  nextLocalVersion(scopeId: ScopeId): Promise<number>;

  /** Appends a remote operation and advances the local counter in one transaction. */
  appendRemote(record: RemoteOperationRecord, uow?: UnitOfWork): Promise<void>;

  /** Drops synchronized history beyond the newest `keep` rows of a scope. */
  trimSynced(scopeId: ScopeId, keep: number): Promise<void>;
}
