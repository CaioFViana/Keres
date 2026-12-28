/**
 * Raises a throwaway Keres API on SQLite, seeded so the real client can be pointed at it and the
 * server state inspected end to end:
 *
 *   bun run test:server            reset the database, seed, stay up (Ctrl+C stops the server)
 *   bun run test:server --smoke    reset, seed, verify the seeded state over HTTP, exit
 *
 * Every run starts from an empty database: the folder `.test-api/` at the repository root (db file
 * plus media) is wiped first, so nothing from a previous run survives and your real server database
 * is never touched. The folder is git-ignored; delete it any time. Point the client at
 * `http://127.0.0.1:3300` (override with `TEST_API_PORT`) and sign in with a seeded account:
 *
 *   dev     dev-password-123      owns both stories
 *   writer  writer-password-123   writer on both stories
 *   reader  reader-password-123   reader on the linear story only
 *   guest   guest-password-123    custom role "Reviewer" on the branching story only
 *
 * The stories are the shipped examples, imported through the same `/stories/import` the client
 * uses: "Cinderella" (linear) and "Alice in Wonderland" (branching). The server's own `root`
 * administrator also exists (`root` / `local-root-password-123`), with a default Free plan created
 * so registrations and imports are not refused.
 *
 * Nothing leaves the machine: the server listens on loopback port 3300 by default, next to a real
 * server on 3000 if you have one running.
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/packages';

const root = repoRoot;
const PORT = Number(process.env.TEST_API_PORT ?? 3300);
const API = `http://127.0.0.1:${PORT}`;
const dataDir = join(root, '.test-api');
const dbFile = join(dataDir, 'keres-test.db');

const ROOT_USER = 'root';
const ROOT_PASSWORD = 'local-root-password-123';
const PASSWORDS: Record<string, string> = {
  dev: 'dev-password-123',
  writer: 'writer-password-123',
  reader: 'reader-password-123',
  guest: 'guest-password-123',
};

// Every run is a fresh server: wipe the previous run's database and media first.
rmSync(dataDir, { recursive: true, force: true });
mkdirSync(join(dataDir, 'media'), { recursive: true });

const children: Array<ReturnType<typeof Bun.spawn>> = [];

function stopAll(code = 0): never {
  for (const child of children) child.kill();
  process.exit(code);
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

function startApi(): void {
  const child = Bun.spawn(['bun', 'run', 'src/server.ts'], {
    cwd: join(root, 'apps/api'),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATABASE_DRIVER: 'sqlite',
      DATABASE_URL: `file:${dbFile.replace(/\\/g, '/')}`,
      MEDIA_STORAGE_PATH: join(dataDir, 'media'),
      JWT_SECRET: 'local-test-jwt-secret-0123456789abcdef-01',
      JWT_SECRET_REFRESH: 'local-test-jwt-refresh-0123456789ab-02',
      ROOT_ADMIN_USERNAME: ROOT_USER,
      ROOT_ADMIN_PASSWORD: ROOT_PASSWORD,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  children.push(child);
  const pipe = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      for (const line of decoder.decode(chunk).split('\n')) {
        if (line.trim()) console.log(`[api] ${line}`);
      }
    }
  };
  void pipe(child.stdout as ReadableStream<Uint8Array>);
  void pipe(child.stderr as ReadableStream<Uint8Array>);
}

async function waitFor(url: string): Promise<void> {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.error(`The API did not come up at ${url} (is port ${PORT} already taken?).`);
  stopAll(1);
}

async function call(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  try {
    return { status: response.status, data: JSON.parse(text) };
  } catch {
    return { status: response.status, data: text };
  }
}

let failures = 0;
function check(label: string, ok: boolean, detail?: unknown): void {
  if (!ok) failures += 1;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${label}${ok || detail === undefined ? '' : ` -> ${JSON.stringify(detail)}`}`,
  );
}

/** A seeding step that must hold; anything else stops the run with the server's own answer. */
function expectOk(label: string, result: { status: number; data: any }, statuses: number[]): any {
  const ok = statuses.includes(result.status);
  check(label, ok, ok ? undefined : result.data);
  if (!ok) {
    console.error(
      `Seeding stopped at "${label}". The database is kept at ${dbFile} for inspection.`,
    );
    stopAll(1);
  }
  return result.data;
}

startApi();
await waitFor(`${API}/api/public/tiers`);

// The default plan registrations and imports count against; without it both are refused.
const rootLogin = await call('POST', '/api/auth/login', {
  body: { username: ROOT_USER, password: ROOT_PASSWORD },
});
const rootToken = expectOk('root administrator signs in', rootLogin, [200]).accessToken as string;
expectOk(
  'default Free plan created',
  await call('POST', '/api/admin/tiers', {
    token: rootToken,
    body: { name: 'Free', isDefault: true },
  }),
  [201],
);

interface SeededUser {
  username: keyof typeof PASSWORDS;
  userId: string;
  token: string;
}

