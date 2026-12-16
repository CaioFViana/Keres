import {
  normalizeManuscriptDocument,
  normalizeManuscriptSpans,
  type ManuscriptDocument,
  type ManuscriptMark,
  type ManuscriptSpan,
} from './ManuscriptDocument';

/**
 * Wrapping a plain-text selection in the raw markers of the reader-only
 * marks (`^^` wavy, `%%` shaky) directly on the document model. This is how
 * the desktop editor's buttons work without a custom editor mark: the
 * markers are ordinary text the editor preserves, and the markdown parser
 * turns them into marks in every reader. Offsets are plain-text offsets
 * over the flattened document (blocks joined by one `\n`), matching the
 * editor library's native selection offsets.
 */

export type RawMark = Extract<ManuscriptMark, 'wavy' | 'shaky'>;

const RAW_MARKER: Record<RawMark, string> = { wavy: '^^', shaky: '%%' };

export function rawMarkerOf(mark: RawMark): string {
  return RAW_MARKER[mark];
}

type FlatBlock = {
  blockIndex: number;
  start: number;
  end: number;
};

function flatten(doc: ManuscriptDocument): { text: string; blocks: FlatBlock[] } {
  const normalized = normalizeManuscriptDocument(doc);
  const parts: string[] = [];
  const blocks: FlatBlock[] = [];
  let offset = 0;
  normalized.blocks.forEach((block, blockIndex) => {
    const text = block.spans.map((span) => span.text).join('');
    blocks.push({ blockIndex, start: offset, end: offset + text.length });
    parts.push(text);
    offset += text.length + 1;
  });
  return { text: parts.join('\n'), blocks };
}

/** The document as one plain-text string, blocks separated by a single newline. */
export function flattenManuscriptText(doc: ManuscriptDocument): string {
  return flatten(doc).text;
}

function expandBlock(block: {
  spans: ManuscriptSpan[];
}): { ch: string; marks: ManuscriptMark[] }[] {
  const chars: { ch: string; marks: ManuscriptMark[] }[] = [];
  for (const span of block.spans) {
    for (const ch of span.text) chars.push({ ch, marks: span.marks });
  }
  return chars;
}

function regroup(chars: { ch: string; marks: ManuscriptMark[] }[]): ManuscriptSpan[] {
  return normalizeManuscriptSpans(chars.map((entry) => ({ text: entry.ch, marks: entry.marks })));
}

type FlatChar = { ch: string; marks: ManuscriptMark[] };

/** Every character of the flattened document with its marks; block separators are plain `\n`. */
function flattenChars(doc: ManuscriptDocument): FlatChar[] {
  const normalized = normalizeManuscriptDocument(doc);
  const chars: FlatChar[] = [];
  normalized.blocks.forEach((block, index) => {
    if (index > 0) chars.push({ ch: '\n', marks: [] });
    chars.push(...expandBlock(block));
  });
  return chars;
}

type WrappedMode = 'raw-outside' | 'raw-included' | 'marked';

function wrappedMode(
  text: string,
  chars: FlatChar[],
  start: number,
  end: number,
  mark: RawMark,
): WrappedMode | null {
  const marker = RAW_MARKER[mark];
  const rawAt = (from: number, to: number) =>
    text.slice(from, to) === marker &&
    chars.slice(from, to).every((entry) => !entry.marks.includes(mark));
  if (rawAt(start - 2, start) && rawAt(end, end + 2)) return 'raw-outside';
  if (end - start >= 4 && rawAt(start, start + 2) && rawAt(end - 2, end)) return 'raw-included';
  const inside = chars.slice(start, end);
  if (
    inside.length > 0 &&
    inside.every((entry) => entry.marks.includes(mark)) &&
    (start === 0 || !chars[start - 1].marks.includes(mark)) &&
    (end >= chars.length || !chars[end].marks.includes(mark))
  ) {
    return 'marked';
  }
  return null;
}

/**
 * Whether the selection already sits inside this mark in one block: raw
 * markers just outside it, raw markers included in it, or the span itself
 * carrying the mark (a document parsed from storage).
 */
