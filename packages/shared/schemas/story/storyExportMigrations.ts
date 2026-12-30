import { CURRENT_STORY_FORMAT_VERSION } from './StoryExportVersion';

/**
 * An export whose `formatVersion` is greater than this app supports - the person importing is on an
 * older version of Keres than whoever exported.
 */
export class StoryExportVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoryExportVersionError';
  }
}

type StoryExportMigration = {
  fromVersion: number;
  // biome-ignore lint/suspicious/noExplicitAny: pre-validation JSON: unshaped until the schema parses it, so narrowing here only adds casts.
  migrate: (data: any) => any;
};

/**
 * V1 -> V2
 *
 * This format's real changes are per-entity favourites, Story's new fields and the removal of
 * `Suggestion.isDefault`, which stopped meaning anything in the product.
 */
const migrateV1ToV2: StoryExportMigration = {
  fromVersion: 1,
  migrate: (data) => {
    const story = data?.story
      ? {
          ...data.story,
          // V1 represented favourites as global story state.
          favoriteBehavior: data.story.favoriteBehavior ?? 'global',
          normalizeSceneTiming: data.story.normalizeSceneTiming ?? false,
        }
      : data?.story;
    const suggestions = Array.isArray(data?.suggestions)
      ? // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
        data.suggestions.map((rawSuggestion: any) => {
          const suggestion = { ...rawSuggestion };
          delete suggestion.isDefault;
          return suggestion;
        })
      : data?.suggestions;

    return {
      ...data,
      story,
      suggestions,
      favorites: Array.isArray(data?.favorites) ? data.favorites : [],
    };
  },
};

/** V2 -> V3: per-field comments and bidirectional "See also" relations. */
const migrateV2ToV3: StoryExportMigration = {
  fromVersion: 2,
  migrate: (data) => ({
    ...data,
    comments: Array.isArray(data?.comments) ? data.comments : [],
    seeAlsoRelations: Array.isArray(data?.seeAlsoRelations) ? data.seeAlsoRelations : [],
  }),
};

/** V3 -> V4: Choice groups/checks and effects (Scene/Choice). */
const migrateV3ToV4: StoryExportMigration = {
  fromVersion: 3,
  migrate: (data) => ({
    ...data,
    choiceCheckGroups: Array.isArray(data?.choiceCheckGroups) ? data.choiceCheckGroups : [],
    choiceChecks: Array.isArray(data?.choiceChecks) ? data.choiceChecks : [],
    effects: Array.isArray(data?.effects) ? data.effects : [],
  }),
};

/** V4 -> V5: stat system (stats, ladders, values) and character modes. */
const migrateV4ToV5: StoryExportMigration = {
  fromVersion: 4,
  migrate: (data) => ({
    ...data,
    story: data?.story
      ? {
          ...data.story,
          // Earlier packages had no such system; importing them must not switch the feature on.
          statSystem: data.story.statSystem ?? false,
          statNotation: data.story.statNotation ?? 'letter',
        }
      : data?.story,
    stats: Array.isArray(data?.stats) ? data.stats : [],
    statStrengths: Array.isArray(data?.statStrengths) ? data.statStrengths : [],
    statRelations: Array.isArray(data?.statRelations) ? data.statRelations : [],
    modes: Array.isArray(data?.modes) ? data.modes : [],
  }),
};

/** V5 -> V6: plots and their links to scenes. */
const migrateV5ToV6: StoryExportMigration = {
  fromVersion: 5,
  migrate: (data) => ({
    ...data,
    plots: Array.isArray(data?.plots) ? data.plots : [],
    plotScenes: Array.isArray(data?.plotScenes) ? data.plotScenes : [],
  }),
};

/**
 * V6 -> V7
 *
 * Where each container sits on the story's timeline, which is what makes an event more than a
 * chapter without a number. A package written before them simply has none - the story it describes
 * had no way to say when anything happened.
 */
const migrateV6ToV7: StoryExportMigration = {
  fromVersion: 6,
  migrate: (data) => ({
    ...data,
    chapterAnchors: Array.isArray(data?.chapterAnchors) ? data.chapterAnchors : [],
  }),
};

/**
 * V7 -> V8
 *
 * The story's own calendars. A package written before them has none, which is exactly right: it
 * describes a story that counted time in the app's Gregorian approximations because there was
 * nothing else to count it in.
 */
