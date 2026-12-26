import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Encodings, Font, FontNames } from '@pdf-lib/standard-fonts';
import { repoRoot } from './lib/packages';

/**
 * Regenerates `packages/shared/manuscript/compile/export/timesWidths.ts` from the Adobe AFM
 * data shipping in `@pdf-lib/standard-fonts`: each WinAnsi byte maps to a glyph name through the
 * WinAnsi encoding, and the width is that glyph's `WX`; bytes the encoding does not cover carry
 * the `?` width, exactly as the generated table documents.
 *
 *   bun scripts/generate-times-widths.ts           rewrite the table
 *   bun scripts/generate-times-widths.ts --check   exit non-zero when the table is stale
 *
 * The package is a dev dependency of the root only: the shared package keeps no dependency,
 * just this data.
 */

const TARGET = join(repoRoot, 'packages/shared/manuscript/compile/export/timesWidths.ts');

const FONTS: { key: string; fontName: FontNames; constName: string }[] = [
  { key: 'times', fontName: FontNames.TimesRoman, constName: 'TIMES_ROMAN_WIDTHS' },
  { key: 'times-bold', fontName: FontNames.TimesRomanBold, constName: 'TIMES_BOLD_WIDTHS' },
  { key: 'times-italic', fontName: FontNames.TimesRomanItalic, constName: 'TIMES_ITALIC_WIDTHS' },
  {
    key: 'times-bolditalic',
    fontName: FontNames.TimesRomanBoldItalic,
    constName: 'TIMES_BOLD_ITALIC_WIDTHS',
  },
];

/** WinAnsi byte -> glyph name, inverted from the encoding's unicode mapping (first name wins). */
function glyphNameByByte(): Map<number, string> {
  const byCode = new Map<number, string>();
  for (const codePoint of Encodings.WinAnsi.supportedCodePoints) {
    const { code, name } = Encodings.WinAnsi.encodeUnicodeCodePoint(codePoint);
    if (!byCode.has(code)) byCode.set(code, name);
  }
  return byCode;
}

function widthsFor(fontName: FontNames, nameByByte: Map<number, string>): number[] {
  const font = Font.load(fontName);
  const widthByName = new Map(font.CharMetrics.map((metric) => [metric.N, metric.WX]));
  const fallback = widthByName.get('question') ?? 0;
  const widths: number[] = [];
  for (let byte = 0; byte < 256; byte += 1) {
    const name = nameByByte.get(byte);
    widths.push((name !== undefined ? widthByName.get(name) : undefined) ?? fallback);
  }
  return widths;
}

function formatArray(constName: string, widths: readonly number[]): string {
  const lines: string[] = [`const ${constName}: readonly number[] = [`];
  for (let row = 0; row < widths.length; row += 8) {
    const slice = widths.slice(row, row + 8);
    const range = `0x${row.toString(16).padStart(2, '0')}-0x${(row + slice.length - 1)
      .toString(16)
      .padStart(2, '0')}`;
    lines.push(`  ${slice.join(', ')}, // ${range}`);
  }
  lines.push('];');
  return lines.join('\n');
}

function render(): string {
  const nameByByte = glyphNameByByte();
  const arrays = FONTS.map((font) =>
    formatArray(font.constName, widthsFor(font.fontName, nameByByte)),
  );
  return `/**
 * Times standard-14 glyph widths in 1/1000 em, indexed by WinAnsi byte.
 *
 * Generated from \`@pdf-lib/standard-fonts\` 1.0.0 (Adobe AFM data) by
 * \`scripts/generate-times-widths.ts\` - regenerate with \`bun scripts/generate-times-widths.ts\`,
 * and \`--check\` fails when this table is stale. Unmapped bytes (controls, undefined
 * 0x81/0x8D/0x8F/0x90/0x9D) carry the \`?\` width: layout never feeds them anything else
 * (see \`winAnsiByte\`).
 */
${arrays.join('\n')}

export type TimesFontKey = 'times' | 'times-bold' | 'times-italic' | 'times-bolditalic';

export const TIMES_WIDTHS: Record<TimesFontKey, readonly number[]> = {
  'times': TIMES_ROMAN_WIDTHS,
  'times-bold': TIMES_BOLD_WIDTHS,
  'times-italic': TIMES_ITALIC_WIDTHS,
  'times-bolditalic': TIMES_BOLD_ITALIC_WIDTHS,
};
`;
}

const generated = render();
if (process.argv.includes('--check')) {
  const committed = readFileSync(TARGET, 'utf8');
  if (committed !== generated) {
    console.error(`${TARGET} is stale. Regenerate with: bun scripts/generate-times-widths.ts`);
    process.exit(1);
  }
  console.log('timesWidths.ts is up to date.');
} else {
  writeFileSync(TARGET, generated, 'utf8');
  console.log(`Wrote ${TARGET}`);
}
