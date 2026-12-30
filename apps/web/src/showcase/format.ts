import type { TFunction } from 'i18next';
import type { PackContentSummary } from '@keres/shared';

/** Formatting shared by the listing and the story page. */

/** Where an author's page lives on the site. */
export function authorPath(username: string): string {
  return `/author/${encodeURIComponent(username)}`;
}

/** The shared byte formatting (one decimal, climbing to GB), re-exported for this folder's callers. */
export { formatBytes } from '@keres/shared/utils/formatBytes';

/**
 * `language` comes from i18n, not from the browser: someone who chose to read the page in
 * Portuguese expects the date in Portuguese, even in a browser set to English.
 */
export function formatDate(isoDate: string, language?: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(language || undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * What a pack contains, as short phrases.
 *
 * Only the non-empty parts: a pack of nothing but tags should say "6 tags" and stop, not carry four
 * zeroes across the card. The stat notation rides along with the axes because a ladder of letters
 * and a ladder of numbers are different offers.
 */
export function packContentLines(summary: PackContentSummary, t: TFunction): string[] {
  const lines: string[] = [];
  // The suffix is chosen here rather than left to i18next, the convention the rest of the
  // repository follows: the translation audit reads literal keys out of the source, and a key it
  // cannot see is a key it cannot check.
  const plural = (base: string, count: number) =>
    t(count === 1 ? `${base}_one` : `${base}_other`, { count });

  if (summary.fieldCount > 0) {
    lines.push(plural('pack.field_count', summary.fieldCount));
  }
  if (summary.statCount > 0) {
    lines.push(plural('pack.stat_count', summary.statCount));
  }
  if (summary.tagCount > 0) {
    lines.push(plural('pack.tag_count', summary.tagCount));
  }
  if (summary.suggestionCount > 0) {
    lines.push(plural('pack.suggestion_count', summary.suggestionCount));
  }
  if (summary.hasVocabulary) {
    lines.push(t('pack.vocabulary'));
  }
  if (summary.statSystem) {
    lines.push(t(`pack.notation.${summary.statNotation}`));
  }
  // The skeleton, when the pack carries one: same nonzero-only rule, after the structure.
  if (summary.chapterCount > 0) {
    lines.push(plural('pack.chapter_count', summary.chapterCount));
  }
  if (summary.sceneCount > 0) {
    lines.push(plural('pack.scene_count', summary.sceneCount));
  }
  if (summary.characterCount > 0) {
    lines.push(plural('pack.character_count', summary.characterCount));
  }
  if (summary.locationCount > 0) {
    lines.push(plural('pack.location_count', summary.locationCount));
  }
  if (summary.worldRuleCount > 0) {
    lines.push(plural('pack.world_rule_count', summary.worldRuleCount));
  }
  if (summary.noteCount > 0) {
    lines.push(plural('pack.note_count', summary.noteCount));
  }
  if (summary.boardCount > 0) {
    lines.push(plural('pack.board_count', summary.boardCount));
  }
  if (summary.locationMapCount > 0) {
    lines.push(plural('pack.location_map_count', summary.locationMapCount));
  }
  return lines;
}

/**
 * "3 stories". The plural form is chosen here, with both keys written out, rather than left to i18next: the
 * translation audit reads literal keys out of the source and cannot see one that is assembled.
 */
export function storyCountLabel(t: TFunction, count: number): string {
  return count === 1
    ? t('author.story_count_one', { count })
    : t('author.story_count_other', { count });
}
