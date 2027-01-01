/**
 * The sync protocol version negotiated with each server, when a `/kerescheck` probe fixed one
 * below this build's own.
 *
 * Compatibility is range overlap: this build speaks [MIN_SUPPORTED..SYNC_PROTOCOL_VERSION], a
 * 1.11.x server speaks 6 only, and the negotiated version is the highest both serve (6). The
 * apiClient announces it in the protocol header instead of this build's current version, which
 * the older server would refuse outright — its gate accepts anything inside its own range.
 *
 * Keyed by server origin, not a single global: a device linked to several servers negotiates a
 * different version with each, and the last probe used to overwrite the others' — a story on the
 * 6-only server then announced 7 (another server's negotiated version) and was refused with a
 * protocol mismatch even though 6 was on the table.
 *
 * Set by the probes that already fetch the server's range: login (keresServerAuth) and every
 * sync cycle (SyncInitializer). The apiClient also self-heals: on a 426 it probes `/kerescheck`,
 * stores the overlap for that origin and retries the request once, so opening a story before any
 * probe has run (a cold start) no longer surfaces as "server too old" when the ranges overlap.
 */
const negotiatedByServer = new Map<string, number>();

/** The map key for a server address: its origin, so `https://x/`, `https://x` and `https://x/api` are one server. */
export function syncProtocolServerKey(serverUrl: string | null | undefined): string | null {
  if (!serverUrl) return null;
  try {
    return new URL(serverUrl).origin;
  } catch {
    return serverUrl.replace(/\/+$/, '').replace(/\/api$/, '');
  }
}

export function setNegotiatedSyncProtocol(
  serverUrl: string | null | undefined,
  version: number | null,
): void {
  const key = syncProtocolServerKey(serverUrl);
  if (!key) return;
  if (version === null) {
    negotiatedByServer.delete(key);
  } else {
    negotiatedByServer.set(key, version);
  }
}

export function getNegotiatedSyncProtocol(serverUrl?: string | null): number | null {
  const key = syncProtocolServerKey(serverUrl);
  return key ? (negotiatedByServer.get(key) ?? null) : null;
}
