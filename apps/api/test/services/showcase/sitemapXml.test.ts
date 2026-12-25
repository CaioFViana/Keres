import { describe, expect, it } from 'vitest';
import { buildSitemapXml } from '@/services/showcase/sitemapXml';

describe('buildSitemapXml', () => {
  it('writes loc and a date-only lastmod per entry', () => {
    const xml = buildSitemapXml(
      [{ path: '/showcase/story/abc', lastmod: '2026-12-25T10:30:00.000Z' }, { path: '/showcase' }],
      'https://example.test',
    );

    expect(xml).toContain('<loc>https://example.test/showcase/story/abc</loc>');
    expect(xml).toContain('<lastmod>2026-12-25</lastmod>');
    expect(xml).toContain('<loc>https://example.test/showcase</loc>');
    expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  });

  it('escapes XML-special characters in URLs', () => {
    const xml = buildSitemapXml([{ path: '/showcase/author/a&b<c>' }], 'https://example.test');

    expect(xml).toContain('<loc>https://example.test/showcase/author/a&amp;b&lt;c&gt;</loc>');
  });

  it('omits an unparseable lastmod instead of inventing one', () => {
    const xml = buildSitemapXml(
      [{ path: '/showcase', lastmod: 'not-a-date' }],
      'https://example.test',
    );

    expect(xml).not.toContain('<lastmod>');
  });
});
