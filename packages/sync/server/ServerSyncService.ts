import type { SyncAppliedOperation, SyncConflict } from '../protocol/SyncResults.js';
import type { ScopeRole } from '../ports/PolicyPort.js';
import type { ScopeDirectoryPort } from '../ports/RuntimePorts.js';
import type { UnitOfWork } from '../ports/EntityStore.js';
import type { OperationLogService } from './OperationLogService.js';
import type { PullService } from './PullService.js';

/** The write side the facade needs; the generic `PushService` satisfies it structurally. */
export interface PushBatchPort {
  processAndRecordUpdates(
    userId: string,
    scopeId: string,
    updates: readonly unknown[],
  ): Promise<{
    lastOperationVersion: number;
    applied: SyncAppliedOperation[];
    conflicts: SyncConflict[];
  }>;
}

export interface ServerSyncServiceDeps<TExtras = unknown, TInput = unknown> {
  readonly push: PushBatchPort;
  readonly pull: PullService<TExtras, TInput>;
  readonly operationLog: OperationLogService;
  readonly scopes: ScopeDirectoryPort;
}

/**
 * The public server facade: one object a host wires with its policy, log port, handlers and
 * scope directory, behind which the protocol's three verbs live. Everything host-specific
 * (handlers, policies, adapters, scope metadata) arrives through the deps; what remains here
 * is only delegation and the preview listing, so any host gets identical protocol behaviour.
 */
export class ServerSyncService<TExtras = unknown, TInput = unknown> {
  constructor(private readonly deps: ServerSyncServiceDeps<TExtras, TInput>) {}

  /** Applies one client's batch; refusals come back as conflicts, never as a thrown batch. */
  processBatch(userId: string, scopeId: string, updates: readonly unknown[]) {
    return this.deps.push.processAndRecordUpdates(userId, scopeId, updates);
  }

  /** Reads one page of a scope's history for a user, with the host extras applied. */
  pullPage(args: {
    userId: string;
    scopeId: string;
    lastOperationVersion: number;
    input?: TInput;
  }) {
    return this.deps.pull.getUpdatesForScope(args);
  }

  /** Records one accepted operation outside a push (recovery writes, administrative repairs). */
  appendOperation(
    args: Parameters<OperationLogService['append']>[0],
    uow?: UnitOfWork,
  ): Promise<{ id: string; operationVersion: number }> {
    return this.deps.operationLog.append(args, uow);
  }

  /** The scopes one user may open, with the role and counter each preview needs. */
  async listScopesForUser(
    userId: string,
  ): Promise<Array<{ scopeId: string; lastOperationVersion: number; role: ScopeRole }>> {
    if (!this.deps.scopes.listForUser) {
      throw new Error('ScopeDirectoryPort.listForUser is not implemented by this host.');
    }
    const entries = await this.deps.scopes.listForUser(userId);
    return entries.map((entry) => ({
      scopeId: entry.scopeId,
      lastOperationVersion: entry.lastOperationVersion ?? 0,
      role: entry.role,
    }));
  }
}
