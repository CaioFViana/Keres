import type { CheckpointPort, UnitOfWork } from '@keres/charon';
import { eq } from 'drizzle-orm';
import type { Column, Table } from 'drizzle-orm';
import type { CheckpointConfig } from './config';
import type { SyncDatabaseLike } from './dialect';

export function createCheckpoints(
  db: SyncDatabaseLike,
  config: CheckpointConfig<Table, Column>,
): CheckpointPort<Record<string, unknown>> {
  const fieldNames = Object.keys(config.fields);
  return {
    async read(scopeId) {
      const rows = (await db
        .select()
        .from(config.table)
        .where(eq(config.key, scopeId))
        .limit(1)) as unknown as Array<Record<string, unknown>>;
      const row = rows[0];
      if (!row) return null;
      return Object.fromEntries(fieldNames.map((name) => [name, row[name]]));
    },

    async write(scopeId, cursor, uow?: UnitOfWork) {
      const runner = (uow as unknown as SyncDatabaseLike | undefined) ?? db;
      const changes = Object.fromEntries(
        fieldNames.filter((name) => name in cursor).map((name) => [name, cursor[name]]),
      );
      await runner
        .update(config.table)
        .set(changes as never)
        .where(eq(config.key, scopeId));
    },
  };
}
