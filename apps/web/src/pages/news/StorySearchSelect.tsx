import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminStoryApiService, type AdminStoryItem } from '@/api/AdminStoryApiService';

interface StorySearchSelectProps {
  value: string | null;
  onChange: (storyId: string | null) => void;
  /** Label for the already-chosen story when it is not among the searched options (editing). */
  initialLabel?: string | null;
  disabled?: boolean;
}

const SEARCH_DEBOUNCE_MS = 250;
const PAGE_SIZE = 10;

/** How a story is named in the picker: its title, followed by its owner's @name. */
function storyLabel(story: AdminStoryItem): string {
  return `${story.title} (@${story.ownerUsername}#${story.ownerTag})`;
}

/**
 * The referenced-story picker: search by title or by the owner's @name instead of pasting an
 * id nobody can read. Choosing an option only records its id; the chosen story shows by its
 * label beside the search box, with a clear button back to no story.
 */
export function StorySearchSelect({
  value,
  onChange,
  initialLabel,
  disabled,
}: StorySearchSelectProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<AdminStoryItem[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Clicking outside the picker closes the list - the input's blur alone misses clicks on
  // non-focusable parts of the modal, which never take focus away from it.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      AdminStoryApiService.list({ search: query.trim() || undefined, page: 1, pageSize: PAGE_SIZE })
        .then((result) => {
          if (cancelled) return;
          setOptions(result.items.filter((story) => !story.isDeleted));
          setSearching(false);
        })
        .catch(() => {
          if (cancelled) return;
          setOptions([]);
          setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query]);

  const chosen = options.find((story) => story.id === value);
  const chosenLabel = chosen ? storyLabel(chosen) : value && initialLabel ? initialLabel : null;

  const pick = (story: AdminStoryItem) => {
    onChange(story.id);
    setOptions((current) =>
      current.some((entry) => entry.id === story.id) ? current : [story, ...current],
    );
    setQuery('');
    setOpen(false);
  };

  return (
    <div className="story-search-select" ref={rootRef}>
      {chosenLabel && (
        <span className="story-search-chosen">
          <strong>{chosenLabel}</strong>
          <button
            type="button"
            className="button-secondary"
            disabled={disabled}
            aria-label={t('news.story_clear')}
            onClick={() => onChange(null)}
          >
            ×
          </button>
        </span>
      )}
      <div className="story-search-box">
        <input
          value={query}
          disabled={disabled}
          placeholder={t('news.story_search_placeholder')}
          aria-label={t('news.story_search_placeholder')}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        />
        {open && (
          <ul className="story-search-options" role="listbox">
            {searching ? (
              <li className="hint">{t('common.loading')}</li>
            ) : options.length === 0 ? (
              <li className="hint">{t('news.story_search_empty')}</li>
            ) : (
              options.map((story) => (
                <li key={story.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={story.id === value}
                    className="story-search-option"
                    // Pick on mousedown: the input's blur closes the list before a click lands.
                    onMouseDown={(event) => {
                      event.preventDefault();
                      pick(story);
                    }}
                  >
                    {storyLabel(story)}
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
