import { escapeHtml } from '@keres/shared';
import { describe, expect, it } from 'vitest';
import {
  bareResponse,
  clientAddress,
  contentSecurityPolicy,
  htmlHeaders,
  htmlResponse,
  newNonce,
  seeOther,
} from '../../src/pages/http';

describe('page http helpers', () => {
  it('escapes every HTML-sensitive character', () => {
    expect(escapeHtml(`a & b <c> "d" 'e'`)).toBe('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;');
    expect(escapeHtml('plain')).toBe('plain');
  });

  it('builds the security policy around the nonce, camera only where granted', () => {
    expect(contentSecurityPolicy('abc')).toContain("script-src 'nonce-abc'");
    expect(htmlHeaders('abc')['permissions-policy']).toContain('camera=()');
    expect(htmlHeaders('abc', { camera: true })['permissions-policy']).toContain('camera=(self)');
    expect(newNonce()).toMatch(/^[A-Za-z0-9+/]+==$/);
  });

  it('answers html, bare and redirect responses with their headers', async () => {
    const page = htmlResponse(201, '<p>x</p>', 'n', { headers: { 'x-test': '1' } });
    expect(page.status).toBe(201);
    expect(page.headers.get('x-test')).toBe('1');
    expect(await page.text()).toBe('<p>x</p>');

    const bare = bareResponse(204);
    expect(bare.status).toBe(204);
    expect(bare.headers.get('cache-control')).toBe('no-store');

    const redirect = seeOther('/next', ['sid=1; Path=/', 'theme=en']);
    expect(redirect.status).toBe(303);
    expect(redirect.headers.get('location')).toBe('/next');
    expect(redirect.headers.getSetCookie()).toEqual(['sid=1; Path=/', 'theme=en']);
    expect(seeOther('/plain').headers.getSetCookie()).toEqual([]);
  });

  it('counts by the rightmost forwarded address, truncated', () => {
    const forwarded = new Request('http://x/', {
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.9' },
    });
    expect(clientAddress(forwarded)).toBe('203.0.113.9');
    expect(clientAddress(new Request('http://x/'))).toBe('direct');
    const long = new Request('http://x/', {
      headers: { 'x-forwarded-for': 'a'.repeat(100) },
    });
    expect(clientAddress(long)).toHaveLength(64);
  });
});
