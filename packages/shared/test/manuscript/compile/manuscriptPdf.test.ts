import { inflate } from 'pako';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  CompiledBlock,
  CompiledManuscript,
} from '../../../manuscript/compile/export/manuscriptCompiler';
import {
  buildManuscriptPdf,
  buildManuscriptPdfAsync,
} from '../../../manuscript/compile/export/manuscriptPdf';
import { memoizeMeasure } from '../../../manuscript/compile/export/manuscriptPdfLayout';
import { TIMES_WIDTHS } from '../../../manuscript/compile/export/timesWidths';

const LABELS = { goToPage: 'Go to page', tocHeading: 'Contents' };

function paragraph(text: string): CompiledBlock {
  return {
    kind: 'paragraph',
    spans: [{ text, bold: false, italic: false, underline: false, strikethrough: false }],
  };
}

function manuscript(blocks: CompiledBlock[]): CompiledManuscript {
  return { title: 'My Story', blocks };
}

function raw(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

/**
 * Decompressed page contents, concatenated: what the viewer draws. Sliced by
 * the declared `/Length` (never by scanning for `endstream`, which deflated
 * bytes could mimic), so binary content can never confuse the harness.
 */
function pageContent(bytes: Uint8Array): string {
  const bin = raw(bytes);
  const header = /\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  const contents: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = header.exec(bin)) !== null) {
    const length = Number(match[1]);
    const start = match.index + match[0].length;
    const slice = bin.slice(start, start + length);
    contents.push(Buffer.from(inflate(Buffer.from(slice, 'latin1'))).toString('latin1'));
  }
  return contents.join('\n');
}

/** Every word the renderer shows, in draw order. */
function shownText(bytes: Uint8Array): string {
  const shown: string[] = [];
  const textPattern = /\((?:\\.|[^\\()])*\) Tj/g;
  let text: RegExpExecArray | null;
  const content = pageContent(bytes);
  while ((text = textPattern.exec(content)) !== null) {
    shown.push(text[0].replace(/^\(|\) Tj$/g, '').replace(/\\(.)/g, '$1'));
  }
  return shown.join(' ');
}

/** The cross-reference table is honest: every offset lands on its object. */
function expectSoundXref(bytes: Uint8Array): void {
  const text = raw(bytes);
  const table = text.slice(text.indexOf('xref\n'));
  const lines = table.split('\n');
  expect(lines[1]).toMatch(/^0 \d+$/);
  const count = Number(lines[1].split(' ')[1]);
  for (let id = 1; id < count; id += 1) {
    const offset = Number(lines[2 + id].slice(0, 10));
    expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
  }
  const startxref = Number(text.slice(text.lastIndexOf('startxref\n') + 10).split('\n')[0]);
  expect(text.slice(startxref, startxref + 4)).toBe('xref');
}

