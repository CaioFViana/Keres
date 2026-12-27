/**
 * The per-page head tags of a public page (see docs/structure/seo.md, decision 3): the SPA
 * shell keeps its static tags as fallback, and a public route replaces them with its own
 * before the HTML leaves - so a crawler that never runs JavaScript (social previews above
 * all) still reads this story's, author's or post's title, description and card image.
 */
export interface HeadInjection {
  title?: string;
  description?: string;
  /** Open Graph type: `article` for stories and posts, `profile` for authors, else `website`. */
  type?: string;
  /** Absolute URL of the page itself. */
  url: string;
  /** Absolute URL of the generated card image. */
  imageUrl?: string;
  /** Absolute canonical URL, when it differs from the page (the reader points at its story). */
  canonicalUrl?: string;
  /** Delivery-cache discriminator: the same shell with a different head is a different page. */
  cacheToken: string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

function metaAttr(name: string, content: string, attribute: 'name' | 'property'): string {
  return `<meta ${attribute}="${name}" content="${escapeHtml(content)}" />`;
}

/**
 * Rewrites a shell's head in place: the title text, the description meta (replaced when
 * the shell has one, inserted when it does not), and a fresh Open Graph/Twitter block -
 * any static `og:*`/`twitter:*` the shell shipped is dropped first, so exactly one block
 * (the route's own) is ever served.
 */
export function injectHead(html: string, head: HeadInjection): string {
  let out = html.replace(/<meta\s+[^>]*\b(?:property|name)="(?:og|twitter):[^>]*>\s*/g, '');
  out = out.replace(/<link\s+[^>]*\brel="canonical"[^>]*>\s*/g, '');

  if (head.title) {
    out = out.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(head.title)}</title>`);
  }

  const tags: string[] = [];
  if (head.title) {
    tags.push(metaAttr('og:title', head.title, 'property'));
    tags.push(metaAttr('twitter:title', head.title, 'name'));
  }
  if (head.description) {
    tags.push(metaAttr('og:description', head.description, 'property'));
    tags.push(metaAttr('twitter:description', head.description, 'name'));
  }
  tags.push(metaAttr('og:type', head.type ?? 'website', 'property'));
  tags.push(metaAttr('og:url', head.url, 'property'));
  if (head.imageUrl) {
    tags.push(metaAttr('og:image', head.imageUrl, 'property'));
    tags.push(metaAttr('twitter:card', 'summary_large_image', 'name'));
    tags.push(metaAttr('twitter:image', head.imageUrl, 'name'));
  }
  if (head.canonicalUrl) {
    tags.push(`<link rel="canonical" href="${escapeHtml(head.canonicalUrl)}" />`);
  }

  if (head.description) {
    const descriptionTag = metaAttr('description', head.description, 'name');
    out = /<meta\s+name="description"[^>]*>/.test(out)
      ? out.replace(/<meta\s+name="description"[^>]*>/, descriptionTag)
      : out.replace(/<\/head>/, `    ${descriptionTag}\n  </head>`);
  }

  return out.replace(/<\/head>/, () => `    ${tags.join('\n    ')}\n  </head>`);
}
