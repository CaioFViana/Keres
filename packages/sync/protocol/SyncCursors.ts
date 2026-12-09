/** A cursor is the last operation version a pull actually applied. Opaque to the engine. */
export type SyncCursor = number;

export function isSyncCursor(value: unknown): value is SyncCursor {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function assertSyncCursor(value: unknown): asserts value is SyncCursor {
  if (!isSyncCursor(value)) {
    throw new TypeError(`Invalid sync cursor: ${String(value)}.`);
  }
}
