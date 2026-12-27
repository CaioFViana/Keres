import type { EntitySolverContext, EntitySolverRow } from '@keres/shared';
import { OperationLogEntityType } from '@keres/shared';
import type { StoryVocabularyEntityType } from '@keres/shared/entities/story/Story';
import { and, eq } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { TFunction } from 'i18next';
import type { AppDrizzleClient } from '@/src/db';
import * as schema from '@/src/db/schema';
import { columnsOf, getEntityTable } from '@/src/db/entityTableRegistry';
import {
  loadStoryVocabulary,
  fromStoryNoun,
  translateStoryNoun,
  unknownStoryNoun,
} from '@/src/vocabulary/storyVocabularyLookup';

const VOCABULARY_TYPES = new Set<OperationLogEntityType | 'Event'>([
  OperationLogEntityType.StoryArc,
  OperationLogEntityType.Character,
  OperationLogEntityType.Location,
  OperationLogEntityType.WorldRule,
  OperationLogEntityType.Chapter,
  OperationLogEntityType.Scene,
  OperationLogEntityType.Item,
  OperationLogEntityType.Choice,
  'Event',
]);

const vocabularyType = (type: OperationLogEntityType | 'Event'): StoryVocabularyEntityType => {
  if (type === 'Event') return 'Event';
  if (type === OperationLogEntityType.StoryArc) return 'Arc';
  return type as StoryVocabularyEntityType;
};

const translationKey: Partial<Record<OperationLogEntityType, string>> = {
  [OperationLogEntityType.Board]: 'board',
  [OperationLogEntityType.Story]: 'story',
  [OperationLogEntityType.Route]: 'route',
  [OperationLogEntityType.Note]: 'note',
  [OperationLogEntityType.LocationMap]: 'location_map',
  [OperationLogEntityType.Tag]: 'tag',
  [OperationLogEntityType.Gallery]: 'gallery',
  [OperationLogEntityType.Plot]: 'plots_title',
  [OperationLogEntityType.Stat]: 'stat',
  [OperationLogEntityType.Mode]: 'mode',
  [OperationLogEntityType.User]: 'user',
  [OperationLogEntityType.Sketch]: 'sketch',
  [OperationLogEntityType.ScenePage]: 'scene_page',
  [OperationLogEntityType.SceneMusic]: 'scene_music',
  [OperationLogEntityType.Song]: 'song',
};

/** Local records referenced by operation logs that are not story-sync entities. */
const SOLVER_ONLY_TABLES: Partial<Record<OperationLogEntityType, SQLiteTable>> = {
  [OperationLogEntityType.OperationLog]: schema.operationLogs,
  [OperationLogEntityType.User]: schema.users,
};

/** SQLite implementation of the portable entity-solver read/translation port. */
export function createClientEntitySolverContext(
  db: AppDrizzleClient,
  storyId: string,
  t: TFunction,
): EntitySolverContext {
  let vocabularyPromise: ReturnType<typeof loadStoryVocabulary> | undefined;
  const vocabulary = () => (vocabularyPromise ??= loadStoryVocabulary(db, storyId));

  return {
    storyId,
    async read(type, id): Promise<EntitySolverRow | undefined> {
      const table = getEntityTable(type) ?? SOLVER_ONLY_TABLES[type];
      if (!table || !id) return undefined;
      const columns = columnsOf(table);
      const idColumn = type === OperationLogEntityType.User ? columns.idUser : columns.id;
      const conditions = [eq(idColumn, id)];
      if (type === OperationLogEntityType.Story) {
        conditions.push(eq(columns.id, storyId));
      } else if (type !== OperationLogEntityType.User) {
        conditions.push(eq(columns.storyId, storyId));
      }
      if (type !== OperationLogEntityType.OperationLog) {
        conditions.push(eq(columns.isDeleted, false));
      }
      return (await db
        .select()
        .from(table)
        .where(and(...conditions))
        .get()) as EntitySolverRow | undefined;
    },
    translate(key, values) {
      return t(key, values ?? {});
    },
    async noun(type, plural = false) {
      if (VOCABULARY_TYPES.has(type)) {
        return translateStoryNoun(t, await vocabulary(), vocabularyType(type), plural);
      }
      return t(translationKey[type as OperationLogEntityType] ?? 'unknown_entity_type');
    },
    async fromNoun(type) {
      if (VOCABULARY_TYPES.has(type)) {
        return fromStoryNoun(t, await vocabulary(), vocabularyType(type));
      }
      return t(translationKey[type as OperationLogEntityType] ?? 'unknown_entity_type');
    },
    async unknownNoun(type) {
      if (VOCABULARY_TYPES.has(type)) {
        return unknownStoryNoun(t, await vocabulary(), vocabularyType(type));
      }
      return t('unknown_entity');
    },
  };
}
