/** Default ceilings. Hosts may lower them; the engine treats them as safety rails, not policy. */

/** Push batch ceiling. The HTTP cap still applies; this avoids a batch of tens of thousands of ops. */
export const MAX_SYNC_BATCH_SIZE = 200;

/** Ceiling of operations returned in a single pull. The client pulls again from the cursor. */
export const MAX_SYNC_PULL_BATCH = 500;

/** Version of the canonical wire. Keres v1 behind a codec reports its own protocol version. */
export const SYNC_PROTOCOL_VERSION = 1;
