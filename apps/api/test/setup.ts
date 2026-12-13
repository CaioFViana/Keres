// Minimal configuration for importing the application without depending on the operator's .env file.
//
// The `??=` matters: setting the variable BEFORE any module loads keeps `src/db`'s and
// `src/config/env`'s `dotenv.config()` from overwriting it (dotenv never replaces an existing key).
// That is what guarantees a suite never touches the development database.
//
// The default points at `docker-compose.test.yml`'s disposable Postgres, so `bun run test:integration`
// works locally with nothing to configure. With `DATABASE_DRIVER=sqlite` the suite runs over a
// temporary file and needs no database up at all - see `test:integration:sqlite`.
if (process.env.DATABASE_DRIVER === 'sqlite') {
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  // `??=` is not enough here, unlike everywhere else in this file: the SQLite suite runs in the same
  // CI job as the Postgres one, which exports a `postgres://` URL for the whole job. Defaulting would
  // leave that URL in place and libsql refuses it outright (URL_SCHEME_NOT_SUPPORTED). An inherited
  // URL this client cannot open is replaced; a deliberate `file:`/`libsql:` one is respected.
  const libsqlUrl = /^(file|libsql|wss?|https?):/.test(process.env.DATABASE_URL ?? '');
  if (!libsqlUrl) {
    process.env.DATABASE_URL = `file:${join(tmpdir(), 'keres-test.db')}`;
  }
} else {
  // The port is the same as `docker-compose.test.yml`'s, and comes from the same place:
  // `KERES_TEST_DB_PORT`. The 45432 default exists because the 55389-55488 range is reserved by Windows
  // on machines with Hyper-V/WSL, and Docker cannot publish on it.
  const port = process.env.KERES_TEST_DB_PORT ?? '45432';
  process.env.DATABASE_URL ??= `postgres://keres_test:keres_test@localhost:${port}/keres_test`;
}
process.env.JWT_SECRET ??= 'test-jwt-secret-that-is-at-least-thirty-two-characters';
process.env.JWT_SECRET_REFRESH ??= 'test-refresh-secret-that-is-at-least-thirty-two-characters';
process.env.NODE_ENV = 'test';

// Media written to disk goes to a disposable folder, never to the operator's `./media-storage`
// (`env.ts`'s default, relative to the directory the process started from).
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll } from 'vitest';
import { drainBackground } from '@/utils/backgroundWork';
process.env.MEDIA_STORAGE_PATH ??= path.join(os.tmpdir(), 'keres-media-test');

// Audited routes record in the background (see `trackBackground` in `src/utils/backgroundWork.ts`).
// Without a database those writes fail and log their failure after the file's tests are done, which
// races the worker's teardown (`EnvironmentTeardownError: Closing rpc while "onUserConsoleLog" was
// pending`). Drain them per file, so no tracked write - or its log line - outlives the environment.
afterAll(async () => {
  await drainBackground(30_000);
}, 35_000);

// The keys shared with a payment connector (see docs/compliance/payment_connectors.md). The tests that play the connector sign
// with these; one per direction, as the server requires.
process.env.PAYMENT_EVENTS_SECRET ??= 'test-events-secret-test-events-secret-000';
process.env.PAYMENT_CONNECTOR_SECRET ??= 'test-connector-secret-test-connector-0001';

// The keys shared with the age-verification service (see docs/compliance/age_verification.md). Same rule: one per direction.
process.env.AGE_VERIFICATION_EVENTS_SECRET ??= 'test-age-events-secret-test-age-events-0000';
process.env.AGE_VERIFICATION_SECRET ??= 'test-age-secret-test-age-secret-000000000001';

// What the developer's own .env says about payments must not change what a test proves: the suites that need a
// connector install a fake one, and a redirect to plain http is refused unless a test asks otherwise.
process.env.PAYMENT_ALLOW_INSECURE_REDIRECTS = 'false';
delete process.env.PAYMENT_CONNECTOR_URL;
delete process.env.PAYMENT_PLAY_ENDPOINT_SECRET;

// Age verification stays off in the suites (MODE unset = disabled): a suite that needs the service installs a fake one,
// and `required` would otherwise make boot demand an address that no test has.
delete process.env.AGE_VERIFICATION_MODE;
delete process.env.AGE_VERIFICATION_URL;
