import { describe, expect, it } from 'vitest';
import { createHttpTransport, HttpTransportError, type HttpFetch } from '../adapters/http/index.js';

interface FetchCall {
  url: string;
  init?: Parameters<HttpFetch>[1];
}

/**
 * The optional HTTP transport against a scripted fetch: canonical paths and query, codec
 * encode/decode on both verbs, auth headers, abort signal passthrough and status errors.
 */

function scriptedFetch(responses: Array<{ status?: number; body: unknown }>): {
  fetchFn: HttpFetch;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  let index = 0;
  const fetchFn: HttpFetch = async (input, init) => {
    calls.push({ url: input, init });
    const next = responses[index++] ?? { body: {} };
    const status = next.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => next.body,
      text: async () => JSON.stringify(next.body),
    };
  };
  return { fetchFn, calls };
}

describe('createHttpTransport', () => {
  it('posts the canonical push body and decodes the result', async () => {
    const { fetchFn, calls } = scriptedFetch([
      { body: { processed: 1, maxOperationVersion: 5, applied: [], conflicts: [] } },
    ]);
    const transport = createHttpTransport({
      baseUrl: 'https://api.example.test/',
      fetchFn,
      headers: () => ({ authorization: 'Bearer token-1' }),
    });
    const signal = new AbortController().signal;
    const result = await transport.push({
      scopeId: 'scope-1',
      operations: [
        {
          entity: 'Todo',
          id: 'todo-1',
          type: 'create',
          version: 1,
          operationTime: '2026-12-11T10:00:00.000Z',
          data: { title: 'Ship' },
        },
      ],
      clientId: 'client-1',
      protocolVersion: 1,
      signal,
    });

    expect(result).toMatchObject({ processed: 1, maxOperationVersion: 5 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.example.test/sync/scope-1');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.signal).toBe(signal);
    expect(calls[0]?.init?.headers).toMatchObject({
      'content-type': 'application/json',
      authorization: 'Bearer token-1',
    });
    expect(JSON.parse(calls[0]?.init?.body ?? '{}').operations[0]).toMatchObject({
      entity: 'Todo',
      id: 'todo-1',
      type: 'create',
    });
  });

  it('gets the pull endpoint with scalar query fields and decodes the page', async () => {
    const { fetchFn, calls } = scriptedFetch([
      {
        body: {
          operations: [],
          maxOperationVersion: 7,
          nextCursor: 7,
          hasMore: false,
        },
      },
    ]);
    const transport = createHttpTransport({ baseUrl: 'https://api.example.test', fetchFn });
    const page = await transport.pull({
      scopeId: 'scope-1',
      cursor: 3,
      limit: 500,
      clientId: 'client-1',
      protocolVersion: 1,
    });

    expect(page.nextCursor).toBe(7);
    expect(calls[0]?.url).toBe(
      'https://api.example.test/sync/scope-1/pull?scopeId=scope-1&cursor=3&limit=500&clientId=client-1&protocolVersion=1',
    );
    expect(calls[0]?.init?.method).toBe('GET');
  });

  it('throws HttpTransportError with the status on a non-2xx response', async () => {
    const { fetchFn } = scriptedFetch([
      { status: 500, body: { message: 'boom' } },
      { status: 500, body: { message: 'boom' } },
    ]);
    const transport = createHttpTransport({ baseUrl: 'https://api.example.test', fetchFn });

    await expect(
      transport.push({
        scopeId: 'scope-1',
        operations: [],
        clientId: 'client-1',
        protocolVersion: 1,
      }),
    ).rejects.toBeInstanceOf(HttpTransportError);
    await expect(
      transport.push({
        scopeId: 'scope-1',
        operations: [],
        clientId: 'client-1',
        protocolVersion: 1,
      }),
    ).rejects.toMatchObject({ status: 500 });
  });

  it('honours custom paths and a custom pull query', async () => {
    const { fetchFn, calls } = scriptedFetch([
      { body: { operations: [], maxOperationVersion: 0, nextCursor: 0, hasMore: false } },
    ]);
    const transport = createHttpTransport({
      baseUrl: 'https://api.example.test',
      fetchFn,
      pushPath: (scopeId) => `/v2/scopes/${scopeId}/events`,
      pullQuery: (body) => ({ after: (body as { cursor: number }).cursor }),
    });

    await transport.pull({
      scopeId: 'scope-9',
      cursor: 11,
      limit: 50,
      clientId: 'client-1',
      protocolVersion: 1,
    });

    expect(calls[0]?.url).toBe('https://api.example.test/v2/scopes/scope-9/events/pull?after=11');
  });
});
