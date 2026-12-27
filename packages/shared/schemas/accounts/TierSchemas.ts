import { z } from 'zod';
import { DEFAULT_TIERS_DISPLAY } from '../../metadata/TiersDisplay';
import { CurrencySchema, TiersDisplaySchema } from './RegistrationSettingsSchemas';
import { UlidSchema } from '../sync/SyncSchemas';

/**
 * Every ceiling is nullable; `null` means "unlimited", and zero allows nothing: a free plan with every ceiling at 0
 * makes a server paid-only in practice. See `tiers` in
 * `apps/api/src/db/schema/tables/tiers.ts` for the same convention on the database side.
 */
/**
 * A Google Play subscription product id (`lowercase_underscored`): `null`/absent when the tier is not
 * sold in the store. Play product ids are catalog data, not secrets - the app needs them to open the
 * purchase sheet, so they travel on the public tier too.
 */
const PLAY_PRODUCT_ID_SCHEMA = z
  .string()
  .regex(/^[a-z0-9_.]{1,200}$/, 'Play product ids look like plus_monthly')
  .nullable()
  .optional();

const tierFields = {
  name: z.string().min(1, 'Name cannot be empty'),
  // Zero is a price too: a tier for sale at 0 is the free tier.
  priceMonthlyCents: z.number().int().nonnegative().nullable().optional(),
  priceYearlyCents: z.number().int().nonnegative().nullable().optional(),
  maxStories: z.number().int().nonnegative().nullable().optional(),
  maxEntitiesPerStory: z.number().int().nonnegative().nullable().optional(),
  maxEntitiesTotal: z.number().int().nonnegative().nullable().optional(),
  maxStorageBytesPerStory: z.number().int().nonnegative().nullable().optional(),
  maxStorageBytesTotal: z.number().int().nonnegative().nullable().optional(),
  // Zero is a ceiling too: a tier that may not publish at all.
  maxPublicationsPerDay: z.number().int().nonnegative().nullable().optional(),
  // Zero keeps no version, which refuses the publication; null keeps them all.
  maxPublicationsPerStory: z.number().int().nonnegative().nullable().optional(),
  // Zero is a ceiling too: a tier that may not release a single work on its own.
  maxPublishedArcs: z.number().int().nonnegative().nullable().optional(),
  // Comments are not entities: this caps how many comments (by anyone) one story may hold. Zero allows none.
  maxCommentsPerStory: z.number().int().nonnegative().nullable().optional(),
  // Collaborators of one story, readers and writers alike; the owner is not counted. Zero allows none.
  maxContributorsPerStory: z.number().int().nonnegative().nullable().optional(),
  // Zero silences the user; messages to the administrators have a fixed cap of their own.
  maxMessagesPerDay: z.number().int().nonnegative().nullable().optional(),
  // Posts published in any rolling 24 hours; zero forbids publishing.
  maxNewsPostsPerDay: z.number().int().nonnegative().nullable().optional(),
  // Media bytes one post may carry, at the blob's true size; zero allows no media.
  maxNewsMediaBytesPerPost: z.number().int().nonnegative().nullable().optional(),
  // Images one post may carry; zero allows none.
  maxNewsImagesPerPost: z.number().int().nonnegative().nullable().optional(),
  // Total media bytes the account's live posts may hold, drafts included.
  maxNewsStorageBytesTotal: z.number().int().nonnegative().nullable().optional(),
  /**
   * The Google Play subscription product ids that sell this tier (`null` = not sold in the store).
   * The Play catalog lives outside Keres, so the administrator copies the ids from the Play Console here;
   * the relay only accepts a purchase token for the product named for the plan and period being bought.
   */
  playMonthlyProductId: PLAY_PRODUCT_ID_SCHEMA,
  playYearlyProductId: PLAY_PRODUCT_ID_SCHEMA,
  /**
   * Whether this tier is sold through web checkouts on each period. What the Play store sells is said
   * by the product ids above instead; both default to sold, which is what every tier was before.
   */
  webMonthlyEnabled: z.boolean().optional().default(true),
  webYearlyEnabled: z.boolean().optional().default(true),
};

