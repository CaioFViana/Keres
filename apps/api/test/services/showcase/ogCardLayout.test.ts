import { themes } from '@keres/shared';
import { describe, expect, it } from 'vitest';
import { ogCardAssets } from '@/services/showcase/ogCardAssets';
import { buildCardSvg, wrapText } from '@/services/showcase/ogCardLayout';

const colors = themes.default.darkColors;

describe('og card layout', () => {
  it('wraps measured text and ellipsizes overflow', async () => {
    const assets = await ogCardAssets();
    const lines = wrapText(
      assets.regular,
      'one two three four five six seven eight nine ten',
      180,
      30,
      2,
    );

    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines[lines.length - 1]).toMatch(/…$/);
  });

  it('draws story text as glyph paths with a visual slot for the cover', async () => {
    const assets = await ogCardAssets();
    const { svg, visualSlot } = buildCardSvg(
      {
        kind: 'story',
        title: 'Cinderella',
        synopsis: 'Akindly girl, a cruel stepfamily, and one night that changes everything.',
        genre: 'Fairy tale',
        publishedAt: '2026-01-01',
        hasVisual: true,
      },
      assets,
      colors,
      'Keres',
    );

    expect(svg).toContain('<svg');
    expect(svg).toContain('<path d="');
    expect(svg).not.toContain('<text');
    expect(visualSlot).toEqual({ x: 804, y: 156, width: 340, height: 340 });
  });

  it('tags an official post card with a pill in the header', async () => {
    const assets = await ogCardAssets();
    const { svg } = buildCardSvg(
      {
        kind: 'post',
        title: 'Maintenance window',
        excerpt: 'We reboot on Sunday.',
        authorLabel: '@admin',
        dateLabel: '2026-12-20',
        footer: null,
        hasVisual: false,
        official: true,
      },
      assets,
      colors,
      'Keres',
    );

    expect(svg).toContain(`rx="19" fill="${colors.primary}"`);
  });

  it('gives an author card no visual slot (the avatar is drawn inside the SVG)', async () => {
    const assets = await ogCardAssets();
    const { svg, visualSlot } = buildCardSvg(
      {
        kind: 'author',
        username: 'ana',
        tag: 'ana',
        avatarColor: '#3366cc',
        avatarInner: null,
        rows: [{ title: 'Cinderella', genre: 'Fairy tale' }],
        moreCount: 4,
      },
      assets,
      colors,
      'Keres',
    );

    expect(visualSlot).toBeNull();
    expect(svg).toContain('#3366cc');
  });
});
