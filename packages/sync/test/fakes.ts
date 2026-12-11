import type {
  ClientDatabasePort,
  LocalOperationRow,
  RemoteOperationWrite,
  ScopeSyncState,
} from '../ports/ClientDatabasePort.js';
import type { ConflictRow, ConflictStorePort } from '../ports/ConflictStorePort.js';
import type { ClientEntityHandler } from '../ports/ClientEntityHandler.js';
import type { TransportPort } from '../ports/TransportPort.js';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
} from '../protocol/Transport.js';
import type {
  ClientEventPort,
  ClientNotifierPort,
  ClientSyncContext,
  ClientSyncLogger,
} from '../client/ClientSyncContext.js';
import { createConflictCoordinator } from '../client/ConflictCoordinator.js';
import { parseJson } from '../core/conflictSnapshot.js';

/**
 * In-memory fakes for the client ports, faithful to the SQLite/Drizzle semantics the engine
 * was built against (journal sequencing, conflict rows, entity tables). They let the moved
 * client-cycle modules be tested inside this package without a database.
 */

type Row = Record<string, unknown>;

interface FakeStory extends ScopeSyncState {
  userId: string;
  lastOperationLog: number;
}

let idCounter = 0;
const nextFakeId = (prefix: string) => `${prefix}-${String(++idCounter).padStart(4, '0')}`;
const at = (seconds: number) => new Date(1_700_000_000_000 + seconds * 1000);

export class FakeDatabase implements ClientDatabasePort, ConflictStorePort {
  public readonly stories = new Map<string, FakeStory>();
  public readonly journal: LocalOperationRow[] = [];
  public readonly entities = new Map<string, Map<string, Row>>();
  public readonly conflicts: ConflictRow[] = [];
  public readonly registeredEntities = new Set<string>();
  public readonly storyColumnEntities = new Set<string>();
  private clock = 0;

  // --- seeding helpers (test-facing) ---

  public seedStory(over: Partial<FakeStory> & { id: string }): FakeStory {
    const story: FakeStory = {
      version: 1,
      lastServerSyncedLog: 0,
      lastPublicFavoriteLog: 0,
      myRole: 'owner',
      favoriteBehavior: 'individual',
      userId: 'user-1',
      lastOperationLog: 0,
      ...over,
    };
    this.stories.set(story.id, story);
    return story;
  }

  public seedOperation(over: Partial<LocalOperationRow> & { id: string }): LocalOperationRow {
    const row: LocalOperationRow = {
      storyId: 'story-1',
      userId: 'user-1',
      operationVersion: this.journal.length + 1,
      operationType: 'create',
      entityType: 'Chapter',
      entityId: 'chapter-1',
      payload: '{}',
      createdAt: at(++this.clock),
      isSynced: false,
      serverOperationVersion: null,
      conflictState: null,
      ...over,
    };
    this.journal.push(row);
    const story = this.stories.get(row.storyId);
    if (story) story.lastOperationLog = Math.max(story.lastOperationLog, row.operationVersion);
    return row;
  }

  public seedEntity(entityType: string, row: Row): Row {
    this.registerEntity(entityType);
    const table = this.entities.get(entityType)!;
    table.set(String(row.id), row);
    return row;
  }

  public registerEntity(entityType: string, hasStoryColumn = true): void {
    this.registeredEntities.add(entityType);
    if (hasStoryColumn) this.storyColumnEntities.add(entityType);
    if (!this.entities.has(entityType)) this.entities.set(entityType, new Map());
  }

  public entity(entityType: string, id: string): Row | undefined {
    return this.entities.get(entityType)?.get(id);
  }

  public journalRow(id: string): LocalOperationRow | undefined {
    return this.journal.find((row) => row.id === id);
  }

  // --- ClientDatabasePort ---

  public async story(scopeId: string): Promise<ScopeSyncState | undefined> {
    return this.stories.get(scopeId);
  }

  public async writeStorySyncState(
    scopeId: string,
    values: { lastServerSyncedLog?: number; lastPublicFavoriteLog?: number; myRole?: string },
  ): Promise<void> {
    const story = this.stories.get(scopeId);
    if (story) Object.assign(story, values);
  }

  private sorted(rows: LocalOperationRow[]): LocalOperationRow[] {
    return [...rows]
      .map((row) => ({ ...row }))
      .sort((a, b) => a.operationVersion - b.operationVersion || a.id.localeCompare(b.id));
  }

  public async readPushable(scopeId: string): Promise<LocalOperationRow[]> {
    return this.sorted(
      this.journal.filter(
        (row) => row.storyId === scopeId && !row.isSynced && row.conflictState === null,
      ),
    );
  }

