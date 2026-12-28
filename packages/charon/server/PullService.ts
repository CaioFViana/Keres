import { MAX_SYNC_PULL_BATCH } from '../protocol/limits';
import type { SyncOperation } from '../protocol/SyncOperation';
import type { PageVisibility } from '../ports/ServerOperationLogPort';
import type { PolicyPort, ScopeCapabilities, ScopeRole } from '../ports/PolicyPort';
import type { LoggerPort } from '../ports/RuntimePorts';
import type { ServerPullExtrasPort } from '../ports/ServerPullExtrasPort';
import {
  ScopeNotFoundError,
  type ServerLogRecord,
  type ServerOperationLogPort,
} from '../ports/ServerOperationLogPort';

/** A log row carrying an operation type this server does not know - legacy or future. */
export class UnknownSyncOperationTypeError extends Error {
  constructor(operationType: string, entityType: string) {
    super(`Unknown sync operation: ${operationType}/${entityType}`);
  }
}

/** The user holds no role in the scope. The host maps this to its own access error. */
export class ScopeAccessDeniedError extends Error {
  constructor(
    readonly scopeId: string,
    readonly userId: string,
  ) {
    super(`User '${userId}' has no access to scope '${scopeId}'.`);
  }
}

export interface PullServiceDeps<TExtras = unknown, TInput = unknown> {
  readonly policy: PolicyPort;
  readonly operationLog: ServerOperationLogPort;
  /** Host extras (visibility, extra cursors, snapshot); omitted for a plain operation pull. */
  readonly extras?: ServerPullExtrasPort<TExtras, TInput>;
  readonly logger?: LoggerPort;
  /** Page size for every cursor; defaults to the protocol pull batch. */
  readonly batchSize?: number;
}

/**
 * Read side of the sync protocol. It authorizes access through the `PolicyPort`, applies the
 * visibility and cursor rules (including any extra pages the host's extras plan), and converts
 * persisted operations into the shared wire format. It never mutates domain entities.
 */
/**
 * The page visibility implied by resolved capabilities: `'none'` hides the type outright,
 * `'own'` restricts it to the caller's rows, an id list restricts it to those rows. Merged
 * conjunctively with whatever plan the host's extras declare — capabilities only ever narrow.
 */
function visibilityFromCapabilities(
  userId: string,
  capabilities: ScopeCapabilities | undefined,
): PageVisibility | undefined {
  if (!capabilities?.read) return undefined;
  const hiddenEntityTypes: string[] = [];
  const restricted: NonNullable<PageVisibility['restricted']>[number][] = [];
  for (const [entityType, grant] of Object.entries(capabilities.read)) {
    if (grant === 'none') hiddenEntityTypes.push(entityType);
    else if (grant === 'own') restricted.push({ entityType, onlyUserId: userId });
    else if (Array.isArray(grant)) restricted.push({ entityType, includeIds: grant });
  }
  return hiddenEntityTypes.length === 0 && restricted.length === 0
    ? undefined
    : { hiddenEntityTypes, restricted };
}

function mergeVisibility(
  plan: PageVisibility | undefined,
  implied: PageVisibility | undefined,
): PageVisibility | undefined {
  if (!plan) return implied;
  if (!implied) return plan;
  return {
    ...plan,
    hiddenEntityTypes: [
      ...new Set([...(plan.hiddenEntityTypes ?? []), ...(implied.hiddenEntityTypes ?? [])]),
    ],
    restricted: [...(plan.restricted ?? []), ...(implied.restricted ?? [])],
  };
}

export class PullService<TExtras = unknown, TInput = unknown> {
  private readonly batchSize: number;

  constructor(private readonly deps: PullServiceDeps<TExtras, TInput>) {
    this.batchSize = deps.batchSize ?? MAX_SYNC_PULL_BATCH;
  }

