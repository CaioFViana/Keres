import type { AccountPlan } from '@keres/shared';

/** What the selected server's plan allows for one post, worked out once from its account plan. */
export interface NewsPostPlanLimits {
  /** Posts published in the last 24 hours against the plan's ceiling; `null` values are unlimited. */
  maxPostsPerDay: number | null;
  postsPublishedToday: number;
  publishLimitReached: boolean;
  /** Images one post may carry; `null` is unlimited, `0` forbids media altogether. */
  maxImagesPerPost: number | null;
  imagesAllowed: boolean;
  /** Media bytes one post may carry; `null` is unlimited. */
  maxMediaBytesPerPost: number | null;
  newsStorageBytesUsed: number;
  maxNewsStorageBytesTotal: number | null;
}

/**
 * The editor's reading of a plan: a missing plan (an older server, or one still answering) limits
 * nothing here - the server enforces its own ceilings on save regardless. `0` is a ceiling too:
 * it forbids publishing, and forbids images, exactly as the API reads it.
 */
export function newsPostPlanLimits(plan: AccountPlan | null): NewsPostPlanLimits {
  return {
    maxPostsPerDay: plan?.maxNewsPostsPerDay ?? null,
    postsPublishedToday: plan?.newsPostsPublishedToday ?? 0,
    publishLimitReached:
      plan !== null &&
      plan.maxNewsPostsPerDay !== null &&
      plan.newsPostsPublishedToday >= plan.maxNewsPostsPerDay,
    maxImagesPerPost: plan?.maxNewsImagesPerPost ?? null,
    imagesAllowed: plan?.maxNewsImagesPerPost !== 0,
    maxMediaBytesPerPost: plan?.maxNewsMediaBytesPerPost ?? null,
    newsStorageBytesUsed: plan?.newsStorageBytesUsed ?? 0,
    maxNewsStorageBytesTotal: plan?.maxNewsStorageBytesTotal ?? null,
  };
}
