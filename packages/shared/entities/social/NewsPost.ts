import type { NewsPostKind, NewsPostStatus, PostReaction } from '../../metadata/NewsPosts';

/** Who wrote a post, as any surface may show them. `isAdmin` draws the Admin badge on official posts. */
export interface NewsPostAuthor {
  username: string;
  tag: string;
  avatarColor: string | null;
  avatarIcon: string | null;
  isAdmin: boolean;
}

/** One image attached to a post, in display order. The bytes are served by the post's media route. */
export interface NewsPostAttachment {
  hash: string;
  mimeType: string;
  sizeBytes: number;
  sortOrder: number;
  caption: string | null;
}

/**
 * The author's own story marked on a post, resolved live. `linkable` says the story is published
 * and visible to this viewer, so a surface may link to it; otherwise only the title is shown.
 */
export interface NewsPostReference {
  storyId: string;
  title: string;
  linkable: boolean;
}

/**
 * One author the viewer favourited from the Timeline, to pin their posts. `username` is unique on a server.
 * `userId` is the account id behind the username, present only on the account's own favourites list
 * (absent from older servers): it is what lets a surface match the author's works — publications and
 * synced stories name their owner by id, never by username.
 */
export interface TimelineFavoriteAuthor {
  username: string;
  tag: string;
  userId?: string;
}

/** One story the viewer favourited from the Timeline, to pin posts that mark it. `title` may be `null` when the story is gone. */
export interface TimelineFavoriteStory {
  storyId: string;
  title: string | null;
}

/** One post the viewer favourited itself, to find it again. `title` may be `null` when the post is gone. */
export interface TimelineFavoritePost {
  postId: string;
  title: string | null;
}

/** Everything one account favourited on the Timeline: the authors, the stories and the posts it follows there. */
export interface TimelineFavorites {
  authors: TimelineFavoriteAuthor[];
  stories: TimelineFavoriteStory[];
  posts: TimelineFavoritePost[];
}

/** The aggregate of one post's reactions. `mine` is the viewer's own value, or `null` when anonymous or none. */
export interface NewsPostReactionSummary {
  counts: Record<PostReaction, number>;
  total: number;
  mine: PostReaction | null;
}

/** A post as a feed card or a listing row. The full body is only in the detail. */
export interface NewsPostSummary {
  id: string;
  kind: NewsPostKind;
  title: string;
  excerpt: string;
  isNsfw: boolean;
  publishedAt: string;
  updatedAt: string;
  /** `updatedAt` is past `publishedAt` (with a clock tolerance): the edited badge. */
  isEdited: boolean;
  author: NewsPostAuthor;
  /** The first attachment, used as the card's cover. */
  cover: NewsPostAttachment | null;
  attachmentCount: number;
  referencedStory: NewsPostReference | null;
  reactions: NewsPostReactionSummary;
  /**
   * How many accounts favourited this post itself on the Timeline. Present only when this viewer
   * may see totals - its author, or everyone when the server opened the counts up; absent
   * otherwise, never a guessed zero. Official News posts are never favourited (no star exists
   * for them, by design) and never carry one.
   */
  favoritesCount?: number;
}

/** A post opened on its own page: the card plus its whole body and every attachment. */
export interface NewsPostDetail extends NewsPostSummary {
  body: string;
  attachments: NewsPostAttachment[];
}

/**
 * A post as its author manages it (the app's "My posts", the panel's official list). Carries the
 * draft state, the editable reference id and the moderation flags, none of which the public sees.
 */
export interface OwnNewsPost {
  id: string;
  kind: NewsPostKind;
  status: NewsPostStatus;
  title: string;
  body: string;
  isNsfw: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  isEdited: boolean;
  isDeleted: boolean;
  /** Hidden by an administrator: on the record, but out of every public feed. */
  isHidden: boolean;
  referencedStoryId: string | null;
  /** The current title of the referenced story, when it still exists; the editor shows it. */
  referencedStoryTitle: string | null;
  attachments: NewsPostAttachment[];
}

/** An official or moderated post in the administration panel, with who wrote it. */
export interface AdminNewsPost extends OwnNewsPost {
  author: NewsPostAuthor;
}
