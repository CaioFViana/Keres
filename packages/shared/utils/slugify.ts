/**
 * Combining marks that `normalize('NFD')` separates from the letters. Assembled rather than
 * written straight into the literal so the source file does not carry invisible characters
 * that any future edit could break without anybody noticing.
 */
const COMBINING_MARKS = new RegExp(
  '[' + String.fromCharCode(0x0300) + '-' + String.fromCharCode(0x036f) + ']',
  'g',
);

/**
 * A title reduced to a slug any file system and URL accepts: accents off, runs of
 * non-letters to one hyphen, bounded length. `fallback` names an empty result (a title of
 * pure punctuation), so callers never build a filename or path out of nothing.
 */
export function slugify(value: string, fallback = 'story'): string {
  const slug = value
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || fallback;
}
