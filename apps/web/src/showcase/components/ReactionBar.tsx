import { useTranslation } from 'react-i18next';
import { POST_REACTION_SYMBOLS, POST_REACTIONS } from '@keres/shared/metadata/NewsPosts';
import type { PostReaction } from '@keres/shared';
import type { NewsPostReactionSummary } from '@keres/shared';
import { useShowcaseAuth } from '@/showcase/auth/ShowcaseAuthProvider';

/**
 * The reactions of one post: every value of the fixed enum, with how many accounts chose it.
 *
 * The symbol comes from the shared map, never from the stored value, so the drawings can change
 * without a migration. Only a signed-in viewer reacts; anyone else reads the counts. Reacting
 * again with the same emote removes it, with another replaces it - the server answers the new
 * aggregate and the caller repaints.
 */
export function ReactionBar({
  postId,
  summary,
  onReact,
}: {
  postId: string;
  summary: NewsPostReactionSummary;
  onReact?: (postId: string, reaction: PostReaction) => Promise<void>;
}) {
  const { t } = useTranslation('showcase');
  const { viewer } = useShowcaseAuth();
  const canReact = viewer !== null && onReact !== undefined;

  return (
    <div className="reaction-bar" aria-label={t('post.reactions')}>
      {POST_REACTIONS.map((reaction) => {
        const count = summary.counts[reaction];
        const mine = summary.mine === reaction;
        const label = t(`post.reaction.${reaction}`);
        if (!canReact) {
          return count > 0 ? (
            <span key={reaction} className="reaction-chip" title={label}>
              <span aria-hidden="true">{POST_REACTION_SYMBOLS[reaction]}</span> {count}
            </span>
          ) : null;
        }
        return (
          <button
            key={reaction}
            type="button"
            className={mine ? 'reaction-btn is-mine' : 'reaction-btn'}
            aria-pressed={mine}
            aria-label={label}
            title={label}
            onClick={() => void onReact(postId, reaction)}
          >
            <span aria-hidden="true">{POST_REACTION_SYMBOLS[reaction]}</span> {count}
          </button>
        );
      })}
      {!viewer && <span className="reaction-hint">{t('post.sign_in_to_react')}</span>}
    </div>
  );
}
