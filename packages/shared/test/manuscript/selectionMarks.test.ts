import { describe, expect, it } from 'vitest';
import {
  parseMarkdownToDocument,
  serializeDocumentToMarkdown,
} from '../../manuscript/ManuscriptDocument';
import {
  flattenManuscriptText,
  selectionIsWrapped,
  wrapSelectionWithRawMark,
} from '../../manuscript/selectionMarks';

describe('wrapSelectionWithRawMark', () => {
  it('wraps a selection in one block', () => {
    const doc = parseMarkdownToDocument('Say something brave now.');
    const start = 'Say something '.length;
    const wrapped = wrapSelectionWithRawMark(doc, start, start + 'brave'.length, 'wavy');
    expect(wrapped).not.toBeNull();
    expect(serializeDocumentToMarkdown(wrapped!.doc)).toBe('Say something ^^brave^^ now.');
    expect(wrapped!.selection).toEqual({ start: start + 2, end: start + 2 + 'brave'.length });
  });

  it('wraps each touched block of a multi-block selection', () => {
    const doc = parseMarkdownToDocument('First part here\n\nSecond part there');
    const flat = flattenManuscriptText(doc);
    const start = flat.indexOf('part here');
    const end = flat.indexOf('there');
    const wrapped = wrapSelectionWithRawMark(doc, start, end, 'shaky');
    expect(wrapped).not.toBeNull();
    expect(serializeDocumentToMarkdown(wrapped!.doc)).toBe(
      'First %%part here%%\n\n%%Second part%% there',
    );
  });

  it('keeps existing marks on the wrapped text', () => {
    const doc = parseMarkdownToDocument('Say **brave** now.');
    const start = 'Say '.length;
    const wrapped = wrapSelectionWithRawMark(doc, start, start + 'brave'.length, 'wavy');
    expect(wrapped).not.toBeNull();
    expect(serializeDocumentToMarkdown(wrapped!.doc)).toBe('Say ^^**brave**^^ now.');
    expect(
      parseMarkdownToDocument(serializeDocumentToMarkdown(wrapped!.doc)).blocks[0].spans,
    ).toContainEqual({
      text: 'brave',
      marks: ['bold', 'wavy'],
    });
  });

  it('unwraps when the selection already sits in the markers', () => {
    const doc = parseMarkdownToDocument('Say ^^brave^^ now.');
    // Offsets are in the flattened text of this document (markers are marks here, not characters).
    const start = 'Say '.length;
    expect(selectionIsWrapped(doc, start, start + 'brave'.length, 'wavy')).toBe(true);
    const unwrapped = wrapSelectionWithRawMark(doc, start, start + 'brave'.length, 'shaky');
    expect(unwrapped).not.toBeNull();
    expect(serializeDocumentToMarkdown(unwrapped!.doc)).toBe('Say %%^^brave^^%% now.');

    const off = wrapSelectionWithRawMark(doc, start, start + 'brave'.length, 'wavy');
    expect(off).not.toBeNull();
    expect(serializeDocumentToMarkdown(off!.doc)).toBe('Say brave now.');
    expect(off!.selection).toEqual({ start, end: start + 'brave'.length });
  });

  it('trims edge spaces and refuses empty selections', () => {
    const doc = parseMarkdownToDocument('Say brave words now.');
    const flat = flattenManuscriptText(doc);
    const start = flat.indexOf(' brave');
    const wrapped = wrapSelectionWithRawMark(doc, start, flat.indexOf(' now') + 1, 'wavy');
    expect(wrapped).not.toBeNull();
    expect(serializeDocumentToMarkdown(wrapped!.doc)).toBe('Say ^^brave words^^ now.');
    expect(wrapSelectionWithRawMark(doc, 3, 3, 'wavy')).toBeNull();
    expect(wrapSelectionWithRawMark(doc, 0, 999, 'wavy')).toBeNull();
  });
});
