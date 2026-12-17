import { failedRetryDelayMs } from '../core/backoff';
import type { TimerPort } from '../ports/RuntimePorts';

export { failedRetryDelayMs, FAILED_RETRY_MAX_MS } from '../core/backoff';

/** Normal cadence while the server is responding. */
export const SYNC_INTERVAL_MS = 30_000;
/**
 * Cadence while the realtime channel is proven alive (it ticks a heartbeat, so silence would have
 * been noticed): the timer is then only the net under a nudge that was lost, not the way changes
 * arrive. The moment the channel is lost the cadence goes back to `SYNC_INTERVAL_MS`.
 */
export const LIVE_SYNC_INTERVAL_MS = 300_000;
/** Fast cadence used while the server is unreachable. */
export const OFFLINE_RETRY_MS = 5_000;
/**
 * Upper bound for `stopAndWait` / `reset` so a hung cycle cannot block a context switch
 * indefinitely. Hosts with a shorter request timeout can pass a smaller bound per call.
 */
export const STOP_AND_WAIT_TIMEOUT_MS = 45_000;

/**
 * Outcome of one sync cycle, reported by the engine:
 * - 'ok': a useful cycle completed (even with conflicts or skipped items);
 * - 'offline': the server was unreachable;
 * - 'failed': an unexpected error or non-offline failure.
 */
export type SyncCycleOutcome = 'ok' | 'offline' | 'failed';

/** How a thrown cycle error is classified: aborted cycles stay quiet, offline keeps the fast retry. */
export type SyncErrorKind = 'aborted' | 'offline' | 'failed';

/** What must exist before a cycle may run. `scopeId` names the host's scope. */
export interface SchedulerReadiness {
  scopeId: string | null;
  hasServer: boolean;
  hasDatabase: boolean;
}

