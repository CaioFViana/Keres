/**
 * The name of a kind of story data in the administrator's language. The server names them in English, as
 * the code does (`AttributeValue`); the catalog keys those names in snake_case, so the name is
 * converted on the way in. A kind this panel has no name for is shown as it came.
 */
import type { TFunction } from 'i18next';

export function entityTypeLabel(t: TFunction, entityType: string): string {
  const key = entityType.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  return t(`entity_types.${key}`, { defaultValue: entityType });
}
