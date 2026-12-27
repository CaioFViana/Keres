import { afterAll } from 'vitest';
import { drainBackground } from '@/utils/backgroundWork';

/**
 * Audited routes record in the background (see `trackBackground` in `src/utils/backgroundWork.ts`).
 * Without a database those writes fail and log their failure after the file's tests are done, which
 * races the worker's teardown (`EnvironmentTeardownError: Closing rpc while "onUserConsoleLog" was
 * pending`). Drain them per file, so no tracked write - or its log line - outlives the environment.
 *
 * This lives apart from `test/setup.ts` on purpose: that file only defaults the environment, and is
 * also imported where no suite exists - by `test/helpers/globalSetup.ts` and by the charon fuzz
 * server under Bun - where registering a Vitest hook crashes the import.
 */
afterAll(async () => {
  await drainBackground(30_000);
}, 35_000);
