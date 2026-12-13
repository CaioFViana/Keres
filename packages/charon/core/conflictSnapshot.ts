/** Parses stored JSON without ever throwing; `fallback` on absent or corrupt input. */
export function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Row bookkeeping, never carried as a local edit when accepting the server's state. */
export const SNAPSHOT_BOOKKEEPING = new Set([
  'id',
  'storyId',
  'version',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'isDeleted',
]);

/**
 * Combines a pending conflict's server snapshot with fresher server information. Pull-side
 * snapshots are deltas (one remote operation's values) and push-side ones are whole rows, so
 * merging - newer values over older - is right for every mix, and the result is never older
 * than either side. `null` means the entity is gone from the server, and replaces. An incoming
 * snapshot older than the held one is `stale` and must not be applied.
 */
export function foldServerSnapshot(
  existing: { serverValues: string | null; serverVersion: number | null },
  incomingValues: Record<string, unknown> | null | undefined,
  incomingVersion: number | null | undefined,
): { serverValues: string | null; serverVersion: number | null; stale: boolean } {
  if (incomingValues === undefined) {
    return {
      serverValues: existing.serverValues,
      serverVersion: existing.serverVersion,
      stale: false,
    };
  }
  if (
    typeof existing.serverVersion === 'number' &&
    typeof incomingVersion === 'number' &&
    incomingVersion < existing.serverVersion
  ) {
    return {
      serverValues: existing.serverValues,
      serverVersion: existing.serverVersion,
      stale: true,
    };
  }
  const serverVersion =
    typeof incomingVersion === 'number' ? incomingVersion : existing.serverVersion;
  if (incomingValues === null) return { serverValues: null, serverVersion, stale: false };
  const held = parseJson<Record<string, unknown> | null>(existing.serverValues, null);
  const merged: Record<string, unknown> = { ...(held ?? {}), ...incomingValues };
  return { serverValues: JSON.stringify(merged), serverVersion, stale: false };
}
