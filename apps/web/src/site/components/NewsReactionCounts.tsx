import { useTranslation } from 'react-i18next';
import {
  LANDING_REACTION_SYMBOLS,
  type LandingNewsPost,
  type LandingReaction,
} from '@/site/api/landing';

const REACTION_ORDER: LandingReaction[] = ['like', 'love', 'fire', 'applause', 'wow', 'joy'];

/** The reaction counts of a post, read-only here: the landing has no sign-in to react with. */
export function NewsReactionCounts({ post }: { post: LandingNewsPost }) {
  const { t } = useTranslation();
  if (post.reactions.total === 0) {
    return null;
  }
  return (
    <span className="news-reactions" aria-label={t('news.reactions')}>
      {REACTION_ORDER.filter((reaction) => post.reactions.counts[reaction] > 0).map((reaction) => (
        <span key={reaction} className="news-reaction-chip" title={t(`news.reaction.${reaction}`)}>
          <span aria-hidden="true">{LANDING_REACTION_SYMBOLS[reaction]}</span>{' '}
          {post.reactions.counts[reaction]}
        </span>
      ))}
    </span>
  );
}