/** The two log lines the scheduler emits; a host adapts its own logger to this shape. */
export interface SchedulerLogger {
  debug(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface SyncSchedulerOptions {
  readiness: () => SchedulerReadiness;
  /** Receives the cycle AbortSignal; aborted when `stop` / `stopAndWait` runs. */
  performSync: (signal: AbortSignal) => Promise<SyncCycleOutcome>;
  /** True while the realtime channel of the active server is alive; the healthy cadence relaxes then. */
  isRealtimeLive?: () => boolean;
  /** How a thrown error is classified. Default: an `AbortError` name is aborted, anything else failed. */
  classifyError?: (error: unknown) => SyncErrorKind;
  /** Diagnostics sink. Default: silent. */
  logger?: SchedulerLogger;
  /**
   * Timer adapter. Default: the platform's global timers, looked up at call time - announced once
   * through the logger at construction, because a host that replaces the globals (or a test that
   * fakes them) is then scheduling through machinery the engine does not control. Inject a port
   * for deterministic scheduling.
   */
  timers?: TimerPort;
  /** Clock adapter for due-time arithmetic. Default: `Date.now`. */
  now?: () => number;
  /** Delay after the n-th consecutive failed cycle. Default: `failedRetryDelayMs`. */
  retryDelayMs?: (consecutiveFailures: number) => number;
}

/** Alias matching the file name in the package layout. */
export type SchedulerOptions = SyncSchedulerOptions;

const silentLogger: SchedulerLogger = { debug: () => {}, error: () => {} };

const defaultTimers: TimerPort = {
  // Looked up at call time, not captured: a host (or a test) that replaces the globals
  // after this module loads must still be honored.
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const defaultClassifyError = (error: unknown): SyncErrorKind =>
  error instanceof Error && error.name === 'AbortError' ? 'aborted' : 'failed';

/** Owns cycle scheduling and guarantees that timer and on-demand cycles never overlap. */
export class SyncScheduler {
  private timer: unknown = null;
  private timerDueAt = 0;
  /** Schedules the next timer-driven cycle of the current run; null while stopped. */
  private arm: ((delayMs: number) => void) | null = null;
  private running = false;
  private inFlight = false;
  private queued = false;
  private idleResolvers = new Set<() => void>();
  private generation = 0;
  private suspended = false;
  private intervalTimeMs = SYNC_INTERVAL_MS;
  private consecutiveFailures = 0;
  private cycleAbort: AbortController | null = null;

  public constructor(private readonly options: SyncSchedulerOptions) {
    if (!options.timers) {
      this.logger.debug(
        'SyncScheduler: no timers injected; using the platform global timers. ' +
          'Inject a TimerPort for deterministic scheduling.',
      );
    }
  }

  private get logger(): SchedulerLogger {
    return this.options.logger ?? silentLogger;
  }

  private get timers(): TimerPort {
    return this.options.timers ?? defaultTimers;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  public get isRunning(): boolean {
    return this.running;
  }

  public start(intervalTimeMs?: number): void {
    if (this.running) {
      this.logger.debug('Sync engine already running.');
      return;
    }

    const readiness = this.options.readiness();
    if (!readiness.scopeId) {
      this.logger.debug('Cannot start sync: scopeId is not set. Activate a scope first.');
      return;
    }
    if (!readiness.hasServer) {
      this.logger.debug(
        'Cannot start sync: server URL is not set. Activate a scope with a server.',
      );
      return;
    }
    if (!readiness.hasDatabase) {
      this.logger.debug('Cannot start sync: database is not bound.');
      return;
    }

    this.intervalTimeMs = intervalTimeMs || this.intervalTimeMs;
    this.consecutiveFailures = 0;
    this.suspended = false;
    this.running = true;
    this.generation += 1;
    const generation = this.generation;

    const runCycle = async () => {
      let outcome: SyncCycleOutcome = 'ok';
      try {
        outcome = await this.runExclusive();
      } catch (error) {
        const kind = (this.options.classifyError ?? defaultClassifyError)(error);
        if (kind === 'aborted') {
          this.logger.debug('SyncEngineService: sync cycle aborted.');
        } else if (kind === 'offline') {
          this.logger.debug('SyncEngineService: sync cycle skipped, server unreachable.');
          outcome = 'offline';
        } else {
          this.logger.error('SyncEngineService: Unexpected error during sync cycle.', error);
          outcome = 'failed';
        }
      }

      if (!this.running || this.generation !== generation) return;
      this.arm?.(this.delayForOutcome(outcome));
    };

    this.arm = (delayMs) => {
      if (this.timer !== null) this.timers.clearTimeout(this.timer);
      this.timerDueAt = this.now() + delayMs;
      this.timer = this.timers.setTimeout(() => void runCycle(), delayMs);
    };

    void runCycle();
  }

  /**
   * The realtime channel came or went. A lost channel must not leave the next cycle waiting out the
   * relaxed cadence: a timer due later than the normal interval is pulled in to it. A channel that came
   * back needs nothing here - it asks for a sync of its own on opening, and the cadence relaxes after it.
   */
  public realtimeLinkChanged(): void {
    if (!this.running || !this.arm || this.timer === null) return;
    if (this.options.isRealtimeLive?.()) return;
    const dueIn = this.timerDueAt - this.now();
    if (dueIn > this.intervalTimeMs) this.arm(this.intervalTimeMs);
  }

  public request(): void {
    if (this.suspended) return;
    const readiness = this.options.readiness();
    if (!readiness.scopeId || !readiness.hasDatabase || !readiness.hasServer) return;
    void this.runExclusive().catch((error) => {
      this.logger.debug('SyncEngineService: on-demand sync failed.', error);
    });
  }

  /**
   * Runs a cycle now for a caller that waits on it (a save the person just made by hand). It joins the cycle in
   * flight when there is one: the follow-up it queues starts after the current cycle, so it carries the change
   * the caller made. Resolves when the cycle covering the call has finished, or after `timeoutMs`.
   */
  public async runAndWait(timeoutMs: number = STOP_AND_WAIT_TIMEOUT_MS): Promise<void> {
    const readiness = this.options.readiness();
    if (this.suspended || !readiness.scopeId || !readiness.hasDatabase || !readiness.hasServer) {
      return;
    }
    if (!this.inFlight) {
      await this.runExclusive();
      return;
    }
    this.queued = true;
    await this.waitForIdle(timeoutMs);
  }

  public stop(): void {
    this.suspended = true;
    this.running = false;
    this.generation += 1;
    this.queued = false;
    this.arm = null;
    this.cycleAbort?.abort();
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
      this.logger.debug('Sync engine stopped.');
    }
  }

  /**
   * Stops accepting work and resolves after the active cycle finishes, or after
   * `timeoutMs` so a hung request cannot block context switches forever.
   *
   * Returns `'timed_out'` when the cycle is still running: the caller must keep that
   * cycle bound to its original scope so a later context change cannot mix work.
   * Generation bumping already prevents it from scheduling further work.
   */
  public async stopAndWait(
    timeoutMs: number = STOP_AND_WAIT_TIMEOUT_MS,
  ): Promise<'idle' | 'timed_out'> {
    this.stop();
    return this.waitForIdle(timeoutMs);
  }

  /** Allows explicit requests again after the owning context has been configured. */
  public resume(): void {
    this.suspended = false;
  }

  /** Drops the failure streak; a new scope context must not inherit the old backoff. */
  public resetBackoff(): void {
    this.consecutiveFailures = 0;
  }

  public async reset(): Promise<void> {
    await this.stopAndWait();
  }

  /**
   * Next delay for a timer-driven cycle. 'ok' restores the healthy cadence and clears the
   * failure streak; 'failed' escalates the backoff; 'offline' keeps the fast retry without
   * touching the streak (unreachability is not a server failure).
   */
  private delayForOutcome(outcome: SyncCycleOutcome): number {
    if (outcome === 'offline') return OFFLINE_RETRY_MS;
    if (outcome === 'failed') {
      this.consecutiveFailures += 1;
      return (
        this.options.retryDelayMs?.(this.consecutiveFailures) ??
        failedRetryDelayMs(this.consecutiveFailures)
      );
    }
    this.consecutiveFailures = 0;
    return this.options.isRealtimeLive?.()
      ? Math.max(this.intervalTimeMs, LIVE_SYNC_INTERVAL_MS)
      : this.intervalTimeMs;
  }

  /**
   * Runs one cycle (plus a coalesced follow-up when requested mid-flight) and reports the
   * outcome of the last cycle executed. 'ok' when nothing ran (suspended/stopped/aborted):
   * no work means no failure signal, so the chain stays on the healthy cadence.
   */
  private async runExclusive(): Promise<SyncCycleOutcome> {
    if (this.inFlight) {
      // A stopped/suspended scheduler must not coalesce follow-up work onto the abandoned cycle.
      if (!this.suspended) this.queued = true;
      return 'ok';
    }
    this.inFlight = true;
    const generation = this.generation;
    const abort = new AbortController();
    this.cycleAbort = abort;
    try {
      let outcome: SyncCycleOutcome = 'ok';
      do {
        this.queued = false;
        if (abort.signal.aborted || this.suspended || this.generation !== generation) {
          break;
        }
        outcome = await this.options.performSync(abort.signal);
      } while (this.queued && this.generation === generation && !this.suspended);
      return outcome;
    } finally {
      if (this.cycleAbort === abort) this.cycleAbort = null;
      this.inFlight = false;
      for (const resolve of this.idleResolvers) resolve();
      this.idleResolvers.clear();
    }
  }

  private async waitForIdle(timeoutMs: number): Promise<'idle' | 'timed_out'> {
    if (!this.inFlight) return 'idle';
    return new Promise<'idle' | 'timed_out'>((resolve) => {
      let settled = false;
      const finish = (result: 'idle' | 'timed_out') => {
        if (settled) return;
        settled = true;
        this.timers.clearTimeout(timer);
        this.idleResolvers.delete(onIdle);
        resolve(result);
      };
      const onIdle = () => finish('idle');
      const timer = this.timers.setTimeout(() => finish('timed_out'), timeoutMs);
      this.idleResolvers.add(onIdle);
    });
  }
}

/** Preferred short name for the scheduler class. */
export { SyncScheduler as Scheduler };
