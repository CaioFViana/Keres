/**
 * Fields a client may never write through sync. Update payloads omit them; a host's apply path
 * discards them too. `version` in an envelope or in `changes` is only the OCC base - it is not
 * written to the column.
 */
export const SYNC_CLIENT_IMMUTABLE_FIELDS = [
  'id',
  'storyId',
  'userId',
  'authorUserId',
  'version',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'isDeleted',
  'lastOperationVersion',
] as const;

export const SYNC_CLIENT_IMMUTABLE_FIELD_SET: ReadonlySet<string> = new Set(
  SYNC_CLIENT_IMMUTABLE_FIELDS,
);

export function omitSyncImmutableFields<T extends Record<string, unknown>>(
  value: T,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, fieldValue] of Object.entries(value)) {
    if (SYNC_CLIENT_IMMUTABLE_FIELD_SET.has(key)) continue;
    out[key] = fieldValue;
  }
  return out;
}
