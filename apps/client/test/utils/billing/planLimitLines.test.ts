import type { TFunction } from 'i18next';
import { planLimitLines, planLimitRows } from '@/src/utils/billing/planLimitLines';

const t = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${options.count}` : key) as unknown as TFunction;

const unlimited = {
  maxStories: null,
  maxEntitiesTotal: null,
  maxPublicationsPerDay: null,
  maxPublishedArcs: null,
};

describe('planLimitLines', () => {
  it('says every ceiling the plan does not have is unlimited', () => {
    expect(planLimitLines(unlimited, t)).toEqual([
      'plan_limit_stories_unlimited',
      'plan_limit_entities_unlimited',
      'plan_limit_publications_unlimited',
      'plan_limit_works_unlimited',
    ]);
  });

  it('counts the ceilings it has, with the singular for one', () => {
    expect(
      planLimitLines(
        { maxStories: 1, maxEntitiesTotal: 500, maxPublicationsPerDay: 0, maxPublishedArcs: 1 },
        t,
      ),
    ).toEqual([
      'plan_limit_stories_one:1',
      'plan_limit_entities_other:500',
      'plan_limit_publications_other:0',
      'plan_limit_works_one:1',
    ]);
  });
  it('adds the cap on comments per story when the plan states it, unlimited when blank', () => {
    expect(planLimitLines({ ...unlimited, maxCommentsPerStory: null }, t)).toEqual([
      'plan_limit_stories_unlimited',
      'plan_limit_entities_unlimited',
      'plan_limit_publications_unlimited',
      'plan_limit_works_unlimited',
      'plan_limit_comments_unlimited',
    ]);
    expect(planLimitLines({ ...unlimited, maxCommentsPerStory: 1 }, t).at(-1)).toBe(
      'plan_limit_comments_one:1',
    );
    expect(planLimitLines({ ...unlimited, maxCommentsPerStory: 0 }, t).at(-1)).toBe(
      'plan_limit_comments_none',
    );
  });

  it('leaves the comment line out only when the plan does not state the cap (an older server)', () => {
    expect(planLimitLines(unlimited, t)).toHaveLength(4);
  });

  it('adds the cap on collaborators per story when the plan states it: unlimited, a count, and none for zero', () => {
    expect(planLimitLines({ ...unlimited, maxContributorsPerStory: null }, t).at(-1)).toBe(
      'plan_limit_contributors_unlimited',
    );
    expect(planLimitLines({ ...unlimited, maxContributorsPerStory: 1 }, t).at(-1)).toBe(
      'plan_limit_contributors_one:1',
    );
    expect(planLimitLines({ ...unlimited, maxContributorsPerStory: 6 }, t).at(-1)).toBe(
      'plan_limit_contributors_other:6',
    );
    expect(planLimitLines({ ...unlimited, maxContributorsPerStory: 0 }, t).at(-1)).toBe(
      'plan_limit_contributors_none',
    );
  });

  it('leaves the collaborator line out when the plan does not state the cap (an older server)', () => {
    expect(planLimitLines(unlimited, t)).toHaveLength(4);
    expect(planLimitLines({ ...unlimited, maxCommentsPerStory: 3 }, t)).toHaveLength(5);
  });

  it('shows the comment line for a plan on sale, next to the other per-story lines', () => {
    const onSale = { ...unlimited, maxStories: 3, maxCommentsPerStory: 10 };
    expect(planLimitLines(onSale, t)).toEqual([
      'plan_limit_stories_other:3',
      'plan_limit_entities_unlimited',
      'plan_limit_publications_unlimited',
      'plan_limit_works_unlimited',
      'plan_limit_comments_other:10',
    ]);
  });
});

describe('planLimitRows', () => {
  it('puts every ceiling on its own row, unlimited where the plan has none', () => {
    expect(planLimitRows(unlimited, t)).toEqual([
      { label: 'plan_row_stories', value: 'news_quota_unlimited' },
      { label: 'plan_row_entities', value: 'news_quota_unlimited' },
      { label: 'plan_row_publications', value: 'news_quota_unlimited' },
      { label: 'plan_row_works', value: 'news_quota_unlimited' },
    ]);
  });

  it('puts each count beside its aspect', () => {
    expect(
      planLimitRows(
        {
          maxStories: 3,
          maxEntitiesTotal: 500,
          maxPublicationsPerDay: 1,
          maxPublishedArcs: 2,
        },
        t,
      ),
    ).toEqual([
      { label: 'plan_row_stories', value: '3' },
      { label: 'plan_row_entities', value: '500' },
      { label: 'plan_row_publications', value: '1' },
      { label: 'plan_row_works', value: '2' },
    ]);
  });

  it('reads none for a comments or collaborators ceiling of zero, and omits either when unstated', () => {
    const rows = planLimitRows(
      { ...unlimited, maxCommentsPerStory: 0, maxContributorsPerStory: 0 },
      t,
    );
    expect(rows.at(-2)).toEqual({ label: 'plan_row_comments', value: 'plan_row_none' });
    expect(rows.at(-1)).toEqual({ label: 'plan_row_contributors', value: 'plan_row_none' });
    expect(planLimitRows(unlimited, t)).toHaveLength(4);
  });

  it('adds the news posting ceilings: counts, formatted bytes, and unlimited blanks', () => {
    const rows = planLimitRows(
      {
        ...unlimited,
        maxNewsPostsPerDay: 5,
        maxNewsImagesPerPost: 4,
        maxNewsMediaBytesPerPost: 1048576,
        maxNewsStorageBytesTotal: 512,
      },
      t,
    );
    expect(rows.slice(4)).toEqual([
      { label: 'plan_row_news_posts', value: '5' },
      { label: 'plan_row_news_images', value: '4' },
      { label: 'plan_row_news_media', value: '1.0 MB' },
      { label: 'plan_row_news_storage', value: '512 B' },
    ]);
    const blank = planLimitRows(
      {
        ...unlimited,
        maxNewsPostsPerDay: null,
        maxNewsImagesPerPost: null,
        maxNewsMediaBytesPerPost: null,
        maxNewsStorageBytesTotal: null,
      },
      t,
    );
    expect(blank.slice(4).every((row) => row.value === 'news_quota_unlimited')).toBe(true);
  });
});
