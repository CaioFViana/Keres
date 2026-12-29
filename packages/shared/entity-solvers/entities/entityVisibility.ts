import type { EntityReferenceDeclaration } from '@keres/charon';
import type { OperationLogEntityType } from '../../metadata/OperationLogEntityType';
import { getEntityConflictReferences } from './EntityRegistry';
import { classifyStoryEntity } from './storyEntityClassification';

export {
  classifyStoryEntity,
  getStoryEntityTypesByKind,
  STORY_ENTITY_CLASSIFICATION,
  STORY_LINK_ENTITY_TYPES,
  STORY_PART_ENTITY_TYPES,
  STORY_PERSONAL_ENTITY_TYPES,
  STORY_VALUE_ENTITY_TYPES,
} from './storyEntityClassification';
export type {
  StoryEntityCategory,
  StoryEntityClassification,
  StoryEntityVisibilityKind,
} from './storyEntityClassification';

/**
 * Every row-to-row reference visibility follows: the domain handlers' declared conflict
 * references (fixed fields and polymorphic pairs) plus any classification extras. Derived, not
 * restated, so a handler adding a reference field updates visibility with it.
 */
export function getStoryEntityVisibilityReferences(
  entityType: OperationLogEntityType,
): readonly EntityReferenceDeclaration[] {
  const declared = getEntityConflictReferences(entityType).map((reference) =>
    reference.kind === 'fixed'
      ? ({
          kind: 'fixed',
          field: reference.field,
          entityType: reference.entityType,
        } satisfies EntityReferenceDeclaration)
      : ({
          kind: 'dynamic',
          idField: reference.idField,
          typeField: reference.typeField,
        } satisfies EntityReferenceDeclaration),
  );
  return [...declared, ...(classifyStoryEntity(entityType).extraReferences ?? [])];
}
