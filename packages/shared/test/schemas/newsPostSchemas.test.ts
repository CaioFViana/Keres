import { describe, expect, it } from 'vitest';
import {
  NewsPostPageQuerySchema,
  PublicNewsPostDetailSchema,
  PublicNewsPostSchema,
  TimelineFavoriteAuthorInputSchema,
  TimelineFavoritePostInputSchema,
  TimelineFavoriteStoryInputSchema,
} from '../../schemas/social/NewsPostSchemas';

describe('NewsPostPageQuerySchema timeline filters', () => {
  it('reads a plain page as no narrowing', () => {
    const parsed = NewsPostPageQuerySchema.parse({ limit: '20', offset: '40' });
    expect(parsed.authors).toBeUndefined();
    expect(parsed.stories).toBeUndefined();
    expect(parsed.posts).toBeUndefined();
    expect(parsed.favoritesOnly).toBeUndefined();
    expect(parsed.limit).toBe(20);
    expect(parsed.offset).toBe(40);
  });

  it('splits the comma-separated author and story lists, trimming and dropping blanks', () => {
    const parsed = NewsPostPageQuerySchema.parse({
      authors: 'ana, bob,,cy',
      stories: ' story-1 ,story-2 ',
      posts: 'post-1,post-2',
    });
    expect(parsed.authors).toEqual(['ana', 'bob', 'cy']);
    expect(parsed.stories).toEqual(['story-1', 'story-2']);
    expect(parsed.posts).toEqual(['post-1', 'post-2']);
  });

  it('keeps a repeated query key already parsed as an array', () => {
    const parsed = NewsPostPageQuerySchema.parse({ authors: ['ana', 'bob'] });
    expect(parsed.authors).toEqual(['ana', 'bob']);
  });

  it('reads favoritesOnly from its wire spellings and rejects anything else', () => {
    expect(NewsPostPageQuerySchema.parse({ favoritesOnly: 'true' }).favoritesOnly).toBe(true);
    expect(NewsPostPageQuerySchema.parse({ favoritesOnly: 'false' }).favoritesOnly).toBe(false);
    expect(NewsPostPageQuerySchema.parse({ favoritesOnly: true }).favoritesOnly).toBe(true);
    expect(() => NewsPostPageQuerySchema.parse({ favoritesOnly: 'yes' })).toThrow();
  });

  it('refuses more names than the filter ceiling', () => {
    const authors = Array.from({ length: 51 }, (_, index) => `author-${index}`).join(',');
    expect(() => NewsPostPageQuerySchema.parse({ authors })).toThrow();
  });
});

describe('timeline favorite inputs', () => {
  it('sets an author favorite absolutely', () => {
    expect(TimelineFavoriteAuthorInputSchema.parse({ username: 'ana', favorite: true })).toEqual({
      username: 'ana',
      favorite: true,
    });
    expect(() =>
      TimelineFavoriteAuthorInputSchema.parse({ username: '', favorite: true }),
    ).toThrow();
    expect(() => TimelineFavoriteAuthorInputSchema.parse({ username: 'ana' })).toThrow();
  });

  it('sets a story favorite absolutely', () => {
    expect(TimelineFavoriteStoryInputSchema.parse({ storyId: 'story-1', favorite: false })).toEqual(
      { storyId: 'story-1', favorite: false },
    );
    expect(() => TimelineFavoriteStoryInputSchema.parse({ favorite: true })).toThrow();
  });

  it('sets a post favourite absolutely', () => {
    expect(TimelineFavoritePostInputSchema.parse({ postId: 'post-1', favorite: true })).toEqual({
      postId: 'post-1',
      favorite: true,
    });
    expect(() => TimelineFavoritePostInputSchema.parse({ postId: 'post-1' })).toThrow();
  });
});

describe('PublicNewsPostSchema (the landing wire shape)', () => {
  const post = {
    id: '01ARZ3NDEKTSV4RRFFQ69G5F31',
    title: 'Hello',
    excerpt: 'Excerpt',
    isNsfw: false,
    publishedAt: '2026-10-12T00:00:00.000Z',
    updatedAt: '2026-10-12T00:00:00.000Z',
    isEdited: false,
    author: { username: 'ana', tag: 'admin', isAdmin: true },
    cover: null,
    referencedStory: null,
    reactions: { counts: { like: 2 }, total: 2 },
  };

  it('fills the reaction counts the server left out with zero', () => {
    expect(PublicNewsPostSchema.parse(post).reactions.counts).toEqual({
      like: 2,
      love: 0,
      fire: 0,
      applause: 0,
      wow: 0,
      joy: 0,
    });
  });

  it('accepts the favourites total only where the viewer may see it', () => {
    expect(PublicNewsPostSchema.parse({ ...post, favoritesCount: 7 }).favoritesCount).toBe(7);
    expect(PublicNewsPostSchema.parse(post).favoritesCount).toBeUndefined();
    expect(() => PublicNewsPostSchema.parse({ ...post, favoritesCount: -1 })).toThrow();
  });

  it('refuses a post whose id is not a ULID', () => {
    expect(() => PublicNewsPostSchema.parse({ ...post, id: 'post-1' })).toThrow();
  });

  it('the detail requires the body and the attachments', () => {
    expect(() =>
      PublicNewsPostDetailSchema.parse({ ...post, reactions: { counts: {}, total: 0 } }),
    ).toThrow();
    const detail = PublicNewsPostDetailSchema.parse({
      ...post,
      body: 'Full text',
      attachments: [{ hash: 'a'.repeat(32), caption: null }],
      reactions: { counts: {}, total: 0 },
    });
    expect(detail.attachments).toHaveLength(1);
  });
});
