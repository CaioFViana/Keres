import { getApp } from './app';

/**
 * The signed-events delivery every connector-shaped test helper speaks: sign a `{ events }` JSON
 * body with the scheme's headers, optionally forge or tamper one piece at a time, and POST it to
 * the events route. The age-verification and payments helpers (`ageVerificationEvents.ts`,
 * `paymentEvents.ts`) differ only in their signing scheme, key, path and direction, so they are
 * thin bindings over this one implementation.
 */
export interface SignEventsOptions<Direction extends string> {
  /** Signs with a key the server does not know. */
  forged?: boolean;
  secret?: string;
  /** What is sent, when it is not the JSON of `{ events }`. */
  rawBody?: string;
  /** What is signed, when it is not what is sent: a body changed on the way. */
  signedBody?: string;
  direction?: Direction;
  /** Headers of the signature to change or drop (`undefined` drops it). */
  headers?: Record<string, string | undefined>;
  /** The time the message says it was made, in milliseconds. */
  at?: number;
}

export interface SignedEventsRequest {
  body: string;
  headers: Record<string, string>;
  nonce: string;
}

export type SignRequestHeaders<Direction extends string> = (
  secret: string,
  parts: { direction: Direction; method: string; path: string; body: string },
  now?: number,
) => Record<string, string>;

export interface SignedEventsClient<Direction extends string> {
  signEvents: (
    events: Record<string, unknown>[],
    options?: SignEventsOptions<Direction>,
  ) => SignedEventsRequest;
  sendEvents: (request: Pick<SignedEventsRequest, 'body' | 'headers'>) => Promise<{
    status: number;
    data: any;
    headers: Headers;
    text: string;
  }>;
  postEvents: (
    events: Record<string, unknown>[],
    options?: SignEventsOptions<Direction>,
  ) => Promise<{
    status: number;
    data: any;
    headers: Headers;
    text: string;
    nonce: string;
  }>;
}

export function createSignedEventsClient<Direction extends string>(config: {
  signRequestHeaders: SignRequestHeaders<Direction>;
  /** The key the server checks this scheme's events with, read by the binding at load. */
  secret: string;
  path: string;
  defaultDirection: Direction;
}): SignedEventsClient<Direction> {
  const signEvents: SignedEventsClient<Direction>['signEvents'] = (events, options = {}) => {
    const body = options.rawBody ?? JSON.stringify({ events });
    const secret = options.forged ? 'x'.repeat(40) : (options.secret ?? config.secret);
    const signed = config.signRequestHeaders(
      secret,
      {
        direction: options.direction ?? config.defaultDirection,
        method: 'POST',
        path: config.path,
        body: options.signedBody ?? body,
      },
      options.at,
    );
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    for (const [name, value] of Object.entries({ ...signed, ...options.headers })) {
      if (value !== undefined) headers[name] = value;
    }
    return { body, headers, nonce: signed['x-keres-nonce']! };
  };

  /** Sends a request to the events route as it is - the same one twice is a replay. */
  const sendEvents: SignedEventsClient<Direction>['sendEvents'] = async (request) => {
    const app = await getApp();
    const response = await app.handle(
      new Request(`http://localhost${config.path}`, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
      }),
    );
    const text = await response.text();
    let data: any = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    return { status: response.status, data, headers: response.headers, text };
  };

  /** Delivers events to the server the way a connector does, and returns what the server answered. */
  const postEvents: SignedEventsClient<Direction>['postEvents'] = async (events, options = {}) => {
    const request = signEvents(events, options);
    return { ...(await sendEvents(request)), nonce: request.nonce };
  };

  return { signEvents, sendEvents, postEvents };
}
