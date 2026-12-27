/**
 * The robots.txt policy of a server, generated per instance (see docs/structure/seo.md).
 *
 * Off by default: a fresh install answers deny-all until the administrator turns
 * `isSearchEngineDiscoverable` on. When on, search indexing and user-triggered fetching
 * inherit the general allow, while AI *training* crawlers and every Anthropic agent stay
 * disallowed in their own groups - becoming training data is never offered, and Anthropic
 * is blocked without exception in any job. This module is the one place Anthropic
 * identifiers legitimately appear in the codebase: inside this blocklist.
 */

/** AI training crawlers/token gates blocked unconditionally, each in its own group. */
export const AI_TRAINING_USER_AGENTS = [
  'GPTBot',
  'Google-Extended',
  'Applebot-Extended',
  'Meta-ExternalAgent',
  'CCBot',
  'Amazonbot',
] as const;

/** Anthropic agents blocked without exception, in every job (training, search, user-triggered). */
export const ANTHROPIC_USER_AGENTS = [
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'Claude-Agent',
] as const;

function disallowGroup(userAgent: string): string {
  return `User-agent: ${userAgent}\nDisallow: /`;
}

export function buildRobotsTxt(input: { discoverable: boolean; origin: string }): string {
  if (!input.discoverable) {
    return 'User-agent: *\nDisallow: /\n';
  }
  const groups = [
    'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/',
    ...AI_TRAINING_USER_AGENTS.map(disallowGroup),
    ...ANTHROPIC_USER_AGENTS.map(disallowGroup),
  ];
  return `${groups.join('\n\n')}\n\nSitemap: ${input.origin}/sitemap.xml\n`;
}
