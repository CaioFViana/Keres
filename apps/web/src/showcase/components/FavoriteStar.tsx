/**
 * One Timeline favourite star: a filled star in the accent colour while its target is
 * favourited, an outline otherwise. A plain button beside the author or story it names.
 */
export function FavoriteStar({
  favorited,
  label,
  onToggle,
  large = false,
}: {
  favorited: boolean;
  label: string;
  onToggle: () => void;
  /** Profile stars stand alone beside a name, so their pages ask for a larger one. */
  large?: boolean;
}) {
  return (
    <button
      type="button"
      className={large ? 'favorite-star favorite-star-lg' : 'favorite-star'}
      aria-pressed={favorited}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.preventDefault();
        onToggle();
      }}
    >
      {favorited ? '★' : '☆'}
    </button>
  );
}

/**
 * A favourites total on its own: how many accounts favourited the thing beside it. Shown only
 * when the server sent one - the owner always sees their own total, everyone else only when the
 * host opened the counts up - and kept apart from the star button, because an owner gets no star
 * to press on their own story yet still gets the total.
 */
export function FavoriteCount({
  count,
  label,
  large = false,
}: {
  count?: number;
  label: string;
  large?: boolean;
}) {
  if (count === undefined) {
    return null;
  }
  return (
    <span
      className={large ? 'favorite-count favorite-count-lg' : 'favorite-count'}
      role="img"
      aria-label={label}
      title={label}
    >
      ★ {count}
    </span>
  );
}