describe('buildManuscriptPdf', () => {
  it('produces a sound single page carrying the title', () => {
    const bytes = buildManuscriptPdf(
      manuscript([{ kind: 'title', text: 'My Story' }, paragraph('Once upon a time.')]),
      LABELS,
    );

    expect(bytes.slice(0, 5)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
    expectSoundXref(bytes);
    expect(raw(bytes)).toContain('/Count 1');
    expect(raw(bytes)).toContain('/Title <FEFF004D0079002000530074006F00720079>');
    expect(shownText(bytes)).toContain('My Story');
    expect(shownText(bytes)).toContain('Once upon a time.');
  });

  it('opens a new page per chapter, except the first', () => {
    const bytes = buildManuscriptPdf(
      manuscript([
        { kind: 'title', text: 'My Story' },
        { kind: 'chapter', id: 'c-1', number: 1, name: 'First', bookmarkId: 'chapter-c1' },
        paragraph('Alpha.'),
        { kind: 'chapter', id: 'c-2', number: 2, name: 'Second', bookmarkId: 'chapter-c2' },
        paragraph('Beta.'),
      ]),
      LABELS,
    );

    expectSoundXref(bytes);
    expect(raw(bytes)).toContain('/Count 2');
  });

  it('flows long bodies across pages', () => {
    const blocks: CompiledBlock[] = [{ kind: 'title', text: 'My Story' }];
    for (let index = 0; index < 120; index += 1) {
      blocks.push(paragraph(`Paragraph ${index} fills the page with patient words.`));
    }

    const text = raw(buildManuscriptPdf(manuscript(blocks), LABELS));

    expect(text).toMatch(/\/Count ([3-9]\d*)/);
  });

  it('resolves choice references to the target real page', () => {
    const text = shownText(
      buildManuscriptPdf(
        manuscript([
          { kind: 'title', text: 'My Story' },
          { kind: 'chapter', id: 'c-1', number: 1, name: 'First', bookmarkId: 'chapter-c1' },
          {
            kind: 'scene-heading',
            id: 's-1',
            number: 1,
            name: 'Opening',
            bookmarkId: 'scene-s-1',
          },
          {
            kind: 'choice',
            id: 'ch-1',
            text: 'Go on',
            targetSceneId: 's-2',
            targetBookmarkId: 'scene-s-2',
            targetSceneName: 'Far Away',
          },
          { kind: 'chapter', id: 'c-2', number: 2, name: 'Second', bookmarkId: 'chapter-c2' },
          {
            kind: 'scene-heading',
            id: 's-2',
            number: 2,
            name: 'Far Away',
            bookmarkId: 'scene-s-2',
          },
          paragraph('Arrived.'),
        ]),
        LABELS,
      ),
    );

    expect(text).toContain('Go to page 2');
  });

  it('falls back to the scene name when the anchor left the export', () => {
    const text = shownText(
      buildManuscriptPdf(
        manuscript([
          { kind: 'title', text: 'My Story' },
          {
            kind: 'choice',
            id: 'ch-1',
            text: 'Go on',
            targetSceneId: 's-2',
            targetBookmarkId: 'scene-s-2',
            targetSceneName: 'Far Away',
          },
        ]),
        LABELS,
      ),
    );

    expect(text).toContain('Far Away');
    expect(text).not.toContain('Go to page');
  });

  it('declares WinAnsiEncoding on every font so Latin punctuation renders', () => {
    const text = raw(buildManuscriptPdf(manuscript([paragraph('Hi.')]), LABELS));

    expect(text.match(/\/Encoding \/WinAnsiEncoding/g)).toHaveLength(4);
  });

  it('encodes Portuguese punctuation as WinAnsi bytes', () => {
    const text = shownText(buildManuscriptPdf(manuscript([paragraph('“Olá” — «mundo»…')]), LABELS));

    const byte = (code: number) => String.fromCharCode(code);
    expect(text).toContain(byte(0x93));
    expect(text).toContain(byte(0xe1));
    expect(text).toContain(byte(0x97));
    expect(text).toContain(byte(0xab));
    expect(text).toContain(byte(0x85));
  });

  it('drops zero-width characters and splits on unicode spaces', () => {
    const zeroWidthSpace = String.fromCharCode(0x200b);
    const zeroWidthJoiner = String.fromCharCode(0x200d);
    const emSpace = String.fromCharCode(0x2003);
    const text = shownText(
      buildManuscriptPdf(
        manuscript([paragraph(`a${zeroWidthSpace}${zeroWidthJoiner}b${emSpace}c`)]),
        LABELS,
      ),
    );

    expect(text).toContain('ab');
    expect(text).toContain('c');
    expect(text).not.toContain('?');
  });

  it('stores the title as UTF-16BE so metadata keeps every character', () => {
    const bytes = buildManuscriptPdf({ title: 'João “Olá”', blocks: [paragraph('Hi.')] }, LABELS);

    expectSoundXref(bytes);
    expect(raw(bytes)).toContain('00E3006F0020201C004F006C00E1201D');
  });

  it('trims phantom lines from empty headings', () => {
    const text = pageContent(
      buildManuscriptPdf(
        { title: '', blocks: [{ kind: 'title', text: '' }, paragraph('First line.')] },
        LABELS,
      ),
    );

    // The first drawn line sits at the very top: no 29pt hole from the empty title.
    expect(text.match(/1 0 0 1 (\S+) (\S+) Tm/)?.[2]).toBe('774.19');
  });

  it('trims paragraphs that degrade to nothing', () => {
    const text = pageContent(
      buildManuscriptPdf(
        manuscript([paragraph(String.fromCharCode(0x200b)), paragraph('Visible.')]),
        LABELS,
      ),
    );

    expect(text.match(/1 0 0 1 (\S+) (\S+) Tm/)?.[2]).toBe('774.19');
  });

  it('sets the manuscript in Times, like the HTML export', () => {
    const text = raw(buildManuscriptPdf(manuscript([paragraph('Hi.')]), LABELS));

    expect(text).toContain('/BaseFont /Times-Roman');
    expect(text).not.toContain('Courier');
  });

  it('lays out proportionally: narrow words start further right when centered', () => {
    const xOf = (title: string): number => {
      const text = pageContent(
        buildManuscriptPdf(manuscript([{ kind: 'title', text: title }]), LABELS),
      );
      return Number(text.match(/1 0 0 1 (\S+) \S+ Tm/)?.[1]);
    };

    expect(xOf('iii')).toBeGreaterThan(xOf('MMM'));
  });

  it('carries honest Times widths', () => {
    expect(TIMES_WIDTHS['times'][32]).toBe(250);
    expect(TIMES_WIDTHS['times'][65]).toBe(722);
    expect(TIMES_WIDTHS['times'][97]).toBe(444);
    expect(TIMES_WIDTHS['times'][63]).toBe(444);
    expect(TIMES_WIDTHS['times'][0x97]).toBe(1000);
    expect(TIMES_WIDTHS['times-bold'][65]).toBe(722);
    expect(TIMES_WIDTHS['times-italic'][65]).toBe(611);
    expect(TIMES_WIDTHS['times-bolditalic'][65]).toBe(667);
  });

  it('degrades control characters instead of emitting raw bytes', () => {
    const text = shownText(buildManuscriptPdf(manuscript([paragraph('a\x01\x7Fb')]), LABELS));

    expect(text).toContain('a??b');
  });

  it('renders a clickable index when enabled', () => {
    const manuscript: CompiledManuscript = {
      title: 'My Story',
      blocks: [
        { kind: 'title', text: 'My Story' },
        { kind: 'chapter', id: 'ch-1', number: 1, name: 'Arrival', bookmarkId: 'chapter-ch1' },
        { kind: 'scene-heading', id: 's-1', number: 1, name: 'Opening', bookmarkId: 'scene-s1' },
        paragraph('First.'),
        { kind: 'chapter', id: 'ch-2', number: 2, name: 'Later', bookmarkId: 'chapter-ch2' },
        paragraph('Second.'),
      ],
    };
    const bytes = buildManuscriptPdf(manuscript, LABELS, { includeToc: true });

    expectSoundXref(bytes);
    const text = shownText(bytes);
    expect(text).toContain('Contents');
    expect(text).toContain('1. Arrival');
    expect(text).toContain('1. Opening');
    expect(text).toContain('2. Later');
    expect(text).toMatch(/Arrival \.+ 2/);
    expect(text).toMatch(/Opening \.+ 2/);
    expect(text).toMatch(/Later \.+ 3/);
    expect(raw(bytes).match(/\/Subtype \/Link/g)).toHaveLength(3);
    expect(raw(bytes).match(/\/Dest \[\d+ 0 R \/XYZ null [\d.]+ null\]/g)).toHaveLength(3);
    expect(raw(bytes)).toContain('/Rect [56.7 ');
  });

  it('keeps the title and index on their own page', () => {
    const manuscript: CompiledManuscript = {
      title: 'My Story',
      blocks: [
        { kind: 'title', text: 'My Story' },
        { kind: 'chapter', id: 'ch-1', number: 1, name: 'Arrival', bookmarkId: 'chapter-ch1' },
        paragraph('First.'),
        { kind: 'chapter', id: 'ch-2', number: 2, name: 'Later', bookmarkId: 'chapter-ch2' },
        paragraph('Second.'),
      ],
    };

    expect(raw(buildManuscriptPdf(manuscript, LABELS))).toContain('/Count 2');
    expect(raw(buildManuscriptPdf(manuscript, LABELS, { includeToc: true }))).toContain('/Count 3');
  });

  it('breaks before scene-first bodies too', () => {
    const manuscript: CompiledManuscript = {
      title: 'My Story',
      blocks: [
        { kind: 'title', text: 'My Story' },
        { kind: 'subtitle', text: 'Main' },
        { kind: 'scene-heading', id: 's-1', number: 1, name: 'Opening', bookmarkId: 'scene-s1' },
        paragraph('First.'),
      ],
    };

    expect(raw(buildManuscriptPdf(manuscript, LABELS, { includeToc: true }))).toContain('/Count 2');
  });

  it('rules underlines and strikethroughs, grouped over contiguous words', () => {
    const marked: CompiledManuscript = {
      title: 'My Story',
      blocks: [
        { kind: 'title', text: 'My Story' },
        {
          kind: 'paragraph',
          spans: [
            { text: 'plain ', bold: false, italic: false, underline: false, strikethrough: false },
            {
              text: 'two words',
              bold: false,
              italic: false,
              underline: true,
              strikethrough: false,
            },
            { text: ' mid ', bold: false, italic: false, underline: false, strikethrough: false },
            { text: 'gone', bold: false, italic: false, underline: false, strikethrough: true },
          ],
        },
      ],
    };

    // Three marked words, two rules: the contiguous underline shares one.
    expect(pageContent(buildManuscriptPdf(marked, LABELS)).match(/re f/g)).toHaveLength(2);
    expect(pageContent(buildManuscriptPdf(manuscript([paragraph('plain')]), LABELS))).not.toContain(
      're f',
    );
  });

  it('omits the index unless enabled', () => {
    const bytes = buildManuscriptPdf(
      manuscript([
        { kind: 'title', text: 'My Story' },
        { kind: 'chapter', id: 'ch-1', number: 1, name: 'Arrival', bookmarkId: 'chapter-ch1' },
        paragraph('First.'),
      ]),
      LABELS,
    );

    expect(shownText(bytes)).not.toContain('Contents');
    expect(raw(bytes)).not.toContain('/Link');
  });

  it('skips the index when there is nothing to list', () => {
    const bytes = buildManuscriptPdf(
      { title: 'Empty', blocks: [{ kind: 'title', text: 'Empty' }] },
      LABELS,
      { includeToc: true },
    );

    expectSoundXref(bytes);
    expect(shownText(bytes)).not.toContain('Contents');
    expect(raw(bytes)).not.toContain('/Link');
  });

  it('draws choice requirements and effects below the choice', () => {
    const bytes = buildManuscriptPdf(
      manuscript([
        { kind: 'title', text: 'My Story' },
        {
          kind: 'choice',
          id: 'ch-1',
          text: 'Go on',
          targetSceneId: 's-2',
          targetBookmarkId: null,
          targetSceneName: null,
          requirements: ['Requires all of:', 'Requires the Brass Key'],
          effects: ['Effects', 'Gain the Rusty Key'],
        },
      ]),
      LABELS,
    );

    expectSoundXref(bytes);
    const text = shownText(bytes);
    expect(text).toContain('Go on');
    expect(text).toContain('Requires all of:');
    expect(text).toContain('Requires the Brass Key');
    expect(text).toContain('Effects');
    expect(text).toContain('Gain the Rusty Key');
  });

  it('degrades unencodable characters instead of breaking the file', () => {
    const bytes = buildManuscriptPdf(manuscript([paragraph('Dragon 🐉 rises — “yes”.')]), LABELS);

    expectSoundXref(bytes);
    // WinAnsi bytes, read back as Latin-1: 0x97 em dash, 0x93/0x94 quotes.
    const text = shownText(bytes);
    const emDash = String.fromCharCode(0x97);
    const openQuote = String.fromCharCode(0x93);
    const closeQuote = String.fromCharCode(0x94);
    expect(text).toContain('Dragon ? rises');
    expect(text).toContain(emDash);
    expect(text).toContain(`${openQuote}yes${closeQuote}.`);
  });

  describe('content stream size', () => {
    it('sets a line of one face as a single string', () => {
      const text = pageContent(
        buildManuscriptPdf(manuscript([paragraph('one two three')]), LABELS),
      );
      expect(text).toContain('(one two three) Tj');
    });

    it('starts a new string only when the face changes, the space riding with the next word', () => {
      const bold = { bold: true, italic: false, underline: false, strikethrough: false };
      const plain = { bold: false, italic: false, underline: false, strikethrough: false };
      const text = pageContent(
        buildManuscriptPdf(
          manuscript([
            {
              kind: 'paragraph',
              spans: [
                { text: 'a ', ...plain },
                { text: 'b', ...bold },
                { text: ' c', ...plain },
              ],
            },
          ]),
          LABELS,
        ),
      );
      expect(text).toMatch(/\(a\) Tj \/F2 [\d.]+ Tf \( b\) Tj \/F1 [\d.]+ Tf \( c\) Tj ET/);
    });

    it('stays within a small multiple of the text it carries', () => {
      const blocks: CompiledBlock[] = [{ kind: 'title', text: 'My Story' }];
      let characters = 0;
      for (let index = 0; index < 400; index += 1) {
        const line = `Paragraph ${index} walks slowly through the empty square while the rain keeps falling.`;
        characters += line.length;
        blocks.push(paragraph(line));
      }
      expect(buildManuscriptPdf(manuscript(blocks), LABELS).length).toBeLessThan(characters * 3);
    });
  });

  describe('deflated content streams', () => {
    it('declares FlateDecode on every page stream', () => {
      const bytes = buildManuscriptPdf(
        manuscript([
          { kind: 'chapter', id: 'c-1', number: 1, name: 'First', bookmarkId: 'chapter-c1' },
          paragraph('First.'),
          { kind: 'chapter', id: 'c-2', number: 2, name: 'Second', bookmarkId: 'chapter-c2' },
          paragraph('Second.'),
        ]),
        LABELS,
      );
      const text = raw(bytes);

      expect(text).toContain('/Filter /FlateDecode');
      // One declaration per page: title plus first chapter share one, the
      // second chapter opens another.
      expect(text.match(/\/Filter \/FlateDecode/g)).toHaveLength(2);
    });

    it('round-trips every drawn word through inflate', () => {
      const bytes = buildManuscriptPdf(
        manuscript([paragraph('Once upon a time, “Olá” — the end.')]),
        LABELS,
      );

      expectSoundXref(bytes);
      expect(shownText(bytes)).toContain('Once upon a time,');
      expect(shownText(bytes)).toContain('the end.');
    });

    it('packs a book of prose into fewer bytes than its text', () => {
      const blocks: CompiledBlock[] = [{ kind: 'title', text: 'My Story' }];
      let characters = 0;
      for (let index = 0; index < 400; index += 1) {
        const line = `Paragraph ${index} walks slowly through the empty square while the rain keeps falling.`;
        characters += line.length;
        blocks.push(paragraph(line));
      }
      const bytes = buildManuscriptPdf(manuscript(blocks), LABELS);

      expectSoundXref(bytes);
      expect(bytes.length).toBeLessThan(characters);
    });
  });

  describe('lists', () => {
    const spansOf = (text: string) => [
      { text, bold: false, italic: false, underline: false, strikethrough: false },
    ];

    it('draws bullets with a bullet marker and ordered items numbered from 1', () => {
      const text = shownText(
        buildManuscriptPdf(
          manuscript([
            { kind: 'bullet', spans: spansOf('First item') },
            { kind: 'bullet', spans: spansOf('Second item') },
            { kind: 'ordered', index: 7, spans: spansOf('First step') },
            { kind: 'ordered', index: 9, spans: spansOf('Second step') },
          ]),
          LABELS,
        ),
      );

      expectSoundXref(
        buildManuscriptPdf(manuscript([{ kind: 'bullet', spans: spansOf('First item') }]), LABELS),
      );
      // The bullet rides WinAnsi (0x95), read back as Latin-1 like the punctuation tests.
      expect(text).toContain(String.fromCharCode(0x95));
      expect(text).toContain('First item');
      expect(text).toContain('Second item');
      expect(text).toContain('1.');
      expect(text).toContain('First step');
      expect(text).toContain('2.');
      expect(text).toContain('Second step');
    });
  });
});

describe('buildManuscriptPdfAsync', () => {
  const ROBOTO = new Uint8Array(
    readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '..',
        '..',
        'fixtures',
        'fonts',
        'Roboto-Regular.ttf',
      ),
    ),
  );
  const matrices = () => ({ regular: ROBOTO, italic: ROBOTO });

  async function embedded(blocks: CompiledBlock[]): Promise<Uint8Array> {
    return buildManuscriptPdfAsync(manuscript(blocks), LABELS, {}, matrices());
  }

  /** Page content streams only (font subset streams share the FlateDecode header). */
  function embeddedPageContent(bytes: Uint8Array): string {
    const bin = raw(bytes);
    const contentsIds = new Set(
      [...bin.matchAll(/\/Contents (\d+) 0 R/g)].map((match) => match[1]),
    );
    const out: string[] = [];
    const header = /(\d+) 0 obj\n<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
    let match: RegExpExecArray | null;
    while ((match = header.exec(bin)) !== null) {
      if (!contentsIds.has(match[1])) continue;
      const start = match.index + match[0].length;
      const slice = bin.slice(start, start + Number(match[2]));
      out.push(Buffer.from(inflate(Buffer.from(slice, 'latin1'))).toString('latin1'));
    }
    return out.join('\n');
  }

  /** ToUnicode maps in face order (F1..F4), then hex operands decoded per current face. */
  function shownEmbeddedText(bytes: Uint8Array): string {
    const bin = raw(bytes);
    const faceMaps: Map<number, string>[] = [
      ...bin.matchAll(/beginbfrange\n([\s\S]*?)endbfrange/g),
    ].map((block) => {
      const map = new Map<number, string>();
      for (const line of block[1].trim().split('\n')) {
        const range = line.match(/<([0-9A-F]+)> <([0-9A-F]+)> <([0-9A-F]+)>/);
        if (range) {
          const [, first, last, uni] = range.map((part) => Number.parseInt(part, 16));
          for (let cid = first; cid <= last; cid += 1) {
            map.set(cid, String.fromCodePoint(uni + (cid - first)));
          }
          continue;
        }
        const multi = line.match(/<([0-9A-F]+)> <[0-9A-F]+> \[([0-9A-F<> ]+)\]/);
        if (multi) {
          const cid = Number.parseInt(multi[1], 16);
          const chars = [...multi[2].matchAll(/<([0-9A-F]+)>/g)].map((part) =>
            String.fromCodePoint(Number.parseInt(part[1], 16)),
          );
          map.set(cid, chars.join(''));
        }
      }
      return map;
    });
    const shown: string[] = [];
    let face = 0;
    const tokens = embeddedPageContent(bytes).match(/\/F([1-8]) [\d.]+ Tf|<([0-9A-F]+)> Tj/g) ?? [];
    for (const token of tokens) {
      const select = token.match(/^\/F([1-8])/);
      if (select) {
        face = Number(select[1]) - 1;
        continue;
      }
      const hex = token.match(/^<([0-9A-F]+)> Tj$/)?.[1] ?? '';
      let word = '';
      for (let at = 0; at < hex.length; at += 4) {
        const cid = Number.parseInt(hex.slice(at, at + 4), 16);
        word += faceMaps[face]?.get(cid) ?? '?';
      }
      shown.push(word);
    }
    return shown.join(' ');
  }

  it('embeds CID subsets instead of the base-14 Times', async () => {
    const bytes = await embedded([paragraph('Once upon a time.')]);

    expect(bytes.slice(0, 5)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
    expectSoundXref(bytes);
    const text = raw(bytes);
    expect(text).toContain('/Subtype /CIDFontType2');
    expect(text).toContain('/Encoding /Identity-H');
    expect(text).toContain('/FontFile2');
    expect(text).toContain('/ToUnicode');
    expect(text).not.toContain('/Times-Roman');
    // One page stream plus one subset stream per face.
    expect(text.match(/\/Filter \/FlateDecode/g)).toHaveLength(1 + 4);
  });

  it('round-trips drawn words through the ToUnicode maps', async () => {
    const bytes = await embedded([
      { kind: 'title', text: 'My Story' },
      paragraph('Once upon a time, “Olá” — the end.'),
    ]);

    expectSoundXref(bytes);
    const shown = shownEmbeddedText(bytes);
    expect(shown).toContain('My Story');
    expect(shown).toContain('Once upon a time,');
    expect(shown).toContain('“Olá” — the end.');
  });

  it('degrades glyphs the matrices lack to a visible ?, like the WinAnsi path', async () => {
    // The Roboto fixture carries no Greek: documents the pack boundary.
    const bytes = await embedded([paragraph('Alpha Ελληνικά omega')]);

    expect(shownEmbeddedText(bytes)).toContain('Alpha ???????? omega');
  });

  it('emits CJK faces as /F5../F8 when matrices carry them', async () => {
    const bytes = await buildManuscriptPdfAsync(
      manuscript([paragraph('Hi there.')]),
      LABELS,
      {},
      {
        regular: ROBOTO,
        italic: ROBOTO,
        cjk: ROBOTO,
      },
    );

    expectSoundXref(bytes);
    const text = raw(bytes);
    for (const resource of ['/F5 ', '/F6 ', '/F7 ', '/F8 ']) {
      expect(text).toContain(resource);
    }
    // One page stream plus one subset stream per face.
    expect(text.match(/\/Filter \/FlateDecode/g)).toHaveLength(1 + 8);
    expect(shownEmbeddedText(bytes)).toContain('Hi there.');
  });
});

describe('memoizeMeasure', () => {
  it('measures each distinct text/font/size once and answers identically afterwards', () => {
    let calls = 0;
    const measure = memoizeMeasure((text, font, size) => {
      calls += 1;
      return text.length * size * (font === 'times-bold' ? 2 : 1);
    });

    expect(measure('word', 'times', 11)).toBe(44);
    expect(measure('word', 'times', 11)).toBe(44);
    expect(measure('word', 'times-bold', 11)).toBe(88);
    expect(measure('word', 'times', 12)).toBe(48);
    expect(measure('other', 'times', 11)).toBe(55);
    expect(calls).toBe(4);
  });
});
