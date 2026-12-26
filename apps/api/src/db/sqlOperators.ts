import { ilike, like, sql, type SQL } from 'drizzle-orm';
import type { AnyColumn } from 'drizzle-orm';
import { usingSqlite } from './dialect';
import { stories, users } from './schema';

/**
 * Operators whose SQL changes from one engine to the other.
 *
 * The rest of this API's queries are written by drizzle and come out identical in both dialects; what
 * is left over is this.
 */

/**
 * Substring search, ignoring case.
 *
 * `ILIKE` is Postgres's. On SQLite `LIKE` already ignores case by itself, but only in ASCII - so the
 * comparison is made with both sides lowercased, which gives the same result for the unaccented Latin
 * alphabet.
 *
 * A known and accepted difference: on Postgres "José" matches "josé"; on SQLite it does not, because
 * neither its `LIKE` nor its `lower()` knows about accents. That affects the administrative search by
 * username and story title - it finds less, never wrongly.
 */
export function insensitiveLike(column: AnyColumn, pattern: string): SQL {
  if (usingSqlite) {
    return like(sql`lower(${column})`, pattern.toLowerCase());
  }
  return ilike(column, pattern);
}

/**
 * Serialises concurrent transactions touching the same pair of users.
 *
 * On Postgres it is a per-transaction advisory lock: two friendship requests in opposite directions
 * (A→B and B→A) contend for the same key and never read "does not exist" at the same time - the
 * uniqueness constraint alone only catches the exact duplicate (A→B twice).
 *
 * On SQLite there is no advisory lock, and none is needed: `withWriteTransaction` opens the
 * transaction in `immediate` mode, which takes the whole database's write lock right at the start.
 * It is a coarser serialisation - it applies to every writer, not only to this pair - and for a
 * single-process server that is acceptable.
 */
export async function lockUserPair(
  tx: object,
  firstUserId: string,
  secondUserId: string,
): Promise<void> {
  if (usingSqlite) {
    return;
  }
  const [lockKeyA, lockKeyB] = [firstUserId, secondUserId].sort();
  await executePostgresStatement(
    tx,
    sql`select pg_advisory_xact_lock(hashtext(${lockKeyA}), hashtext(${lockKeyB}))`,
  );
}

/**
 * Locks one story while legacy public-favourite operation history is materialised. SQLite already
 * serialises the surrounding write transaction and therefore needs no statement of its own.
 */
export async function lockStoryForUpdate(tx: object, storyId: string): Promise<void> {
  if (usingSqlite) return;
  await executePostgresStatement(
    tx,
    sql`select ${stories.id} from ${stories} where ${stories.id} = ${storyId} for update`,
  );
}

/**
 * Locks one account row while its plan ceilings are checked inside a transaction. Two pushes for
 * the same payer serialise here, so the count the second one reads already includes the first
 * one's row. SQLite already serialises the surrounding write transaction and needs no statement.
 */
export async function lockUserForUpdate(tx: object, userId: string): Promise<void> {
  if (usingSqlite) return;
  await executePostgresStatement(
    tx,
    sql`select ${users.id} from ${users} where ${users.id} = ${userId} for update`,
  );
}

/**
 * Runs the tier ceilings' grouped live-entity count: one `SELECT COUNT(*) AS c` fragment per
 * counted table (built by the owning sync handler), UNIONed and summed in a single statement
 * instead of a fan-out of per-type counts. `execute` stays here, inside the dialect adapter,
 * per the `CompatibleDb` contract; both drivers answer with a `{ rows }` result.
 */
export async function executeGroupedCount(tx: object, fragments: SQL[]): Promise<number> {
  if (fragments.length === 0) return 0;
  const statement = sql`SELECT COALESCE(SUM(c), 0) AS total FROM (${sql.join(fragments, sql` UNION ALL `)}) AS counts`;
  // Postgres answers `execute` with `{ rows }`; the libsql driver has no `execute` and answers
  // `all` with the bare row array. Both spellings live here, inside the dialect adapter.
  const rows = (
    usingSqlite
      ? await (tx as { all(statement: SQL): Promise<unknown> }).all(statement)
      : (
          (await (tx as { execute(statement: SQL): Promise<unknown> }).execute(statement)) as {
            rows?: unknown;
          }
        ).rows
  ) as Array<{ total: unknown }>;
  return Number(rows[0]?.total ?? 0);
}

/** Raw PostgreSQL execution is deliberately confined to this dialect adapter. */
async function executePostgresStatement(tx: object, query: SQL): Promise<void> {
  const executor = tx as { execute(statement: SQL): Promise<unknown> };
  await executor.execute(query);
}
