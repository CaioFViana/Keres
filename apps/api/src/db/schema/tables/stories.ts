import { relations } from 'drizzle-orm';
import { boolean, integer, json, table, text, timestamp, timestampNow } from '@/db/schema/columns';
import type { StoryVocabulary } from '@keres/shared/entities/story/Story';
import { users } from './users';
import { characters } from './characters';
import { storyPermissions } from './storyPermissions';
import { operationLog } from './operationLog';
import { chapters } from './chapters';
import { locations } from './locations';
import { scenes } from './scenes';
import { notes } from './notes';
import { galleries } from './galleries';
import { worldRules } from './worldRules';
import { choices } from './choices';
import { characterRelations } from './characterRelations';
import { items } from './items';
import { itemJourneys } from './itemJourneys';
import { tagRelations } from './tagRelations';
import { suggestions } from './suggestions';
import { storySchemaFields } from './storySchemaFields';
import { attributeValues } from './attributeValues';
import { favorites } from './favorites';
import { seeAlsoRelations } from './seeAlsoRelations';
import { comments } from './comments';
import { plots } from './plots';
import { plotScenes } from './plotScenes';
import { storyTypeEnum } from '@/db/schema/enums';

export const stories = table('stories', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  title: text('title').notNull(),
  type: storyTypeEnum('type').notNull(),
  description: text('description'),
  genre: text('genre'),
  language: text('language'),
  author: text('author'),
  isFavorite: boolean('is_favorite').notNull().default(false),
  favoriteBehavior: text('favorite_behavior', {
    enum: ['global', 'individual', 'individual_public'],
  })
    .notNull()
    .default('individual'),
  extraNotes: text('extra_notes'),
  theme: text('theme'),
  /**
   * The day number the story's first scene falls on, in whatever calendar is primary.
   *
   * Absent means the story states no absolute date, which is the default: without it the timeline
   * shows elapsed time and no dates at all. It lives on the story rather than on a calendar because
   * "the story opens on this day" is a fact about the narrative, and it has to stay the same when
   * the reader switches which calendar they are reading in.
   */
  timelineEpochDay: integer('timeline_epoch_day'),
  /** Seconds after the beginning of the epoch day. */
  timelineEpochSeconds: integer('timeline_epoch_seconds'),
  normalizeSceneTiming: boolean('normalize_scene_timing').notNull().default(false),
  allowReaderComments: boolean('allow_reader_comments').notNull().default(false),
  /**
   * Adults-only story: only age-verified (+18) users may be added as collaborators, and it only
   * shows in the public showcase to signed-in verified users. Owner-only (see STORY_OWNER_ONLY_FIELDS).
   */
  isNsfw: boolean('is_nsfw').notNull().default(false),
  /** Renders entity names found in the story's text as links. See `entityMentions.ts` on the client. */
  autoLinkMentions: boolean('auto_link_mentions').notNull().default(false),
  /** Story Analysis also reports elements that are not referenced anywhere. Opinion, so opt-in. */
  completenessChecks: boolean('completeness_checks').notNull().default(false),
  /** Turns on this story's stat system (stats, ladders, radar). */
  statSystem: boolean('stat_system').notNull().default(false),
  /** 'letter' | 'number' - how stat values are displayed. */
  statNotation: text('stat_notation').notNull().default('letter'),
  /** Per-story presentation terminology. Null means the app's standard translated vocabulary. */
  vocabulary: json('vocabulary').$type<StoryVocabulary | null>(),
  /** Gallery medium used as the universe cover; a row-level link, remapped on import. */
  coverGalleryId: text('cover_gallery_id'),
  createdAt: timestampNow('created_at'),
  updatedAt: timestampNow('updated_at'),
  version: integer('version').notNull().default(1),
  isDeleted: boolean('is_deleted').notNull().default(false),
  deletedAt: timestamp('deleted_at'),
  /**
   * Counter for the next `operation_log.operation_version` to use in this story - not to be confused
   * with `version` above, which is the Story's own optimistic concurrency.
   *
   * Incremented by a single `UPDATE ... SET last_operation_version = last_operation_version + 1
   * RETURNING ...` (see `SyncService.appendOperationLog`): Postgres's row lock on that statement already
   * serialises two concurrent requests for the same story, with no need for an explicit lock or for
   * recomputing via `max(operation_version)` (which risked two transactions reading the same maximum
   * before either committed).
   */
  lastOperationVersion: integer('last_operation_version').notNull().default(0),
  /**
   * Monotonic counter bumped whenever a collaborator's capability snapshot may have changed
   * (role definitions, assignments, revocations): it is the `epoch` the sync policy port
   * resolves for every member of the story. A counter, never a timestamp — two grant changes
   * inside the same millisecond must still produce two distinct epochs, or clients would
   * neither purge newly hidden rows nor receive reveals for newly visible ones. Bump it
   * through `bumpCapabilitiesEpoch` (`services/stories/capabilitiesEpoch.ts`).
   */
  capabilitiesEpoch: integer('capabilities_epoch').notNull().default(0),
});

export const storiesRelations = relations(stories, ({ one, many }) => ({
  user: one(users, {
    fields: [stories.userId],
    references: [users.id],
  }),
  characters: many(characters),
  storyPermissions: many(storyPermissions),
  operationLog: many(operationLog),
  chapters: many(chapters),
  locations: many(locations),
  scenes: many(scenes),
  notes: many(notes),
  galleries: many(galleries),
  worldRules: many(worldRules),
  choices: many(choices),
  characterRelations: many(characterRelations),
  items: many(items),
  itemJourneys: many(itemJourneys),
  tagRelations: many(tagRelations),
  suggestions: many(suggestions),
  storySchemaFields: many(storySchemaFields),
  attributeValues: many(attributeValues),
  favorites: many(favorites),
  seeAlsoRelations: many(seeAlsoRelations),
  comments: many(comments),
  plots: many(plots),
  plotScenes: many(plotScenes),
}));