export function selectionIsWrapped(
  doc: ManuscriptDocument,
  start: number,
  end: number,
  mark: RawMark,
): boolean {
  const { text, blocks } = flatten(doc);
  if (start < 0 || end > text.length || start >= end) return false;
  const block = blocks.find((entry) => start >= entry.start && end <= entry.end);
  if (!block) return false;
  return wrappedMode(text, flattenChars(doc), start, end, mark) !== null;
}

/**
 * Wraps the selection in a mark's raw markers (one pair per touched block,
 * since marks never cross blocks), or removes an existing single-block
 * wrapping. Returns the new document and the selection over the inner text
 * in the new document, or `null` when there is nothing sensible to do
 * (empty selection, already wrapped across several blocks).
 */
export function wrapSelectionWithRawMark(
  doc: ManuscriptDocument,
  start: number,
  end: number,
  mark: RawMark,
): { doc: ManuscriptDocument; selection: { start: number; end: number } } | null {
  const marker = RAW_MARKER[mark];
  const normalized = normalizeManuscriptDocument(doc);
  const { text, blocks } = flatten(normalized);
  if (start < 0 || end > text.length || start >= end) return null;

  let selStart = start;
  let selEnd = end;
  while (selStart < selEnd && text[selStart] === ' ') selStart += 1;
  while (selEnd > selStart && text[selEnd - 1] === ' ') selEnd -= 1;
  if (selStart >= selEnd) return null;

  const touched = blocks.filter(
    (entry) => selStart < entry.end && selEnd > entry.start && entry.end > entry.start,
  );
  if (touched.length === 0) return null;

  // Unwrap: a single block already wrapped, by raw markers or by the mark itself.
  const mode =
    touched.length === 1
      ? wrappedMode(text, flattenChars(normalized), selStart, selEnd, mark)
      : null;
  if (mode && touched.length === 1) {
    const local = touched[0];
    const block = normalized.blocks[local.blockIndex];
    const chars = expandBlock(block);
    const rangeStart = selStart - local.start;
    const rangeEnd = selEnd - local.start;
    let nextChars: FlatChar[];
    let innerStart: number;
    let innerLength: number;
    if (mode === 'marked') {
      nextChars = chars.map((entry, index) =>
        index >= rangeStart && index < rangeEnd
          ? { ch: entry.ch, marks: entry.marks.filter((m) => m !== mark) }
          : entry,
      );
      innerStart = selStart;
      innerLength = selEnd - selStart;
    } else if (mode === 'raw-included') {
      nextChars = [
        ...chars.slice(0, rangeStart),
        ...chars.slice(rangeStart + 2, rangeEnd - 2),
        ...chars.slice(rangeEnd),
      ];
      innerStart = selStart;
      innerLength = selEnd - selStart - 4;
    } else {
      nextChars = [
        ...chars.slice(0, rangeStart - 2),
        ...chars.slice(rangeStart, rangeEnd),
        ...chars.slice(rangeEnd + 2),
      ];
      innerStart = selStart - 2;
      innerLength = selEnd - selStart;
    }
    const nextBlocks = normalized.blocks.map((entry, index) =>
      index === local.blockIndex ? { ...entry, spans: regroup(nextChars) } : entry,
    );
    return {
      doc: { blocks: nextBlocks },
      selection: { start: innerStart, end: innerStart + innerLength },
    };
  }

  // Wrap: refuse to double-wrap a range whose edges already carry the marker.
  if (text.slice(selStart - 2, selStart) === marker || text.slice(selEnd, selEnd + 2) === marker) {
    return null;
  }

  const markerChars = [...marker].map((ch) => ({ ch, marks: [] as ManuscriptMark[] }));
  const nextBlocks = normalized.blocks.map((block, blockIndex) => {
    const range = blocks[blockIndex];
    if (!touched.includes(range)) return block;
    const segStart = Math.max(selStart, range.start) - range.start;
    const segEnd = Math.min(selEnd, range.end) - range.start;
    if (segEnd <= segStart) return block;
    const chars = expandBlock(block);
    const edited = [
      ...chars.slice(0, segStart),
      ...markerChars,
      ...chars.slice(segStart, segEnd),
      ...markerChars,
      ...chars.slice(segEnd),
    ];
    return { ...block, spans: regroup(edited) };
  });

  return {
    doc: { blocks: nextBlocks },
    selection: { start: selStart + 2, end: selStart + 2 + (selEnd - selStart) },
  };
}
