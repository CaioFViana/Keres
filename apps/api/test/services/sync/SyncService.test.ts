import { ScopeAccessDeniedError, ScopeNotFoundError } from '@keres/charon/server';
import { describe, expect, it, vi } from 'vitest';
import { SyncService } from '@/services/sync/SyncService';

/**
 * The Keres facade over the generic server: argument plumbing into the ports, and the two
 * scope errors translated into the API's HTTP vocabulary. The ports are stubbed because the
 * behavior under test is this mapping, not the engine behind it.
 */

type Ports = {
  sync: {
    processBatch: ReturnType<typeof vi.fn>;
    pullPage: ReturnType<typeof vi.fn>;
    listScopesForUser: ReturnType<typeof vi.fn>;
  };
  operationLogService: { append: ReturnType<typeof vi.fn> };
};

function makeSubject() {
  const service = new SyncService();
  const ports: Ports = {
    sync: {
      processBatch: vi.fn(),
      pullPage: vi.fn(),
      listScopesForUser: vi.fn(),
    },
    operationLogService: { append: vi.fn() },
  };
  Object.assign(service as unknown as Ports, ports);
  return { service, ports };
}

describe('SyncService facade', () => {
  it('passes a push through to the engine unchanged', async () => {
    const { service, ports } = makeSubject();
    ports.sync.processBatch.mockResolvedValue({
      applied: [],
      conflicts: [],
      lastOperationVersion: 3,
    });

    await expect(
      service.processAndRecordUpdates('user-1', 'story-1', [{ type: 'create' }]),
    ).resolves.toMatchObject({ lastOperationVersion: 3 });
    expect(ports.sync.processBatch).toHaveBeenCalledWith('user-1', 'story-1', [{ type: 'create' }]);
  });

  it('translates a missing scope into a 404 and a denied scope into a 403', async () => {
    const { service, ports } = makeSubject();

    ports.sync.processBatch.mockRejectedValue(new ScopeNotFoundError('story-9'));
    await expect(service.processAndRecordUpdates('user-1', 'story-9', [])).rejects.toMatchObject({
      status: 404,
      message: 'Story not found.',
    });

    ports.sync.processBatch.mockRejectedValue(new ScopeAccessDeniedError('story-9', 'user-1'));
    await expect(service.processAndRecordUpdates('user-1', 'story-9', [])).rejects.toMatchObject({
      status: 403,
      message: 'Unauthorized: User does not have access to this story.',
    });
  });

  it('lets an unexpected push failure propagate untouched', async () => {
    const { service, ports } = makeSubject();
    ports.sync.processBatch.mockRejectedValue(new Error('boom'));

    await expect(service.processAndRecordUpdates('user-1', 'story-1', [])).rejects.toThrow('boom');
  });

  it('maps pull extras and defaults the favorite cursors', async () => {
    const { service, ports } = makeSubject();
    ports.sync.pullPage.mockResolvedValue({
      updates: [{ id: 'op-1' }],
      serverMaxOperationVersion: 5,
      role: 'reader',
      extras: { publicFavorites: ['story-2'], favoritesFingerprint: 'fp-1' },
    });

    await expect(
      service.getUpdatesForStory('user-1', 'story-1', 4, 2, 'fp-0' as never),
    ).resolves.toMatchObject({
      updates: [{ id: 'op-1' }],
      serverMaxOperationVersion: 5,
      publicFavorites: ['story-2'],
      favoritesFingerprint: 'fp-1',
    });
    expect(ports.sync.pullPage).toHaveBeenCalledWith({
      userId: 'user-1',
      scopeId: 'story-1',
      lastOperationVersion: 4,
      input: {
        lastPublicFavoriteVersion: 2,
        clientFavorites: 'fp-0',
        capabilitiesVersion: 0,
        lastCapabilityEpoch: undefined,
        hiddenTypes: undefined,
      },
    });

    ports.sync.pullPage.mockResolvedValue({
      updates: [],
      serverMaxOperationVersion: 0,
      role: 'reader',
      extras: undefined,
    });
    await expect(service.getUpdatesForStory('user-1', 'story-1', 0)).resolves.toMatchObject({
      publicFavorites: [],
      favoritesFingerprint: undefined,
    });
    expect(ports.sync.pullPage).toHaveBeenCalledWith({
      userId: 'user-1',
      scopeId: 'story-1',
      lastOperationVersion: 0,
      input: {
        lastPublicFavoriteVersion: 0,
        clientFavorites: undefined,
        capabilitiesVersion: 0,
        lastCapabilityEpoch: undefined,
        hiddenTypes: undefined,
      },
    });
  });

  it('translates pull scope errors into the read-permission vocabulary', async () => {
    const { service, ports } = makeSubject();

    ports.sync.pullPage.mockRejectedValue(new ScopeNotFoundError('story-9'));
    await expect(service.getUpdatesForStory('user-1', 'story-9', 0)).rejects.toMatchObject({
      status: 404,
      message: 'Story not found.',
    });

    ports.sync.pullPage.mockRejectedValue(new ScopeAccessDeniedError('story-9', 'user-1'));
    await expect(service.getUpdatesForStory('user-1', 'story-9', 0)).rejects.toMatchObject({
      status: 403,
      message: 'Unauthorized: User does not have read permission for this story.',
    });

    ports.sync.pullPage.mockRejectedValue(new Error('boom'));
    await expect(service.getUpdatesForStory('user-1', 'story-1', 0)).rejects.toThrow('boom');
  });

  it('appends through the operation log service with and without an explicit transaction', async () => {
    const { service, ports } = makeSubject();
    ports.operationLogService.append.mockResolvedValue({ id: 'op-1', operationVersion: 4 });
    const args = { update: { type: 'create' } } as never;
    const database = { tx: true };

    await expect(service.appendOperationLog(args, database as never)).resolves.toMatchObject({
      operationVersion: 4,
    });
    expect(ports.operationLogService.append).toHaveBeenCalledWith(args, database);

    await service.appendOperationLog(args);
    expect(ports.operationLogService.append).toHaveBeenLastCalledWith(args, expect.anything());
  });

  it('mints server log ids through the wired ULID generator on the generic append path', async () => {
    const service = new SyncService();
    // The generic engine's append is the recovery path: everything stays real (handler
    // sanitisation, ULID minting) except the store write at the database boundary.
    const genericLog = (
      service as unknown as {
        sync: {
          deps: {
            operationLog: {
              deps: {
                operationLog: {
                  appendApplied: (entry: { id: string }) => Promise<unknown>;
                };
              };
            };
          };
        };
      }
    ).sync.deps.operationLog;
    genericLog.deps.operationLog.appendApplied = vi.fn(
      async (entry: { id: string; entityType: string; entityId: string }) => ({
        id: entry.id,
        operationVersion: 11,
        entityType: entry.entityType,
        entityId: entry.entityId,
        entityVersion: null,
      }),
    ) as never;

    const appended = await (
      service as unknown as {
        sync: {
          appendOperation(args: unknown): Promise<{ id: string; operationVersion: number }>;
        };
      }
    ).sync.appendOperation({
      scopeId: 'story-1',
      userId: 'user-1',
      update: { entity: 'Character', id: 'char-1', type: 'delete', version: 2 },
      entityId: 'char-1',
    });

    expect(appended.operationVersion).toBe(11);
    expect(appended.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('maps the user scopes to story ids with their last operation versions', async () => {
    const { service, ports } = makeSubject();
    ports.sync.listScopesForUser.mockResolvedValue([
      { scopeId: 'story-1', lastOperationVersion: 7, role: 'owner' },
      { scopeId: 'story-2', lastOperationVersion: 0, role: 'reader' },
    ]);

    await expect(service.getStoriesWithLastOperationVersionForUser('user-1')).resolves.toEqual([
      { storyId: 'story-1', lastOperationVersion: 7, role: 'owner' },
      { storyId: 'story-2', lastOperationVersion: 0, role: 'reader' },
    ]);

    ports.sync.listScopesForUser.mockResolvedValue([]);
    await expect(service.getStoriesWithLastOperationVersionForUser('user-1')).resolves.toEqual([]);
  });
});
