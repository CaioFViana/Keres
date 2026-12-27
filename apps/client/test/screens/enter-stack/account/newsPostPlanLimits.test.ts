import type { AccountPlan } from '@keres/shared';
import { newsPostPlanLimits } from '@/src/screens/enter-stack/account/newsPostPlanLimits';

const plan = (overrides: Partial<AccountPlan>): AccountPlan => ({
  tierName: 'Free',
  isDefault: true,
  maxStories: null,
  maxEntitiesPerStory: null,
  maxEntitiesTotal: null,
  maxPublicationsPerDay: null,
  maxPublishedArcs: null,
  maxCommentsPerStory: null,
  maxContributorsPerStory: null,
  maxNewsPostsPerDay: null,
  maxNewsMediaBytesPerPost: null,
  maxNewsImagesPerPost: null,
  maxNewsStorageBytesTotal: null,
  storiesUsed: 0,
  entitiesUsedTotal: 0,
  newsPostsPublishedToday: 0,
  newsStorageBytesUsed: 0,
  ...overrides,
});

describe('newsPostPlanLimits', () => {
  it('limits nothing without a plan', () => {
    expect(newsPostPlanLimits(null)).toEqual({
      maxPostsPerDay: null,
      postsPublishedToday: 0,
      publishLimitReached: false,
      maxImagesPerPost: null,
      imagesAllowed: true,
      maxMediaBytesPerPost: null,
      newsStorageBytesUsed: 0,
      maxNewsStorageBytesTotal: null,
    });
  });

  it('reads zero as forbidding: no publishing today, no images at all', () => {
    const limits = newsPostPlanLimits(
      plan({ maxNewsPostsPerDay: 0, maxNewsImagesPerPost: 0, newsPostsPublishedToday: 0 }),
    );

    expect(limits.publishLimitReached).toBe(true);
    expect(limits.imagesAllowed).toBe(false);
  });

  it('marks publishing reached at the daily ceiling, and only there', () => {
    expect(
      newsPostPlanLimits(plan({ maxNewsPostsPerDay: 2, newsPostsPublishedToday: 1 }))
        .publishLimitReached,
    ).toBe(false);
    expect(
      newsPostPlanLimits(plan({ maxNewsPostsPerDay: 2, newsPostsPublishedToday: 2 }))
        .publishLimitReached,
    ).toBe(true);
    // Unlimited reads as never reached, however much was published.
    expect(
      newsPostPlanLimits(plan({ maxNewsPostsPerDay: null, newsPostsPublishedToday: 99 }))
        .publishLimitReached,
    ).toBe(false);
  });

  it('carries the image, media and storage ceilings through', () => {
    const limits = newsPostPlanLimits(
      plan({
        maxNewsImagesPerPost: 3,
        maxNewsMediaBytesPerPost: 1024,
        maxNewsStorageBytesTotal: 2048,
        newsStorageBytesUsed: 512,
      }),
    );

    expect(limits).toMatchObject({
      maxImagesPerPost: 3,
      imagesAllowed: true,
      maxMediaBytesPerPost: 1024,
      maxNewsStorageBytesTotal: 2048,
      newsStorageBytesUsed: 512,
    });
  });
});
