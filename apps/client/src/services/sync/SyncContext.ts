import type { TransportPort } from '@keres/charon/client';
import type { AppDrizzleClient } from '@/src/db';
import type { KeresAxiosInstance } from '@/src/services/api/apiClient';
import type { SyncConflictService } from '@/src/services/sync/SyncConflictService';
import type { KeresPullExtras } from './keresWireCodec';
import type { SyncNotifier } from './SyncNotifier';
import type { SyncDatabase } from './syncDatabase';

/** Mutable sync state exposed through getters so modules always see the current configuration. */
export interface SyncContext {
  db: () => AppDrizzleClient;
  /** Dialect-free view of the same database; defaults to one built over `db`. */
  database?: () => SyncDatabase;
  storyId: () => string;
  client: () => KeresAxiosInstance;
  /**
   * The generic transport push/pull go through. Optional for callers that build a context by
   * hand (tests): push/pull then build the Keres Axios transport over `client` themselves.
   */
  transport?: () => TransportPort<KeresPullExtras>;
  conflictService: () => SyncConflictService;
  notifier: () => SyncNotifier;
  /** Aborted when the scheduler stops the active cycle (context switch / stopAndWait). */
  abortSignal: () => AbortSignal;
}
