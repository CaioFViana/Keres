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
 * Lower-case, accent-free, whitespace-collapsed text for searching and matching: "joao"
 * finds "João", and "  Ação   DRAMÁTICA " and "acao dramatica" are the same key. The one
 * folding every search surface shares; code that must map a hit back to exact offsets in
 * the original text (highlighting) keeps its own offset-preserving fold instead.
 */
export function foldText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