const migrateV7ToV8: StoryExportMigration = {
  fromVersion: 7,
  migrate: (data) => ({
    ...data,
    storyCalendars: Array.isArray(data?.storyCalendars) ? data.storyCalendars : [],
  }),
};

/** V8 -> V9: configurable terminology plus authored branching Routes and their ordered visits. */
const migrateV8ToV9: StoryExportMigration = {
  fromVersion: 8,
  migrate: (data) => ({
    ...data,
    story: data?.story ? { ...data.story, vocabulary: data.story.vocabulary ?? null } : data?.story,
    routes: Array.isArray(data?.routes) ? data.routes : [],
    routeSteps: Array.isArray(data?.routeSteps) ? data.routeSteps : [],
  }),
};

/**
 * V9 -> V10: Story Arcs and the Arc assignment of every chapter/event.
 *
 * Arcs were introduced after V9 had already been written to disk and to servers.  A legacy story
 * therefore needs one stable destination before its containers can be assigned. The generated id
 * is deterministic and collision-free within the package, so re-reading the same backup produces
 * the same Arc graph before the client imports it.
 */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A deterministic ULID-shaped id derived from a seed: the same seed always mints the same id,
 * so re-migrating the same legacy package lands the same row. Format only - the timestamp
 * prefix a real ULID carries is meaningless here, because the id names a migration artifact,
 * not a moment in time. The id schemas require the ULID format, so a migration that invents
 * a row must mint one in it.
 */
export function ulidFromSeed(seed: string): string {
  let state = 5381;
  for (const char of seed) {
    state = ((state * 33) ^ (char.codePointAt(0) ?? 0)) >>> 0;
  }
  if (state === 0) state = 0x9e3779b9;
  let id = '';
  for (let index = 0; index < 26; index += 1) {
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    id += CROCKFORD_ALPHABET[state % 32];
  }
  return id;
}

const migrateV9ToV10: StoryExportMigration = {
  fromVersion: 9,
  migrate: (data) => {
    const storyId = typeof data?.story?.id === 'string' ? data.story.id : undefined;
    if (!storyId) return data;

    const suppliedArcs = Array.isArray(data?.storyArcs) ? data.storyArcs : [];
    const occupiedIds = new Set<string>([storyId]);
    for (const value of Object.values(data ?? {})) {
      if (!Array.isArray(value)) continue;
      for (const row of value) {
        if (typeof row?.id === 'string') occupiedIds.add(row.id);
      }
    }

    const defaultArcId = () => {
      const base = `arc:${storyId}:default`;
      let candidate = ulidFromSeed(base);
      let suffix = 1;
      while (occupiedIds.has(candidate)) candidate = ulidFromSeed(`${base}:${suffix++}`);
      return candidate;
    };

    // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
    let storyArcs = suppliedArcs.map((arc: any) => ({ ...arc }));
    if (!storyArcs.length) {
      storyArcs = [
        {
          id: defaultArcId(),
          storyId,
          title: 'Arc',
          description: null,
          sortOrder: 0,
          color: null,
          icon: null,
          themeOverride: null,
          isDefault: true,
          ...(data.story.createdAt === undefined ? {} : { createdAt: data.story.createdAt }),
          ...(data.story.updatedAt === undefined ? {} : { updatedAt: data.story.updatedAt }),
          version: 1,
          isDeleted: false,
          deletedAt: null,
        },
      ];
      // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
    } else if (!storyArcs.some((arc: any) => arc?.isDefault === true)) {
      storyArcs[0] = { ...storyArcs[0], isDefault: true };
    }

    const fallbackArcId =
      // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
      storyArcs.find((arc: any) => arc?.isDefault === true)?.id ?? storyArcs[0].id;
    const chapters = Array.isArray(data?.chapters)
      ? // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
        data.chapters.map((chapter: any) =>
          chapter?.arcId === null || chapter?.arcId === undefined
            ? { ...chapter, arcId: fallbackArcId }
            : chapter,
        )
      : data?.chapters;

    return {
      ...data,
      storyArcs,
      ...(Array.isArray(data?.chapters) ? { chapters } : {}),
    };
  },
};

/**
 * V10 -> V11: `Scene.body`, the manuscript text.
 *
 * A package written before the editor has scenes with a summary and nothing behind it, so each one
 * gets an explicit `null` rather than relying on the schema's default: what is in the package is
 * then what is imported, and a V10 scene is told apart from a V11 one only by the version number.
 * A body already present is never touched.
 */
