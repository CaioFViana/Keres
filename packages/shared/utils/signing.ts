import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The connector signing scheme, once: how Keres and a connector service prove to each other
 * that a message is theirs. Two schemes exist (payments `KERES-CONNECT-V1`, age verification
 * `KERES-AGE-V1`) - identical but for the tag and the direction words - so each service binds
 * this core with its scheme instead of carrying a copy that drifts. A signature under one scheme
 * is never valid under the other, even with the same key, because the scheme names the
 * canonical string.
 *
 * Server-side only, and imported by path (`@keres/shared/utils/signing`), never through the
 * barrel: it needs `node:crypto`, which no client bundle may reach.
 *
 * Every request and every answer is signed with HMAC-SHA256 over a canonical string that names what it protects:
 * the direction (so a message of one kind cannot be passed off as the other), the method and the logical path (not
 * the address as a proxy rewrote it), a timestamp, a random nonce and the SHA-256 of the body. An answer also names
 * the nonce of the request it answers, so it cannot be replayed for another. The two directions use different keys.
 *
 * What that buys: an attacker who sees or alters traffic - even on a network with no TLS - cannot forge a request,
 * change a body, replay an old message (the timestamp is held to a short window and a nonce is accepted once) or turn
 * a request into an answer. What it does not buy is confidentiality: use TLS for that. The checks run in an order that
 * keeps unauthenticated callers from costing anything: shape, then time, then signature, and only then the nonce.
 */

export const SIGNATURE_PREFIX = 'v1=';
export const HEADER_TIMESTAMP = 'x-keres-timestamp';
export const HEADER_NONCE = 'x-keres-nonce';
export const HEADER_SIGNATURE = 'x-keres-signature';

/** How far a message's clock may be from ours, either way. */
export const MAX_CLOCK_SKEW_SECONDS = 300;

const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const TIMESTAMP_PATTERN = /^\d{1,12}$/;

export const sha256Hex = (body: string | Uint8Array): string =>
  createHash('sha256').update(body).digest('hex');

export const newNonce = (): string => randomBytes(24).toString('base64url');

/** Compares two secrets without leaking, through timing, how much of one matched the other. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  );
}

export interface RequestParts<Direction extends string = string> {
  direction: Direction;
  method: string;
  /** The logical path with its query string, as the contract names it (`/v1/methods?currency=BRL`). */
  path: string;
  timestamp: number;
  nonce: string;
  body: string | Uint8Array;
}

export interface ResponseParts {
  /** The nonce of the request this answers. */
  requestNonce: string;
  status: number;
  timestamp: number;
  body: string | Uint8Array;
}

export type Rejection = 'missing' | 'malformed' | 'stale' | 'signature' | 'replay';

export type Verdict = { ok: true } | { ok: false; reason: Rejection };

/** Remembers the nonces seen in the window, so a message is accepted once. Bounded: the oldest are dropped first. */
export class NonceCache {
  private readonly seenAt = new Map<string, number>();

  constructor(
    private readonly ttlMs = (MAX_CLOCK_SKEW_SECONDS * 2 + 60) * 1000,
    private readonly maxEntries = 50_000,
  ) {}

  /** True when `nonce` was already seen (a replay); otherwise remembers it and returns false. */
  replayed(nonce: string, now: number): boolean {
    this.sweep(now);
    if (this.seenAt.has(nonce)) return true;
    if (this.seenAt.size >= this.maxEntries) {
      const oldest = this.seenAt.keys().next().value;
      if (oldest !== undefined) this.seenAt.delete(oldest);
    }
    this.seenAt.set(nonce, now);
    return false;
  }

  private sweep(now: number): void {
    for (const [nonce, at] of this.seenAt) {
      if (now - at <= this.ttlMs) break;
      this.seenAt.delete(nonce);
    }
  }

  get size(): number {
    return this.seenAt.size;
  }
}

const headerOf = (headers: Record<string, string | undefined>, name: string) => headers[name];

/** Whether `timestamp` (seconds) is within the allowed distance of `now` (ms). */
export function withinWindow(timestamp: number, now: number, skewSeconds = MAX_CLOCK_SKEW_SECONDS) {
  return Math.abs(Math.floor(now / 1000) - timestamp) <= skewSeconds;
}

export interface VerifyRequestInput<Direction extends string = string> {
  direction: Direction;
  method: string;
  path: string;
  /** Lower-cased names. */
  headers: Record<string, string | undefined>;
  body: string | Uint8Array;
  secrets: readonly string[];
  nonces: NonceCache;
  now?: number;
}

export interface VerifyResponseInput {
  requestNonce: string;
  status: number;
  headers: Record<string, string | undefined>;
  body: string | Uint8Array;
  secrets: readonly string[];
  now?: number;
}

