import { ARRANGED } from '@keres/shared';
import { withoutDerivedPosition as stripDerivedPositionValue } from '@keres/charon/client';
import type { WireValues } from '@/src/types/wireValues';

/**
 * Compatibility shim: the pure snapshot helpers live in `@keres/charon` core (phase 4). This
 * file keeps the app's import path and binds the Keres arranged map for the one helper
 * whose signature predates the generic form.
 */
export { foldServerSnapshot, parseJson, SNAPSHOT_BOOKKEEPING } from '@keres/charon/client';

/**
 * The values without the entity's derived position (`index`/`order` of an arranged row): it
 * follows the row's rank on each device, so no snapshot or merge ever writes it and no conflict
 * ever asks about it.
 */
export function withoutDerivedPosition(entityType: string, values: WireValues): WireValues {
  return stripDerivedPositionValue(entityType, values, ARRANGED);
}
