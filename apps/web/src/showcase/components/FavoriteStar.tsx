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