async function register(username: keyof typeof PASSWORDS): Promise<SeededUser> {
  const created = expectOk(
    `user ${username} registered`,
    await call('POST', '/api/auth/register', {
      body: { username, password: PASSWORDS[username] },
    }),
    [200, 201],
  );
  return { username, userId: created.userId as string, token: created.accessToken as string };
}

const users = {} as Record<keyof typeof PASSWORDS, SeededUser>;
for (const username of Object.keys(PASSWORDS) as (keyof typeof PASSWORDS)[]) {
  users[username] = await register(username);
}

// Inviting and assigning require friendship; the owner asks, each collaborator accepts.
for (const username of ['writer', 'reader', 'guest'] as const) {
  expectOk(
    `friend request dev -> ${username}`,
    await call('POST', `/api/friend/request/${users[username].userId}`, { token: users.dev.token }),
    [200, 201],
  );
  expectOk(
    `${username} accepts dev`,
    await call('PUT', `/api/friend/accept/${users.dev.userId}`, { token: users[username].token }),
    [200],
  );
}

async function importExample(slug: string): Promise<string> {
  const pack = JSON.parse(
    readFileSync(
      join(root, 'apps/client/src/content/example-stories/content', slug, 'en.json'),
      'utf8',
    ),
  );
  const imported = expectOk(
    `example story ${slug} imported`,
    await call('POST', '/api/stories/import', { token: users.dev.token, body: pack }),
    [200, 201],
  );
  return imported.storyId as string;
}

const linearStoryId = await importExample('cinderella');
const branchingStoryId = await importExample('alice-in-wonderland');

const reviewerRole = expectOk(
  'custom role Reviewer created on the branching story',
  await call('POST', '/api/story-permissions/roles', {
    token: users.dev.token,
    body: {
      storyId: branchingStoryId,
      name: 'Reviewer',
      grants: { Scene: 'read', Character: 'write', Note: 'none' },
    },
  }),
  [200, 201],
) as { id: string };

async function inviteAndAccept(
  invitee: SeededUser,
  storyId: string,
  permissionType: 'reader' | 'writer',
  roleId?: string,
): Promise<void> {
  const invitation = expectOk(
    `${invitee.username} invited as ${permissionType}${roleId ? ' with a custom role' : ''}`,
    await call('POST', '/api/friend/story-invitations', {
      token: users.dev.token,
      body: {
        storyId,
        targetUserId: invitee.userId,
        permissionType,
        ...(roleId ? { roleId } : {}),
      },
    }),
    [200, 201],
  );
  expectOk(
    `${invitee.username} accepts the invitation`,
    await call('PUT', `/api/friend/story-invitations/${invitation.id}/accept`, {
      token: invitee.token,
    }),
    [200],
  );
}

await inviteAndAccept(users.writer, linearStoryId, 'writer');
await inviteAndAccept(users.writer, branchingStoryId, 'writer');
await inviteAndAccept(users.reader, linearStoryId, 'reader');
await inviteAndAccept(users.guest, branchingStoryId, 'writer', reviewerRole.id);

console.log(`
Seeded a fresh test server (database ${dbFile}, reset on every run).
  API            ${API}
  Linear story   Cinderella            (${linearStoryId})
  Branching      Alice in Wonderland   (${branchingStoryId})
  Accounts       dev / writer / reader / guest - password is "<name>-password-123"
                 writer collaborates on both stories, reader on the linear one only,
                 guest carries the custom Reviewer role on the branching story only.
  Server admin   root / ${ROOT_PASSWORD}
Point the client at ${API} and sign in. Ctrl+C stops the server; the database stays for
inspection and is wiped the next time this runs.`);

if (!process.argv.includes('--smoke')) {
  await new Promise(() => undefined);
}

// --- smoke: the seeded state, read back the way a client would ---
async function canExport(user: SeededUser, storyId: string): Promise<boolean> {
  const exported = await call('GET', `/api/stories/${storyId}/export`, { token: user.token });
  return exported.status === 200;
}

check('the owner reads the linear story', await canExport(users.dev, linearStoryId));
check('the owner reads the branching story', await canExport(users.dev, branchingStoryId));
check('the writer reads the linear story', await canExport(users.writer, linearStoryId));
check('the reader reads the linear story', await canExport(users.reader, linearStoryId));
check(
  'the reader cannot read the branching story',
  !(await canExport(users.reader, branchingStoryId)),
);
check('the guest reads the branching story', await canExport(users.guest, branchingStoryId));
check('the guest cannot read the linear story', !(await canExport(users.guest, linearStoryId)));

const collaborators = expectOk(
  'collaborators of the branching story listed',
  await call('GET', `/api/story-permissions/story/${branchingStoryId}`, { token: users.dev.token }),
  [200],
) as { userId: string; roleId: string | null }[];
const guestRow = collaborators.find((row) => row.userId === users.guest.userId);
check('the guest carries the Reviewer role', guestRow?.roleId === reviewerRole.id, collaborators);

stopAll(failures > 0 ? 1 : 0);
