import type { InputHTMLAttributes } from 'react';

/**
 * The one search field: the `.filter-search` styling every filter bar shares, so a search box
 * never falls back to the browser default. Text/password fields in the auth forms are the
 * exception (styled by `.gate-card input`); everything else searching goes through here -
 * an architecture test keeps raw search/text inputs out of the showcase.
 */
export function SearchInput(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>,
) {
  return <input type="search" className="filter-search" {...props} />;
}
