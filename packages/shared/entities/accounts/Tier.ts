export interface Tier {
  id: string;
  name: string;
  isDefault: boolean;
  /** Every `max*` field is `null` when unlimited. */
  maxStories: number | null;
  maxEntitiesPerStory: number | null;
  maxEntitiesTotal: number | null;
  maxStorageBytesPerStory: number | null;
  maxStorageBytesTotal: number | null;
  /** Versions the user may publish to the showcase in any 24 hours. */
  maxPublicationsPerDay: number | null;
  /** Works (arcs) of one story that may be on the showcase at once; `0` forbids releasing one. */
  maxPublishedArcs: number | null;
  /** Live comments one story may hold, by anyone (comments are not entities); `0` allows none. */
  maxCommentsPerStory: number | null;
  /** Collaborators one story may have, readers and writers alike, not counting its owner; `0` allows none. */
  maxContributorsPerStory: number | null;
  /** Messages the user may send to other users in any 24 hours (the cap for administrators is fixed). */
  maxMessagesPerDay: number | null;
  /** News/Timeline posts published in any rolling 24 hours (`0` forbids publishing). */
  maxNewsPostsPerDay: number | null;
  /** Media bytes one post may carry, at the blob's true size (`0` allows no media at all). */
  maxNewsMediaBytesPerPost: number | null;
  /** Images one post may carry (`0` allows none). */
  maxNewsImagesPerPost: number | null;
  /** Total media bytes the account's live posts may hold, drafts included. */
  maxNewsStorageBytesTotal: number | null;
  /** Monthly price in the system's currency minor units (`null` = not priced monthly). */
  priceMonthlyCents: number | null;
  /** Yearly price in the system's currency minor units (`null` = not priced yearly). */
  priceYearlyCents: number | null;
  /** Google Play subscription product ids selling this tier (`null` = not sold in the store). */
  playMonthlyProductId: string | null;
  playYearlyProductId: string | null;
  /** Whether web checkouts sell this tier on each period. */
  webMonthlyEnabled: boolean;
  webYearlyEnabled: boolean;
  /** Listed on the public landing page as available for sale. */
  isPublicForSale: boolean;
  /** Display order on the public landing page (ascending). */
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  isDeleted: boolean;
  deletedAt: Date | null;
}
