/**
 * One Timeline favourite star: a filled star in the accent colour while its target is
 * favourited, an outline otherwise. A plain button beside the author or story it names.
 */
export function FavoriteStar({
  favorited,
  label,
  onToggle,
}: {
  favorited: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="favorite-star"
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
