import { describe, expect, it } from 'vitest';
import {
  AI_TRAINING_USER_AGENTS,
  ANTHROPIC_USER_AGENTS,
  buildRobotsTxt,
} from '@/services/showcase/robotsTxt';

/** Groups keyed by user-agent token, for asserting one agent's rules in isolation. */
function groupsByAgent(body: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of body.split('\n')) {
    if (line.startsWith('Sitemap: ')) {
      current = null;
    } else if (line.startsWith('User-agent: ')) {
      current = [];
      groups.set(line.slice('User-agent: '.length), current);
    } else if (current && line.length > 0) {
      current.push(line);
    }
  }
  return groups;
}

describe('buildRobotsTxt', () => {
  it('denies every crawler while discovery is off', () => {
    const body = buildRobotsTxt({ discoverable: false, origin: 'https://example.test' });

    expect(body).toBe('User-agent: *\nDisallow: /\n');
  });

  it('allows the public surfaces but never training or the always-blocked agents', () => {
    const body = buildRobotsTxt({ discoverable: true, origin: 'https://example.test' });
    const groups = groupsByAgent(body);

    expect(groups.get('*')).toContain('Allow: /');
    expect(groups.get('*')).toContain('Disallow: /admin');
    expect(groups.get('*')).toContain('Disallow: /api/');
    // The hosted client stays crawlable: its noindex header, not robots.txt, keeps it out
    // of the index (docs/structure/seo.md, decision 4).
    expect(groups.get('*')).not.toContain('Disallow: /client');

    for (const token of [...AI_TRAINING_USER_AGENTS, ...ANTHROPIC_USER_AGENTS]) {
      expect(groups.get(token), token).toEqual(['Disallow: /']);
    }

    expect(body.trimEnd().endsWith('Sitemap: https://example.test/sitemap.xml')).toBe(true);
  });

  it('omits the sitemap pointer while discovery is off', () => {
    const body = buildRobotsTxt({ discoverable: false, origin: 'https://example.test' });

    expect(body).not.toContain('Sitemap:');
  });
});
