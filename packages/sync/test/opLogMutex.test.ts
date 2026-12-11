import { describe, expect, it } from 'vitest';
import { withOpLogLock, withScopeLock } from '../client/OpLogMutex.js';

const flush = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

describe('withOpLogLock', () => {
  it('serializes sections for the same scope in call order', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const first = withOpLogLock('scope-a', async () => {
      await new Promise<void>((resolve) => (releaseFirst = resolve));
      order.push('first');
    });
    const second = withOpLogLock('scope-a', async () => {
      order.push('second');
    });
    await flush();
    expect(order).toEqual([]);
    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
  });

  it('does not block a different scope', async () => {
    let release!: () => void;
    const blocked = withOpLogLock('scope-a', async () => {
      await new Promise<void>((resolve) => (release = resolve));
    });
    await flush();
    await withOpLogLock('scope-b', async () => {});
    release();
    await blocked;
  });

  it('keeps the chain alive after a rejected section and rejects to its caller', async () => {
    await expect(
      withOpLogLock('scope-a', async () => {
        throw new Error('broken write');
      }),
    ).rejects.toThrow('broken write');
    await expect(withOpLogLock('scope-a', async () => 42)).resolves.toBe(42);
    await expect(withScopeLock('scope-a', async () => 'aliased')).resolves.toBe('aliased');
  });
});
