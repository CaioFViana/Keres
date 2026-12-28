/**
 * Version of the synchronization protocol: the shape of what client and server exchange, and the
 * rules each end assumes the other applies. This is the engine's number to publish — a host binding
 * (Keres's own wire codec included) reports it instead of keeping a second copy.
 *
 * Deliberately **not** an app version: most releases change nothing about how data travels, so
 * gating on app versions would refuse compatible peers. Bump only when a release changes something
 * an older peer would get wrong; raise the minimum only when serving the older shape stops being
 * possible, as a decision rather than a side effect.
 *
 * History: v6 (Keres) added whole entity kinds and columns a v5 peer has no table for, so the
 * minimum rose with it. v7 adds per-scope capabilities: grants that restrict which entity types a
 * member may read or write, and the `permission_revoked` refusal a client settles by discarding
 * rather than resending. A v6 client keeps working against a v7 server through the legacy role
 * mapping (server-side enforcement, capability detail only for clients that ask), so the minimum
 * stays at 6.
 */
export const SYNC_PROTOCOL_VERSION = 7;

/** The oldest synchronization protocol a current build still understands. */
export const MIN_SUPPORTED_SYNC_PROTOCOL = 6;

/** What each end publishes about itself. */
export interface SyncProtocolRange {
  current: number;
  minSupported: number;
}

export const SYNC_PROTOCOL_RANGE: SyncProtocolRange = {
  current: SYNC_PROTOCOL_VERSION,
  minSupported: MIN_SUPPORTED_SYNC_PROTOCOL,
};

/**
 * Whether a peer speaking `peerVersion` can be served by a build supporting `range`. Fails closed
 * on anything that is not a whole number: a peer old enough not to announce a protocol is exactly
 * the case the version exists to guard against.
 */
export function isProtocolSupported(
  peerVersion: number | string | null | undefined,
  range: SyncProtocolRange = SYNC_PROTOCOL_RANGE,
): boolean {
  const version = typeof peerVersion === 'string' ? Number(peerVersion) : peerVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) return false;
  return version >= range.minSupported && version <= range.current;
}

/**
 * The mirror image, for a client deciding about a server it just probed. A server that publishes
 * no range predates the announcement and is refused for the same reason.
 */
export function canTalkToServer(
  serverRange: Partial<SyncProtocolRange> | null | undefined,
  clientVersion: number = SYNC_PROTOCOL_VERSION,
): boolean {
  if (!serverRange) return false;
  const { current, minSupported } = serverRange;
  if (!Number.isInteger(current) || !Number.isInteger(minSupported)) return false;
  return isProtocolSupported(clientVersion, {
    current: current as number,
    minSupported: minSupported as number,
  });
}