  async getUpdatesForScope(args: {
    userId: string;
    scopeId: string;
    lastOperationVersion: number;
    input?: TInput;
  }): Promise<{
    updates: SyncOperation[];
    serverMaxOperationVersion: number;
    role: ScopeRole;
    capabilities: ScopeCapabilities | undefined;
    extras: TExtras | undefined;
  }> {
    const { userId, scopeId, lastOperationVersion } = args;
    const scope = await this.deps.policy.resolveScope(scopeId);
    if (!scope) throw new ScopeNotFoundError(scopeId);

    const role = await this.deps.policy.readRole(userId, scopeId);
    if (!role) throw new ScopeAccessDeniedError(scopeId, userId);

    const capabilities =
      (await this.deps.policy.resolveCapabilities?.(userId, scopeId)) ?? undefined;

    const context = { scopeId, userId, role, capabilities, input: args.input };
    const plan = await this.deps.extras?.prepare?.(context);
    const visibility = mergeVisibility(
      plan?.visibility,
      visibilityFromCapabilities(userId, capabilities),
    );

    // Visibility belongs in the query, not in a post-filter. With LIMIT-before-filter, a run of
    // invisible rows fills the whole page, the client receives an empty list, stops paging, and
    // never advances past them - a silent permanent stall. Filtering in the port's query makes
    // every page carry visible progress, or be honestly empty only at the end of history.
    const mainPage = await this.deps.operationLog.readPage({
      scopeId,
      afterVersion: lastOperationVersion,
      limit: this.batchSize,
      visibility,
    });

    const pages = [mainPage.entries];
    for (const extra of plan?.extraPages ?? []) {
      const page = await this.deps.operationLog.readPage({
        scopeId,
        afterVersion: extra.afterVersion,
        limit: this.batchSize,
        entityType: extra.entityType,
        // Capability narrowing applies to extra pages too: a host cursor over a type the
        // caller's role hides must not become a side channel around the main filter.
        visibility,
      });
      pages.push(page.entries);
    }

    // The same row can arrive through two cursors, so the merge dedupes by id and restores
    // version order: the client applies updates in sequence and must never see one twice.
    // The merge joins several full cursors, so without the cap it can exceed the batch size -
    // and the client advances a SINGLE max-cursor per page, which is only valid when the page
    // is prefix-closed. Rows above the main page top would otherwise drag the cursor past
    // undelivered main rows, skipping them forever. Keeping the lowest batch restores the
    // invariant: versions are unique per scope, so cut rows sort strictly above the page max
    // and the next page picks them up.
    const operations = Array.from(
      new Map(pages.flat().map((operation) => [operation.id, operation])).values(),
    )
      .sort((left, right) => left.operationVersion - right.operationVersion)
      .slice(0, this.batchSize);

    // A single legacy/future row must not poison the whole page: an unknown operation type is
    // skipped with a warning and the rest of the page still goes out. Conversion failures for
    // *known* types still throw - a corrupt row of a kind this server understands is a bug worth
    // failing loudly on, not silent data loss.
    const updates: SyncOperation[] = [];
    for (const operation of operations) {
      try {
        updates.push(this.toSyncOperation(operation));
      } catch (error) {
        if (!(error instanceof UnknownSyncOperationTypeError)) throw error;
        this.deps.logger?.warn('SyncPullService: skipping unknown sync operation type', {
          scopeId,
          operationId: operation.id,
          operationVersion: operation.operationVersion,
          operationType: operation.operationType,
          entityType: operation.entityType,
        });
      }
    }

    const extras = await this.deps.extras?.apply?.({ ...context, state: plan?.state });
    return {
      updates,
      serverMaxOperationVersion: mainPage.maxVersion,
      role,
      capabilities,
      extras,
    };
  }

  private toSyncOperation(operation: ServerLogRecord): SyncOperation {
    const payload = operation.payload as Record<string, unknown>;
    const operationTime = operation.createdAt.toISOString();
    // entityVersion was added after operationVersion. Retain the old fallback for historical rows.
    const entityVersion = operation.entityVersion ?? operation.operationVersion;
    const metadata = {
      id: operation.entityId,
      version: entityVersion,
      operationVersion: operation.operationVersion,
      operationTime,
      originatingUser: operation.userId,
      operationId: operation.id,
      // The pushing device's own id for the operation: a device whose push answer was lost
      // recognises it here as its own, already applied, instead of as someone else's edit.
      ...(operation.clientOperationId ? { clientOperationId: operation.clientOperationId } : {}),
    };

    if (operation.operationType === 'create') {
      const data: Record<string, unknown> = {
        ...payload,
        createdAt: operationTime,
        updatedAt: operationTime,
        version: entityVersion,
        isDeleted: false,
        deletedAt: null,
      };
      delete data.scopeId;
      return { type: 'create', entity: operation.entityType, data, ...metadata };
    }
    if (operation.operationType === 'update') {
      const changes: Record<string, unknown> & { version: number } = {
        ...payload,
        updatedAt: operationTime,
        version: entityVersion,
      };
      delete changes.scopeId;
      return { type: 'update', entity: operation.entityType, changes, ...metadata };
    }
    if (operation.operationType === 'delete') {
      // Deletions recorded since they carry the tombstone relay it (see `wholeRowPayload`);
      // older ones hold only the id and go out exactly as before.
      const tombstone: Record<string, unknown> = { ...payload };
      delete tombstone.id;
      delete tombstone.scopeId;
      return {
        type: 'delete',
        entity: operation.entityType,
        ...metadata,
        ...(Object.keys(tombstone).length > 0 ? { data: tombstone } : {}),
      };
    }
    throw new UnknownSyncOperationTypeError(operation.operationType, operation.entityType);
  }
}