  public async readPendingForEntity(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<LocalOperationRow[]> {
    return this.sorted(
      this.journal.filter(
        (row) =>
          row.storyId === scopeId &&
          row.entityType === entityType &&
          row.entityId === entityId &&
          !row.isSynced,
      ),
    );
  }

  public async readById(id: string): Promise<LocalOperationRow | undefined> {
    const row = this.journal.find((candidate) => candidate.id === id);
    return row ? { ...row } : undefined;
  }

  public async readIncorporatedOperations(
    scopeId: string,
    afterServerVersion: number,
  ): Promise<LocalOperationRow[]> {
    return this.journal
      .filter(
        (row) =>
          row.storyId === scopeId &&
          row.isSynced &&
          row.conflictState === null &&
          (row.serverOperationVersion ?? 0) > afterServerVersion,
      )
      .map((row) => ({ ...row }));
  }

  public async hasServerEcho(
    scopeId: string,
    serverOperationVersion: number,
    entityType: string,
    entityId: string,
  ): Promise<boolean> {
    return this.journal.some(
      (row) =>
        row.storyId === scopeId &&
        row.serverOperationVersion === serverOperationVersion &&
        row.isSynced &&
        row.entityType === entityType &&
        row.entityId === entityId,
    );
  }

  public async maxServerVersionForEntity(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<number> {
    const versions = this.journal
      .filter(
        (row) =>
          row.storyId === scopeId &&
          row.entityType === entityType &&
          row.entityId === entityId &&
          row.isSynced,
      )
      .map((row) => row.serverOperationVersion ?? 0);
    return versions.length > 0 ? Math.max(...versions) : 0;
  }

  public async markApplied(id: string, serverOperationVersion: number): Promise<void> {
    const row = this.journalRow(id);
    if (row) {
      (row as { isSynced: boolean }).isSynced = true;
      (row as { serverOperationVersion: number | null }).serverOperationVersion =
        serverOperationVersion;
    }
  }

  public async markBatchApplied(ids: readonly string[], firstServerVersion: number): Promise<void> {
    for (const [index, id] of ids.entries()) {
      await this.markApplied(id, firstServerVersion + index);
    }
  }

  public async setConflictState(
    id: string,
    state: 'conflicted' | 'abandoned' | null,
  ): Promise<void> {
    const row = this.journalRow(id);
    if (row) (row as { conflictState: string | null }).conflictState = state;
  }

  public async markAbandoned(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const row = this.journalRow(id);
      if (row) {
        (row as { conflictState: string | null }).conflictState = 'abandoned';
        (row as { isSynced: boolean }).isSynced = true;
      }
    }
  }

  public async setPayload(id: string, payload: Record<string, unknown>): Promise<void> {
    const row = this.journalRow(id);
    if (row) (row as { payload: string }).payload = JSON.stringify(payload);
  }

  public async appendRemote(operation: RemoteOperationWrite): Promise<void> {
    const story = this.stories.get(operation.storyId);
    const version = (story?.lastOperationLog ?? 0) + 1;
    if (story) story.lastOperationLog = version;
    this.journal.push({
      id: operation.id ?? nextFakeId('op'),
      storyId: operation.storyId,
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

  public async trim(): Promise<void> {}

  public async transaction<T>(run: (tx: unknown) => Promise<T>): Promise<T> {
    return run(this);
  }

  public entityExists(entityType: string): boolean {
    return this.registeredEntities.has(entityType);
  }

  public entityHasStoryColumn(entityType: string): boolean {
    return this.storyColumnEntities.has(entityType);
  }

  public entityColumns(
    entityType: string,
    values: Record<string, unknown>,
  ): Record<string, unknown> {
    void entityType;
    return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
  }

  public async readEntity(
    entityType: string,
    id: string,
  ): Promise<Record<string, unknown> | undefined> {
    return this.entities.get(entityType)?.get(id);
  }

  public async writeEntityFields(
    entityType: string,
    id: string,
    fields: Record<string, unknown>,
  ): Promise<void> {
    const row = this.entities.get(entityType)?.get(id);
    if (row) Object.assign(row, fields);
  }

  public async favoritesFingerprint(
    scopeId: string,
  ): Promise<{ count: number; maxVersion: number }> {
    const rows = [...(this.entities.get('Favorite')?.values() ?? [])].filter(
      (row) => row.storyId === scopeId,
    );
    return {
      count: rows.length,
      maxVersion: rows.reduce((max, row) => Math.max(max, Number(row.version ?? 0)), 0),
    };
  }

  public async readPendingConflicts(
    scopeId: string,
    entityType?: string,
    entityId?: string,
  ): Promise<
    Array<{
      id: string;
      entityType: string;
      entityId: string;
      localOperationType: string;
      localOperationIds: string;
      serverValues: string | null;
      serverVersion: number | null;
      reason: string;
      message: string | null;
    }>
  > {
    return this.conflicts
      .filter(
        (row) =>
          row.storyId === scopeId &&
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

  public async detachLandedOperation(scopeId: string, operationId: string): Promise<boolean> {
    let changed = false;
    for (const conflict of this.conflicts) {
      if (conflict.storyId !== scopeId || conflict.status !== 'pending') continue;
      const ids = parseJson<string[]>(conflict.localOperationIds, []);
      if (!ids.includes(operationId)) continue;
      const remaining = ids.filter((id) => id !== operationId);
      const mutable = conflict as {
        localOperationIds: string;
        status: string;
        resolution: string | null;
        resolvedAt: Date | null;
      };
      if (remaining.length > 0) {
        mutable.localOperationIds = JSON.stringify(remaining);
      } else {
        mutable.localOperationIds = '[]';
        mutable.status = 'resolved';
        mutable.resolution = 'keep_local';
        mutable.resolvedAt = at(++this.clock);
      }
      changed = true;
    }
    return changed;
  }

  public async raiseConflictsServerVersion(
    scopeId: string,
    entityType: string,
    entityId: string,
    version: number | null | undefined,
  ): Promise<void> {
    if (typeof version !== 'number') return;
    for (const row of this.conflicts) {
      if (
        row.storyId === scopeId &&
        row.entityType === entityType &&
        row.entityId === entityId &&
        row.status === 'pending' &&
        (row.serverVersion === null || row.serverVersion < version)
      ) {
        (row as { serverVersion: number | null }).serverVersion = version;
      }
    }
  }

  public async anyOperationPending(ids: readonly string[]): Promise<boolean> {
    if (ids.length === 0) return false;
    return this.journal.some(
      (row) => ids.includes(row.id) && !row.isSynced && row.conflictState === null,
    );
  }

  // --- ConflictStorePort (same state) ---

  public async getById(id: string): Promise<ConflictRow | undefined> {
    return this.conflicts.find((row) => row.id === id);
  }

  public async findPending(
    scopeId: string,
    entityType: string,
    entityId: string,
  ): Promise<ConflictRow | undefined> {
    return this.conflicts.find(
      (row) =>
        row.storyId === scopeId &&
        row.entityType === entityType &&
        row.entityId === entityId &&
        row.status === 'pending',
    );
  }

  public async listPending(scopeId?: string): Promise<ConflictRow[]> {
    return this.conflicts.filter(
      (row) => row.status === 'pending' && (!scopeId || row.storyId === scopeId),
    );
  }

  public async countPending(scopeId?: string): Promise<number> {
    return (await this.listPending(scopeId)).length;
  }

  public async insert(row: Parameters<ConflictStorePort['insert']>[0]): Promise<void> {
    this.conflicts.push({
      ...row,
      status: 'pending',
      resolution: null,
      resolvedAt: null,
    });
  }

  public async update(
    id: string,
    patch: Parameters<ConflictStorePort['update']>[1],
  ): Promise<void> {
    const row = this.conflicts.find((candidate) => candidate.id === id);
    if (row) Object.assign(row, patch);
  }

  public async appendLocalOperation(
    input: Parameters<ConflictStorePort['appendLocalOperation']>[0],
  ): Promise<void> {
    const story = this.stories.get(input.scopeId);
    const version = (story?.lastOperationLog ?? 0) + 1;
    if (story) story.lastOperationLog = version;
    this.journal.push({
      id: nextFakeId('op'),
      storyId: input.scopeId,
      userId: story?.userId ?? 'local_user',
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

/** A scripted transport: handlers decide each response; every request is recorded. */
export class FakeTransport<TExtras = unknown> implements TransportPort<TExtras> {
  public readonly pushRequests: PushRequest[] = [];
  public readonly pullRequests: PullRequest<TExtras>[] = [];
  public onPush: (request: PushRequest) => Promise<PushResponse> = async () => ({
    processed: 0,
    maxOperationVersion: 0,
    applied: [],
    conflicts: [],
  });
  public onPull: (request: PullRequest<TExtras>) => Promise<PullResponse<TExtras>> = async () => ({
    operations: [],
    maxOperationVersion: 0,
    nextCursor: 0,
    hasMore: false,
  });

  public push(request: PushRequest): Promise<PushResponse> {
    this.pushRequests.push(request);
    return this.onPush(request);
  }

  public pull(request: PullRequest<TExtras>): Promise<PullResponse<TExtras>> {
    this.pullRequests.push(request);
    return this.onPull(request);
  }
}

/** An entity handler writing into the fake's entity tables, like the app handlers do. */
export class FakeHandler implements ClientEntityHandler {
  public lastDb: unknown;
  public failOn?: string;

  public constructor(
    private readonly database: FakeDatabase,
    public readonly entityName: string,
  ) {
    database.registerEntity(entityName);
  }

  public setDb(db: unknown): void {
    this.lastDb = db;
  }

  private maybeFail(entityId: string): void {
    if (entityId !== undefined && this.failOn === entityId)
      throw new Error(`handler failed for ${entityId}`);
  }

  public async applyCreate(
    update: { id: string; version?: number; data?: Record<string, unknown> },
    scopeId: string,
  ): Promise<void> {
    this.maybeFail(update.id);
    const table = this.database.entities.get(this.entityName)!;
    table.set(update.id, {
      id: update.id,
      ...(update.data ?? {}),
      ...(this.database.entityHasStoryColumn(this.entityName) ? { storyId: scopeId } : {}),
      version: update.version ?? 1,
    });
  }

  public async applyUpdate(update: {
    id: string;
    changes?: Record<string, unknown>;
  }): Promise<void> {
    this.maybeFail(update.id);
    const table = this.database.entities.get(this.entityName)!;
    const current = table.get(update.id) ?? { id: update.id };
    table.set(update.id, { ...current, ...(update.changes ?? {}) });
  }

  public async applyDelete(update: { id: string; data?: Record<string, unknown> }): Promise<void> {
    this.maybeFail(update.id);
    const table = this.database.entities.get(this.entityName)!;
    const current = table.get(update.id);
    if (update.data) {
      table.set(update.id, {
        ...(current ?? { id: update.id }),
        ...update.data,
        version: Number(update.data.version ?? current?.version ?? 1),
      });
    } else {
      table.delete(update.id);
    }
  }

  public async getById(id: string): Promise<unknown> {
    return this.database.entities.get(this.entityName)?.get(id);
  }
}

export class FakeNotifier implements ClientNotifierPort {
  public readonly calls: Array<[string, ...unknown[]]> = [];
  public storyNotFound(): void {
    this.calls.push(['storyNotFound']);
  }
  public syncFailed(): void {
    this.calls.push(['syncFailed']);
  }
  public pushFailed(): void {
    this.calls.push(['pushFailed']);
  }
  public protocolMismatch(): void {
    this.calls.push(['protocolMismatch']);
  }
  public pushedUpdates(count: number): void {
    this.calls.push(['pushedUpdates', count]);
  }
  public conflictsDetected(count: number): void {
    this.calls.push(['conflictsDetected', count]);
  }
  public remoteUpdatesReceived(count: number, entities: readonly string[]): void {
    this.calls.push(['remoteUpdatesReceived', count, entities]);
  }
  public remoteUpdatesFailed(entities: readonly string[]): void {
    this.calls.push(['remoteUpdatesFailed', entities]);
  }
}

export class FakeEvents implements ClientEventPort {
  public readonly emitted: Array<[string, ...unknown[]]> = [];
  public emit(event: string, ...args: unknown[]): void {
    this.emitted.push([event, ...args]);
  }
}

export const fakeLogger: ClientSyncLogger = {
  debug: () => {},
  warn: () => {},
  error: () => {},
};

/** A complete generic context over a fake database, with escape hatches for each port. */
export function makeContext<TExtras = unknown>(over: {
  database: FakeDatabase;
  transport: FakeTransport<TExtras>;
  scopeId?: string;
  notifier?: ClientNotifierPort;
  events?: ClientEventPort;
  logger?: ClientSyncLogger;
  conflictRecorder?: import('../ports/ConflictRecorderPort').ConflictRecorderPort;
  abortSignal?: AbortSignal;
  arranged?: import('../core/arranged').ArrangedMap;
}): ClientSyncContext<TExtras> {
  const controller = new AbortController();
  let recorder = over.conflictRecorder;
  return {
    scopeId: () => over.scopeId ?? 'story-1',
    database: () => over.database,
    databaseHandle: () => over.database,
    transport: () => over.transport,
    conflictService: () => {
      recorder ??= createConflictCoordinator({
        store: over.database,
        database: () => over.database,
        events: over.events ?? new FakeEvents(),
        logger: over.logger ?? fakeLogger,
        newId: () => nextFakeId('conflict'),
        arranged: over.arranged,
      });
      return recorder;
    },
    notifier: () => over.notifier ?? new FakeNotifier(),
    events: over.events ?? new FakeEvents(),
    abortSignal: () => over.abortSignal ?? controller.signal,
    logger: over.logger ?? fakeLogger,
  };
}
