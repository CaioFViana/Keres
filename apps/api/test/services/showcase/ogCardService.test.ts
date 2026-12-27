import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ogCardService } from '@/services/showcase/ogCardService';

describe('ogCardService', () => {
  it('renders the generic card as a 1200x630 PNG', async () => {
    const card = await ogCardService.getCardPng('generic', '');

    expect(card).not.toBeNull();
    expect(card?.token).toMatch(/^[0-9a-f]{16}$/);
    const metadata = await sharp(card!.png).metadata();
    expect(metadata.format).toBe('png');
    expect(metadata.width).toBe(1200);
    expect(metadata.height).toBe(630);
  });

  it('builds the versioned image path the head tags carry', async () => {
    const head = await ogCardService.headFor(
      'generic',
      '',
      'https://example.test/showcase',
      'https://example.test',
    );

    expect(head?.imageUrl).toMatch(
      /^https:\/\/example\.test\/showcase\/og\/generic\.png\?v=[0-9a-f]{16}$/,
    );
    expect(head?.type).toBe('website');
  });
});
