/**
 * Raises the Keres API and the reference age-verification service side by side, with throwaway values, so the whole
 * age-verification path can be tried on one machine without touching any `.env`:
 *
 *   bun run verification:local            start both, create a reviewer, stay up (Ctrl+C stops both)
 *   bun run verification:local --drive    start both, drive the whole flow over HTTP, print PASS/FAIL per step,
 *                                         stop both and exit non-zero on the first failed step
 *   bun scripts/age-verification-local.ts --mode=manual
 *                                         start only the API, in manual mode (no service, no reviewer);
 *                                         with --drive, checks the answers a manual server gives, then stops.
 *                                         `--mode=disabled` is accepted as an alias of `--mode=manual`.
 *                                         `--mode=required` is the default.
 *
 * What it sets up (see docs/compliance/age_verification.md, "Trying it locally"):
 *   - the verification service on 127.0.0.1:3102 (or the next free port), with DATA_DIR and KEY_DIR as two sibling
 *     temporary folders under the OS temp folder: the keys never sit beside the data they protect;
 *   - the Keres API on 127.0.0.1:3301 (or the next free port) in `AGE_VERIFICATION_MODE=required`, with a temporary
 *     SQLite file and an administrator `root` with a random password;
 *   - the secrets, random for this run and matched in pairs: what Keres signs with is what the service checks, and
 *     the events key is the one Keres checks (the two directions never share a key);
 *   - one reviewer for the service, created with the service's own CLI and a random password.
 * Nothing leaves the machine and no .env file is read or written. The API does read apps/api/.env when it boots (the
 * server always does), and a value that is already in the environment wins over it, so the payment connector keys
 * are emptied here and every age-verification key is set explicitly.
 *
 * Ports 3000 (the developer's own server), 3300 (the payments test stack) and 3101 (its payments service) are never used.
 *
 * The machinery lives in `lib/age-verification-local`: the harness (HTTP, processes, ports) and the
 * drive (the numbered steps). This file only parses the arguments and starts everything.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runManualSteps, runSteps } from './lib/age-verification-local/drive';
import {
  createProcessHost,
  createReviewer,
  pickPort,
  REVIEWER_NAME,
  REVIEWER_PASSWORD,
  ROOT_PASSWORD,
  ROOT_USERNAME,
  secret,
  type Urls,
} from './lib/age-verification-local/harness';
import { repoRoot } from './lib/packages';

const drive = process.argv.includes('--drive');
// `manual` runs the API alone, with no external service (see "Modes" in docs/compliance/age_verification.md). `disabled` is the legacy name.
const modeArgument = process.argv.find((argument) => argument.startsWith('--mode='));
const requestedMode = modeArgument ? modeArgument.slice('--mode='.length) : 'required';
const mode = requestedMode === 'disabled' ? 'manual' : requestedMode;
if (mode !== 'required' && mode !== 'manual') {
  console.error(`--mode must be required or manual, not ${requestedMode}.`);
  process.exit(1);
}
const manual = mode === 'manual';
// In the drive, the children's logs stay quiet; they are printed only when a step fails.
const verbose = !drive;

const workDir = mkdtempSync(join(tmpdir(), 'keres-age-local-'));
const host = createProcessHost({ repo: repoRoot, workDir, verbose });

process.on('SIGINT', () => void host.stopAll(0));
process.on('SIGTERM', () => void host.stopAll(0));

async function main(): Promise<void> {
  // The service takes a port only in `required` mode; the API takes the first free one from 3301 in both modes.
  const verifyPort = manual ? undefined : await pickPort('LOCAL_VERIFY_PORT', 3102, []);
  const apiPort = await pickPort(
    'LOCAL_API_PORT',
    3301,
    verifyPort === undefined ? [] : [verifyPort],
  );
  const urls: Urls = {
    verify: verifyPort === undefined ? '' : `http://127.0.0.1:${verifyPort}`,
    api: `http://127.0.0.1:${apiPort}`,
  };
  const keresSecret = secret();
  const eventsSecret = secret();
  const commitmentKey = secret();

  // What the service reads. The same block is used for its CLI, so the reviewer lands in the database it reads.
  // Only in `required` mode: a `manual` server has no service to start and no reviewer to create.
  let verifierEnv: Record<string, string> = {};
  if (!manual)
    verifierEnv = {
      HOST: '127.0.0.1',
      PORT: String(verifyPort),
      SERVICE_ID: 'keres-local',
      DISPLAY_NAME: 'Keres local verification',
      PUBLIC_URL: urls.verify,
      KERES_EVENTS_URL: `${urls.api}/api/age-verification/events`,
      AGE_VERIFICATION_SECRET: keresSecret,
      AGE_VERIFICATION_SECRET_PREVIOUS: '',
      AGE_VERIFICATION_EVENTS_SECRET: eventsSecret,
      COMMITMENT_KEY: commitmentKey,
      DATA_DIR: join(workDir, 'verification-data'),
      KEY_DIR: join(workDir, 'verification-keys'),
      ALLOW_INSECURE: 'false',
    };
  // The age-verification keys of the server. In `manual` mode they are empty, not absent: an empty value wins over
  // the developer's apps/api/.env, so a service configured there cannot switch on in this run.
  const ageVerificationEnv: Record<string, string> = manual
    ? {
        AGE_VERIFICATION_MODE: 'manual',
        AGE_VERIFICATION_URL: '',
        AGE_VERIFICATION_SECRET: '',
        AGE_VERIFICATION_SECRET_PREVIOUS: '',
        AGE_VERIFICATION_EVENTS_SECRET: '',
        AGE_VERIFICATION_EVENTS_SECRET_PREVIOUS: '',
        AGE_VERIFICATION_ALLOW_INSECURE: '',
        AGE_VERIFICATION_PENDING_DAYS: '',
        AGE_VERIFICATION_MAX_ATTEMPTS: '',
      }
    : {
        AGE_VERIFICATION_MODE: 'required',
        AGE_VERIFICATION_URL: urls.verify,
        AGE_VERIFICATION_SECRET: keresSecret,
        AGE_VERIFICATION_SECRET_PREVIOUS: '',
        AGE_VERIFICATION_EVENTS_SECRET: eventsSecret,
        AGE_VERIFICATION_EVENTS_SECRET_PREVIOUS: '',
        AGE_VERIFICATION_ALLOW_INSECURE: 'false',
        AGE_VERIFICATION_PENDING_DAYS: '',
        AGE_VERIFICATION_MAX_ATTEMPTS: '',
      };
  // What the server reads. Empty values win over the developer's apps/api/.env (the server only fills what is unset).
  const apiEnv: Record<string, string> = {
    // Without HOST the server listens on every interface, with a throwaway administrator password.
    HOST: '127.0.0.1',
    PORT: String(apiPort),
    DATABASE_DRIVER: 'sqlite',
    DATABASE_URL: `file:${join(workDir, 'keres.db').replace(/\\/g, '/')}`,
    MEDIA_STORAGE_DRIVER: 'local',
    MEDIA_STORAGE_PATH: join(workDir, 'media'),
    JWT_SECRET: secret(),
    JWT_SECRET_REFRESH: secret(),
    ROOT_ADMIN_USERNAME: ROOT_USERNAME,
    ROOT_ADMIN_PASSWORD: ROOT_PASSWORD,
    ...ageVerificationEnv,
    PAYMENT_CONNECTOR_URL: '',
    PAYMENT_CONNECTOR_SECRET: '',
    PAYMENT_EVENTS_SECRET: '',
    PAYMENT_PLAY_ENDPOINT_SECRET: '',
  };

  if (!manual) {
    const verifier = host.launch('verify', 'apps/verification', ['src/index.ts'], verifierEnv);
    await host.waitFor(`${urls.verify}/health`, 'The verification service', verifier);
  }
  const api = host.launch('api', 'apps/api', ['src/server.ts'], apiEnv);
  await host.waitFor(`${urls.api}/api/public/tiers`, 'The Keres API', api);
  if (!manual) await createReviewer(host, repoRoot, verifierEnv);

  if (drive) {
    if (manual) await runManualSteps(urls.api);
    else await runSteps(urls);
    console.log('All steps passed.');
    await host.stopAll(0);
  }

  if (manual) {
    console.log(`
Keres API (manual verification)
  Keres API             ${urls.api}      (register: POST ${urls.api}/api/auth/register)
  Hosted client         ${urls.api}/client/
  Admin panel           ${urls.api}/admin   (${ROOT_USERNAME} / ${ROOT_PASSWORD})
manual: accounts are active at once and not verified; an administrator marks them by hand
To register in the app: Manage Servers -> + -> Create Account, with the address ${urls.api}
Ctrl+C stops it and deletes the temporary folder.`);
  } else {
    console.log(`
Both are up.
  Verification service  ${urls.verify}      (reviewers: ${urls.verify}/review/login)
  Keres API             ${urls.api}      (register: POST ${urls.api}/api/auth/register)
  Hosted client         ${urls.api}/client/
  Reviewer              ${REVIEWER_NAME} / ${REVIEWER_PASSWORD}
  Admin panel           ${urls.api}/admin   (${ROOT_USERNAME} / ${ROOT_PASSWORD})
A registered account waits, pending: its upload link is verification.action.url in the register answer.
To register in the app: Manage Servers -> + -> Create Account, with the address ${urls.api}
Ctrl+C stops both and deletes the temporary folder.`);
  }
  await new Promise(() => undefined);
}

main().catch((error: unknown) => {
  void host.abort(error instanceof Error ? error.message : String(error));
});
