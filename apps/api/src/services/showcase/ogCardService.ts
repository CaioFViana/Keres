import { createHash } from 'node:crypto';
import { avatarColorFromSeed, DEFAULT_AVATAR_ICON, themes, type ThemeColors } from '@keres/shared';
import sharp from 'sharp';
import { mediaStorageService } from '@/services/media-storage/MediaStorageService';
import { newsPostReadService } from '@/services/news/NewsPostReadService';
import { packService } from '@/services/story-packages/PackService';
import type { HeadInjection } from './headInjection';
import { avatarInnerMarkup, ogCardAssets } from './ogCardAssets';
import { buildCardSvg, type OgCardSpec } from './ogCardLayout';
import { showcaseAuthorService } from './ShowcaseAuthorService';
import { showcaseService } from './ShowcaseService';
import { showcaseSettingsService } from './ShowcaseSettingsService';

/**
 * Assembles and renders the generated social cards (docs/structure/seo.md, decision 3):
 * one loader per kind turns the same public reads the showcase serves into a card spec
 * plus its head tags, renders it once per version through the shared layout, and caches
 * the PNG under a version token - so a changed cover, title or story list busts the
 * shared-preview cache instead of inheriting a stale card indefinitely.
 */
export type OgCardKind = 'story' | 'post' | 'author' | 'pack' | 'generic';

interface LoadedCard {
  spec: OgCardSpec;
  visualBytes: Uint8Array | null;
  versionSeed: string;
  title: string;
  description: string;
  headType: string;
}

const CACHE_LIMIT = 128;
const pngCache = new Map<string, Buffer>();

