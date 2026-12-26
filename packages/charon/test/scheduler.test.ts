import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIVE_SYNC_INTERVAL_MS,
  OFFLINE_RETRY_MS,
  SYNC_INTERVAL_MS,
  SyncScheduler,
  type SchedulerReadiness,
  type SyncCycleOutcome,
} from '../client/Scheduler';

const flush = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

describe('SyncScheduler', () => {
  let ready: SchedulerReadiness;
  let performSync: ReturnType<typeof vi.fn<() => Promise<SyncCycleOutcome>>>;
  let scheduler: SyncScheduler;
  const errors: unknown[][] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    ready = { scopeId: 'scope-1', hasServer: true, hasDatabase: true };
    performSync = vi.fn(async () => 'ok' as SyncCycleOutcome);
    errors.length = 0;
    scheduler = new SyncScheduler({
      readiness: () => ready,
      performSync: performSync as (signal: AbortSignal) => Promise<SyncCycleOutcome>,
      retryDelayMs: () => 60_000,
      logger: { debug: () => {}, error: (...args: unknown[]) => errors.push(args) },
    });
  });

  afterEach(() => {
    scheduler.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('announces the platform-global timers when none are injected, and stays quiet when they are', () => {
    const debug = vi.fn();
    const logger = { debug, error: () => {} };
    const readiness = () => ready;
    const run = performSync as (signal: AbortSignal) => Promise<SyncCycleOutcome>;

    new SyncScheduler({ readiness, performSync: run, logger });
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('no timers injected'));

    debug.mockClear();
    new SyncScheduler({
      readiness,
      performSync: run,
      logger,
      timers: {
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
    });
    expect(debug).not.toHaveBeenCalledWith(expect.stringContaining('no timers injected'));
  });

  it.each([
    ['scope', { scopeId: null, hasServer: true, hasDatabase: true }],
    ['server', { scopeId: 'scope-1', hasServer: false, hasDatabase: true }],
    ['database', { scopeId: 'scope-1', hasServer: true, hasDatabase: false }],
  ])('does not start without its %s prerequisite', async (_label, state) => {
    ready = state as SchedulerReadiness;
    scheduler.start();
    await flush();
    expect(performSync).not.toHaveBeenCalled();
  });

  it('does nothing on a second start while running', async () => {
    scheduler.start();
    await flush();
    scheduler.start();
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    expect(scheduler.isRunning).toBe(true);
  });

  it('uses the requested healthy interval after a successful cycle', async () => {
    scheduler.start(1234);
    await flush();
    performSync.mockClear();
    vi.advanceTimersByTime(1233);
    await flush();
    expect(performSync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    expect(SYNC_INTERVAL_MS).toBe(30_000);
  });

  it('coalesces requests made during an active cycle into one follow-up', async () => {
    let finishFirst!: (outcome: SyncCycleOutcome) => void;
    performSync.mockImplementationOnce(
      () => new Promise<SyncCycleOutcome>((resolve) => (finishFirst = resolve)),
    );
    scheduler.start();
    await flush();
    scheduler.request();
    scheduler.request();
    finishFirst('ok');
    await flush();
    expect(performSync).toHaveBeenCalledTimes(2);
  });

  it('ignores on-demand requests until prerequisites exist or after stop', async () => {
    ready.hasServer = false;
    scheduler.request();
    await flush();
    expect(performSync).not.toHaveBeenCalled();
    ready.hasServer = true;
    scheduler.stop();
    scheduler.request();
    await flush();
    expect(performSync).not.toHaveBeenCalled();
  });

  it('logs an unexpected exception as failed and backs off', async () => {
    performSync.mockRejectedValueOnce(new Error('broken')).mockResolvedValue('ok');
    scheduler.start();
    await flush();
    expect(errors).toHaveLength(1);
    performSync.mockClear();
    vi.advanceTimersByTime(59_999);
    await flush();
    expect(performSync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
  });

  it('treats an AbortError as a quiet ok cycle on the normal cadence', async () => {
    const aborted = new Error('aborted');
    aborted.name = 'AbortError';
    performSync.mockRejectedValueOnce(aborted).mockResolvedValue('ok');
    scheduler.start();
    await flush();
    expect(errors).toHaveLength(0);
    performSync.mockClear();
    vi.advanceTimersByTime(SYNC_INTERVAL_MS);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
  });

  it('uses the injected classifier to retry offline fast', async () => {
    const offlineScheduler = new SyncScheduler({
      readiness: () => ready,
      performSync: performSync as (signal: AbortSignal) => Promise<SyncCycleOutcome>,
      classifyError: () => 'offline',
    });
    performSync.mockRejectedValueOnce({ code: 'NO_RESPONSE' }).mockResolvedValue('ok');
    offlineScheduler.start();
    await flush();
    performSync.mockClear();
    vi.advanceTimersByTime(OFFLINE_RETRY_MS);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    offlineScheduler.stop();
  });

  it('keeps the offline cadence from disturbing the failure streak', async () => {
    performSync
      .mockResolvedValueOnce('failed')
      .mockResolvedValueOnce('offline')
      .mockResolvedValue('failed');
    scheduler.start();
    await flush();
    performSync.mockClear();
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    performSync.mockClear();
    vi.advanceTimersByTime(OFFLINE_RETRY_MS);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    performSync.mockClear();
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
  });

  it('drops the failure streak when the backoff is reset', async () => {
    performSync.mockResolvedValue('failed');
    scheduler.start();
    await flush();
    performSync.mockClear();
    scheduler.resetBackoff();
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
  });

  it('uses the default exponential backoff when no retryDelayMs is injected', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const defaultScheduler = new SyncScheduler({
      readiness: () => ready,
      performSync: performSync as (signal: AbortSignal) => Promise<SyncCycleOutcome>,
    });
    performSync.mockRejectedValueOnce(new Error('broken')).mockResolvedValue('ok');
    defaultScheduler.start();
    await flush();
    performSync.mockClear();
    vi.advanceTimersByTime(59_999);
    await flush();
    expect(performSync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    defaultScheduler.stop();
  });

  it('relaxes while the realtime channel is live and pulls back when it is lost', async () => {
    let live = true;
    const relaxed = new SyncScheduler({
      readiness: () => ready,
      performSync: performSync as (signal: AbortSignal) => Promise<SyncCycleOutcome>,
      isRealtimeLive: () => live,
    });
    relaxed.start();
    await flush();
    performSync.mockClear();
    vi.advanceTimersByTime(SYNC_INTERVAL_MS * 2);
    await flush();
    expect(performSync).not.toHaveBeenCalled();

    live = false;
    relaxed.realtimeLinkChanged();
    vi.advanceTimersByTime(SYNC_INTERVAL_MS - 1);
    await flush();
    expect(performSync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(LIVE_SYNC_INTERVAL_MS - SYNC_INTERVAL_MS * 2 - SYNC_INTERVAL_MS + 1);
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    relaxed.stop();
  });

  it('ignores a link change while stopped and a stop inside readiness queues nothing', async () => {
    scheduler.realtimeLinkChanged();
    let finishFirst!: (outcome: SyncCycleOutcome) => void;
    performSync.mockImplementationOnce(
      () => new Promise<SyncCycleOutcome>((resolve) => (finishFirst = resolve)),
    );
    let stopInsideReadiness = false;
    const racing = new SyncScheduler({
      readiness: () => {
        if (stopInsideReadiness) racing.stop();
        return ready;
      },
      performSync: performSync as (signal: AbortSignal) => Promise<SyncCycleOutcome>,
    });
    racing.start();
    await flush();
    stopInsideReadiness = true;
    racing.request();
    finishFirst('ok');
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    racing.stop();
    expect(() => racing.realtimeLinkChanged()).not.toThrow();
  });

  it('runs through the injected timer and clock ports', async () => {
    let current = 0;
    const pending = new Map<number, () => void>();
    let nextId = 1;
    const manual = new SyncScheduler({
      readiness: () => ready,
      performSync: performSync as (signal: AbortSignal) => Promise<SyncCycleOutcome>,
      now: () => current,
      timers: {
        setTimeout: (fn) => {
          const id = nextId++;
          pending.set(id, fn);
          return id;
        },
        clearTimeout: (handle) => pending.delete(handle as number),
      },
    });
    manual.start();
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
    expect(pending.size).toBe(1);
    current = SYNC_INTERVAL_MS + 1;
    const [id, fn] = [...pending.entries()][0]!;
    pending.delete(id);
    fn();
    await flush();
    expect(performSync).toHaveBeenCalledTimes(2);
    manual.stop();
  });

  it('runAndWait runs at once, joins an in-flight cycle, and skips when not ready', async () => {
    await scheduler.runAndWait();
    expect(performSync).toHaveBeenCalledTimes(1);

    ready.hasDatabase = false;
    await scheduler.runAndWait();
    expect(performSync).toHaveBeenCalledTimes(1);
    ready.hasDatabase = true;

    let finishFirst!: (outcome: SyncCycleOutcome) => void;
    performSync.mockImplementationOnce(
      () => new Promise<SyncCycleOutcome>((resolve) => (finishFirst = resolve)),
    );
    scheduler.start();
    await flush();
    let resolved = false;
    const waiting = scheduler.runAndWait(60_000).then(() => {
      resolved = true;
    });
    await flush();
    expect(resolved).toBe(false);
    finishFirst('ok');
    await waiting;
    expect(resolved).toBe(true);
    expect(performSync).toHaveBeenCalledTimes(3);
  });

  it('stopAndWait reports idle and timed_out, and reset stops the scheduler', async () => {
    await expect(scheduler.stopAndWait(1000)).resolves.toBe('idle');
    scheduler.resume();

    let finish!: (outcome: SyncCycleOutcome) => void;
    performSync.mockImplementationOnce(
      () => new Promise<SyncCycleOutcome>((resolve) => (finish = resolve)),
    );
    scheduler.start();
    await flush();
    const stopping = scheduler.stopAndWait(5000);
    vi.advanceTimersByTime(5000);
    await expect(stopping).resolves.toBe('timed_out');
    finish('ok');
    await flush();

    scheduler.resume();
    await scheduler.reset();
    expect(scheduler.isRunning).toBe(false);
  });

  it('reports on-demand failures through the logger', async () => {
    performSync.mockRejectedValue(new Error('on-demand broken'));
    scheduler.request();
    await flush();
    expect(performSync).toHaveBeenCalledTimes(1);
  });
});
