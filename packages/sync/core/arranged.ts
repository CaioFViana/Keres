import { OPERATION_BOOKKEEPING } from './operationLog';

/**
 * Arranged rows: entities whose position on a device is derived from a rank, so the stored
 * position field is bookkeeping, never content. The host supplies the map (entity name to its
 * derived-position field and container fields); the algorithms here are generic.
 */
export interface ArrangedEntity {
  readonly positionField: string;
  readonly containerFields: readonly string[];
}

export type ArrangedMap = Readonly<Record<string, ArrangedEntity>>;

export const EMPTY_ARRANGED: ArrangedMap = {};

/**
 * The values without the entity's derived position: it follows the row's rank on each device,
 * so no snapshot or merge ever writes it and no conflict ever asks about it.
 */
export function withoutDerivedPosition(
  entityType: string,
  values: Record<string, unknown>,
  arranged: ArrangedMap = EMPTY_ARRANGED,
): Record<string, unknown> {
  const entity = arranged[entityType];
  if (!entity || !(entity.positionField in values)) return values;
  const { [entity.positionField]: _position, ...rest } = values;
  return rest;
}

/**
 * Whether values only place a row - its rank, or the container it sits in - and change nothing
 * of its content. A deletion loses nothing to such an edit, so the two never need a decision.
 */
export function onlyPlaces(
  entityType: string,
  values: Record<string, unknown>,
  arranged: ArrangedMap = EMPTY_ARRANGED,
): boolean {
  const entity = arranged[entityType];
  return Object.keys(values).every(
    (field) =>
      OPERATION_BOOKKEEPING.has(field) ||
      (!!entity && (field === 'rank' || entity.containerFields.includes(field))),
  );
}

/** Values that move a row and do nothing else: a place is there, and no content. */
export function onlyMoves(
  entityType: string,
  values: Record<string, unknown>,
  arranged: ArrangedMap = EMPTY_ARRANGED,
): boolean {
  const entity = arranged[entityType];
  return (
    !!entity &&
    onlyPlaces(entityType, values, arranged) &&
    Object.keys(values).some(
      (field) => field === 'rank' || entity.containerFields.includes(field),
    )
  );
}

/**
 * A remote operation on an arranged row, in rank terms: its position is derived by the local
 * rank logic, so an update never writes one.
 */
export function withRankProtocol<T extends { entity: string; type: string; changes?: Record<string, unknown> }>(
  update: T,
  arranged: ArrangedMap = EMPTY_ARRANGED,
): T {
  const entity = arranged[update.entity];
  if (!entity || update.type !== 'update') return update;
  const changes = { ...(update.changes ?? {}) };
  delete changes[entity.positionField];
  return { ...update, changes } as T;
}