export const TierCreateInputSchema = z.object({
  ...tierFields,
  isDefault: z.boolean().default(false),
  isPublicForSale: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
});
export type TierCreateInput = z.infer<typeof TierCreateInputSchema>;

// `Tier` (the full-row type) is `entities/Tier.ts` - not re-inferred here, to avoid a
// duplicate export colliding with it through the package barrel.
export const TierSchema = TierCreateInputSchema.extend({
  id: UlidSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  isDeleted: z.boolean().default(false),
  deletedAt: z.coerce.date().nullable().optional(),
});

/**
 * What an update may carry: any of the fields, and nothing it leaves out. Not `TierCreateInputSchema.partial()`: that
 * keeps the defaults, so an update that said nothing of `isDefault`, `isPublicForSale` or `sortOrder` would have
 * been read as saying `false`, `false` and `0` - resetting them.
 */
export const PartialTierSchema = z
  .object({
    ...tierFields,
    isDefault: z.boolean(),
    isPublicForSale: z.boolean(),
    sortOrder: z.number().int(),
    webMonthlyEnabled: z.boolean(),
    webYearlyEnabled: z.boolean(),
  })
  .partial();
export type PartialTier = z.infer<typeof PartialTierSchema>;

/** A snapshot of a user's current usage against their effective tier's ceilings. See GET /user/tier-usage. */
export const TierUsageSchema = z.object({
  tier: TierSchema.nullable(),
  storiesUsed: z.number().int(),
  storiesMax: z.number().int().nullable(),
  storageBytesUsed: z.number().int(),
  storageBytesMax: z.number().int().nullable(),
});
export type TierUsage = z.infer<typeof TierUsageSchema>;

/**
 * What a story's owner's plan allows for its entities, and what the owner already uses of it across
 * all their stories. Read by anyone who can read the story: the plan that counts is the owner's
 * (see `TierEnforcementService.payerOf`), whoever is writing. `null` ceilings are unlimited, and a
 * missing tier (no plan, no signup default) is unlimited too.
 */
export const StoryPlanSchema = z.object({
  tierName: z.string().nullable(),
  maxEntitiesPerStory: z.number().int().nullable(),
  maxEntitiesTotal: z.number().int().nullable(),
  /** The owner's live entities over all their stories, counted the way the total ceiling counts. */
  entitiesUsedTotal: z.number().int(),
  /** The per-story cap on comments; `null` is unlimited. */
  maxCommentsPerStory: z.number().int().nullable(),
  /** The story's live comments, by anyone; only worked out when the plan caps comments (else `0`). */
  commentsUsed: z.number().int(),
  /** The per-story cap on collaborators (readers and writers; the owner is not counted); `null` is unlimited. */
  maxContributorsPerStory: z.number().int().nullable(),
  /** The story's live collaborators; only worked out when the plan caps them (else `0`). */
  contributorsUsed: z.number().int(),
});
export type StoryPlan = z.infer<typeof StoryPlanSchema>;

/**
 * The plan a person has on a server - the one that counts for them, whether they pay for it, were given it or
 * have it by default - with its ceilings and how much of them they use. Read by the person themselves, to see
 * what their plan comes with without opening a story. `null` ceilings are unlimited; no plan at all (no
 * signup default either) is unlimited too, with `tierName` `null`.
 */
