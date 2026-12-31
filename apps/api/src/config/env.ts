import * as dotenv from 'dotenv';
import { z } from 'zod';
import { AGE_VERIFICATION_MODES } from '@keres/shared/age-verification/AgeVerificationConnector';
import { ACCESS_RECORD_DEFAULT_RETENTION_DAYS } from '@keres/shared/metadata/AccessRecords';
import { envFilePath } from './resourceRoot';

// Independent of the directory `bun run` was called from - and of a compiled binary's virtual
// filesystem, where `import.meta.url` does not point at the real disk: the resource root decides
// where `.env` lives (beside the executable when packaged, `apps/api/.env` in the checkout). No
// file anywhere means nothing to load (the launcher injects its config into `process.env` itself).
const envPath = envFilePath();
if (envPath) dotenv.config({ path: envPath });

// Docker Compose expands unset variables as an empty string. For the optional S3 fields, empty has
// to mean "not configured", not an invalid endpoint/secret in local mode.
const optionalEnvironmentString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

/** A key shared with the payment connector or the age-verification service must be at least this long: a key, not a word. */
const MIN_SECRET_LENGTH = 32;

/** A key shared with the payment connector: long enough to be a key and not a word. */
const connectorSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .min(MIN_SECRET_LENGTH, `must have at least ${MIN_SECRET_LENGTH} characters`)
    .optional(),
);

/** A key shared with the age-verification service: the same rule as the payment connector's keys. */
const verifierSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .min(MIN_SECRET_LENGTH, `must have at least ${MIN_SECRET_LENGTH} characters`)
    .optional(),
);

/** Compose expands an unset variable to an empty string: for the age-verification keys that means "not set". */
const unsetWhenEmpty = (value: unknown) => (value === '' ? undefined : value);

const isLoopbackHost = (hostname: string) =>
  hostname === 'localhost' ||
  hostname === '127.0.0.1' ||
  hostname === '[::1]' ||
  hostname === '::1';

