import type { NewsPostReactionSummary } from '@keres/shared';
import { ulid } from 'ulid';
import type { JWTPayload } from '@/index';

export type RealtimeEvent =
  | { type: 'story.changed'; storyId: string; maxOperationVersion?: number }
  | { type: 'friendships.changed' }
  | { type: 'stories.catalog-changed' }
  /**
   * Somebody joined, left or was removed from a story, or had their role changed. It goes to the story's
   * owner (every device of theirs): only a nudge to read the collaborators again, like the others.
   */
  | { type: 'story.collaborators-changed'; storyId: string }
  /** A story invitation was sent, answered or withdrawn: a nudge to refetch the open invitations. */
  | { type: 'story-invitations.changed' }
  /**
   * A story gained (or lost) a public version. It goes to the owner and to everybody with permission on
   * it. With no content payload, like the others: it is only a nudge for the client to redo the
   * authoritative GET - the bus is in memory and resends nothing to whoever was offline, so the client
   * also redoes that GET on every reconnection.
   */
  | { type: 'story.published'; storyId: string }
  /**
   * A message arrived in (or left, or was removed from) one of the user's conversations. Again only a
   * nudge: the client reads the inbox and the open conversation over REST, so a message sent while it
   * was offline is simply there on the next read.
   */
  | { type: 'messages.changed' }
  /**
   * The user lost access to a story without deleting it themselves (NSFW moderation: the story was
   * flagged adults-only while they are not age-verified, their verification was revoked, or their
   * account was deactivated). Unlike `stories.catalog-changed` it carries the reason, so the client
   * can explain the removal instead of showing a story that silently vanished.
   */
  | {
      type: 'story.access-revoked';
      storyId: string;
      storyTitle: string;
      reason: 'nsfw-story' | 'verification-revoked' | 'account-deactivated' | 'removed-by-admin';
    }
  /**
   * The user's subscription changed (a payment arrived, a period ran out, it was cancelled): a nudge for the
   * client to read it again. Like the others it carries nothing.
   */
  | { type: 'payments.changed' }
  /**
   * A news post was published. News is public, so this one is broadcast to every open socket instead
   * of one user's: a client watching the feed re-reads it, and one that is not looking ignores the
   * nudge. Like the others it carries nothing.
   */
  | { type: 'news.changed' }
  /**
   * Somebody reacted to a post. Broadcast like `news.changed`, but it carries the post and its fresh
   * counts (with `mine` stripped - whose reaction it was is the reactor's own devices' business, and
   * every watcher keeps its own `mine`): a watching client patches that one post's counts instead of
   * re-reading the whole feed for an emoji.
   */
  | { type: 'news.reaction-changed'; postId: string; summary: NewsPostReactionSummary };

type EventBus = {
  on: (key: string, callback: (event: never) => void) => void;
  off: (key: string, callback: (event: never) => void) => void;
  emit: (key: string, event: RealtimeEvent) => void;
};

export type RealtimeSocket = {
  send: (message: string) => void;
  close?: () => void;
  storyCallbacks?: Map<string, (event: { maxOperationVersion?: number }) => void>;
  realtimeCallback?: (event: RealtimeEvent) => void;
  realtimeUserId?: string;
  stopHeartbeat?: () => void;
};

/** The bus key every open socket also listens on, for the events that are nobody's in particular. */
export const NEWS_BROADCAST_KEY = 'newsUpdate';

/** How often a live socket is reminded the server is still there. The client treats a socket silent for well over twice this as half-open and reconnects. */
export const REALTIME_HEARTBEAT_MS = 30_000;

interface RealtimeSessionDependencies {
  eventBus: EventBus;
  canReadStory: (userId: string, storyId: string, role: 'reader') => Promise<boolean>;
  getReadableStoryIds: (userId: string) => Promise<string[]>;
  logInfo: (message: string, meta: Record<string, unknown>) => void;
  now?: () => number;
  createId?: () => string;
  /** Starts the heartbeat ticks; returns a stop function. Injectable so tests drive ticks by hand. */
  startHeartbeat?: (tick: () => void) => () => void;
  /**
   * Called when a user event found nobody listening (no live socket for that user): the host's
   * chance to wake a registered device instead. Fire-and-forget — failures here must never reach
   * the emit path. Absent, socket-less users simply wait for their next read, as before.
   */
  onWakeUser?: (userId: string, event: RealtimeEvent) => void;
  /** Same, for a broadcast event with socket-less listeners somewhere out there. */
  onWakeBroadcast?: (event: RealtimeEvent) => void;
}

