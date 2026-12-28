import type { CompactableOperation } from '../../core/compaction';
import type { Row, ScopeId } from '../../registry/EntityDefinition';
import {
  pageVisibilityHiddenTypes,
  pageVisibilityRules,
  ScopeNotFoundError,
  type AppliedLogEntry,
  type PageVisibility,
  type ServerLogEntry,
  type ServerLogRecord,
  type ServerOperationLogPort,
  type SquashRunInput,
} from '../../ports/ServerOperationLogPort';

/**
 * In-memory `ServerOperationLogPort`: the reference implementation a toy host (and the shared
 * conformance suite) runs against. State lives in plain maps; scopes must be registered before
 * anything is appended, mirroring the host scope row the Drizzle adapters guard on.
 */

interface InternalRecord extends ServerLogRecord {
  readonly userId: string;
}

interface ScopeState {
  counter: number;
  records: InternalRecord[];
}

const cloneRow = (row: Row): Row => JSON.parse(JSON.stringify(row)) as Row;

export interface MemoryServerOperationLogOptions {
  /** Scopes that exist from the start; more can be added with `registerScope`. */
  readonly scopes?: readonly ScopeId[];
}

export class MemoryServerOperationLog implements ServerOperationLogPort {
  private readonly scopes = new Map<ScopeId, ScopeState>();

  constructor(options: MemoryServerOperationLogOptions = {}) {
    for (const scopeId of options.scopes ?? []) this.registerScope(scopeId);
  }

  /** Declares a scope, like the host's scope row. Re-registering is a no-op. */
  registerScope(scopeId: ScopeId): void {
    if (!this.scopes.has(scopeId)) this.scopes.set(scopeId, { counter: 0, records: [] });
  }

  private state(scopeId: ScopeId): ScopeState | undefined {
    return this.scopes.get(scopeId);
  }

  private toEntry(record: InternalRecord): AppliedLogEntry {
    return {
      id: record.id,
      operationVersion: record.operationVersion,
      entityType: record.entityType,
      entityId: record.entityId,
      entityVersion: record.entityVersion,
    };
  }

  async appendApplied(entry: ServerLogEntry): Promise<AppliedLogEntry> {
    const state = this.state(entry.scopeId);
    if (!state) throw new ScopeNotFoundError(entry.scopeId);
    state.counter += 1;
    const record: InternalRecord = {
      id: entry.id,
      scopeId: entry.scopeId,
      userId: entry.userId,
      operationVersion: state.counter,
      operationType: entry.operationType,
      entityType: entry.entityType,
      entityId: entry.entityId,
      payload: cloneRow(entry.payload),
      entityVersion: entry.entityVersion ?? null,
      clientOperationId: entry.clientOperationId ?? null,
      createdAt: entry.operationTime ? new Date(entry.operationTime) : new Date(),
    };
    state.records.push(record);
    return this.toEntry(record);
  }

  async findIdempotent(
    scopeId: ScopeId,
    clientOperationId: string,
  ): Promise<AppliedLogEntry | undefined> {
    const record = this.state(scopeId)?.records.find(
      (candidate) => candidate.clientOperationId === clientOperationId,
    );
    return record ? this.toEntry(record) : undefined;
  }

  async readPage(input: {
    readonly scopeId: ScopeId;
    readonly afterVersion: number;
    readonly limit: number;
    readonly entityType?: string;
    readonly visibility?: PageVisibility;
  }): Promise<{ entries: ServerLogRecord[]; maxVersion: number }> {
    const state = this.state(input.scopeId);
    if (!state) return { entries: [], maxVersion: 0 };
    const rules = pageVisibilityRules(input.visibility);
    const hidden = new Set(pageVisibilityHiddenTypes(input.visibility));
    const visible = state.records.filter((record) => {
      if (record.operationVersion <= input.afterVersion) return false;
      if (input.entityType && record.entityType !== input.entityType) return false;
      if (hidden.has(record.entityType)) return false;
      if (
        rules.some(
          (rule) =>
            record.entityType === rule.entityType &&
            ((rule.onlyUserId !== undefined && record.userId !== rule.onlyUserId) ||
              (rule.includeIds !== undefined && !rule.includeIds.includes(record.entityId)) ||
              (rule.excludeIds !== undefined && rule.excludeIds.includes(record.entityId))),
        )
      ) {
        return false;
      }
      return true;
    });
    return {
      entries: visible.slice(0, input.limit).map((record) => ({ ...record })),
      maxVersion: state.counter,
    };
  }

  async maxVersion(scopeId: ScopeId): Promise<number> {
    return this.state(scopeId)?.counter ?? 0;
  }

  async listForEntity(
    scopeId: ScopeId,
    entityType: string,
    entityId: string,
  ): Promise<ServerLogRecord[]> {
    return (this.state(scopeId)?.records ?? [])
      .filter((record) => record.entityType === entityType && record.entityId === entityId)
      .map((record) => ({ ...record }));
  }

  async maxVersionForEntity(
    scopeId: ScopeId,
    entityType: string,
    entityId: string,
  ): Promise<number> {
    const records = await this.listForEntity(scopeId, entityType, entityId);
    return records.reduce((max, record) => Math.max(max, record.operationVersion), 0);
  }

  async findFirstOperation(
    scopeId: ScopeId,
    entityType: string,
    entityId: string,
    operationType: ServerLogRecord['operationType'],
  ): Promise<ServerLogRecord | undefined> {
    return (this.state(scopeId)?.records ?? []).find(
      (record) =>
        record.entityType === entityType &&
        record.entityId === entityId &&
        record.operationType === operationType,
    );
  }

  async listForCompaction(scopeId: ScopeId): Promise<CompactableOperation[]> {
    return (this.state(scopeId)?.records ?? []).map((record) => ({
      id: record.id,
      entityType: record.entityType,
      entityId: record.entityId,
      userId: record.userId,
      operationType: record.operationType,
      operationVersion: record.operationVersion,
      createdAt: record.createdAt,
    }));
  }

  async squash(input: {
    readonly scopeId: ScopeId;
    readonly runs: readonly SquashRunInput[];
  }): Promise<{ removed: number }> {
    const state = this.state(input.scopeId);
    if (!state) return { removed: 0 };
    let removed = 0;
    for (const run of input.runs) {
      const kept = state.records.find((record) => record.id === run.keepId);
      if (kept) {
        (kept as { payload: Row }).payload = cloneRow(run.mergedPayload);
      }
      const before = state.records.length;
      state.records = state.records.filter((record) => !run.deleteIds.includes(record.id));
      removed += before - state.records.length;
    }
    return { removed };
  }
}

export function createMemoryServerOperationLog(
  options: MemoryServerOperationLogOptions = {},
): MemoryServerOperationLog {
  return new MemoryServerOperationLog(options);
}