const GENERIC_TAGLINE =
  'Stories written in Keres, published by their authors and free to download.';

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function dateLabel(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

async function readImageBytes(hash: string, mimeType: string): Promise<Uint8Array | null> {
  if (!mimeType.startsWith('image/')) return null;
  const stored = await mediaStorageService.read(hash);
  if (!stored) return null;
  const bytes =
    stored.body instanceof Blob
      ? await stored.body.arrayBuffer()
      : await new Response(stored.body).arrayBuffer();
  return new Uint8Array(bytes);
}

async function siteBranding(): Promise<{ siteName: string; sitePalette: string }> {
  const settings = await showcaseSettingsService.getOrCreate().catch(() => null);
  return {
    siteName: settings?.siteName ?? 'Keres',
    sitePalette: settings?.sitePalette ?? 'default',
  };
}

function cardColors(sitePalette: string): ThemeColors {
  return (themes[sitePalette] ?? themes.default).darkColors;
}

class OgCardService {
  private async loadStory(storyId: string): Promise<LoadedCard | null> {
    const detail = await showcaseService.getStoryDetail(storyId, false, null);
    if (!detail) return null;
    const cover = detail.hasCover ? await showcaseService.coverOf(storyId) : null;
    const visualBytes = cover ? await readImageBytes(cover.hash, cover.mimeType) : null;
    const { snapshot } = detail;
    return {
      spec: {
        kind: 'story',
        title: snapshot.title,
        synopsis: snapshot.description ?? '',
        genre: snapshot.genre,
        publishedAt: dateLabel(detail.versions[0]?.createdAt),
        hasVisual: visualBytes !== null,
      },
      visualBytes,
      versionSeed: `${detail.updatedAt}:${cover?.hash ?? ''}`,
      title: snapshot.title,
      description:
        collapse(snapshot.description ?? '').slice(0, 300) ||
        `${snapshot.title} by @${detail.owner.username}`,
      headType: 'article',
    };
  }

  private async loadPost(postId: string, kind?: 'official' | 'user'): Promise<LoadedCard | null> {
    const detail = await newsPostReadService.getDetail(postId, false, null, kind);
    if (!detail) return null;
    const visualBytes = detail.cover
      ? await readImageBytes(detail.cover.hash, detail.cover.mimeType)
      : null;
    const reactionFooter =
      detail.reactions.total > 0
        ? Object.entries(detail.reactions.counts)
            .filter(([, count]) => count > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([name, count]) => `${name} ${count}`)
            .join('  ·  ') || null
        : null;
    const excerpt = collapse(detail.body).slice(0, 600);
    return {
      spec: {
        kind: 'post',
        title: detail.title,
        excerpt,
        authorLabel: `@${detail.author.username}`,
        dateLabel: dateLabel(detail.publishedAt),
        footer: reactionFooter,
        hasVisual: visualBytes !== null,
        official: detail.kind === 'official',
      },
      visualBytes,
      versionSeed: `${detail.updatedAt}:${detail.cover?.hash ?? ''}`,
      title: detail.title,
      description: collapse(detail.excerpt || excerpt).slice(0, 300),
      headType: 'article',
    };
  }

  private async loadAuthor(username: string): Promise<LoadedCard | null> {
    const page = await showcaseAuthorService.getAuthorPage(username, false, null);
    if (!page) return null;
    const stories = [...page.stories].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const shown = stories.length > 3 ? stories.slice(0, 2) : stories;
    return {
      spec: {
        kind: 'author',
        username: page.owner.username,
        tag: page.owner.tag,
        // The same resolution the app's avatar makes: the seed colour and the default icon when
        // the person never picked either (see OwnerAvatar in the showcase).
        avatarColor: page.owner.avatarColor ?? avatarColorFromSeed(page.owner.username),
        avatarInner:
          avatarInnerMarkup(page.owner.avatarIcon) ?? avatarInnerMarkup(DEFAULT_AVATAR_ICON),
        rows: shown.map((story) => ({
          title: story.snapshot.title,
          genre: story.snapshot.genre,
        })),
        moreCount: stories.length > 3 ? stories.length - 2 : 0,
      },
      visualBytes: null,
      versionSeed: `${page.updatedAt}:${stories[0]?.updatedAt ?? ''}:${page.owner.avatarIcon ?? ''}:${page.owner.avatarColor ?? ''}`,
      title: page.owner.username,
      description:
        collapse(page.biography ?? '').slice(0, 300) || `Stories by @${page.owner.username}`,
      headType: 'profile',
    };
  }

  private async loadPack(packId: string): Promise<LoadedCard | null> {
    const pack = await packService.getPublicById(packId);
    if (!pack) return null;
    return {
      spec: { kind: 'pack', title: pack.name, description: pack.description },
      visualBytes: null,
      versionSeed: pack.updatedAt,
      title: pack.name,
      description:
        collapse(pack.description ?? '').slice(0, 300) || `A Keres pack by ${pack.owner.username}`,
      headType: 'website',
    };
  }

  private async loadGeneric(): Promise<LoadedCard> {
    const branding = await siteBranding();
    return {
      spec: { kind: 'generic', tagline: GENERIC_TAGLINE },
      visualBytes: null,
      versionSeed: branding.siteName,
      title: branding.siteName,
      description: GENERIC_TAGLINE,
      headType: 'website',
    };
  }

  private async load(kind: OgCardKind, id: string): Promise<LoadedCard | null> {
    switch (kind) {
      case 'story':
        return this.loadStory(id);
      case 'post':
        // Post ids are unique across kinds; the og route carries no kind segment.
        return this.loadPost(id);
      case 'author':
        return this.loadAuthor(id);
      case 'pack':
        return this.loadPack(id);
      case 'generic':
        return this.loadGeneric();
    }
  }

  private tokenFor(kind: OgCardKind, id: string, loaded: LoadedCard): string {
    const hash = createHash('sha1');
    hash.update(JSON.stringify({ kind, id, seed: loaded.versionSeed, spec: loaded.spec }));
    return hash.digest('hex').slice(0, 16);
  }

  imagePath(kind: OgCardKind, id: string, token: string): string {
    const subject = kind === 'generic' ? 'generic' : `${kind}/${encodeURIComponent(id)}`;
    return `/showcase/og/${subject}.png?v=${token}`;
  }

  /** The per-page head tags for one public entity, or null when it is not publicly visible. */
  async headFor(
    kind: OgCardKind,
    id: string,
    pageUrl: string,
    origin: string,
    postKind?: 'official' | 'user',
    canonicalUrl?: string,
  ): Promise<HeadInjection | null> {
    const loaded =
      kind === 'post' && postKind ? await this.loadPost(id, postKind) : await this.load(kind, id);
    if (!loaded) return null;
    const token = this.tokenFor(kind, id, loaded);
    return {
      title: loaded.title,
      description: loaded.description,
      type: loaded.headType,
      url: pageUrl,
      imageUrl: `${origin}${this.imagePath(kind, id, token)}`,
      canonicalUrl,
      cacheToken: token,
    };
  }

  /** The rendered card PNG for one entity, cached per version token. */
  async getCardPng(
    kind: OgCardKind,
    id: string,
    postKind?: 'official' | 'user',
  ): Promise<{ png: Buffer; token: string } | null> {
    const loaded =
      kind === 'post' && postKind ? await this.loadPost(id, postKind) : await this.load(kind, id);
    if (!loaded) return null;
    const token = this.tokenFor(kind, id, loaded);
    const cacheKey = `${kind}:${id}:${token}`;
    const cached = pngCache.get(cacheKey);
    if (cached) return { png: cached, token };

    const branding = await siteBranding();
    const assets = await ogCardAssets();
    const { svg, visualSlot } = buildCardSvg(
      loaded.spec,
      assets,
      cardColors(branding.sitePalette),
      branding.siteName,
    );
    let png: Buffer = await sharp(Buffer.from(svg)).png().toBuffer();
    if (loaded.visualBytes && visualSlot) {
      const visual = await sharp(Buffer.from(loaded.visualBytes))
        .resize(visualSlot.width, visualSlot.height, { fit: 'cover' })
        .png()
        .toBuffer();
      png = await sharp(png)
        .composite([{ input: visual, left: visualSlot.x, top: visualSlot.y }])
        .png()
        .toBuffer();
    }

    if (pngCache.size >= CACHE_LIMIT) {
      const oldest = pngCache.keys().next().value;
      if (oldest !== undefined) pngCache.delete(oldest);
    }
    pngCache.set(cacheKey, png);
    return { png, token };
  }
}

export const ogCardService = new OgCardService();
