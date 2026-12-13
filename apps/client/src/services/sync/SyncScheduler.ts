import {
  SyncScheduler as GenericSyncScheduler,
  type SchedulerLogger,
  type SyncSchedulerOptions,
} from '@keres/charon/client';
import { isAbortError, isOfflineError } from '@/src/services/api/apiClient';
import { logger } from '@/src/utils/logging/logger';

export {
  FAILED_RETRY_MAX_MS,
  LIVE_SYNC_INTERVAL_MS,
  OFFLINE_RETRY_MS,
  SYNC_INTERVAL_MS,
  failedRetryDelayMs,
} from '@keres/charon/client';
export type { SyncCycleOutcome } from '@keres/charon/client';

/**
 * Keres-facing scheduler: the generic scheduler from `@keres/charon/client` with the app's
 * readiness vocabulary (`storyId`), error classification (axios abort/offline) and logger
 * bound in. The scheduling mechanism itself lives in the package (phase 4).
 */
export interface ClientSyncSchedulerOptions
  extends Omit<SyncSchedulerOptions, 'readiness' | 'classifyError' | 'logger'> {
  readiness: () => { storyId: string | null; hasServer: boolean; hasDatabase: boolean };
}

export class SyncScheduler extends GenericSyncScheduler {
  public constructor(options: ClientSyncSchedulerOptions) {
    const schedulerLogger: SchedulerLogger = {
      debug: (...args: unknown[]) => logger.debug(...args),
      error: (...args: unknown[]) => logger.error(...args),
    };
    super({
      ...options,
      readiness: () => {
        const ready = options.readiness();
        return {
          scopeId: ready.storyId,
          hasServer: ready.hasServer,
          hasDatabase: ready.hasDatabase,
        };
      },
      classifyError: (error) =>
        isAbortError(error) ? 'aborted' : isOfflineError(error) ? 'offline' : 'failed',
      logger: schedulerLogger,
    });
  }
}
