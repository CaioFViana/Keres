/**
 * An instant as people read it: `12 Jan 2026, 14:30` (medium) or `12/01/26, 14:30` (short),
 * in `language` when the caller has one - an i18n language chosen by the reader, never the
 * runtime's guess pasted over it. The one date-time rendering every surface shares.
 */
export function formatDateTime(
  value: string | number | Date,
  language?: string,
  dateStyle: 'medium' | 'short' = 'medium',
): string {
  return new Date(value).toLocaleString(language, { dateStyle, timeStyle: 'short' });
}
