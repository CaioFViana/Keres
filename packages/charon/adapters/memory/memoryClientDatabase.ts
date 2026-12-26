import type { Row } from '../../registry/EntityDefinition';
import type {
  ClientDatabasePort,
  LocalOperationRow,
  PendingConflictRow,
  RemoteOperationWrite,
  ScopeFingerprint,
  ScopeSyncState,
} from '../../ports/ClientDatabasePort';
import type {
  AppendLocalOperationInput,
  ConflictInsert,
  ConflictPatch,
  ConflictRow,
  ConflictStorePort,
} from '../../ports/ConflictStorePort';

/**
 * In-memory client database: one implementation of both client ports (`ClientDatabasePort` and
 * `ConflictStorePort`) over plain maps, for toy hosts, examples and the conformance suite.
 * Transactions are pass-through handles (the adapter object itself), so a failed run does not
 * roll back — documented toy semantics, not a durability promise.
 */
export interface MemoryScopeRecord extends ScopeSyncState {
  userId: string;
  lastOperationLog: number;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface InternalConflict extends Mutable<ConflictRow> {
  resolution: string | null;
  resolvedAt: Date | null;
}

export interface MemoryClientDatabaseOptions {
  /** Entity types the adapter knows; rows can also be seeded for unregistered types. */
  readonly entities?: readonly string[];
  /** Entity types whose rows carry the scope column. Defaults to every registered entity. */
  readonly scopeColumnEntities?: readonly string[];
  /** Entity type the fingerprint counts. Unset: the fingerprint is always empty. */
  readonly extrasEntityType?: string;
}

let idCounter = 0;
const nextId = (prefix: string): string => `${prefix}-${++idCounter}`;
const at = (clock: number): Date => new Date(Date.UTC(2026, 0, 1) + clock * 1000);

export class MemoryClientDatabase implements ClientDatabasePort, ConflictStorePort {
  public readonly scopes = new Map<string, MemoryScopeRecord>();
  public readonly journal: Array<Mutable<LocalOperationRow>> = [];
  public readonly entities = new Map<string, Map<string, Row>>();
  public readonly conflicts: InternalConflict[] = [];
  private readonly registeredEntities = new Set<string>();
  private readonly scopeColumnEntities = new Set<string>();
  private readonly extrasEntityType: string | undefined;
  private clock = 0;

  constructor(options: MemoryClientDatabaseOptions = {}) {
    this.extrasEntityType = options.extrasEntityType;
    for (const entityType of options.entities ?? []) this.registerEntity(entityType);
    for (const entityType of options.scopeColumnEntities ?? []) {
      this.scopeColumnEntities.add(entityType);
    }
  }

  // --- seeding helpers (toy-host facing) ---

  registerEntity(entityType: string, hasScopeColumn = true): void {
    this.registeredEntities.add(entityType);
    if (hasScopeColumn) this.scopeColumnEntities.add(entityType);
    if (!this.entities.has(entityType)) this.entities.set(entityType, new Map());
  }

  seedScope(over: Partial<MemoryScopeRecord> & { id: string }): MemoryScopeRecord {
    const scope: MemoryScopeRecord = {
      version: 1,
      lastServerSyncedLog: 0,
      extrasCursor: 0,
      myRole: 'owner',
      userId: 'user-1',
      lastOperationLog: 0,
      ...over,
    };
    this.scopes.set(scope.id, scope);
    return scope;
  }

  seedEntity(entityType: string, row: Row): Row {
    this.registerEntity(entityType);
    const stored = { ...row };
    this.entities.get(entityType)!.set(String(row.id), stored);
    return stored;
  }

  entity(entityType: string, id: string): Row | undefined {
    return this.entities.get(entityType)?.get(id);
  }

  journalRow(id: string): Mutable<LocalOperationRow> | undefined {
    return this.journal.find((row) => row.id === id);
  }

  // --- ClientDatabasePort ---

  async scope(scopeId: string): Promise<ScopeSyncState | undefined> {
    const scope = this.scopes.get(scopeId);
    return scope ? { ...scope } : undefined;
  }

  async writeScopeSyncState(
    scopeId: string,
    values: {
      lastServerSyncedLog?: number;
      extrasCursor?: number;
      myRole?: string;
    },
  ): Promise<void> {
    const scope = this.scopes.get(scopeId);
    if (scope) Object.assign(scope, values);
  }

  private sorted(rows: LocalOperationRow[]): LocalOperationRow[] {
    return [...rows]
      .map((row) => ({ ...row }))
      .sort((a, b) => a.operationVersion - b.operationVersion || a.id.localeCompare(b.id));
  }

