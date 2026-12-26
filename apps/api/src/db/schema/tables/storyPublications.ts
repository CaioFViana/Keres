import { relations } from 'drizzle-orm';
import {
  bigintNumber,
  boolean,
  index,
  integer,
  json,
  table,
  text,
  timestampNow,
  unique,
} from '@/db/schema/columns';
import type { StoryPublicationSnapshot } from '@keres/shared';
import { stories } from './stories';
import { users } from './users';

/**
 * A public version of a story: the immutable .zip the Showcase offers for download.
 *
 * Deliberately outside the synchronization engine - no `version`, no `isDeleted`, no handler in
 * `entity-sync-handlers/`, no entry in the operation log. Publishing is not an edit of the story; it
 * is a parallel object, tracked the same way `friendships` already is. That is why deletion here is
 * physical (the row goes away along with the blob), not a tombstone for sync to propagate.
 *
 * `snapshot` is a copy, not a join, on purpose: the site describes the story as it stood in that
 * version. If the author renames the story tomorrow, the published version keeps announcing the name it
 * was published under.
 */
export const storyPublications = table(
  'story_publications',
  {
    id: text('id').primaryKey(),
    storyId: text('story_id')
      .notNull()
      .references(() => stories.id),
    /** The owner at the moment of publication. A copy of `stories.userId`, so the site does not depend on a join. */
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id),
    /**
     * The work (arc) this version releases, or null for a version of the whole universe. An arc
     * release carries a manuscript and/or the online reader of that arc only - never the package,
     * which is the whole story. No foreign key: the release outlives the arc it came from.
     */
    arcId: text('arc_id'),
    /** The version's name, in the style the owner chose (see `buildPublicationLabel`). */
    label: text('label').notNull(),
    /** `stories.lastOperationVersion` at the instant of publication. */
    operationVersion: integer('operation_version').notNull(),
    /** `CURRENT_STORY_FORMAT_VERSION` at the instant of publication. */
    formatVersion: integer('format_version').notNull(),
    /** `bigint` because a package with a gallery comfortably exceeds 2 GB at the theoretical limit. */
    byteSize: bigintNumber('byte_size').notNull(),
    mediaIncluded: integer('media_included').notNull().default(0),
    mediaTotal: integer('media_total').notNull().default(0),
    /**
     * Whether the .zip was published. A version can be only a manuscript and/or an online reader (then
     * there is no package blob and `byteSize` is 0), so a download of the package is refused for it.
     */
    packageIncluded: boolean('package_included').notNull().default(true),
    /** Manuscript rendition published alongside the package (`ManuscriptFormat`), or null when none. */
    manuscriptFormat: text('manuscript_format'),
    /** Rendered manuscript size in bytes. Set together with `manuscriptFormat`, never alone. */
    manuscriptByteSize: bigintNumber('manuscript_byte_size'),
    /** Size in bytes of the online reader page published alongside the package, or null when none. */
    readerByteSize: bigintNumber('reader_byte_size'),
    /** Size in bytes of the compiled story document (.zip) published alongside, or null when none. */
    documentByteSize: bigintNumber('document_byte_size'),
    snapshot: json('snapshot').$type<StoryPublicationSnapshot>().notNull(),
    createdAt: timestampNow('created_at'),
  },
  (table) => [
    unique('story_publication_label_unq').on(table.storyId, table.label),
    index('story_publication_story_idx').on(table.storyId),
  ],
);

export const storyPublicationsRelations = relations(storyPublications, ({ one }) => ({
  story: one(stories, {
    fields: [storyPublications.storyId],
    references: [stories.id],
  }),
  owner: one(users, {
    fields: [storyPublications.ownerUserId],
    references: [users.id],
  }),
}));
