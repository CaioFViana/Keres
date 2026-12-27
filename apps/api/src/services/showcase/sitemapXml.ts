/** One URL of the sitemap: a canonical public path and its last-modified instant, when known. */
export interface SitemapEntry {
  path: string;
  lastmod?: string;
}

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

/** The date-only form crawlers expect; an unparseable instant is omitted, never invented. */
function lastmodDate(value: string | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/**
 * The sitemap document for one origin (see docs/structure/seo.md): canonical public URLs
 * only - never asset prefixes, never reader duplicates of a story page.
 */
export function buildSitemapXml(entries: readonly SitemapEntry[], origin: string): string {
  const urls = entries
    .map((entry) => {
      const lastmod = lastmodDate(entry.lastmod);
      const lines = [`    <loc>${escapeXml(`${origin}${entry.path}`)}</loc>`];
      if (lastmod) lines.push(`    <lastmod>${lastmod}</lastmod>`);
      return `  <url>\n${lines.join('\n')}\n  </url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
