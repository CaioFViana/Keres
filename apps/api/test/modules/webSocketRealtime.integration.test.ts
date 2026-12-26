import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { JWTPayload } from '@/index';
import {
  assertRealtimeTicket,
  closeRealtimeEvents,
  createWebSocketTicket,
  emitNewsChanged,
  emitNewsReactionChanged,
  handleRealtimeEventMessage,
  hasValidRealtimeTicket,
  openRealtimeEvents,
} from '@/modules/web-socket/webSocket.route';
import type { RealtimeSocket } from '@/services/sync/RealtimeSessionService';
import { eventManager } from '@/utils/EventManager';
import { registerUser, uploadTestStory, type TestUser } from '@test/helpers/app';
import { truncateAll } from '@test/helpers/database';

let ana: TestUser;
let storyId: string;

const fakeSocket = () =>
  ({ send: vi.fn(), close: vi.fn() }) as RealtimeSocket & { send: Mock; close: Mock };
const payload = (user: TestUser): JWTPayload => ({
  userId: user.userId,
  username: user.username,
});

beforeEach(async () => {
  await truncateAll();
  ana = await registerUser('ana');
  storyId = (await uploadTestStory(ana.token)).id;
});

describe('realtime ticket gate', () => {
  it('accepts a fresh ticket and refuses a bogus or missing one', () => {
    const ticket = createWebSocketTicket(payload(ana));

    expect(hasValidRealtimeTicket(ticket)).toBe(true);
    expect(() => assertRealtimeTicket(ticket)).not.toThrow();
    expect(hasValidRealtimeTicket('bogus')).toBe(false);
    expect(hasValidRealtimeTicket(undefined)).toBe(false);
  });

  it('refuses with 401 rather than a generic failure', () => {
    const failure = (() => {
      try {
        assertRealtimeTicket(undefined);
      } catch (error) {
        return error as { status?: number; message?: string };
      }
      return null;
    })();

    expect(failure?.status).toBe(401);
    expect(failure?.message).toBe('Unauthorized WebSocket ticket.');
  });
});

describe('realtime sessions over a real database', () => {
  it('opens with the owned stories subscribed and delivers their events', async () => {
    const socket = fakeSocket();
    try {
      await openRealtimeEvents(socket, createWebSocketTicket(payload(ana)));

      expect(socket.storyCallbacks?.has(storyId)).toBe(true);
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('server.heartbeat'));

      eventManager.emit(`storyUpdate:${storyId}`, { maxOperationVersion: 7 });
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('"type":"story.changed"'));
    } finally {
      closeRealtimeEvents(socket);
    }
  });

  it('broadcasts a news changed nudge to every open socket, and stops at close', async () => {
    const bia = await registerUser('bia');
    const anaSocket = fakeSocket();
    const biaSocket = fakeSocket();
    await openRealtimeEvents(anaSocket, createWebSocketTicket(payload(ana)));
    await openRealtimeEvents(biaSocket, createWebSocketTicket(payload(bia)));
    try {
      emitNewsChanged();
      expect(anaSocket.send).toHaveBeenCalledWith(expect.stringContaining('"type":"news.changed"'));
      expect(biaSocket.send).toHaveBeenCalledWith(expect.stringContaining('"type":"news.changed"'));
    } finally {
      closeRealtimeEvents(anaSocket);
      closeRealtimeEvents(biaSocket);
    }

    anaSocket.send.mockClear();
    emitNewsChanged();
    expect(anaSocket.send).not.toHaveBeenCalledWith(expect.stringContaining('news.changed'));
  });

  it('broadcasts a reaction change with its post and counts to every open socket', async () => {
    const bia = await registerUser('bia');
    const socket = fakeSocket();
    await openRealtimeEvents(socket, createWebSocketTicket(payload(bia)));
    try {
      emitNewsReactionChanged('post-1', {
        counts: { like: 2, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
        total: 2,
        mine: null,
      });
      expect(socket.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"news.reaction-changed"'),
      );
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('"postId":"post-1"'));
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('"total":2'));
    } finally {
      closeRealtimeEvents(socket);
    }
  });

  it('opens a stranger with no story subscriptions', async () => {
    const bia = await registerUser('bia');
    const socket = fakeSocket();
    try {
      await openRealtimeEvents(socket, createWebSocketTicket(payload(bia)));

      expect(socket.storyCallbacks?.size ?? 0).toBe(0);
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('server.heartbeat'));
    } finally {
      closeRealtimeEvents(socket);
    }
  });

  it('lets a message subscribe only to readable stories', async () => {
    const bia = await registerUser('bia');
    const socket = fakeSocket();
    try {
      await openRealtimeEvents(socket, createWebSocketTicket(payload(bia)));
      await handleRealtimeEventMessage(socket, JSON.stringify({ type: 'subscribe', storyId }));

      expect(socket.storyCallbacks?.has(storyId)).toBe(false);
      eventManager.emit(`storyUpdate:${storyId}`, { maxOperationVersion: 7 });
      expect(socket.send).not.toHaveBeenCalledWith(expect.stringContaining('story.changed'));
    } finally {
      closeRealtimeEvents(socket);
    }
  });

  it('re-subscribes an already-subscribed story without duplicating delivery', async () => {
    const socket = fakeSocket();
    try {
      await openRealtimeEvents(socket, createWebSocketTicket(payload(ana)));
      await handleRealtimeEventMessage(socket, JSON.stringify({ type: 'subscribe', storyId }));

      socket.send.mockClear();
      eventManager.emit(`storyUpdate:${storyId}`, { maxOperationVersion: 7 });
      const deliveries = socket.send.mock.calls.filter(([message]: Array<unknown>) =>
        String(message).includes('story.changed'),
      );

      expect(deliveries).toHaveLength(1);
    } finally {
      closeRealtimeEvents(socket);
    }
  });

  it('closes a socket that opens without a valid ticket', async () => {
    const socket = fakeSocket();

    await openRealtimeEvents(socket, 'bogus');

    expect(socket.close).toHaveBeenCalledOnce();
    expect(socket.storyCallbacks).toBeUndefined();
  });

  it('keeps delivering to healthy sockets when another socket send throws', async () => {
    const broken = fakeSocket();
    const healthy = fakeSocket();
    broken.send.mockImplementation((message: string) => {
      // Connected fine (the heartbeat below goes through); dies before the nudge arrives.
      if (String(message).includes('story.changed')) {
        throw new Error('send on a dead socket');
      }
    });
    try {
      await openRealtimeEvents(broken, createWebSocketTicket(payload(ana)));
      await openRealtimeEvents(healthy, createWebSocketTicket(payload(ana)));

      expect(() =>
        eventManager.emit(`storyUpdate:${storyId}`, { maxOperationVersion: 7 }),
      ).not.toThrow();
      expect(healthy.send).toHaveBeenCalledWith(expect.stringContaining('"type":"story.changed"'));
    } finally {
      closeRealtimeEvents(broken);
      closeRealtimeEvents(healthy);
    }
  });

  it('stops delivering story events after close', async () => {
    const socket = fakeSocket();
    await openRealtimeEvents(socket, createWebSocketTicket(payload(ana)));
    closeRealtimeEvents(socket);

    socket.send.mockClear();
    eventManager.emit(`storyUpdate:${storyId}`, { maxOperationVersion: 7 });

    expect(socket.send).not.toHaveBeenCalled();
  });
});
