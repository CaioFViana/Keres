import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { JWTPayload } from '@/index';
import {
  closeRealtimeEvents,
  createWebSocketTicket,
  hasLiveRealtimeSocket,
  openRealtimeEvents,
} from '@/modules/web-socket/webSocket.route';
import { db } from '@/db';
import { pushSubscriptions } from '@/db/schema';
import type { RealtimeSocket } from '@/services/sync/RealtimeSessionService';
import { registerUser, request, type TestUser } from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

let ana: TestUser;
let bia: TestUser;

const payload = (user: TestUser): JWTPayload => ({ userId: user.userId, username: user.username });
const fakeSocket = () =>
  ({ send: vi.fn(), close: vi.fn() }) as RealtimeSocket & { send: Mock; close: Mock };

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  bia = await registerUser('bia');
});

describe('push routes', () => {
  it('answers the VAPID public key as disabled when no pair is configured', async () => {
    const response = await request('GET', '/notifications/push/public-key');
    expect(response.status).toBe(200);
    expect(response.data).toEqual({ enabled: false });
  });

  it('registers, updates in place by endpoint, and unregisters a subscription', async () => {
    const body = {
      kind: 'unifiedpush',
      endpoint: 'https://ntfy.example/up/ana-phone',
    };
    const registered = await request('POST', '/notifications/push/subscriptions', {
      token: ana.token,
      body,
    });
    expect(registered.status).toBe(200);

    // The same endpoint re-registered by another account moves the row instead of duplicating it.
    await request('POST', '/notifications/push/subscriptions', { token: bia.token, body });
    const rows = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, body.endpoint));
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(bia.userId);

    const removed = await request('DELETE', '/notifications/push/subscriptions', {
      token: bia.token,
      body: { endpoint: body.endpoint },
    });
    expect(removed.status).toBe(200);
    expect(
      await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, body.endpoint)),
    ).toHaveLength(0);
  });

  it('refuses registration without a session', async () => {
    const response = await request('POST', '/notifications/push/subscriptions', {
      body: { kind: 'unifiedpush', endpoint: 'https://ntfy.example/up/x' },
    });
    expect(response.status).toBe(401);
  });

  it('tracks live sockets so the wake gate knows who is already listening', async () => {
    const socket = fakeSocket();
    expect(hasLiveRealtimeSocket(ana.userId)).toBe(false);
    await openRealtimeEvents(socket, createWebSocketTicket(payload(ana)));
    expect(hasLiveRealtimeSocket(ana.userId)).toBe(true);
    closeRealtimeEvents(socket);
    expect(hasLiveRealtimeSocket(ana.userId)).toBe(false);
  });
});