/** Ticket and subscription logic, independent of Elysia's WebSocket adapter. */
export class RealtimeSessionService {
  private readonly tickets = new Map<string, { user: JWTPayload; expiresAt: number }>();
  /** Live sockets per user — the wake gate's "already delivered" check. Maintained at open/close. */
  private readonly socketsByUser = new Map<string, Set<RealtimeSocket>>();
  private readonly now: () => number;
  private readonly createId: () => string;

  constructor(private readonly dependencies: RealtimeSessionDependencies) {
    this.now = dependencies.now ?? Date.now;
    this.createId = dependencies.createId ?? ulid;
  }

  /** Test-only visibility into how many tickets are held, to verify sweeping actually bounds
   *  the Map's growth instead of just re-checking the same public expiry behavior. */
  get pendingTicketCount(): number {
    return this.tickets.size;
  }

  createTicket(user: JWTPayload): string {
    this.sweepExpiredTickets();
    const ticket = this.createId();
    this.tickets.set(ticket, { user, expiresAt: this.now() + 30_000 });
    return ticket;
  }

  /**
   * A ticket that's created but never consumed (client aborts, the WebSocket connection
   * never actually opens) would otherwise stay in `tickets` forever - `takeTicket` only ever
   * removes an entry on a successful connect. Swept opportunistically here instead of on a
   * timer, so the Map's steady-state size tracks recent ticket-creation volume instead of
   * growing unboundedly over the process's uptime.
   */
  private sweepExpiredTickets(): void {
    const now = this.now();
    for (const [ticket, entry] of this.tickets) {
      if (entry.expiresAt <= now) {
        this.tickets.delete(ticket);
      }
    }
  }

  hasValidTicket(ticket: string | undefined): boolean {
    const entry = ticket ? this.tickets.get(ticket) : undefined;
    return !!entry && entry.expiresAt > this.now();
  }

  /** Whether the user has at least one open socket right now (the wake gate's first check). */
  hasLiveSocket(userId: string): boolean {
    return (this.socketsByUser.get(userId)?.size ?? 0) > 0;
  }

  emitUserEvent(userId: string, event: RealtimeEvent): void {
    this.dependencies.eventBus.emit(`userUpdate:${userId}`, event);
    if (!this.hasLiveSocket(userId)) this.dependencies.onWakeUser?.(userId, event);
  }

  /** News belongs to no user: every open socket hears it, so whoever is watching the feed re-reads it. */
  broadcastNewsChanged(): void {
    const event: RealtimeEvent = { type: 'news.changed' };
    this.dependencies.eventBus.emit(NEWS_BROADCAST_KEY, event);
    this.dependencies.onWakeBroadcast?.(event);
  }

  /** A reaction's fresh counts, for every watcher to patch into the one post it names. */
  broadcastNewsReactionChanged(postId: string, summary: NewsPostReactionSummary): void {
    this.dependencies.eventBus.emit(NEWS_BROADCAST_KEY, {
      type: 'news.reaction-changed',
      postId,
      summary,
    });
  }

  private takeTicket(ticket: string | undefined): JWTPayload | null {
    if (!ticket) return null;
    const entry = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    return entry && entry.expiresAt > this.now() ? entry.user : null;
  }

  subscribeToStory(socket: RealtimeSocket, userId: string, storyId: string): void {
    const key = `storyUpdate:${storyId}`;
    const callback = (event: { maxOperationVersion?: number }) =>
      socket.send(
        JSON.stringify({
          type: 'story.changed',
          storyId,
          maxOperationVersion: event.maxOperationVersion,
        }),
      );
    socket.storyCallbacks ??= new Map();
    const previous = socket.storyCallbacks.get(storyId);
    if (previous) this.dependencies.eventBus.off(key, previous);
    socket.storyCallbacks.set(storyId, callback);
    this.dependencies.eventBus.on(key, callback);
    this.dependencies.logInfo('Realtime story subscription created', { userId, storyId });
  }

