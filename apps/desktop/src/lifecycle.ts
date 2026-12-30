import { app } from 'electron';
import { logger } from './logger';
import { flushVaultWrites, pendingVaultWorkCount } from './vault';

/**
 * App shutdown: holding the first quit (and routing OS signals through it) until the vault
 * writes in flight have landed. The vault itself (see `vault.ts`) only tracks and flushes its
 * writes; deciding *when* the process may die lives here, next to where `main.ts` wires it.
 */
let quitFlushed = false;

/**
 * Holds the first quit until the vault writes in flight have landed, then quits again. The second pass goes
 * straight through. Exported so the test can drive it without Electron's event loop.
 */
export function handleBeforeQuit(event: { preventDefault: () => void }): void {
  if (quitFlushed || pendingVaultWorkCount() === 0) return;
  event.preventDefault();
  quitFlushed = true;
  void flushVaultWrites().finally(() => app.quit());
}

/** Test seam: lets a quit be held again after one went through. */
export function resetQuitFlushForTests(): void {
  quitFlushed = false;
}

let signalQuitInitiated = false;

/**
 * Graceful shutdown for OS signals (Ctrl+C in a terminal, SIGTERM from systemd/Docker).
 *
 * Registering any `process.on('SIGINT')` listener replaces Node's default "die with the
 * signal" behavior, so without this the process never reaches `before-quit` and the vault
 * flush in `handleBeforeQuit` is skipped. Routing the first signal through `app.quit()`
 * keeps that flush: `before-quit` fires, pending vault writes land (up to 3s), then the app
 * exits normally. A second signal while the first is still being handled forces an
 * immediate exit instead of hanging on a stuck disk write. Exported so tests can drive it.
 */
export function handleProcessSignal(signal: 'SIGINT' | 'SIGTERM'): void {
  if (signalQuitInitiated) {
    logger.info(`[desktop] received a second ${signal}, exiting immediately.`);
    app.exit(1);
    return;
  }
  signalQuitInitiated = true;
  logger.info(`[desktop] received ${signal}, quitting gracefully.`);
  app.quit();
}

/** Named listeners so tests can assert the wiring and remove them from the real process. */
export function handleSigint(): void {
  handleProcessSignal('SIGINT');
}

/** Named listeners so tests can assert the wiring and remove them from the real process. */
export function handleSigterm(): void {
  handleProcessSignal('SIGTERM');
}

type SignalTarget = {
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
};

/** Wires both signals to the graceful shutdown above. The target is injectable for tests. */
export function registerProcessSignalHandlers(target: SignalTarget = process): void {
  target.on('SIGINT', handleSigint);
  target.on('SIGTERM', handleSigterm);
}

/** Test seam: lets a signal quit be initiated again after one went through. */
export function resetSignalShutdownForTests(): void {
  signalQuitInitiated = false;
}
