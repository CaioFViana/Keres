import type { Row, ScopeId } from '../../registry/EntityDefinition.js';
import { StaleVersionError, type EntityStore, type UnitOfWork } from '../../ports/EntityStore.js';

/**
 * In-memory `EntityStore`: one map per entity type. OCC semantics mirror the Drizzle adapters —
 * `update` is guarded by the expected version and forces `version = expected + 1`; a missing row
 * on update reports the would-be version (the adapters' existing contract). `findLiveTwin`
 * compares the configured natural-key fields inside the scope, like the host-side config.
 */
export interface MemoryEntityStoreOptions {
  /** Fields that identify a row naturally inside a scope (duplicate-fold twin lookup). */
  readonly naturalKey?: readonly string[];
  /** Column that carries the scope id on a row. Defaults to `storyId`. */
  readonly scopeColumn?: string;
}

const cloneRow = <T extends Row>(row: T): T => JSON.parse(JSON.stringify(row)) as T;

export class MemoryEntityStore<TRow extends Row = Row> implements EntityStore<TRow> {
  private readonly rows = new Map<string, TRow>();
  private readonly naturalKey: readonly string[];
  private readonly scopeColumn: string;

  constructor(options: MemoryEntityStoreOptions = {}) {
    this.naturalKey = options.naturalKey ?? [];
    this.scopeColumn = options.scopeColumn ?? 'storyId';
  }

  /** Test/toy-host seeding: inserts (or replaces) a row without the duplicate guard. */
  seed(row: TRow): TRow {
    this.rows.set(String(row.id), cloneRow(row));
    return row;
  }

  /** Every stored row, deleted included (toy-host inspection). */
  all(): TRow[] {
    return [...this.rows.values()].map((row) => cloneRow(row));
  }

  async get(id: string, _uow?: UnitOfWork): Promise<TRow | undefined> {
    const row = this.rows.get(id);
    return row ? cloneRow(row) : undefined;
  }

  async insert(row: TRow, _uow?: UnitOfWork): Promise<void> {
    const id = String(row.id);
    if (this.rows.has(id)) throw new Error(`Row '${id}' already exists.`);
    this.rows.set(id, cloneRow(row));
  }

  async update(
    id: string,
    expectedVersion: number,
    changes: Row,
    _uow?: UnitOfWork,
  ): Promise<{ version: number }> {
    const current = this.rows.get(id);
    if (!current) return { version: expectedVersion + 1 };
    if (Number(current.version) !== expectedVersion) {
      throw new StaleVersionError(id, expectedVersion, Number(current.version));
    }
    this.rows.set(id, { ...current, ...changes, version: expectedVersion + 1 } as TRow);
    return { version: expectedVersion + 1 };
  }

  async softDelete(
    id: string,
    expectedVersion: number | undefined,
    at: string,
    _uow?: UnitOfWork,
  ): Promise<void> {
    const current = this.rows.get(id);
    if (!current || current.isDeleted === true) return;
    if (expectedVersion !== undefined) {
      if (Number(current.version) !== expectedVersion) {
        throw new StaleVersionError(id, expectedVersion, Number(current.version));
      }
      this.rows.set(id, {
        ...current,
        isDeleted: true,
        deletedAt: at,
        version: expectedVersion + 1,
      } as TRow);
      return;
    }
    this.rows.set(id, { ...current, isDeleted: true, deletedAt: at } as TRow);
  }

  async findLiveTwin(scopeId: ScopeId, row: TRow, _uow?: UnitOfWork): Promise<TRow | undefined> {
    if (this.naturalKey.length === 0) return undefined;
    for (const candidate of this.rows.values()) {
      if (candidate.isDeleted === true) continue;
      if (String(candidate.id) === String(row.id)) continue;
      if (candidate[this.scopeColumn] !== scopeId) continue;
      const matches = this.naturalKey.every((field) => candidate[field] === row[field]);
      if (matches) return cloneRow(candidate);
    }
    return undefined;
  }

  async count(scopeIds: ScopeId[], _uow?: UnitOfWork): Promise<number> {
    if (scopeIds.length === 0) return 0;
    return [...this.rows.values()].filter(
      (row) => row.isDeleted !== true && scopeIds.includes(row[this.scopeColumn] as ScopeId),
    ).length;
  }

  async findDeleted(scopeId?: ScopeId, _uow?: UnitOfWork): Promise<TRow[]> {
    return [...this.rows.values()]
      .filter(
        (row) =>
          row.isDeleted === true && (scopeId === undefined || row[this.scopeColumn] === scopeId),
      )
      .map((row) => cloneRow(row));
  }
}

export function createMemoryEntityStore<TRow extends Row = Row>(
  options: MemoryEntityStoreOptions = {},
): MemoryEntityStore<TRow> {
  return new MemoryEntityStore<TRow>(options);
}