export const AccountPlanSchema = z.object({
  tierName: z.string().nullable(),
  /** The plan every new account starts on, which nobody pays for. */
  isDefault: z.boolean(),
  maxStories: z.number().int().nullable(),
  maxEntitiesPerStory: z.number().int().nullable(),
  maxEntitiesTotal: z.number().int().nullable(),
  maxPublicationsPerDay: z.number().int().nullable(),
  maxPublishedArcs: z.number().int().nullable(),
  /** Per story, so it is the ceiling a story of this plan holds, not a count the account has. */
  maxCommentsPerStory: z.number().int().nullable(),
  /** Per story, like the comments cap: the ceiling a story of this plan holds, not a count the account has. */
  maxContributorsPerStory: z.number().int().nullable(),
  /** News/Timeline posts published in any rolling 24 hours; `null` is unlimited, 0 forbids publishing. */
  maxNewsPostsPerDay: z.number().int().nullable(),
  /** Media bytes one post may carry; `null` is unlimited. */
  maxNewsMediaBytesPerPost: z.number().int().nullable(),
  /** Images one post may carry; `null` is unlimited. */
  maxNewsImagesPerPost: z.number().int().nullable(),
  /** Total media bytes the account's live posts may hold, drafts included; `null` is unlimited. */
  maxNewsStorageBytesTotal: z.number().int().nullable(),
  storiesUsed: z.number().int(),
  /** Counted the way the total ceiling counts; only worked out when the plan has a total ceiling. */
  entitiesUsedTotal: z.number().int(),
  /** Posts this account published in the last 24 hours (the rolling window of `maxNewsPostsPerDay`). */
  newsPostsPublishedToday: z.number().int(),
  /** Media bytes across the account's live posts, drafts included (the quantity `maxNewsStorageBytesTotal` caps). */
  newsStorageBytesUsed: z.number().int(),
});
export type AccountPlan = z.infer<typeof AccountPlanSchema>;

/**
 * One tier as the public landing page sees it: no ids of other tables, no timestamps, no
 * deletion flags - only what a visitor compares before registering. Served by
 * `GET /api/public/tiers`, already filtered (`isPublicForSale`, not deleted) and ordered.
 */
export const PublicTierSchema = z.object({
  id: UlidSchema,
  name: z.string(),
  isDefault: z.boolean(),
  priceMonthlyCents: z.number().int().nonnegative().nullable(),
  priceYearlyCents: z.number().int().nonnegative().nullable(),
  maxStories: z.number().int().nonnegative().nullable(),
  maxEntitiesPerStory: z.number().int().nonnegative().nullable(),
  maxEntitiesTotal: z.number().int().nonnegative().nullable(),
  maxStorageBytesPerStory: z.number().int().nonnegative().nullable(),
  maxStorageBytesTotal: z.number().int().nonnegative().nullable(),
  maxPublicationsPerDay: z.number().int().nonnegative().nullable(),
  // A server predating the ceiling sells none; null reads as unlimited, as for every other ceiling.
  maxPublishedArcs: z.number().int().nonnegative().nullable().default(null),
  // A server predating the ceiling caps no comments, which is what null (unlimited) says; zero allows none.
  maxCommentsPerStory: z.number().int().nonnegative().nullable().default(null),
  // A server predating the ceiling caps no collaborators, which is what null (unlimited) says; zero allows none.
  maxContributorsPerStory: z.number().int().nonnegative().nullable().default(null),
  // A server predating the posts feature has no post ceilings; null reads as unlimited.
  maxNewsPostsPerDay: z.number().int().nonnegative().nullable().default(null),
  maxNewsMediaBytesPerPost: z.number().int().nonnegative().nullable().default(null),
  maxNewsImagesPerPost: z.number().int().nonnegative().nullable().default(null),
  maxNewsStorageBytesTotal: z.number().int().nonnegative().nullable().default(null),
  /**
   * The store product ids that sell this tier on each period (`null` = not sold there). Catalog data,
   * not secrets: the app needs the id to open the purchase sheet, so it travels on the public tier.
   */
  playMonthlyProductId: z.string().nullable(),
  playYearlyProductId: z.string().nullable(),
  /** Whether web checkouts sell this tier on each period (a server predating the flags sold all). */
  webMonthlyEnabled: z.boolean(),
  webYearlyEnabled: z.boolean(),
});
export type PublicTier = z.infer<typeof PublicTierSchema>;

export const PublicTiersResponseSchema = z.object({
  currency: CurrencySchema,
  /**
   * `info`: the tiers carry their limits only (prices and store/web sale nulled or false), and the landing
   * page says nothing is sold. A server predating the mode sells its plans, so an absent field reads `sale`.
   */
  display: TiersDisplaySchema.default(DEFAULT_TIERS_DISPLAY),
  tiers: z.array(PublicTierSchema),
});
export type PublicTiersResponse = z.infer<typeof PublicTiersResponseSchema>;
