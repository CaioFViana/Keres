import type { AppDrizzleClient } from '@/src/db';
import type { KeresAxiosInstance } from '@/src/services/api/apiClient';
import type { SyncConflictService } from '@/src/services/sync/SyncConflictService';
import type { SyncNotifier } from './SyncNotifier';
import type { SyncDatabase } from './syncDatabase';

/** Mutable sync state exposed through getters so modules always see the current configuration. */
export interface SyncContext {
  db: () => AppDrizzleClient;
  /** Dialect-free view of the same database; defaults to one built over `db`. */
  database?: () => SyncDatabase;
  storyId: () => string;
  client: () => KeresAxiosInstance;
  conflictService: () => SyncConflictService;
  notifier: () => SyncNotifier;
  /** Aborted when the scheduler stops the active cycle (context switch / stopAndWait). */
  abortSignal: () => AbortSignal;
}