/** Binds the scheme tag: one namespace per scheme, so the two can never be mixed by accident. */
export function createSigning<Direction extends string = string>(scheme: string) {
  const canonicalRequest = (parts: RequestParts<Direction>): string =>
    [
      scheme,
      parts.direction,
      parts.method.toUpperCase(),
      parts.path,
      String(parts.timestamp),
      parts.nonce,
      sha256Hex(parts.body),
    ].join('\n');

  const canonicalResponse = (parts: ResponseParts): string =>
    [
      scheme,
      'response',
      parts.requestNonce,
      String(parts.status),
      String(parts.timestamp),
      sha256Hex(parts.body),
    ].join('\n');

  const sign = (secret: string, canonical: string): string =>
    `${SIGNATURE_PREFIX}${createHmac('sha256', secret).update(canonical).digest('hex')}`;

  /** Whether `header` is the signature of `canonical` under any of `secrets` (the current one, then the previous). */
  function signatureMatches(
    secrets: readonly string[],
    canonical: string,
    header: string | undefined,
  ): boolean {
    if (!header?.startsWith(SIGNATURE_PREFIX)) return false;
    const received = Buffer.from(header);
    let matched = false;
    // Every secret is tried, whatever came before, so the time taken does not say which one fit.
    for (const secret of secrets) {
      const expected = Buffer.from(sign(secret, canonical));
      if (expected.length === received.length && timingSafeEqual(expected, received))
        matched = true;
    }
    return matched;
  }

  /** Checks a request that arrives (the peer's events). The reason is for the log, never for the caller. */
  function verifyRequest(input: VerifyRequestInput<Direction>): Verdict {
    const now = input.now ?? Date.now();
    const timestampText = headerOf(input.headers, HEADER_TIMESTAMP);
    const nonce = headerOf(input.headers, HEADER_NONCE);
    const signature = headerOf(input.headers, HEADER_SIGNATURE);
    if (!timestampText || !nonce || !signature) return { ok: false, reason: 'missing' };
    if (!TIMESTAMP_PATTERN.test(timestampText) || !NONCE_PATTERN.test(nonce)) {
      return { ok: false, reason: 'malformed' };
    }
    const timestamp = Number(timestampText);
    if (!withinWindow(timestamp, now)) return { ok: false, reason: 'stale' };
    const canonical = canonicalRequest({
      direction: input.direction,
      method: input.method,
      path: input.path,
      timestamp,
      nonce,
      body: input.body,
    });
    if (!signatureMatches(input.secrets, canonical, signature)) {
      return { ok: false, reason: 'signature' };
    }
    // Only a message that proved itself is remembered: strangers cannot fill the cache.
    if (input.nonces.replayed(nonce, now)) return { ok: false, reason: 'replay' };
    return { ok: true };
  }

  /** Checks an answer to a request of ours: signed, recent, for this request and no other. */
  function verifyResponse(input: VerifyResponseInput): Verdict {
    const now = input.now ?? Date.now();
    const timestampText = headerOf(input.headers, HEADER_TIMESTAMP);
    const signature = headerOf(input.headers, HEADER_SIGNATURE);
    if (!timestampText || !signature) return { ok: false, reason: 'missing' };
    if (!TIMESTAMP_PATTERN.test(timestampText)) return { ok: false, reason: 'malformed' };
    const timestamp = Number(timestampText);
    if (!withinWindow(timestamp, now)) return { ok: false, reason: 'stale' };
    const canonical = canonicalResponse({
      requestNonce: input.requestNonce,
      status: input.status,
      timestamp,
      body: input.body,
    });
    return signatureMatches(input.secrets, canonical, signature)
      ? { ok: true }
      : { ok: false, reason: 'signature' };
  }

  /** The headers of a request of ours. */
  function signRequestHeaders(
    secret: string,
    parts: Omit<RequestParts<Direction>, 'timestamp' | 'nonce'>,
    now = Date.now(),
  ): Record<string, string> {
    const timestamp = Math.floor(now / 1000);
    const nonce = newNonce();
    return {
      [HEADER_TIMESTAMP]: String(timestamp),
      [HEADER_NONCE]: nonce,
      [HEADER_SIGNATURE]: sign(secret, canonicalRequest({ ...parts, timestamp, nonce })),
    };
  }

  /** The headers of an answer (what the peer sends; here so the tests can use it). */
  function signResponseHeaders(
    secret: string,
    parts: Omit<ResponseParts, 'timestamp'>,
    now = Date.now(),
  ): Record<string, string> {
    const timestamp = Math.floor(now / 1000);
    return {
      [HEADER_TIMESTAMP]: String(timestamp),
      [HEADER_SIGNATURE]: sign(secret, canonicalResponse({ ...parts, timestamp })),
    };
  }

  return {
    SIGNATURE_SCHEME: scheme,
    canonicalRequest,
    canonicalResponse,
    sign,
    signatureMatches,
    verifyRequest,
    verifyResponse,
    signRequestHeaders,
    signResponseHeaders,
  };
}
