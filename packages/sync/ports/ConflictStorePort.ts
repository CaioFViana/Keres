/**
 * Persistence for pending conflicts plus the local-operation append a resolution needs.
 * Rows are the stored shapes: JSON columns stay serialized strings, exactly as the host's
 * conflict table holds them. The coordinator owns every decision; this port owns every query.
 */
export interface ConflictRow {
  readonly id: string;
  readonly storyId: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason: string;
  readonly localOperationType: string;
  /** Serialized JSON array of local operation ids. */
  readonly localOperationIds: string;
  /** Serialized JSON object. */
  readonly localValues: string;
  /** Serialized JSON object, or `null` when the server sent no snapshot. */
  readonly serverValues: string | null;
  readonly clientVersion: number | null;
  readonly serverVersion: number | null;
  readonly message: string | null;
  readonly status: string;
  readonly resolution: string | null;
  readonly detectedAt: Date;
  readonly resolvedAt: Date | null;
}

export interface ConflictInsert {
  readonly id: string;
  readonly storyId: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason: string;
  readonly localOperationType: string;
  readonly localOperationIds: string;
  readonly localValues: string;
  readonly serverValues: string | null;
  readonly clientVersion: number | null;
  readonly serverVersion: number | null;
  readonly message: string | null;
  readonly detectedAt: Date;
}

/** Partial conflict-row update. Only fields present are written. */
export interface ConflictPatch {
  readonly status?: string;
  readonly resolution?: string | null;
  readonly resolvedAt?: Date | null;
  readonly reason?: string;
  readonly localOperationType?: string;
  readonly localOperationIds?: string;
  readonly localValues?: string;
  readonly serverValues?: string | null;
  readonly clientVersion?: number | null;
  readonly serverVersion?: number | null;
  readonly message?: string | null;
}

/** One rebased local operation a resolution records (the store assigns id, version and author). */
export interface AppendLocalOperationInput {
  readonly scopeId: string;
  readonly operationType: 'create' | 'update' | 'delete';
  readonly entityType: string;
  readonly entityId: string;
  readonly payload: Record<string, unknown>;
}

export interface ConflictStorePort {
  getById(id: string): Promise<ConflictRow | undefined>;
  /** The one pending conflict on an entity of a scope, if any. */
  findPending(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<ConflictRow | undefined>;
  /** All pending conflicts (optionally of one scope), oldest first. */
  listPending(scopeId?: string): Promise<ConflictRow[]>;
  countPending(scopeId?: string): Promise<number>;
  insert(row: ConflictInsert): Promise<void>;
  update(id: string, patch: ConflictPatch): Promise<void>;
  appendLocalOperation(input: AppendLocalOperationInput): Promise<void>;
}
