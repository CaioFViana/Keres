import type { ArcMedium } from '../../metadata/ArcMedium';

/**
 * A public version of a story (a "publication"): an immutable, already-packaged bundle that the
 * Showcase offers for download.
 *
 * Deliberately outside the synchronization engine - it has no `version`, no `isDeleted` and no
 * entry in the operation log. It is tracked separately, the same way friendship already is.
 */
export interface StoryPublication {
  id: string;
  storyId: string;
  /**
   * The work (arc) this version releases, or `null` for a version of the whole universe. A release
   * of one work carries a manuscript and/or the online reader of that work, never the story package.
   * Absent from servers that predate it (a version of the universe).
   */
  arcId?: string | null;
  /** The story's owner at the moment of publication (`stories.userId`). */
  ownerUserId: string;
  /** The version name shown on the site. Its format depends on the chosen `PublicationLabelMode`. */
  label: string;
  /** `stories.lastOperationVersion` at the instant of publication. */
  operationVersion: number;
  /** `CURRENT_STORY_FORMAT_VERSION` at the instant of publication. */
  formatVersion: number;
  /** Size of the .zip in bytes. */
  byteSize: number;
  /** How many media files went into the package, out of how many the story references. */
  mediaIncluded: number;
  mediaTotal: number;
  /** False when only a manuscript and/or the online reader were published. Absent on older servers (true). */
  packageIncluded?: boolean;
  /** The manuscript file published with the version, when there is one. Absent from servers that predate it. */
  manuscriptFormat?: string | null;
  /** Size of the online reader page, when one was published; absent from servers that predate it. */
  readerByteSize?: number | null;
  /** Size of the compiled story document (.zip), when one was published; absent from servers that predate it. */
  documentByteSize?: number | null;
  createdAt: Date;
}

/**
 * The story's fields frozen at the moment of publication. The site describes the version that was
 * published, not the story as it stands today - hence the copy rather than a join.
 */
export interface StoryPublicationSnapshot {
  title: string;
  description: string | null;
  genre: string | null;
  language: string | null;
  author: string | null;
  type: 'linear' | 'branching';
  theme: string | null;
  /**
   * Whether the story was flagged NSFW when published. Absent on versions published before the
   * flag existed - readers must treat a missing value as non-NSFW.
   */
  isNsfw?: boolean;
  /** The work a release is about, frozen like the rest; absent on a version of the whole universe. */
  arc?: StoryPublicationArcSnapshot;
}

/** A work (arc) as it stood when it was released. */
export interface StoryPublicationArcSnapshot {
  id: string;
  title: string;
  description: string | null;
  author: string | null;
  medium: ArcMedium;
}

/** How the owner wants the versions to be named. */
export type PublicationLabelMode = 'version' | 'date' | 'both';

/** `public` shows up in the site's list; `password` only opens for whoever has the password. */
export type ShowcaseVisibility = 'public' | 'password';
