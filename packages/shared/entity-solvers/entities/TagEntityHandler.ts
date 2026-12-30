import { OperationLogEntityType } from '../../metadata/OperationLogEntityType';
import { searchField } from './advancedSearch';
import { createSimpleEntityHandler } from './createSimpleEntityHandler';
export const tagEntityHandler = createSimpleEntityHandler({
  entityType: OperationLogEntityType.Tag,
  exportCollection: 'tags',
  conflictLabelKey: 'tag',
  displayField: 'name',
  previewDetailsFields: ['extraNotes'],
  help: { source: 'tags', fields: ['name', 'color', 'extraNotes', 'isFavorite'] },
  advancedSearch: [
    searchField('name', 'field_name'),
    searchField('color', 'field_color', 'color'),
    searchField('extraNotes', 'field_extra_notes'),
    searchField('isFavorite', 'field_is_favorite', 'boolean'),
  ],
});
