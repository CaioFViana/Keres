import { appContextFromGenericContext } from '@/src/services/sync/clientSyncAdapters';

/**
 * The app-shaped context rebuilt for the fold strategies: every accessor must land on the
 * generic cycle context it was derived from, and the ones the folds must not use say so.
 */
describe('appContextFromGenericContext', () => {
  it('delegates transport, database, abort signal and the narrowed conflict recorder', async () => {
    const database = { handle: true };
    const transport = { push: jest.fn(), pull: jest.fn() };
    const recordConflict = jest.fn();
    const refreshServerSnapshot = jest.fn();
    const abort = new AbortController();
    const context = {
      databaseHandle: () => database,
      database: () => ({}),
      scopeId: () => 'story-1',
      transport: () => transport,
      conflictService: () => ({ recordConflict, refreshServerSnapshot }),
      notifier: () => {
        throw new Error('unreachable');
      },
      abortSignal: () => abort.signal,
      events: {},
      logger: console,
    } as never;

    const app = appContextFromGenericContext(context);

    expect(app.db()).toBe(database);
    expect(app.storyId()).toBe('story-1');
    expect(app.transport!()).toBe(transport);
    expect(app.abortSignal()).toBe(abort.signal);

    const recorder = app.conflictService()!;
    await recorder.recordConflict({
      storyId: 'story-1',
      entityType: 'Tag',
      entityId: 't1',
    } as never);
    expect(recordConflict).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: 'story-1', entityType: 'Tag' }),
    );
    await recorder.refreshServerSnapshot({
      storyId: 'story-1',
      entityType: 'Tag',
      entityId: 't1',
      serverValues: {},
      serverVersion: 2,
    } as never);
    expect(refreshServerSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: 'story-1', serverVersion: 2 }),
    );

    expect(() => app.client()).toThrow('fold strategies do not use the HTTP client');
    expect(() => app.notifier()).toThrow(/notifier/i);
  });
});
