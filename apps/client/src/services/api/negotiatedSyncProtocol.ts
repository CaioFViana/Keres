/**
 * The sync protocol version negotiated with the active server, when a `/kerescheck` probe fixed
 * one below this build's own.
 *
 * Compatibility is range overlap: this build speaks [MIN_SUPPORTED..SYNC_PROTOCOL_VERSION], a
 * 1.11.x server speaks 6 only, and the negotiated version is the highest both serve (6). The
 * apiClient announces it in the protocol header instead of this build's current version, which
 * the older server would refuse outright — its gate accepts anything inside its own range.
 *
 * Set by the two probes that already fetch the server's range: login
 * (keresServerAuth) and every sync cycle (SyncInitializer), so switching servers re-negotiates.
 * Null until the first probe answers: requests then announce this build's current version,
 * which is the pre-negotiation behaviour every current server accepts.
 */
let negotiatedSyncProtocol: number | null = null;

export function setNegotiatedSyncProtocol(version: number | null): void {
  negotiatedSyncProtocol = version;
}

export function getNegotiatedSyncProtocol(): number | null {
  return negotiatedSyncProtocol;
}
