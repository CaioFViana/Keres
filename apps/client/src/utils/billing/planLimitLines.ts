import type { TFunction } from 'i18next';
import { formatBytes } from '@/src/utils/format/formatBytes';

/** The ceilings of a plan, as the server states them: a ceiling it does not have is `null`. */
export interface PlanLimits {
  maxStories: number | null;
  maxEntitiesTotal: number | null;
  maxPublicationsPerDay: number | null;
  maxPublishedArcs: number | null;
  /**
   * The cap on comments per story. Optional because a plan read from an older server may not carry it: no line then.
   */
  maxCommentsPerStory?: number | null;
  /**
   * The cap on collaborators per story (readers and writers, not the owner). Optional for the same reason: no line
   * from a server that predates it.
   */
  maxContributorsPerStory?: number | null;
}

type Translate = TFunction;

/** `plan_limit_<what>_<one|other>` for 1 or another number, `_unlimited` for no ceiling. */
function line(t: Translate, what: string, limit: number | null): string {
  if (limit === null) return t(`plan_limit_${what}_unlimited`);
  return t(`plan_limit_${what}_${limit === 1 ? 'one' : 'other'}`, { count: limit });
}

/** A plan's ceilings as short lines; a ceiling the plan does not have reads "unlimited". */
export function planLimitLines(limits: PlanLimits, t: Translate): string[] {
  const lines = [
    line(t, 'stories', limits.maxStories),
    line(t, 'entities', limits.maxEntitiesTotal),
    line(t, 'publications', limits.maxPublicationsPerDay),
    line(t, 'works', limits.maxPublishedArcs),
  ];
  if (limits.maxCommentsPerStory !== undefined) {
    // Zero is its own line: "Up to 0 comments per story" would read as a mistake, and no comments is the plain fact.
    lines.push(
      limits.maxCommentsPerStory === 0
        ? t('plan_limit_comments_none')
        : line(t, 'comments', limits.maxCommentsPerStory),
    );
  }
  if (limits.maxContributorsPerStory !== undefined) {
    // Zero is its own line for the same reason: nobody may be invited is the plain fact.
    lines.push(
      limits.maxContributorsPerStory === 0
        ? t('plan_limit_contributors_none')
        : line(t, 'contributors', limits.maxContributorsPerStory),
    );
  }
  return lines;
}

/**
 * The news-posting ceilings a plan states beyond {@link PlanLimits}, when it has them. Optional for
 * the same reason as the comments cap: a plan read from an older server may not carry them, and
 * then no row is shown for them. (The per-story item cap is not repeated here: the "Items per
 * story" section under the plan card is where it is read.)
 */
export interface PlanLimitRowValues extends PlanLimits {
  maxNewsPostsPerDay?: number | null;
  maxNewsMediaBytesPerPost?: number | null;
  maxNewsImagesPerPost?: number | null;
  maxNewsStorageBytesTotal?: number | null;
}

/** One aspect of a plan as a label and the value beside it, the way the server's own details read. */
export interface PlanLimitRow {
  label: string;
  value: string;
}

const countValue = (t: Translate, limit: number | null): string =>
  limit === null ? t('news_quota_unlimited') : String(limit);

const bytesValue = (t: Translate, limit: number | null): string =>
  limit === null ? t('news_quota_unlimited') : formatBytes(limit);

/**
 * A plan's ceilings as label/value rows: every aspect on one line, its count, bytes or "unlimited"
 * beside it. A ceiling stated as zero for comments or collaborators reads "None", as in the lines.
 */
export function planLimitRows(values: PlanLimitRowValues, t: Translate): PlanLimitRow[] {
  const rows: PlanLimitRow[] = [
    { label: t('plan_row_stories'), value: countValue(t, values.maxStories) },
    { label: t('plan_row_entities'), value: countValue(t, values.maxEntitiesTotal) },
  ];
  rows.push(
    { label: t('plan_row_publications'), value: countValue(t, values.maxPublicationsPerDay) },
    { label: t('plan_row_works'), value: countValue(t, values.maxPublishedArcs) },
  );
  if (values.maxCommentsPerStory !== undefined) {
    rows.push({
      label: t('plan_row_comments'),
      value:
        values.maxCommentsPerStory === 0
          ? t('plan_row_none')
          : countValue(t, values.maxCommentsPerStory),
    });
  }
  if (values.maxContributorsPerStory !== undefined) {
    rows.push({
      label: t('plan_row_contributors'),
      value:
        values.maxContributorsPerStory === 0
          ? t('plan_row_none')
          : countValue(t, values.maxContributorsPerStory),
    });
  }
  if (values.maxNewsPostsPerDay !== undefined) {
    rows.push({
      label: t('plan_row_news_posts'),
      value: countValue(t, values.maxNewsPostsPerDay),
    });
  }
  if (values.maxNewsImagesPerPost !== undefined) {
    rows.push({
      label: t('plan_row_news_images'),
      value: countValue(t, values.maxNewsImagesPerPost),
    });
  }
  if (values.maxNewsMediaBytesPerPost !== undefined) {
    rows.push({
      label: t('plan_row_news_media'),
      value: bytesValue(t, values.maxNewsMediaBytesPerPost),
    });
  }
  if (values.maxNewsStorageBytesTotal !== undefined) {
    rows.push({
      label: t('plan_row_news_storage'),
      value: bytesValue(t, values.maxNewsStorageBytesTotal),
    });
  }
  return rows;
}
