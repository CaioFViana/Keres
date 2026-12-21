import {
  NEWS_POST_KINDS,
  NEWS_POST_STATUSES,
  POST_REACTIONS,
} from '@keres/shared/metadata/NewsPosts';
import type { PostReaction } from '@keres/shared/metadata/NewsPosts';
import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  dbEnum,
  index,
  integer,
  table,
  text,
  timestamp,
  timestampNow,
  uniqueIndex,
} from '@/db/schema/columns';
import { stories } from './stories';
import { users } from './users';

export const newsPostKindEnum = dbEnum('news_post_kind', NEWS_POST_KINDS);
export const newsPostStatusEnum = dbEnum('news_post_status', NEWS_POST_STATUSES);
export const postReactionEnum = dbEnum('post_reaction', POST_REACTIONS);

/**
 * A News (official) or Timeline (user) post, in one table because they share the model.
 *
 * `kind` is fixed by the route that writes it - the panel writes `official`, the app writes
 * `user` - never by the body. A draft is visible to its author; an official draft also to any
 * administrator. `publishedAt` is stamped on the first publication and never changes afterwards:
 * an edit does not move a post up a feed, it only earns the edited badge (`updatedAt` past
 * `publishedAt`). There is no unpublished state: a post is either a draft or published until it
 * is soft-deleted.
 *
 * `isHidden` is the moderator's switch for user content: the row stays on the record but leaves
 * every public feed. `isNsfw` is the author's manual flag; while a story is referenced, the
 * story's live flag is what counts, and the manual flag applies again if the reference is removed.
 */
export const newsPosts = table(
  'news_posts',
  {
    id: text('id').primaryKey(),
    authorUserId: text('author_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: newsPostKindEnum('kind').notNull(),
    title: text('title').notNull(),
    /** Plain text; paragraphs are line breaks, never markup. */
    body: text('body').notNull(),
    /** Optional link to one of the author's own stories, resolved live when read. */
    referencedStoryId: text('referenced_story_id').references(() => stories.id, {
      onDelete: 'set null',
    }),
    isNsfw: boolean('is_nsfw').notNull().default(false),
    status: newsPostStatusEnum('status').notNull().default('draft'),
    /** Set by a moderator; hidden posts are out of every public feed and cannot be reacted to. */
    isHidden: boolean('is_hidden').notNull().default(false),
    publishedAt: timestamp('published_at'),
    createdAt: timestampNow('created_at'),
    updatedAt: timestampNow('updated_at'),
    isDeleted: boolean('is_deleted').notNull().default(false),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    // The official feed and the global user feed.
    index('news_posts_kind_status_published_idx').on(table.kind, table.status, table.publishedAt),
    // One author's timeline.
    index('news_posts_author_status_published_idx').on(
      table.authorUserId,
      table.status,
      table.publishedAt,
    ),
    // Moderation and the "my posts" list.
    index('news_posts_author_idx').on(table.authorUserId, table.createdAt),
  ],
);

/**
 * One image attached to a post. The bytes live in `media_blobs`, addressed by `hash`; this row
 * holds the metadata and the display order. `sizeBytes` is what the client declared when it
 * declared the attachment - the plan's storage ceilings count the blob's true size once it is
 * stored, the same rule galleries follow.
 *
 * `hash` is deliberately not a foreign key, as in `galleries`: the metadata may be declared (and
 * the quotas judged) before the bytes are uploaded, and the blob is deduplicated by content.
 */
export const newsPostAttachments = table(
  'news_post_attachments',
  {
    id: text('id').primaryKey(),
    postId: text('post_id')
      .notNull()
      .references(() => newsPosts.id, { onDelete: 'cascade' }),
    hash: text('hash').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    caption: text('caption'),
    createdAt: timestampNow('created_at'),
  },
  (table) => [
    index('news_post_attachments_post_order_idx').on(table.postId, table.sortOrder),
    // The storage sweeper and the media route look a hash up across posts.
    index('news_post_attachments_hash_idx').on(table.hash),
    // One image appears once in a post; the same bytes may of course be in another post.
    uniqueIndex('news_post_attachments_post_hash_idx').on(table.postId, table.hash),
  ],
);

/**
 * One row per user post published, kept only long enough to count "posts per day".
 *
 * Not `news_posts`: a post may be deleted, and a daily ceiling that deleting resets would not
 * limit anything. No foreign keys, so it outlives a post; rows older than two days are dropped
 * as new ones arrive - the same arrangement as `publication_log` and `message_log`. Official
 * posts are not counted: they have no plan quota.
 */
export const newsPostLog = table(
  'news_post_log',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    postId: text('post_id').notNull(),
    createdAt: timestampNow('created_at'),
  },
  (table) => [
    index('news_post_log_user_idx').on(table.userId, table.createdAt),
    index('news_post_log_created_idx').on(table.createdAt),
  ],
);

/**
 * One reaction per account per post. The database stores the enum value, never the rendered
 * symbol: changing the drawing (or letting servers customise it) is a map change, not a
 * migration. Reacting again with another value replaces the row; the same value removes it.
 * There are no plan ceilings for reactions, by decision.
 */
export const postReactions = table(
  'post_reactions',
  {
    id: text('id').primaryKey(),
    postId: text('post_id')
      .notNull()
      .references(() => newsPosts.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reaction: postReactionEnum('reaction').notNull().$type<PostReaction>(),
    createdAt: timestampNow('created_at'),
    updatedAt: timestampNow('updated_at'),
  },
  (table) => [
    uniqueIndex('post_reactions_post_user_idx').on(table.postId, table.userId),
    // The per-page aggregate groups by post and value.
    index('post_reactions_post_reaction_idx').on(table.postId, table.reaction),
  ],
);

/**
 * One account's Timeline favourites: an author it follows there, a story whose posts it pins,
 * or one post it keeps for itself.
 * Exactly one target per row. Favourites are the viewer's own reading list, never shown to anyone
 * else, so they carry no moderation or visibility state of their own - the feeds keep judging
 * every post (and the favourite filter only ever narrows what the viewer may already see).
 */
export const timelineFavorites = table(
  'timeline_favorites',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Set when the favourite is an author; `null` on a story favourite. */
    authorUserId: text('author_user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** Set when the favourite is a story; `null` on an author favourite. */
    storyId: text('story_id').references(() => stories.id, { onDelete: 'cascade' }),
    /** Set when the favourite is a single post; `null` on an author or story favourite. */
    postId: text('post_id').references(() => newsPosts.id, { onDelete: 'cascade' }),
    createdAt: timestampNow('created_at'),
  },
  (table) => [
    // One account's list, newest favourited first.
    index('timeline_favorites_user_created_idx').on(table.userId, table.createdAt),
    uniqueIndex('timeline_favorites_user_author_idx')
      .on(table.userId, table.authorUserId)
      .where(sql`${table.authorUserId} is not null`),
    uniqueIndex('timeline_favorites_user_story_idx')
      .on(table.userId, table.storyId)
      .where(sql`${table.storyId} is not null`),
    uniqueIndex('timeline_favorites_user_post_idx')
      .on(table.userId, table.postId)
      .where(sql`${table.postId} is not null`),
  ],
);

export const newsPostsRelations = relations(newsPosts, ({ one, many }) => ({
  author: one(users, {
    fields: [newsPosts.authorUserId],
    references: [users.id],
  }),
  referencedStory: one(stories, {
    fields: [newsPosts.referencedStoryId],
    references: [stories.id],
  }),
  attachments: many(newsPostAttachments),
  reactions: many(postReactions),
}));