  async openEvents(socket: RealtimeSocket, ticket: string | undefined): Promise<void> {
    const user = this.takeTicket(ticket);
    if (!user) {
      socket.close?.();
      return;
    }
    const callback = (event: RealtimeEvent) => socket.send(JSON.stringify(event));
    socket.realtimeCallback = callback;
    socket.realtimeUserId = user.userId;
    const userSockets = this.socketsByUser.get(user.userId) ?? new Set();
    userSockets.add(socket);
    this.socketsByUser.set(user.userId, userSockets);
    this.dependencies.eventBus.on(`userUpdate:${user.userId}`, callback);
    this.dependencies.eventBus.on(NEWS_BROADCAST_KEY, callback);
    this.dependencies.logInfo('User joined realtime channel', { userId: user.userId });
    // Every open socket owns its subscription registry, even before its first readable story:
    // a rejected subscribe must read as "not subscribed" instead of "no registry".
    socket.storyCallbacks = new Map();
    try {
      for (const storyId of await this.dependencies.getReadableStoryIds(user.userId)) {
        this.subscribeToStory(socket, user.userId, storyId);
      }
    } catch {
      // A half-subscribed socket is worse than none: the client's `onopen` already fired, so it
      // believes it is live while story nudges never arrive. Roll the subscriptions back and close,
      // so the client reconnects with a fresh ticket instead of waiting on a dead channel.
      this.closeEvents(socket);
      socket.close?.();
      return;
    }
    const sendHeartbeat = () => {
      socket.send(
        JSON.stringify({ type: 'server.heartbeat', sentAt: new Date(this.now()).toISOString() }),
      );
    };
    sendHeartbeat();
    // A half-open socket (NAT timeout, a network drop with no FIN) otherwise looks alive forever
    // while delivering nothing. The ticks let the client notice the silence and reconnect - and a
    // tick that cannot even be sent reaps the socket from this side.
    socket.stopHeartbeat?.();
    const startHeartbeat =
      this.dependencies.startHeartbeat ??
      ((tick: () => void) => {
        const timer = setInterval(tick, REALTIME_HEARTBEAT_MS);
        return () => clearInterval(timer);
      });
    socket.stopHeartbeat = startHeartbeat(() => {
      try {
        sendHeartbeat();
      } catch {
        socket.stopHeartbeat?.();
        socket.close?.();
      }
    });
  }

  async handleEventMessage(socket: RealtimeSocket, message: unknown): Promise<void> {
    const userId = socket.realtimeUserId;
    if (!userId) return;
    let request: { type?: string; storyId?: string };
    try {
      request =
        typeof message === 'string'
          ? JSON.parse(message)
          : (message as { type?: string; storyId?: string });
    } catch {
      return;
    }
    // A JSON `null` (or a primitive frame) is not an object: reading `.type` off it throws
    // instead of being ignored like every other malformed message.
    if (!request || typeof request !== 'object') return;
    if (request.type !== 'subscribe' || !request.storyId) return;
    if (!(await this.dependencies.canReadStory(userId, request.storyId, 'reader'))) return;
    this.subscribeToStory(socket, userId, request.storyId);
  }

  closeEvents(socket: RealtimeSocket): void {
    const userId = socket.realtimeUserId;
    if (userId) {
      const userSockets = this.socketsByUser.get(userId);
      userSockets?.delete(socket);
      if (userSockets && userSockets.size === 0) this.socketsByUser.delete(userId);
    }
    if (userId && socket.realtimeCallback) {
      this.dependencies.eventBus.off(`userUpdate:${userId}`, socket.realtimeCallback);
      this.dependencies.eventBus.off(NEWS_BROADCAST_KEY, socket.realtimeCallback);
    }
    for (const [storyId, callback] of socket.storyCallbacks ?? new Map()) {
      this.dependencies.eventBus.off(`storyUpdate:${storyId}`, callback);
    }
    // The registry dies with the socket: a subscription request arriving after the close must read
    // as "never opened" instead of reusing the previous identity, and a second `openEvents` on the
    // same object must not orphan the first one's listeners.
    socket.realtimeCallback = undefined;
    socket.realtimeUserId = undefined;
    socket.storyCallbacks = undefined;
    socket.stopHeartbeat?.();
    socket.stopHeartbeat = undefined;
    if (userId) this.dependencies.logInfo('User left realtime channel', { userId });
  }
}
