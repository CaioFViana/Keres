import { describe, expect, it } from 'vitest';
import {
  createSigning,
  newNonce,
  NonceCache,
  safeEqual,
  sha256Hex,
  withinWindow,
  MAX_CLOCK_SKEW_SECONDS,
} from '../../utils/signing';

const SECRET = 'test-secret';
const NOW = 1_700_000_100_000;

function bound() {
  return createSigning<'keres-to-test' | 'test-to-keres'>('KERES-TEST-V1');
}

const parts = {
  direction: 'keres-to-test' as const,
  method: 'POST',
  path: '/v1/things?x=1',
  timestamp: 1_700_000_000,
  nonce: 'abc123',
  body: '{"a":1}',
};

describe('canonical strings', () => {
  it('pins the request shape byte for byte', () => {
    expect(bound().canonicalRequest(parts)).toBe(
      [
        'KERES-TEST-V1',
        'keres-to-test',
        'POST',
        '/v1/things?x=1',
        '1700000000',
        'abc123',
        sha256Hex(parts.body),
      ].join('\n'),
    );
  });

  it('pins the response shape byte for byte', () => {
    expect(
      bound().canonicalResponse({
        requestNonce: 'abc123',
        status: 201,
        timestamp: 1_700_000_001,
        body: 'created',
      }),
    ).toBe(
      ['KERES-TEST-V1', 'response', 'abc123', '201', '1700000001', sha256Hex('created')].join('\n'),
    );
  });

  it('hashes binary bodies and empty bodies alike', () => {
    const bytes = new TextEncoder().encode('{"a":1}');
    expect(bound().canonicalRequest({ ...parts, body: bytes })).toBe(
      bound().canonicalRequest(parts),
    );
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('sign and verify', () => {
  it('round-trips a request through the headers', () => {
    const signing = bound();
    const headers = signing.signRequestHeaders(
      SECRET,
      { direction: 'keres-to-test', method: 'POST', path: '/v1/things?x=1', body: parts.body },
      NOW,
    );
    expect(headers['x-keres-timestamp']).toBe(String(Math.floor(NOW / 1000)));
    expect(headers['x-keres-nonce']).toHaveLength(32);
    const verdict = signing.verifyRequest({
      direction: 'keres-to-test',
      method: 'POST',
      path: '/v1/things?x=1',
      headers,
      body: parts.body,
      secrets: [SECRET],
      nonces: new NonceCache(),
      now: NOW,
    });
    expect(verdict).toEqual({ ok: true });
  });

  it('round-trips a response and binds it to the request nonce', () => {
    const signing = bound();
    const headers = signing.signResponseHeaders(
      SECRET,
      { requestNonce: 'abc123', status: 200, body: 'fine' },
      NOW,
    );
    const ok = signing.verifyResponse({
      requestNonce: 'abc123',
      status: 200,
      headers,
      body: 'fine',
      secrets: [SECRET],
      now: NOW,
    });
    expect(ok).toEqual({ ok: true });
    const wrongNonce = signing.verifyResponse({
      requestNonce: 'other-nonce',
      status: 200,
      headers,
      body: 'fine',
      secrets: [SECRET],
      now: NOW,
    });
    expect(wrongNonce).toEqual({ ok: false, reason: 'signature' });
  });

  it('never validates under another scheme, even with the same key', () => {
    const other = createSigning<'keres-to-test'>('KERES-OTHER-V1');
    const headers = other.signRequestHeaders(
      SECRET,
      { direction: 'keres-to-test', method: 'POST', path: '/v1/things?x=1', body: parts.body },
      NOW,
    );
    const verdict = bound().verifyRequest({
      direction: 'keres-to-test',
      method: 'POST',
      path: '/v1/things?x=1',
      headers,
      body: parts.body,
      secrets: [SECRET],
      nonces: new NonceCache(),
      now: NOW,
    });
    expect(verdict).toEqual({ ok: false, reason: 'signature' });
  });

  it('accepts a rotated-out secret, second in line', () => {
    const signing = bound();
    const headers = signing.signRequestHeaders(
      'old-secret',
      { direction: 'keres-to-test', method: 'GET', path: '/v1/things', body: '' },
      NOW,
    );
    const verdict = signing.verifyRequest({
      direction: 'keres-to-test',
      method: 'GET',
      path: '/v1/things',
      headers,
      body: '',
      secrets: ['new-secret', 'old-secret'],
      nonces: new NonceCache(),
      now: NOW,
    });
    expect(verdict).toEqual({ ok: true });
  });
});

describe('rejections', () => {
  const signing = bound();

  function verify(overrides: Partial<Parameters<typeof signing.verifyRequest>[0]>) {
    const headers = signing.signRequestHeaders(
      SECRET,
      { direction: 'keres-to-test', method: 'POST', path: '/v1/things?x=1', body: parts.body },
      NOW,
    );
    return signing.verifyRequest({
      direction: 'keres-to-test',
      method: 'POST',
      path: '/v1/things?x=1',
      headers,
      body: parts.body,
      secrets: [SECRET],
      nonces: new NonceCache(),
      now: NOW,
      ...overrides,
    });
  }

  it('names the missing or malformed pieces', () => {
    expect(verify({ headers: {} })).toEqual({ ok: false, reason: 'missing' });
    expect(
      verify({
        headers: { 'x-keres-timestamp': 'soon', 'x-keres-nonce': 'n', 'x-keres-signature': 's' },
      }),
    ).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(verify({ body: '{"a":2}' })).toEqual({ ok: false, reason: 'signature' });
  });

  it('refuses a replayed nonce, and a stale timestamp either way', () => {
    const nonces = new NonceCache();
    const headers = signing.signRequestHeaders(
      SECRET,
      { direction: 'keres-to-test', method: 'POST', path: '/v1/things?x=1', body: parts.body },
      NOW,
    );
    const attempt = () =>
      signing.verifyRequest({
        direction: 'keres-to-test',
        method: 'POST',
        path: '/v1/things?x=1',
        headers,
        body: parts.body,
        secrets: [SECRET],
        nonces,
        now: NOW,
      });
    expect(attempt()).toEqual({ ok: true });
    expect(attempt()).toEqual({ ok: false, reason: 'replay' });
    expect(verify({ now: NOW + (MAX_CLOCK_SKEW_SECONDS + 1) * 1000 })).toEqual({
      ok: false,
      reason: 'stale',
    });
  });
});

describe('NonceCache and helpers', () => {
  it('remembers a nonce inside the window and forgets it after', () => {
    const cache = new NonceCache();
    const t0 = 1_700_000_000_000;
    expect(cache.replayed('n1', t0)).toBe(false);
    expect(cache.replayed('n1', t0)).toBe(true);
    // Past the time-to-live (twice the skew window, plus slack) the entry is swept.
    expect(cache.replayed('n1', t0 + (MAX_CLOCK_SKEW_SECONDS * 2 + 61) * 1000)).toBe(false);
  });

  it('bounds its memory by dropping the oldest entries', () => {
    const cache = new NonceCache(600_000, 3);
    for (let i = 0; i < 5; i += 1) {
      cache.replayed(`nonce-${i}`, 1_700_000_000_000 + i);
    }
    expect(cache.size).toBeLessThanOrEqual(3);
    expect(cache.replayed('nonce-0', 1_700_000_000_000)).toBe(false);
  });

  it('withinWindow is inclusive of the edge', () => {
    expect(withinWindow(1_000, (1_000 + MAX_CLOCK_SKEW_SECONDS) * 1000)).toBe(true);
    expect(withinWindow(1_000, (1_000 + MAX_CLOCK_SKEW_SECONDS + 1) * 1000)).toBe(false);
  });

  it('safeEqual agrees on equality only', () => {
    expect(safeEqual('same', 'same')).toBe(true);
    expect(safeEqual('same', 'different')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });

  it('newNonce mints distinct 32-character values', () => {
    const a = newNonce();
    const b = newNonce();
    expect(a).toHaveLength(32);
    expect(a).not.toBe(b);
  });
});