  async readPushable(scopeId: string): Promise<LocalOperationRow[]> {
    return this.sorted(
      this.journal.filter(
        (row) => row.scopeId === scopeId && !row.isSynced && row.conflictState === null,
      ),
    );
  }

  async readPendingForEntity(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<LocalOperationRow[]> {
    return this.sorted(
      this.journal.filter(
        (row) =>
          row.scopeId === scopeId &&
          row.entityType === entityType &&
          row.entityId === entityId &&
          !row.isSynced,
      ),
    );
  }

  async readById(id: string): Promise<LocalOperationRow | undefined> {
    const row = this.journalRow(id);
    return row ? { ...row } : undefined;
  }

  async readIncorporatedOperations(
    scopeId: string,
    afterServerVersion: number,
  ): Promise<LocalOperationRow[]> {
    return this.journal
      .filter(
        (row) =>
          row.scopeId === scopeId &&
          row.isSynced &&
          row.conflictState === null &&
          (row.serverOperationVersion ?? 0) > afterServerVersion,
      )
      .map((row) => ({ ...row }));
  }

  async hasServerEcho(
    scopeId: string,
    serverOperationVersion: number,
    entityType: string,
    entityId: string,
  ): Promise<boolean> {
    return this.journal.some(
      (row) =>
        row.scopeId === scopeId &&
        row.serverOperationVersion === serverOperationVersion &&
        row.isSynced &&
        row.entityType === entityType &&
        row.entityId === entityId,
    );
  }

  async maxServerVersionForEntity(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<number> {
    const versions = this.journal
      .filter(
        (row) =>
          row.scopeId === scopeId &&
          row.entityType === entityType &&
          row.entityId === entityId &&
          row.isSynced,
      )
      .map((row) => row.serverOperationVersion ?? 0);
    return versions.length > 0 ? Math.max(...versions) : 0;
  }

  async markApplied(id: string, serverOperationVersion: number): Promise<void> {
    const row = this.journalRow(id);
    if (row) {
      row.isSynced = true;
      row.serverOperationVersion = serverOperationVersion;
    }
  }

  async markBatchApplied(ids: readonly string[], firstServerVersion: number): Promise<void> {
    for (const [index, id] of ids.entries()) {
      await this.markApplied(id, firstServerVersion + index);
    }
  }

  async setConflictState(id: string, state: 'conflicted' | 'abandoned' | null): Promise<void> {
    const row = this.journalRow(id);
    if (row) row.conflictState = state;
  }

  async markAbandoned(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const row = this.journalRow(id);
      if (row) {
        row.conflictState = 'abandoned';
        row.isSynced = true;
      }
    }
  }

  async setPayload(id: string, payload: Record<string, unknown>): Promise<void> {
    const row = this.journalRow(id);
    if (row) row.payload = JSON.stringify(payload);
  }

  async appendRemote(operation: RemoteOperationWrite, _tx?: unknown): Promise<void> {
    const scope = this.scopes.get(operation.scopeId);
    const version = (scope?.lastOperationLog ?? 0) + 1;
    if (scope) scope.lastOperationLog = version;
    this.journal.push({
      id: operation.id ?? nextId('op'),
      scopeId: operation.scopeId,
      userId: operation.userId,
      operationVersion: version,
      operationType: operation.operationType,
      entityType: operation.entityType,
      entityId: operation.entityId,
      payload: JSON.stringify(operation.payload),
      createdAt: operation.operationTime ? new Date(operation.operationTime) : at(++this.clock),
      isSynced: true,
      serverOperationVersion: operation.serverOperationVersion,
      conflictState: null,
    });
  }

  async trim(_scopeId: string): Promise<void> {
    // Toy semantics: the memory journal keeps everything.
  }

  async transaction<T>(run: (tx: unknown) => Promise<T>): Promise<T> {
    return run(this);
  }

  entityExists(entityType: string): boolean {
    return this.registeredEntities.has(entityType);
  }

  entityHasScopeColumn(entityType: string): boolean {
    return this.scopeColumnEntities.has(entityType);
  }

  entityColumns(entityType: string, values: Record<string, unknown>): Record<string, unknown> {
    void entityType;
    return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
  }

  async readEntity(
    entityType: string,
    id: string,
    _tx?: unknown,
  ): Promise<Record<string, unknown> | undefined> {
    const row = this.entities.get(entityType)?.get(id);
    return row ? { ...row } : undefined;
  }

  async writeEntityFields(
    entityType: string,
    id: string,
    fields: Record<string, unknown>,
    _tx?: unknown,
  ): Promise<void> {
    const row = this.entities.get(entityType)?.get(id);
    if (row) Object.assign(row, fields);
  }

  async scopeFingerprint(scopeId: string): Promise<ScopeFingerprint> {
    if (!this.extrasEntityType) return { count: 0, maxVersion: 0 };
    const rows = [...(this.entities.get(this.extrasEntityType)?.values() ?? [])].filter(
      (row) => row.scopeId === scopeId,
    );
    return {
      count: rows.length,
      maxVersion: rows.reduce((max, row) => Math.max(max, Number(row.version ?? 0)), 0),
    };
  }

  async readPendingConflicts(
    scopeId: string,
    entityType?: string,
    entityId?: string,
  ): Promise<PendingConflictRow[]> {
    return this.conflicts
      .filter(
        (row) =>
          row.scopeId === scopeId &&
          row.status === 'pending' &&
          (!entityType || row.entityType === entityType) &&
          (!entityId || row.entityId === entityId),
      )
      .map((row) => ({
        id: row.id,
        entityType: row.entityType,
        entityId: row.entityId,
        localOperationType: row.localOperationType,
        localOperationIds: row.localOperationIds,
        serverValues: row.serverValues,
        serverVersion: row.serverVersion,
        reason: row.reason,
        message: row.message,
      }));
  }

  async detachLandedOperation(scopeId: string, operationId: string): Promise<boolean> {
    let changed = false;
    for (const conflict of this.conflicts) {
      if (conflict.scopeId !== scopeId || conflict.status !== 'pending') continue;
      const ids = JSON.parse(conflict.localOperationIds) as string[];
      if (!ids.includes(operationId)) continue;
      const remaining = ids.filter((id) => id !== operationId);
      if (remaining.length > 0) {
        conflict.localOperationIds = JSON.stringify(remaining);
      } else {
        conflict.localOperationIds = '[]';
        conflict.status = 'resolved';
        conflict.resolution = 'keep_local';
        conflict.resolvedAt = at(++this.clock);
      }
      changed = true;
    }
    return changed;
  }

  async raiseConflictsServerVersion(
    scopeId: string,
    entityType: string,
    entityId: string,
    version: number | null | undefined,
  ): Promise<void> {
    if (typeof version !== 'number') return;
    for (const row of this.conflicts) {
      if (
        row.scopeId === scopeId &&
        row.entityType === entityType &&
        row.entityId === entityId &&
        row.status === 'pending' &&
        (row.serverVersion === null || row.serverVersion < version)
      ) {
        row.serverVersion = version;
      }
    }
  }

  async anyOperationPending(ids: readonly string[]): Promise<boolean> {
    return this.journal.some(
      (row) => ids.includes(row.id) && !row.isSynced && row.conflictState === null,
    );
  }

  // --- ConflictStorePort ---

  async getById(id: string): Promise<ConflictRow | undefined> {
    const row = this.conflicts.find((candidate) => candidate.id === id);
    return row ? { ...row } : undefined;
  }

  async findPending(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<ConflictRow | undefined> {
    const row = this.conflicts.find(
      (candidate) =>
        candidate.scopeId === scopeId &&
        candidate.entityType === entityType &&
        candidate.entityId === entityId &&
        candidate.status === 'pending',
    );
    return row ? { ...row } : undefined;
  }

  async listPending(scopeId?: string): Promise<ConflictRow[]> {
    return this.conflicts
      .filter((row) => row.status === 'pending' && (!scopeId || row.scopeId === scopeId))
      .map((row) => ({ ...row }));
  }

  async countPending(scopeId?: string): Promise<number> {
    return (await this.listPending(scopeId)).length;
  }

  async insert(row: ConflictInsert): Promise<void> {
    this.conflicts.push({ ...row, status: 'pending', resolution: null, resolvedAt: null });
  }

  async update(id: string, patch: ConflictPatch): Promise<void> {
    const row = this.conflicts.find((candidate) => candidate.id === id);
    if (row) Object.assign(row, patch);
  }

  async appendLocalOperation(input: AppendLocalOperationInput): Promise<void> {
    const scope = this.scopes.get(input.scopeId);
    const version = (scope?.lastOperationLog ?? 0) + 1;
    if (scope) scope.lastOperationLog = version;
    this.journal.push({
      id: nextId('op'),
      scopeId: input.scopeId,
      userId: scope?.userId ?? 'local_user',
      operationVersion: version,
      operationType: input.operationType,
      entityType: input.entityType,
      entityId: input.entityId,
      payload: JSON.stringify(input.payload),
      createdAt: at(++this.clock),
      isSynced: false,
      serverOperationVersion: null,
      conflictState: null,
    });
  }
}

export function createMemoryClientDatabase(
  options: MemoryClientDatabaseOptions = {},
): MemoryClientDatabase {
  return new MemoryClientDatabase(options);
}
