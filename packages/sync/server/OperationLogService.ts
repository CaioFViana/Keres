import type { SyncOperation } from '../protocol/SyncOperation.js';
import type { IdPort } from '../ports/RuntimePorts.js';
import type {
  ServerOperationLogPort,
  ServerOperationType,
} from '../ports/ServerOperationLogPort.js';
import type { UnitOfWork } from '../ports/EntityStore.js';

const OPERATION_TYPES: readonly ServerOperationType[] = ['create', 'update', 'delete'];

/** The one handler duty the log needs: what was written, sanitized for history. */
export interface LogPayloadHandler {
  sanitizePayloadForLog(update: SyncOperation, actingUserId: string): Record<string, unknown>;
}

export interface OperationLogServiceDeps {
  readonly handlers: ReadonlyMap<string, LogPayloadHandler>;
  readonly operationLog: ServerOperationLogPort;
  readonly ids: IdPort;
}

/**
 * Appends one accepted operation to a scope's server log. The payload is what the handler wrote,
 * never the client's raw JSON; assigning the scope-local version and writing the row is the
 * `ServerOperationLogPort`'s job, in the caller's transaction. A missing scope surfaces as the
 * port's `ScopeNotFoundError` for the host to word.
 */
export class OperationLogService {
  constructor(private readonly deps: OperationLogServiceDeps) {}

  async append(
    args: {
      scopeId: string;
      userId: string;
      update: SyncOperation;
      entityId: string;
      entityVersion?: number;
      /** Replaces the handler's sanitised payload (a restore records the whole restored row). */
      payload?: Record<string, unknown>;
    },
    uow?: UnitOfWork,
  ): Promise<{ id: string; operationVersion: number }> {
    const { scopeId, userId, update, entityId, entityVersion } = args;
    if (!entityId) {
      // A log row with an invented entity id would never match an echo or twin check downstream;
      // refuse instead of recording an operation nobody can correlate.
      throw new Error('OperationLogService: cannot append an operation log without an entity id.');
    }
    const handler = this.deps.handlers.get(update.entity);
    // The log row must carry enough to rebuild the operation on pull even when no handler is
    // registered for the entity: a delete needs only its id.
    // With a handler, the payload is what was written, never the client's raw JSON.
    let payload: Record<string, unknown> = {};
    if (args.payload) {
      payload = args.payload;
    } else if (handler) {
      payload = handler.sanitizePayloadForLog(update, userId);
    } else if (update.type === 'delete') {
      payload = { id: entityId };
    }

    const applied = await this.deps.operationLog.appendApplied(
      {
        id: this.deps.ids.next(),
        scopeId,
        userId,
        operationType: (OPERATION_TYPES as readonly string[]).includes(update.type)
          ? (update.type as ServerOperationType)
          : 'update',
        entityType: update.entity,
        entityId,
        payload,
        entityVersion: entityVersion ?? null,
        clientOperationId: update.clientOperationId || null,
        operationTime: update.operationTime,
      },
      uow,
    );
    return { id: applied.id, operationVersion: applied.operationVersion };
  }
}
