import { randomBytes } from 'node:crypto';
import {
  ADULT_BIRTH_DATE,
  dig,
  expect,
  IDENTITY,
  LOOPBACK_HOSTS,
  PNG,
  poll,
  REVIEWER_NAME,
  REVIEWER_PASSWORD,
  ROOT_PASSWORD,
  ROOT_USERNAME,
  send,
  sessionCookieOf,
  suffix,
  type Answer,
  type Urls,
} from './harness';

/**
 * The verification flow driven over HTTP, one numbered step at a time: registering, uploading,
 * the reviewer claiming and deciding, and what each answer must have said. `runSteps` drives a
 * `required` server against its service; `runManualSteps` checks a `manual` server alone.
 */

interface Person {
  username: string;
  password: string;
  pending: string;
  verifyUrl: string;
  session?: string;
}

interface Reviewer {
  verify: string;
  cookie: string;
  csrf: string;
}

async function step(number: number, label: string, run: () => Promise<string>): Promise<void> {
  try {
    const detail = await run();
    console.log(`PASS ${number}. ${label}${detail ? ` (${detail})` : ''}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.log(`FAIL ${number}. ${label}: ${reason}`);
    throw error;
  }
}

/** Creates an account on the server and checks the answer that starts its verification. */
async function registerPerson(urls: Urls, label: string): Promise<Person> {
  const username = `drive-${label}-${suffix()}`;
  const password = `pw-${randomBytes(12).toString('base64url')}`;
  const answer = await send('POST', `${urls.api}/api/auth/register`, {
    json: { username, password },
  });
  expect(answer.status === 200, `register answered ${answer.status}`);
  expect(dig(answer.body, 'verification', 'status') === 'pending', 'the account is not pending');
  expect(dig(answer.body, 'verification', 'action', 'kind') === 'redirect', 'no redirect action');
  const url = new URL(String(dig(answer.body, 'verification', 'action', 'url')));
  expect(url.origin === urls.verify, `the upload link is at ${url.origin}, not the service`);
  expect(
    url.protocol === 'https:' || LOOPBACK_HOSTS.includes(url.hostname),
    'the upload link is neither https nor loopback',
  );
  const pending = dig(answer.body, 'accessToken');
  expect(typeof pending === 'string', 'the register answer has no token');
  return { username, password, pending, verifyUrl: url.toString().replace(/\/$/, '') };
}

/** The person's side: the upload page opens, then the document and the live photo are sent. */
async function upload(person: Person): Promise<void> {
  const page = await send('GET', person.verifyUrl);
  expect(
    page.status === 200 && page.text.includes('id="upload-form"'),
    `the page answered ${page.status}`,
  );
  const form = new FormData();
  form.append('front', new Blob([PNG], { type: 'image/png' }), 'front.png');
  form.append('photo', new Blob([PNG], { type: 'image/png' }), 'photo.png');
  const sent = await send('POST', `${person.verifyUrl}/upload`, {
    multipart: form,
    accept: 'application/json',
  });
  expect(
    sent.status === 200 && dig(sent.body, 'ok') === true,
    `the upload answered ${sent.status} (${String(dig(sent.body, 'code') ?? 'no code')})`,
  );
}

async function reviewerSession(verify: string): Promise<Reviewer> {
  const login = await send('POST', `${verify}/review/login`, {
    form: { name: REVIEWER_NAME, password: REVIEWER_PASSWORD },
  });
  const cookie = sessionCookieOf(login);
  expect(login.status === 303 && cookie !== undefined, `reviewer sign-in answered ${login.status}`);
  const queue = await send('GET', `${verify}/review`, { cookie });
  const csrf = /name="csrf" value="([^"]+)"/.exec(queue.text)?.[1];
  expect(queue.status === 200 && csrf !== undefined, `the queue answered ${queue.status}`);
  return { verify, cookie: cookie as string, csrf };
}

/** The id of the queue row that shows this username, read from the queue page (the claim form names it). */
function queueItemId(html: string, username: string): string | undefined {
  for (const row of html.match(/<li>[\s\S]*?<\/li>/g) ?? []) {
    if (!row.includes(`<span>${username}</span>`)) continue;
    const id = /action="\/review\/items\/([0-9a-f-]{36})\/claim"/.exec(row);
    if (id) return id[1];
  }
  return undefined;
}

/** Claims the person's sending from the queue, then checks both images the claimer is shown are the ones sent. */
async function claimAndLook(reviewer: Reviewer, person: Person): Promise<string> {
  const queue = await send('GET', `${reviewer.verify}/review`, { cookie: reviewer.cookie });
  const id = queueItemId(queue.text, person.username);
  expect(id !== undefined, `${person.username} is not in the queue`);
  const claim = await send('POST', `${reviewer.verify}/review/items/${id}/claim`, {
    cookie: reviewer.cookie,
    form: { csrf: reviewer.csrf },
  });
  expect(claim.status === 303, `claim answered ${claim.status}`);
  for (const path of ['doc/1', 'photo']) {
    const image = await send('GET', `${reviewer.verify}/review/items/${id}/${path}`, {
      cookie: reviewer.cookie,
    });
    expect(image.status === 200, `the ${path} image answered ${image.status}`);
    expect(image.bytes.equals(PNG), `the ${path} image is not the one that was sent`);
  }
  return id as string;
}

async function approve(reviewer: Reviewer, id: string): Promise<void> {
  const decided = await send('POST', `${reviewer.verify}/review/items/${id}/approve`, {
    cookie: reviewer.cookie,
    form: { csrf: reviewer.csrf, ...IDENTITY, dateOfBirth: ADULT_BIRTH_DATE },
  });
  expect(
    decided.status === 303 && String(decided.headers.get('location')).includes('flash=approved'),
    `approval answered ${decided.status} ${decided.headers.get('location') ?? ''}`,
  );
}

async function refuse(reviewer: Reviewer, id: string, reason: string): Promise<void> {
  const decided = await send('POST', `${reviewer.verify}/review/items/${id}/reject`, {
    cookie: reviewer.cookie,
    form: { csrf: reviewer.csrf, reason },
  });
  expect(
    decided.status === 303 && String(decided.headers.get('location')).includes('flash=rejected'),
    `refusal answered ${decided.status}`,
  );
}

/** Polls the person's standing until it is no longer pending. */
async function standingOf(urls: Urls, person: Person, timeoutMs: number): Promise<Answer> {
  return poll(
    'the decision reaching Keres',
    async () => {
      const answer = await send('GET', `${urls.api}/api/auth/verification`, {
        token: person.pending,
      });
      return dig(answer.body, 'status') === 'pending' ? undefined : answer;
    },
    timeoutMs,
  );
}

export async function runSteps(urls: Urls): Promise<void> {
  const { api } = urls;
  let first!: Person;
  let reviewer!: Reviewer;
  let approvedSession = '';

  await step(1, 'the server says verification is required and available', async () => {
    const info = await poll(
      'the service connecting to the server',
      async () => {
        const answer = await send('GET', `${api}/api/age-verification/info`);
        return dig(answer.body, 'available') === true ? answer : undefined;
      },
      30_000,
    );
    expect(dig(info.body, 'mode') === 'required', `mode is ${String(dig(info.body, 'mode'))}`);
    return 'mode required, available';
  });

  await step(2, 'registering starts a pending verification with an upload link', async () => {
    first = await registerPerson(urls, 'a');
    return 'status pending, redirect to the service';
  });

  await step(3, 'the pending account is refused everywhere but the verification', async () => {
    const plan = await send('GET', `${api}/api/user/plan`, { token: first.pending });
    expect(plan.status === 403, `the plan answered ${plan.status}`);
    expect(dig(plan.body, 'code') === 'verification_pending', 'the refusal has no pending code');
    const standing = await send('GET', `${api}/api/auth/verification`, { token: first.pending });
    expect(dig(standing.body, 'status') === 'pending', 'the standing is not pending');
    return 'plan 403 verification_pending; standing pending';
  });

  await step(4, 'the person uploads the document and the live photo', async () => {
    await upload(first);
    return 'front and photo accepted';
  });

  await step(5, 'the reviewer claims, sees both images and approves an adult', async () => {
    reviewer = await reviewerSession(urls.verify);
    const id = await claimAndLook(reviewer, first);
    await approve(reviewer, id);
    return 'approved with an adult date of birth';
  });

  await step(6, 'the approval reaches Keres and the account gets a fresh session', async () => {
    const answer = await poll(
      'the approval reaching Keres',
      async () => {
        const standing = await send('GET', `${api}/api/auth/verification`, {
          token: first.pending,
        });
        const status = dig(standing.body, 'status');
        if (status === 'rejected' || status === 'expired') {
          throw new Error(`the account was ${String(status)} instead`);
        }
        return status === 'approved' ? standing : undefined;
      },
      30_000,
    );
    const session = dig(answer.body, 'session', 'accessToken');
    expect(typeof session === 'string', 'approved, but no fresh session was given');
    approvedSession = session;
    first.session = session;
    return 'status approved, session issued';
  });

  await step(7, 'the new session reaches the app; the pending token still does not', async () => {
    const fresh = await send('GET', `${api}/api/user/plan`, { token: approvedSession });
    expect(fresh.status === 200, `the plan with the new session answered ${fresh.status}`);
    const old = await send('GET', `${api}/api/user/plan`, { token: first.pending });
    expect(old.status === 403, `the plan with the old token answered ${old.status}`);
    return 'new session 200; old token 403';
  });

  await step(8, 'a second account with the same document is refused and not verified', async () => {
    const second = await registerPerson(urls, 'b');
    await upload(second);
    const id = await claimAndLook(reviewer, second);
    await approve(reviewer, id);
    const standing = await standingOf(urls, second, 30_000);
    expect(
      dig(standing.body, 'status') === 'rejected',
      `the account is ${String(dig(standing.body, 'status'))}`,
    );
    expect(dig(standing.body, 'reason') === 'document_reused', 'the reason is not document_reused');
    expect(
      dig(standing.body, 'session') === undefined,
      'a session was given to the second account',
    );
    const plan = await send('GET', `${api}/api/user/plan`, { token: second.pending });
    expect(plan.status === 403, `the plan answered ${plan.status} for the second account`);
    return 'rejected: document_reused; not verified';
  });

  await step(9, 'an underage refusal closes the account: no retry, no sign-in', async () => {
    const third = await registerPerson(urls, 'c');
    await upload(third);
    const id = await claimAndLook(reviewer, third);
    await refuse(reviewer, id, 'underage');
    const standing = await standingOf(urls, third, 30_000);
    expect(
      dig(standing.body, 'status') === 'rejected',
      `the account is ${String(dig(standing.body, 'status'))}`,
    );
    expect(dig(standing.body, 'reason') === 'underage', 'the reason is not underage');
    expect(dig(standing.body, 'canRetry') !== true, 'a retry is offered after underage');
    const retry = await send('POST', `${api}/api/auth/verification/retry`, {
      token: third.pending,
    });
    expect(retry.status >= 400, `the retry answered ${retry.status}`);
    const login = await send('POST', `${api}/api/auth/login`, {
      json: { username: third.username, password: third.password },
    });
    expect(login.status !== 200, `sign-in answered ${login.status}`);
    return 'rejected: underage; no retry; sign-in refused';
  });
}

/**
 * The drive of a `manual` server: there is no service, so the steps check that the server says so and acts on it.
 * A new account gets its session at once (no pending claim), and an administrator can mark it verified, revoke it and
 * switch the adults-only area on.
 */
export async function runManualSteps(api: string): Promise<void> {
  let token = '';
  let userId = '';
  let adminToken = '';

  await step(1, 'the server says verification is manual and not available', async () => {
    const info = await send('GET', `${api}/api/age-verification/info`);
    expect(info.status === 200, `the info answered ${info.status}`);
    expect(dig(info.body, 'mode') === 'manual', `mode is ${String(dig(info.body, 'mode'))}`);
    expect(dig(info.body, 'available') === false, 'the server says verification is available');
    return 'mode manual, not available';
  });

  await step(2, 'registering gives a session at once, with no pending token', async () => {
    const answer = await send('POST', `${api}/api/auth/register`, {
      json: {
        username: `drive-off-${suffix()}`,
        password: `pw-${randomBytes(12).toString('base64url')}`,
      },
    });
    expect(answer.status === 200, `register answered ${answer.status}`);
    expect(
      dig(answer.body, 'verification') === undefined,
      'the register answer has a verification',
    );
    const access = dig(answer.body, 'accessToken');
    expect(typeof access === 'string', 'the register answer has no session');
    // The claim the request pipeline refuses; a session of an unverified account would carry it.
    const claims: unknown = JSON.parse(
      Buffer.from(access.split('.')[1] ?? '', 'base64url').toString('utf8'),
    );
    expect(dig(claims, 'pending') !== true, 'the session is pending');
    token = access;
    userId = String(dig(answer.body, 'userId'));
    return 'session at once, no verification';
  });

  await step(3, 'the new account is usable at once: its plan answers 200', async () => {
    const plan = await send('GET', `${api}/api/user/plan`, { token });
    expect(plan.status === 200, `the plan answered ${plan.status}`);
    return 'plan 200';
  });

  await step(4, "the server's terms say minors are not allowed by default", async () => {
    const terms = await send('GET', `${api}/api/keres-tos`);
    expect(terms.status === 200, `the terms answered ${terms.status}`);
    expect(
      terms.text.includes('Minors are not allowed on this server by default'),
      'the terms do not say so',
    );
    return 'terms say minors are not allowed by default';
  });

  await step(5, 'the root administrator signs in', async () => {
    const login = await send('POST', `${api}/api/auth/login`, {
      json: { username: ROOT_USERNAME, password: ROOT_PASSWORD, session: 'token' },
    });
    expect(login.status === 200, `sign-in answered ${login.status}`);
    const access = dig(login.body, 'accessToken');
    expect(typeof access === 'string', 'the administrator got no session');
    adminToken = access;
    return '';
  });

  // The admin routes take PUT (there is no PATCH).
  await step(6, 'an administrator marks the account verified by hand', async () => {
    const answer = await send('PUT', `${api}/api/admin/users/${userId}`, {
      token: adminToken,
      json: { isAdultVerified: true },
    });
    expect(answer.status === 200, `the change answered ${answer.status}`);
    expect(dig(answer.body, 'isAdultVerified') === true, 'the account is not verified');
    return 'verified by hand';
  });

  await step(7, 'the adults-only area can be switched on', async () => {
    const answer = await send('PUT', `${api}/api/admin/registration-settings`, {
      token: adminToken,
      json: { allowNsfw: true },
    });
    expect(answer.status === 200, `the change answered ${answer.status}`);
    return 'allowNsfw on';
  });

  await step(8, 'the administrator revokes the verification', async () => {
    const answer = await send('PUT', `${api}/api/admin/users/${userId}`, {
      token: adminToken,
      json: { isAdultVerified: false },
    });
    expect(answer.status === 200, `the change answered ${answer.status}`);
    expect(dig(answer.body, 'isAdultVerified') === false, 'the account is still verified');
    return 'revoked';
  });
}
