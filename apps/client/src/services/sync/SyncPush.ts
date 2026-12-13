import { SyncPush as GenericSyncPush } from '@keres/charon/client';
import type { SyncContext } from './SyncContext';
import {
  foldKeresDuplicate,
  foldKeresRoutePaths,
  KERES_ARRANGED,
  toGenericClientContext,
  validateKeresOperation,
} from './clientSyncAdapters';
import type { OperationLogRow } from './syncDatabase';

/**
 * Compatibility shim: the push lives in `@keres/charon/client` (phase 4). This subclass binds
 * the Keres context, the shared-schema validation and the duplicate/route-path folds that
 * existing callers and tests construct it with.
 */
export class SyncPush extends GenericSyncPush {
  public constructor(context: SyncContext, options?: { maxRounds?: number }) {
    super(toGenericClientContext(context), {
      maxRounds: options?.maxRounds,
      arranged: KERES_ARRANGED,
      validateOperation: validateKeresOperation,
      foldDuplicate: (args) => foldKeresDuplicate(args.context)(args),
      foldRoutePaths: (args) => foldKeresRoutePaths(args.context)(args),
    });
  }

  /** Legacy name kept for callers/tests that reach the builder through the old spelling. */
  public tryBuildStoryUpdateFromLocalOp(op: OperationLogRow): unknown {
    return (
      this as unknown as {
        tryBuildSyncOperationFromLocalOp: (value: OperationLogRow) => unknown;
      }
    ).tryBuildSyncOperationFromLocalOp(op);
  }
}

export type { PushOutcomeReport } from '@keres/charon/client';
