import { defaultJsonWireCodec } from '../../codec/defaultJsonWireCodec.js';
import type { WireCodec } from '../../ports/WireCodecPort.js';
import type { TransportPort } from '../../ports/TransportPort.js';
import type { PullRequest, PushRequest } from '../../protocol/Transport.js';

/**
 * The optional HTTP transport: a `TransportPort` over `fetch` for hosts that speak HTTP.
 * It reduces the transport work (auth headers, abort signal, JSON plumbing, status handling)
 * to configuration; the codec still decides the wire shape. Zero dependencies — `fetch` is the
 * platform global (Node 18+, browsers, React Native with a fetch polyfill).
 */
export type HttpFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface HttpTransportOptions<
  TWireOperation = unknown,
  TWirePush = unknown,
  TWirePull = unknown,
  TExtras = unknown,
> {
  /** Origin (and optional path prefix) of the sync endpoints, e.g. `https://api.example.com`. */
  readonly baseUrl: string;
  /** Wire mapping. Defaults to the canonical `defaultJsonWireCodec` (no codec work). */
  readonly codec?: WireCodec<TWireOperation, TWirePush, TWirePull, TExtras>;
  /** Transport implementation; injectable for tests and non-standard runtimes. */
  readonly fetchFn?: HttpFetch;
  /** Extra headers per request (auth, protocol version). May be async (token refresh). */
  readonly headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** Push endpoint for a scope. Default: `/sync/{scopeId}`. */
  readonly pushPath?: (scopeId: string) => string;
  /** Pull endpoint for a scope. Default: `{pushPath}/pull`. */
  readonly pullPath?: (scopeId: string) => string;
  /**
   * Maps the codec-encoded pull body to query parameters. Default: scalar fields of a plain
   * object body become parameters; nested values are JSON-encoded.
   */
  readonly pullQuery?: (body: TWirePull) => Record<string, string | number | boolean | undefined>;
}

/** Error thrown for a non-2xx sync response; carries the status and a body excerpt. */
export class HttpTransportError extends Error {
  constructor(
    readonly status: number,
    readonly bodyExcerpt: string,
  ) {
    super(`Sync HTTP ${status}: ${bodyExcerpt}`);
    this.name = 'HttpTransportError';
  }
}

function defaultPullQuery(body: unknown): Record<string, string | number | boolean | undefined> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const query: Record<string, string | number | boolean | undefined> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (value === undefined || value instanceof AbortSignal) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      query[key] = value;
    } else {
      query[key] = JSON.stringify(value);
    }
  }
  return query;
}

export function createHttpTransport<TExtras = unknown>(
  options: HttpTransportOptions<unknown, unknown, unknown, TExtras>,
): TransportPort<TExtras> {
  const codec = (options.codec ?? defaultJsonWireCodec) as WireCodec<
    unknown,
    unknown,
    unknown,
    TExtras
  >;
  const fetchFn: HttpFetch = options.fetchFn ?? (globalThis.fetch as unknown as HttpFetch);
  const base = options.baseUrl.replace(/\/+$/, '');
  const pushPathFor = options.pushPath ?? ((scopeId: string) => `/sync/${scopeId}`);
  const pullPathFor = options.pullPath ?? ((scopeId: string) => `${pushPathFor(scopeId)}/pull`);

  const request = async (
    url: string,
    init: { method: string; body?: unknown; signal?: AbortSignal },
  ): Promise<unknown> => {
    const response = await fetchFn(url, {
      method: init.method,
      headers: {
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options.headers ? await options.headers() : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
    if (!response.ok) {
      throw new HttpTransportError(response.status, (await response.text()).slice(0, 200));
    }
    return response.json();
  };

  return {
    push: async (req: PushRequest) => {
      const raw = await request(`${base}${pushPathFor(req.scopeId)}`, {
        method: 'POST',
        body: codec.encodePush(req),
        signal: req.signal,
      });
      return codec.decodePush(raw);
    },
    pull: async (req: PullRequest<TExtras>) => {
      const encoded = codec.encodePull(req);
      const query = options.pullQuery ? options.pullQuery(encoded) : defaultPullQuery(encoded);
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) params.set(key, String(value));
      }
      const qs = params.toString();
      const raw = await request(`${base}${pullPathFor(req.scopeId)}${qs ? `?${qs}` : ''}`, {
        method: 'GET',
        signal: req.signal,
      });
      return codec.decodePull(raw);
    },
  };
}
