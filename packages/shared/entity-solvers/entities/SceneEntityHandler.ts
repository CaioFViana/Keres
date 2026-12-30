import { OperationLogEntityType } from '../../metadata/OperationLogEntityType';
import { searchField } from './advancedSearch';
import type { EntityDomainHandler } from './contracts';
import { displayField } from './displayName';

const nameOf = (row: Record<string, unknown> | undefined) => {
  const value = row?.name;
  return typeof value === 'string' && value.trim() ? value : undefined;
};

/** Presentation metadata for a Scene and the story entities its editable fields refer to. */
export const sceneEntityHandler: EntityDomainHandler = {
  entityType: OperationLogEntityType.Scene,
  exportCollection: 'scenes',
  exportReferences: [
    // Optional: an unfiled scene is a supported live state - the writer unfiled it on purpose -
    // so the portable format carries it instead of pruning it as dangling.
    { field: 'chapterId', targetEntityType: OperationLogEntityType.Chapter, required: false },
    { field: 'locationId', targetEntityType: OperationLogEntityType.Location, required: false },
  ],
  conflictLabelKey: 'scene',
  displayName: displayField('name'),
  help: {
    source: 'scenes',
    fields: [
      'name',
      'summary',
      'chapterId',
      'locationId',
      'isStart',
      'isFinish',
      'gap',
      'duration',
      'isFavorite',
      'extraNotes',
    ],
  },
  referenceFields: {
    chapterId: OperationLogEntityType.Chapter,
    locationId: OperationLogEntityType.Location,
    calendarDateOverrideCalendarId: OperationLogEntityType.StoryCalendar,
  },
  advancedSearch: [
    searchField('name', 'field_name'),
    searchField('summary', 'summary'),
    searchField('isFavorite', 'field_is_favorite', 'boolean'),
    searchField('extraNotes', 'field_extra_notes'),
  ],
  summarizePreview(row) {
    return {
      title: nameOf(row) ?? '',
      primaryDetail: typeof row.summary === 'string' ? row.summary : null,
      secondaryDetail: typeof row.extraNotes === 'string' ? row.extraNotes : null,
    };
  },
  async resolveReference(context, entityId) {
    const row = await context.read(OperationLogEntityType.Scene, entityId);
    return {
      name: nameOf(row),
      type: await context.noun(OperationLogEntityType.Scene),
    };
  },
  async resolveOperationLogName(context, entityId) {
    const reference = await sceneEntityHandler.resolveReference!(context, entityId);
    return reference.name ? `${reference.type} - ${reference.name}` : reference.type;
  },
};