const envSchema = z.object({
  /**
   * Which database engine to use. `postgres` needs a server; `sqlite` keeps everything in a local
   * file (home-hosted Keres Server, no Docker).
   */
  DATABASE_DRIVER: z.enum(['postgres', 'sqlite']).optional().default('postgres'),
  /**
   * With `postgres`, the connection URL. With `sqlite`, the file - `file:./keres.db` or an absolute
   * path.
   *
   * The validation depends on the engine: `z.url()` alone would accept "localhost:5432" (reading
   * "localhost:" as the protocol) and the error would only surface as a connection failure at boot.
   */
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
  JWT_SECRET_REFRESH: z.string().min(32, 'JWT_SECRET_REFRESH must be at least 32 characters long'),
  PORT: z.string().optional().default('3000'),
  /**
   * HTTP interface. When absent, Bun listens on all of them (Compose / `bun run api:start`).
   * The home-hosted launcher fills in `127.0.0.1` or `0.0.0.0`.
   */
  HOST: optionalEnvironmentString,
  NODE_ENV: z.string().optional().default('development'),
  /** The gallery's physical backend. Do not change it on a database that already holds media without migrating it. */
  MEDIA_STORAGE_DRIVER: z.enum(['local', 's3']).optional().default('local'),
  /** Root where the gallery's media files are written (addressed by hash). */
  MEDIA_STORAGE_PATH: z.string().optional().default('./media-storage'),
  /** Optional endpoint for S3-compatible providers; absent, it uses AWS's endpoint. */
  MEDIA_S3_ENDPOINT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  MEDIA_S3_REGION: z.string().min(1).optional().default('us-east-1'),
  MEDIA_S3_BUCKET: optionalEnvironmentString,
  MEDIA_S3_ACCESS_KEY_ID: optionalEnvironmentString,
  MEDIA_S3_SECRET_ACCESS_KEY: optionalEnvironmentString,
  MEDIA_S3_PREFIX: z.string().optional().default('keres'),
  MEDIA_S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .optional()
    .default('false')
    .transform((value) => value === 'true'),
  /** Per-file ceiling. A phone video easily goes past 20 MB, hence the 50 MB default. */
  MEDIA_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .default(50 * 1024 * 1024),
  /**
   * Credentials for the "root" admin, reconciled in the database at every boot (see
   * `reconcileRootAdmin` in `index.ts`). It solves the "what if nobody is an admin" problem: instead
   * of a bootstrap script that runs once, this account is recreated/corrected (isAdmin always forced
   * to true, the password always re-hashed from the env's current value) every time the API comes up.
   * Both are optional - if they are not set, the reconciliation is simply skipped.
   */
  ROOT_ADMIN_USERNAME: z.string().min(1).optional(),
  /**
   * Pulls plus pushes one user may make per minute. A device syncs a few times a minute at most;
   * the ceiling only stops a runaway client. Raised for load and convergence tests.
   */
  SYNC_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().optional().default(120),
  /**
   * Registration attempts one client address may make per hour. Ten stops a script from filling the
   * pending queue in verification-required mode; raised for suites that register many accounts from
   * one loopback address (the e2e harness).
   */
  REGISTRATION_ATTEMPTS_PER_HOUR: z.coerce.number().int().positive().optional().default(10),
  ROOT_ADMIN_PASSWORD: z.string().min(8).optional(),
  /** How many days the admin's activity record keeps its lines; older ones are dropped once a day. */
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(1).optional().default(365),
  /**
   * How many days the access records (sign-ins and their addresses) are kept: six months by default, what the
   * Marco Civil da Internet asks of an application provider. Longer than that is kept only if the law says so;
   * above two years is refused here.
   */
  ACCESS_RECORD_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(730)
    .optional()
    .default(ACCESS_RECORD_DEFAULT_RETENTION_DAYS),
  /**
   * Where the erasure ledger is written: an append-only file of account ids and dates (nothing else), kept OUTSIDE
   * every backup so that restoring a dump cannot bring an erased account back (see `ErasureLedger`). Unset: no
   * ledger. The deploy compose sets it on its own volume, which the backup service never mounts.
   */
  ERASURE_LEDGER_PATH: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined),
  /**
   * How many days the ledger keeps its lines. It must outlive the oldest backup (93 days: 30 daily + 3 monthly),
   * or a restored copy could bring back an account the ledger has already forgotten.
   */
  ERASURE_LEDGER_RETENTION_DAYS: z.coerce.number().int().min(94).max(730).optional().default(100),
  /**
   * How many days an evidence hold (a reported item kept as it was, for Lei 15.211/2025 art. 27) lasts: the Marco
   * Civil art. 15 period, six months, and never fewer. An authority's request to keep one longer is made on the hold.
   */
  EVIDENCE_HOLD_DAYS: z.coerce.number().int().min(183).max(3650).optional().default(183),
  /**
   * Sync history squash (see `SyncHistoryCompaction`): an entity's updates older than `SYNC_SQUASH_AGE_DAYS` collapse
   * into one, except its newest `SYNC_SQUASH_KEEP_RECENT`. The heavy types (scenes, sketches, boards, maps, songs)
   * follow the stricter pair: older than `SYNC_SQUASH_HEAVY_AGE_HOURS`, newest `SYNC_SQUASH_HEAVY_KEEP_RECENT` kept.
   * A device that stays offline longer than the age may see an edit conflict it would not otherwise have had.
   */
  SYNC_SQUASH_AGE_DAYS: z.coerce.number().int().min(1).max(365).optional().default(7),
  SYNC_SQUASH_KEEP_RECENT: z.coerce.number().int().min(1).max(1000).optional().default(20),
  SYNC_SQUASH_HEAVY_AGE_HOURS: z.coerce.number().int().min(1).max(8760).optional().default(48),
  SYNC_SQUASH_HEAVY_KEEP_RECENT: z.coerce.number().int().min(1).max(1000).optional().default(3),
  /**
   * Automatic compaction after push: at most one pass per story in this many minutes (default 60,
   * today's behaviour). Set `SYNC_COMPACTION_TRIGGER=manual` to disable the after-push pass and
   * run compaction from a job instead.
   */
  SYNC_COMPACTION_THROTTLE_MINUTES: z.coerce.number().int().min(0).max(10080).optional(),
  SYNC_COMPACTION_TRIGGER: z.enum(['after-push', 'manual']).optional(),
  /** How many days a landing-page contact message is kept; older ones are dropped once a day. */
  CONTACT_MESSAGE_RETENTION_DAYS: z.coerce.number().int().min(1).optional().default(90),
  /**
   * How long a stopping server lets the requests already running finish before closing them, in
   * milliseconds. `docker stop` waits 10 s by default before killing, so the default leaves room for the
   * rest of the shutdown; raise both together (`stop_grace_period`).
   */
  /**
   * The payment connector this server sells plans through: the address of a separate service that speaks to one
   * payment provider (see docs/compliance/payments.md). Absent, the server sells nothing and nothing about payments
   * is shown. It must be `https`, unless it is this machine (`localhost`) or `PAYMENT_CONNECTOR_ALLOW_INSECURE` says
   * the network between them can be trusted with what is not secret: every message is signed whatever the transport,
   * but only TLS keeps them private.
   */
  PAYMENT_CONNECTOR_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  /** Signs what Keres sends the connector, and is what Keres checks the connector's answers with. At least 32 characters. */
  PAYMENT_CONNECTOR_SECRET: connectorSecret,
  /** The key that was in use before, still accepted for the connector's answers while a key is being replaced. */
  PAYMENT_CONNECTOR_SECRET_PREVIOUS: connectorSecret,
  /** What Keres checks the connector's events with: another key than the one above, on purpose. At least 32 characters. */
  PAYMENT_EVENTS_SECRET: connectorSecret,
  /** The key that was in use before, still accepted for events while a key is being replaced. */
  PAYMENT_EVENTS_SECRET_PREVIOUS: connectorSecret,
  /** How long a call to the connector may take before it is given up on, in milliseconds. */
  PAYMENT_CONNECTOR_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(60_000)
    .optional()
    .default(10_000),
  /**
   * The Bearer [REDACTED] the payments service asks for at `POST /v1/play/verify`. Only the server holds it: the app
   * proves its purchase to Keres, and Keres proves itself to the service. Absent, store purchases cannot be
   * relayed (the `playbilling` method should not be listed then either). At least 32 characters.
   */
  PAYMENT_PLAY_ENDPOINT_SECRET: connectorSecret,
  /** Allows a connector at an address that is not `https` and not this machine (a private network between containers). */
  PAYMENT_CONNECTOR_ALLOW_INSECURE: z
    .enum(['true', 'false'])
    .optional()
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Lets a payment page open at a plain `http` address. For development only, with a connector on this machine: a
   * redirect to `http` can be read and altered on the way, which is why it is refused by default.
   */
  PAYMENT_ALLOW_INSECURE_REDIRECTS: z
    .enum(['true', 'false'])
    .optional()
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * How long after an account was closed its payment records are kept in a form that points at the person, in days.
   * After it the subscription, the attempts and the store claims of that account are deleted and the ledger keeps
   * its lines (amounts, plans, dates) without the person or the provider's reference. Default 1825 (five years,
   * the consumer-claim prescription of CDC Art. 27); the final prescription basis is validated in D23.
   * At least 30, so a late refund or a dispute can still be tied to the account.
   */
  PAYMENT_RETENTION_DAYS: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().min(30).max(3650).default(1825),
  ),
  /**
   * How this server treats age (see docs/compliance/age_verification.md). `required`: an account is 18+ and verified through the
   * external service, so boot refuses to start without the service's address and both keys, and a new registration
   * waits for the service's approval. `manual` (the default): no external service; accounts start active and not
   * verified, an administrator marks them by hand, and the adults-only area can be turned on. The legacy `disabled`
   * is still accepted and read as `manual`, so an existing `.env` keeps booting.
   */
  AGE_VERIFICATION_MODE: z.preprocess((value) => {
    const set = unsetWhenEmpty(value);
    return set === 'disabled' ? 'manual' : set;
  }, z.enum(AGE_VERIFICATION_MODES).optional().default('manual')),
  /** The age-verification service: the address of a separate service that checks identity documents. Same rules as the payment connector's address. */
  AGE_VERIFICATION_URL: z.preprocess(unsetWhenEmpty, z.url().optional()),
  /** Signs what Keres sends the service, and is what Keres checks the service's answers with. At least 32 characters. */
  AGE_VERIFICATION_SECRET: verifierSecret,
  /** The key that was in use before, still accepted for the service's answers while a key is being replaced. */
  AGE_VERIFICATION_SECRET_PREVIOUS: verifierSecret,
  /** What Keres checks the service's events with: another key than the one above, on purpose. At least 32 characters. */
  AGE_VERIFICATION_EVENTS_SECRET: verifierSecret,
  /** The key that was in use before, still accepted for events while a key is being replaced. */
  AGE_VERIFICATION_EVENTS_SECRET_PREVIOUS: verifierSecret,
  /** How long a call to the service may take before it is given up on, in milliseconds. */
  AGE_VERIFICATION_TIMEOUT_MS: z.preprocess(
    unsetWhenEmpty,
    z.coerce.number().int().min(1000).max(60_000).optional().default(10_000),
  ),
  /**
   * Allows the service, or a page it sends the person to, at an address that is not `https` and not this machine. For a
   * network that is trusted only: every message is signed whatever the transport, but only TLS keeps them private.
   */
  AGE_VERIFICATION_ALLOW_INSECURE: z.preprocess(
    unsetWhenEmpty,
    z
      .enum(['true', 'false'])
      .optional()
      .default('false')
      .transform((value) => value === 'true'),
  ),
  /** Days a pending account has to be verified before it is deleted completely (the service is told to destroy the submission). */
  AGE_VERIFICATION_PENDING_DAYS: z.preprocess(
    unsetWhenEmpty,
    z.coerce.number().int().min(1).max(365).default(30),
  ),
  /** How many times a person may send a document for verification after a refusal or an expiry (`underage` has none). */
  AGE_VERIFICATION_MAX_ATTEMPTS: z.preprocess(
    unsetWhenEmpty,
    z.coerce.number().int().min(1).max(10).default(3),
  ),
  SHUTDOWN_GRACE_MS: z.coerce.number().int().min(0).optional().default(7000),
  /**
   * Web Push (VAPID) keypair, base64url: the 65-byte uncompressed public key and its 32-byte
   * private half. Both absent (the default) means push is disabled and every other path is
   * unchanged; one without the other is a misconfiguration the boot refuses. Rotating the pair
   * invalidates every stored subscription, which then re-registers on next sign-in.
   */
  VAPID_PUBLIC_KEY: optionalEnvironmentString,
  VAPID_PRIVATE_KEY: optionalEnvironmentString,
  /** Contact for the push services, in the `mailto:` or URL form VAPID expects. */
  VAPID_SUBJECT: optionalEnvironmentString,
  /** The identifier wakes carry as their server id. Absent: a plain default name. */
  NOTIFICATIONS_SERVER_ID: optionalEnvironmentString,
});

