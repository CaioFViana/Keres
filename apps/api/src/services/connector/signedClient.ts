import type { ZodType } from 'zod';

/**
 * The signed HTTP client both connector schemes speak: every request signed, every answer
 * checked - signed, recent, for this request - before a byte of it is read, then bounded, parsed
 * and validated against the schema of that call. A redirect is never followed (it would carry the
 * signed request somewhere the operator did not name), and the time spent is limited.
 *
 * The payments and age-verification connectors each carried a copy of this class, identical but
 * for their signing scheme, error type and message noun. The scheme (sign/verify functions and
 * header names) and the binding (direction, noun, error factory) are the only differences, so
 * they arrive as parameters; each connector keeps a thin subclass preserving its public names.
 */

/** What went wrong in a signed call, in a few kinds the callers can tell apart. */
export type SignedFailure =
  | 'transport'
  | 'timeout'
  | 'signature'
  | 'status'
  | 'invalid'
  | 'too-large';

/** The most a service may answer with: an answer is a few hundred bytes. */
export const MAX_RESPONSE_BYTES = 1024 * 1024;

export interface SignedClientOptions {
  /** Where the service is. A path in it is kept: the contract's paths are added after it. */
  baseUrl: string;
  /** The key Keres signs with (the first) and the keys it checks answers with (all of them, for a key being replaced). */
  secrets: readonly string[];
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** One scheme's signing surface: the two schemes sign and verify identically shaped requests. */
export interface SignedClientScheme<Direction extends string> {
  signRequestHeaders: (
    secret: string,
    parts: { direction: Direction; method: string; path: string; body: string },
    now?: number,
  ) => Record<string, string>;
  verifyResponse: (input: {
    requestNonce: string;
    status: number;
    headers: Record<string, string | undefined>;
    body: string;
    secrets: readonly string[];
    now?: number;
  }) => { ok: true } | { ok: false; reason: string };
  headerNonce: string;
  headerTimestamp: string;
  headerSignature: string;
}

export interface SignedClientBinding<Direction extends string> {
  scheme: SignedClientScheme<Direction>;
  direction: Direction;
  /** How the service is named in error messages: `payment connector`, `age-verification service`. */
  noun: string;
  makeError: (message: string, failure: SignedFailure, status?: number) => Error;
}

export class SignedClientCore<Direction extends string> {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly options: SignedClientOptions,
    private readonly binding: SignedClientBinding<Direction>,
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private urlFor(path: string): string {
    const base = this.options.baseUrl.endsWith('/')
      ? this.options.baseUrl
      : `${this.options.baseUrl}/`;
    return new URL(path.replace(/^\//, ''), base).toString();
  }

  /**
   * `path` is the contract's own (`/v1/methods?currency=BRL`), which is also what is signed - not the address after a
   * proxy has had its way with it.
   */
  async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    schema: ZodType<T>,
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const { scheme, noun, makeError } = this.binding;
    const payload = body === undefined ? '' : JSON.stringify(body);
    const signed = scheme.signRequestHeaders(
      this.options.secrets[0],
      { direction: this.binding.direction, method, path, body: payload },
      this.now(),
    );
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...(payload ? { 'content-type': 'application/json' } : {}),
      ...extraHeaders,
      ...signed,
    };

    let response: Response;
    try {
      response = await this.fetchImpl(this.urlFor(path), {
        method,
        headers,
        body: payload || undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw makeError(
        timedOut
          ? `The ${noun} did not answer in ${this.options.timeoutMs} ms.`
          : `The ${noun} could not be reached.`,
        timedOut ? 'timeout' : 'transport',
      );
    }

    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > MAX_RESPONSE_BYTES) {
      throw makeError(`The ${noun} answered with too much.`, 'too-large');
    }
    const text = await response.text().catch(() => '');
    if (text.length > MAX_RESPONSE_BYTES) {
      throw makeError(`The ${noun} answered with too much.`, 'too-large');
    }

    const verdict = scheme.verifyResponse({
      requestNonce: signed[scheme.headerNonce],
      status: response.status,
      headers: {
        [scheme.headerTimestamp]: response.headers.get(scheme.headerTimestamp) ?? undefined,
        [scheme.headerSignature]: response.headers.get(scheme.headerSignature) ?? undefined,
      },
      body: text,
      secrets: this.options.secrets,
      now: this.now(),
    });
    if (!verdict.ok) {
      // Nothing of an answer that is not proven to be the service's is used - not even to say what it was.
      throw makeError(
        `The ${noun}'s answer was refused (${verdict.reason}).`,
        'signature',
        response.status,
      );
    }
    if (!response.ok) {
      throw makeError(`The ${noun} answered ${response.status}.`, 'status', response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw makeError(`The ${noun} did not answer in JSON.`, 'invalid');
    }
    const checked = schema.safeParse(parsed);
    if (!checked.success) {
      const first = checked.error.issues[0];
      throw makeError(
        `The ${noun}'s answer is not what the contract says (${first?.path.join('.') || 'body'}: ${first?.message ?? 'invalid'}).`,
        'invalid',
      );
    }
    return checked.data;
  }
}
