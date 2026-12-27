import { deriveBaseVersion } from '../core/operationLog';
import type { LocalOperationRow } from '../ports/ClientDatabasePort';
import type { ClientSyncLogger } from './ClientSyncContext';
import type {
  SyncCreateOperation,
  SyncDeleteOperation,
  SyncOperation,
  SyncUpdateOperation,
} from '../protocol/SyncOperation';

/**
 * Building the wire envelope of one local operation, or explaining why it can never go to the
 * server. Split out of `Push.ts`: the push loop, the quarantine and the refusal settlement each
 * stay readable on their own.
 */
export type BuiltOperation =
  | { update: SyncOperation; reason: null }
  | { update: null; reason: string };

/**
 * Builds the envelope, or explains why the op can never go to the server. The reason feeds the
 * visible quarantine in the push loop; this never throws, so one corrupted row cannot abort the
 * push of every other pending op.
 *
 * The built envelope is checked against the same shared schema the server applies. A server that
 * validates the batch as a whole answers one malformed operation with a 422 for ALL of them - on
 * every retry - so an envelope it would refuse is quarantined here instead of sent.
 */
export function tryBuildSyncOperation(
  op: LocalOperationRow,
  options: {
    scopeColumnName?: string;
    validateOperation?: (operation: SyncOperation) => string | null;
  },
  logger: Pick<ClientSyncLogger, 'warn'>,
): BuiltOperation {
  const built = buildSyncOperation(op, options.scopeColumnName, logger);
  if (!built.update) return built;
  const reason = options.validateOperation?.(built.update) ?? null;
  if (!reason) return built;
  logger.warn(reason);
  return { update: null, reason };
}

export function buildSyncOperation(
  op: LocalOperationRow,
  scopeColumnName: string | undefined,
  logger: Pick<ClientSyncLogger, 'warn'>,
): BuiltOperation {
  let payloadData: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(op.payload);
    if (parsed && typeof parsed === 'object') payloadData = parsed as Record<string, unknown>;
  } catch {
    payloadData = null;
  }
  if (!payloadData) {
    const reason =
      `Local ${op.operationType} of ${op.entityType} ${op.entityId} has a corrupted payload ` +
      `that cannot be parsed, so it can never be pushed.`;
    logger.warn(reason);
    return { update: null, reason };
  }
  const baseVersion = deriveBaseVersion(payloadData);

  if (
    (op.operationType === 'update' || op.operationType === 'delete') &&
    typeof baseVersion !== 'number'
  ) {
    const reason =
      `Local ${op.operationType} of ${op.entityType} ${op.entityId} has no version in its ` +
      `payload, so the server would reject it as invalid.`;
    logger.warn(reason);
    return { update: null, reason };
  }
  if (op.operationType === 'create' && !op.entityId) {
    const reason = `Local create of ${op.entityType} has no entity id, so the server could never accept it.`;
    logger.warn(reason);
    return { update: null, reason };
  }

  const baseUpdate: Omit<SyncOperation, 'type'> = {
    entity: op.entityType,
    id: op.entityId,
    version: baseVersion,
    operationTime: op.createdAt.toISOString(),
    clientOperationId: op.id,
  };

  const filteredPayloadData: Record<string, unknown> = { ...payloadData };
  delete filteredPayloadData.createdAt;
  delete filteredPayloadData.updatedAt;
  delete filteredPayloadData.deletedAt;
  delete filteredPayloadData.scopeId;
  if (scopeColumnName && scopeColumnName !== 'scopeId') {
    delete filteredPayloadData[scopeColumnName];
  }

  switch (op.operationType) {
    case 'create':
      return {
        update: {
          ...baseUpdate,
          type: 'create',
          data: filteredPayloadData,
        } as SyncCreateOperation,
        reason: null,
      };
    case 'update':
      return {
        update: {
          ...baseUpdate,
          type: 'update',
          changes: {
            ...filteredPayloadData,
            version: baseVersion,
          },
        } as SyncUpdateOperation,
        reason: null,
      };
    case 'delete':
      return {
        update: {
          ...baseUpdate,
          type: 'delete',
        } as SyncDeleteOperation,
        reason: null,
      };
    default: {
      const reason = `Local operation ${op.id} has an unknown type '${op.operationType}' this client cannot push.`;
      logger.warn(reason);
      return { update: null, reason };
    }
  }
}