export const env = envSchema
  .superRefine((value, context) => {
    // Age verification: in `required` mode boot refuses to start without the service's address and both keys. A set
    // address needs its keys in any mode, as the payment connector does below.
    const ageIssue = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    const ageRequired = value.AGE_VERIFICATION_MODE === 'required';
    const ageMissing = ageRequired
      ? 'is required when AGE_VERIFICATION_MODE=required'
      : 'is required with AGE_VERIFICATION_URL';
    if (ageRequired && !value.AGE_VERIFICATION_URL) {
      ageIssue('AGE_VERIFICATION_URL', 'is required when AGE_VERIFICATION_MODE=required');
    }
    if (ageRequired || value.AGE_VERIFICATION_URL) {
      if (!value.AGE_VERIFICATION_SECRET) ageIssue('AGE_VERIFICATION_SECRET', ageMissing);
      if (!value.AGE_VERIFICATION_EVENTS_SECRET) {
        ageIssue('AGE_VERIFICATION_EVENTS_SECRET', ageMissing);
      }
    }
    if (
      value.AGE_VERIFICATION_SECRET &&
      value.AGE_VERIFICATION_SECRET === value.AGE_VERIFICATION_EVENTS_SECRET
    ) {
      ageIssue(
        'AGE_VERIFICATION_EVENTS_SECRET',
        'must differ from AGE_VERIFICATION_SECRET: one key per direction',
      );
    }
    if (value.AGE_VERIFICATION_URL) {
      const { protocol, hostname } = new URL(value.AGE_VERIFICATION_URL);
      if (
        protocol !== 'https:' &&
        !isLoopbackHost(hostname) &&
        !value.AGE_VERIFICATION_ALLOW_INSECURE
      ) {
        ageIssue(
          'AGE_VERIFICATION_URL',
          'must be https (or this machine); set AGE_VERIFICATION_ALLOW_INSECURE=true only for a network you trust',
        );
      }
    }

    if (Boolean(value.VAPID_PUBLIC_KEY) !== Boolean(value.VAPID_PRIVATE_KEY)) {
      context.addIssue({
        code: 'custom',
        path: ['VAPID_PUBLIC_KEY'],
        message: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together (or neither)',
      });
    }

    const url = value.PAYMENT_CONNECTOR_URL;
    if (!url) return;
    const issue = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    if (!value.PAYMENT_CONNECTOR_SECRET) {
      issue('PAYMENT_CONNECTOR_SECRET', 'is required with PAYMENT_CONNECTOR_URL');
    }
    if (!value.PAYMENT_EVENTS_SECRET) {
      issue('PAYMENT_EVENTS_SECRET', 'is required with PAYMENT_CONNECTOR_URL');
    }
    if (
      value.PAYMENT_CONNECTOR_SECRET &&
      value.PAYMENT_CONNECTOR_SECRET === value.PAYMENT_EVENTS_SECRET
    ) {
      issue(
        'PAYMENT_EVENTS_SECRET',
        'must differ from PAYMENT_CONNECTOR_SECRET: one key per direction',
      );
    }
    const { protocol, hostname } = new URL(url);
    if (
      protocol !== 'https:' &&
      !isLoopbackHost(hostname) &&
      !value.PAYMENT_CONNECTOR_ALLOW_INSECURE
    ) {
      issue(
        'PAYMENT_CONNECTOR_URL',
        'must be https (or this machine); set PAYMENT_CONNECTOR_ALLOW_INSECURE=true only for a network you trust',
      );
    }
  })
  .parse(process.env);

if (env.DATABASE_DRIVER === 'postgres' && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL)) {
  throw new Error(
    'DATABASE_URL must start with postgres:// or postgresql:// when DATABASE_DRIVER=postgres.',
  );
}

if (env.DATABASE_DRIVER === 'sqlite' && !/^(file:|\/|[A-Za-z]:)/.test(env.DATABASE_URL)) {
  throw new Error(
    'DATABASE_URL must be a file path (file:./keres.db, or an absolute path) when DATABASE_DRIVER=sqlite.',
  );
}

if (env.MEDIA_STORAGE_DRIVER === 's3') {
  const missing = [
    ['MEDIA_S3_BUCKET', env.MEDIA_S3_BUCKET],
    ['MEDIA_S3_ACCESS_KEY_ID', env.MEDIA_S3_ACCESS_KEY_ID],
    ['MEDIA_S3_SECRET_ACCESS_KEY', env.MEDIA_S3_SECRET_ACCESS_KEY],
  ]
    .filter(([, value]) => !value)
    .map(([key]) => key);

  if (missing.length > 0) {
    throw new Error(`MEDIA_STORAGE_DRIVER=s3 requires: ${missing.join(', ')}.`);
  }
}
