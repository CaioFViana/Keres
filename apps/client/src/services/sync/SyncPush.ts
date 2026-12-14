import { SyncPush as GenericSyncPush, type LocalOperationRow } from '@keres/charon/client';
import type { OperationLogSelect } from '@/src/db/schema';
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
      scopeColumnName: 'storyId',
      validateOperation: validateKeresOperation,
      foldDuplicate: (args) => foldKeresDuplicate(args.context)(args),
      foldRoutePaths: (args) => foldKeresRoutePaths(args.context)(args),
    });
  }

  /**
   * Accepts the stored journal rows existing callers hold (their scope column is `storyId`);
   * the generic port names the same column `scopeId`, so rows are aliased on the way in.
   */
  public override async rebasePendingOperations(
    pendingLocalOps: readonly (OperationLogSelect | LocalOperationRow)[],
    newEntityVersion?: number,
  ): Promise<void> {
    return super.rebasePendingOperations(aliasScopeRows(pendingLocalOps), newEntityVersion);
  }

  /** Same aliasing as `rebasePendingOperations`, for the stored rows callers hold. */
  public override async applyPushResult(
    result: Parameters<GenericSyncPush['applyPushResult']>[0],
    pushedOperations: readonly (OperationLogSelect | LocalOperationRow)[],
    options?: { silent?: boolean },
  ): Promise<{ applied: number; conflicts: number }> {
    return super.applyPushResult(result, aliasScopeRows(pushedOperations), options);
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

/** Stored rows carry `storyId`; the port's rows carry `scopeId` for the same column. */
function aliasScopeRows(
  operations: readonly (OperationLogSelect | LocalOperationRow)[],
): LocalOperationRow[] {
  return operations.map((op) => ({
    ...op,
    scopeId: (op as { scopeId?: string }).scopeId ?? (op as OperationLogSelect).storyId,
  })) as LocalOperationRow[];
}
