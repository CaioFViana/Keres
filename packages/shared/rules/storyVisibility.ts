import {
  classifyStoryEntity,
  getStoryEntityVisibilityReferences,
} from '../entity-solvers/entities/entityVisibility';
import { OperationLogEntityType } from '../metadata/OperationLogEntityType';

/** The read-grant vocabulary, structurally the snapshot's (readonly arrays included). */
export type StoryReadGrants = Readonly<Record<string, 'all' | 'own' | 'none' | readonly string[]>>;

/**
 * Instance-level visibility, derived from a capability snapshot and the story's rows.
 *
 * Seeding is the grant itself (all / own / none / id allowlist). Then structure applies:
 * a `part` is visible only when its parent chain is, and a `link`/`value` only when every
 * row it points at is — a character-scene link between a visible character and a hidden
 * scene describes a scene the reader must not learn exists. `root` rows stand on their grant
 * alone (their foreign keys may name hidden parents; an id leaks existence, nothing more),
 * and `personal` rows stand on their owner — except a comment on a hidden target, whose
 * snapshot copies the target's name and text: only its author keeps seeing that one.
 *
 * Pure and host-free: the server computes the sets to filter its pull pages with, and tests
 * pin the derivation here.
 */

type Row = Record<string, unknown>;

function isOwnRow(row: Row, userId: string): boolean {
  return row.userId === userId || row.authorUserId === userId || row.ownerUserId === userId;
}

function seedIds(
  grant: StoryReadGrants[string] | undefined,
  rows: readonly Row[],
  userId: string,
): Set<string> {
  const seed = new Set<string>();
  for (const row of rows) {
    const id = row.id;
    if (typeof id !== 'string') continue;
    if (
      grant === undefined ||
      grant === 'all' ||
      (grant === 'own' && isOwnRow(row, userId)) ||
      (Array.isArray(grant) && grant.includes(id))
    ) {
      seed.add(id);
    }
  }
  return seed;
}

function referencesVisible(
  entityType: OperationLogEntityType,
  row: Row,
  visible: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  for (const reference of getStoryEntityVisibilityReferences(entityType)) {
    if (reference.kind === 'fixed') {
      const targetId = row[reference.field];
      if (targetId === null || targetId === undefined) continue;
      if (typeof targetId !== 'string') return false;
      if (!visible.get(reference.entityType)?.has(targetId)) return false;
    } else {
      const targetId = row[reference.idField];
      const targetType = row[reference.typeField];
      if (targetId === null || targetId === undefined) continue;
      if (typeof targetId !== 'string' || typeof targetType !== 'string') return false;
      if (!visible.get(targetType)?.has(targetId)) return false;
    }
  }
  return true;
}

export function resolveVisibleEntityIds(args: {
  capabilities: { read: StoryReadGrants };
  userId: string;
  rowsByType: Readonly<Record<string, readonly Row[]>>;
}): Map<string, Set<string>> {
  const visible = new Map<string, Set<string>>();
  for (const entityType of Object.keys(args.rowsByType) as OperationLogEntityType[]) {
    visible.set(
      entityType,
      seedIds(args.capabilities.read[entityType], args.rowsByType[entityType] ?? [], args.userId),
    );
  }

  // Parts, links and values applied to a fixpoint: a page belongs to a visible scene, a
  // check belongs to a visible group, a link belongs to both its endpoints — chains resolve
  // in at most (longest chain) passes, and each pass only removes.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [entityType, ids] of visible) {
      const kind = classifyStoryEntity(entityType as OperationLogEntityType).kind;
      if (kind === 'root') continue;
      const rows = args.rowsByType[entityType] ?? [];
      for (const row of rows) {
        const id = row.id;
        if (typeof id !== 'string' || !ids.has(id)) continue;
        const keep =
          kind === 'personal'
            ? entityType !== OperationLogEntityType.Comment ||
              isOwnRow(row, args.userId) ||
              referencesVisible(entityType as OperationLogEntityType, row, visible)
            : referencesVisible(entityType as OperationLogEntityType, row, visible);
        if (!keep) {
          ids.delete(id);
          changed = true;
        }
      }
    }
  }
  return visible;
}

/** Whether one row id survives in a resolved visible set. */
export function isEntityVisible(
  visible: ReadonlyMap<string, ReadonlySet<string>>,
  entityType: string,
  entityId: string,
): boolean {
  return visible.get(entityType)?.has(entityId) ?? false;
}