const migrateV10ToV11: StoryExportMigration = {
  fromVersion: 10,
  migrate: (data) =>
    Array.isArray(data?.scenes)
      ? {
          ...data,
          // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
          scenes: data.scenes.map((scene: any) =>
            scene?.body === undefined ? { ...scene, body: null } : scene,
          ),
        }
      : data,
};

/**
 * V11 -> V12: songs, sketches, the pages and music of a scene, and the fields 1.10 gave the Arc, the Story
 * and the Location.
 *
 * A package written before them describes a story that had none: no songs, no drawings, no pages or music
 * behind its scenes, arcs that were all prose (`generic`), and places that did not say whether they are
 * indoors. Each collection and each field is made explicit, so what is in the package is what is imported
 * and a V11 story is told apart from a V12 one only by the version number. Whatever a package already
 * carries is left alone.
 */
const migrateV11ToV12: StoryExportMigration = {
  fromVersion: 11,
  migrate: (data) => {
    // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
    const withDefaults = (rows: any, defaults: Record<string, unknown>) =>
      Array.isArray(rows)
        ? // biome-ignore lint/suspicious/noExplicitAny: pre-validation row: unshaped until the schema parses it.
          rows.map((row: any) => {
            const filled = { ...row };
            for (const [field, value] of Object.entries(defaults)) {
              if (filled[field] === undefined) filled[field] = value;
            }
            return filled;
          })
        : rows;
    const listOr = (value: unknown) => (Array.isArray(value) ? value : []);

    return {
      ...data,
      story: data?.story
        ? withDefaults([data.story], { isNsfw: false, coverGalleryId: null })[0]
        : data?.story,
      ...(Array.isArray(data?.storyArcs)
        ? {
            storyArcs: withDefaults(data.storyArcs, {
              medium: 'generic',
              vocabulary: null,
              author: null,
              coverGalleryId: null,
              pageFormat: null,
            }),
          }
        : {}),
      ...(Array.isArray(data?.locations)
        ? { locations: withDefaults(data.locations, { intExt: null }) }
        : {}),
      songs: listOr(data?.songs),
      storySketches: listOr(data?.storySketches),
      scenePages: listOr(data?.scenePages),
      sceneMusic: listOr(data?.sceneMusic),
    };
  },
};

const migrations: StoryExportMigration[] = [
  migrateV1ToV2,
  migrateV2ToV3,
  migrateV3ToV4,
  migrateV4ToV5,
  migrateV5ToV6,
  migrateV6ToV7,
  migrateV7ToV8,
  migrateV8ToV9,
  migrateV9ToV10,
  migrateV10ToV11,
  migrateV11ToV12,
];

/**
 * Normalises a raw export (already-parsed JSON, not yet validated by `FullStoryExportSchema`) to
 * the current format, running any pending migration.
 *
 * Exports predating this field have no `formatVersion` - they are treated as version 0. It must run
 * before `FullStoryExportSchema.parse()`, both in the client and in the API.
 */
// biome-ignore lint/suspicious/noExplicitAny: pre-validation JSON: unshaped until the schema parses it, so narrowing here only adds casts.
export function migrateStoryExport(raw: any): any {
  const version = typeof raw?.formatVersion === 'number' ? raw.formatVersion : 0;

  if (version > CURRENT_STORY_FORMAT_VERSION) {
    throw new StoryExportVersionError(
      `This story export was created by a newer version of Keres (format ${version}) than this app supports (format ${CURRENT_STORY_FORMAT_VERSION}).`,
    );
  }

  let data = raw;
  for (const migration of migrations
    .filter((m) => m.fromVersion >= version)
    .sort((a, b) => a.fromVersion - b.fromVersion)) {
    data = migration.migrate(data);
  }

  // `individual` is the default only for stories created from now on. Exports written
  // before favorite behavior existed represented the former global behavior, so importing
  // one must not silently change its semantics merely because the schema now has a new default.
  if (data?.story && data.story.favoriteBehavior === undefined) {
    data = { ...data, story: { ...data.story, favoriteBehavior: 'global' } };
  }

  return { ...data, formatVersion: CURRENT_STORY_FORMAT_VERSION };
}
