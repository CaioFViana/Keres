import type { Font } from 'opentype.js';
import { isColorLight, type ThemeColors } from '@keres/shared';

/**
 * The shared 1200x630 social-card layout (see docs/structure/seo.md, decision 3): one frame
 * - server palette background, header with the Keres logo and the server's site name, title
 * block, body slot, optional footer slot - and the per-kind content filling its slots. Text
 * is drawn as glyph outlines (opentype paths), never as SVG `<text>`, so the rasterizer
 * needs no fonts of its own and the card looks identical on every server.
 */
export const OG_CARD_WIDTH = 1200;
export const OG_CARD_HEIGHT = 630;

/** Where the entity's own image lands, in card pixels; the service composites it after rasterizing. */
export interface VisualSlot {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OgCardAssets {
  regular: Font;
  medium: Font;
  logoDataUri: string;
}

export type OgCardSpec =
  | {
      kind: 'story';
      title: string;
      synopsis: string;
      genre: string | null;
      publishedAt: string;
      hasVisual: boolean;
    }
  | {
      kind: 'post';
      title: string;
      excerpt: string;
      authorLabel: string;
      dateLabel: string;
      footer: string | null;
      hasVisual: boolean;
      /** Admin-authored (News kind): the card carries an Official tag instead of the POST label. */
      official: boolean;
    }
  | {
      kind: 'author';
      username: string;
      tag: string;
      avatarColor: string | null;
      /** Inner SVG artwork of the avatar icon (the default icon when none was chosen), or null when no artwork resolved. */
      avatarInner: string | null;
      rows: Array<{ title: string; genre: string | null }>;
      moreCount: number;
    }
  | { kind: 'pack'; title: string; description: string | null }
  | { kind: 'generic'; tagline: string };

export interface OgCardLayout {
  svg: string;
  visualSlot: VisualSlot | null;
}

const MARGIN = 56;
const HEADER_BOTTOM = 124;
const KIND_LABELS: Record<OgCardSpec['kind'], string> = {
  story: 'STORY',
  post: 'POST',
  author: 'AUTHOR',
  pack: 'PACK',
  generic: 'KERES',
};

/** Drops characters the font cannot draw (emoji in a title would otherwise become .notdef boxes). */
function drawableText(font: Font, text: string): string {
  return [...text]
    .filter((char) => char === '\n' || font.charToGlyph(char).unicode !== undefined)
    .join('');
}

function textWidth(font: Font, text: string, size: number): number {
  return font.getAdvanceWidth(drawableText(font, text), size);
}

/** Greedy word wrap by measured width; overflow beyond `maxLines` ends in an ellipsis. */
export function wrapText(
  font: Font,
  text: string,
  maxWidth: number,
  size: number,
  maxLines: number,
): string[] {
  const words = drawableText(font, text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && textWidth(font, candidate, size) > maxWidth) {
      lines.push(current);
      if (lines.length === maxLines) {
        // More words remain beyond the last allowed line: ellipsize that line instead.
        let last = lines[maxLines - 1] ?? '';
        while (last.length > 1 && textWidth(font, `${last}…`, size) > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[maxLines - 1] = `${last.trimEnd()}…`;
        return lines;
      }
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** One run of text as filled glyph outlines, anchored start/middle/end at a baseline. */
function textRun(
  font: Font,
  text: string,
  x: number,
  baseline: number,
  size: number,
  fill: string,
  anchor: 'start' | 'middle' | 'end' = 'start',
): string {
  const clean = drawableText(font, text);
  if (!clean) return '';
  const width = font.getAdvanceWidth(clean, size);
  const startX = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  const path = font.getPath(clean, Math.round(startX), Math.round(baseline), size);
  return `<path d="${path.toPathData(2)}" fill="${fill}"/>`;
}

function wrappedBlock(
  font: Font,
  text: string,
  x: number,
  top: number,
  maxWidth: number,
  size: number,
  lineHeight: number,
  maxLines: number,
  fill: string,
): { markup: string; bottom: number } {
  const lines = wrapText(font, text, maxWidth, size, maxLines);
  const parts: string[] = [];
  let y = top;
  for (const line of lines) {
    parts.push(textRun(font, line, x, y + size, size, fill));
    y += lineHeight;
  }
  return { markup: parts.join(''), bottom: y };
}

function header(
  assets: OgCardAssets,
  colors: ThemeColors,
  siteName: string,
  kind: OgCardSpec['kind'],
  officialBadge: boolean,
): string {
  const logoSize = 56;
  const badgeWidth = Math.ceil(textWidth(assets.medium, 'OFFICIAL', 24)) + 40;
  const badgeX = OG_CARD_WIDTH - MARGIN - badgeWidth;
  const kindMark = officialBadge
    ? `<rect x="${badgeX}" y="52" width="${badgeWidth}" height="38" rx="19" fill="${colors.primary}"/>` +
      textRun(
        assets.medium,
        'OFFICIAL',
        badgeX + badgeWidth / 2,
        80,
        24,
        colors.onPrimary,
        'middle',
      )
    : textRun(
        assets.regular,
        KIND_LABELS[kind],
        OG_CARD_WIDTH - MARGIN,
        82,
        24,
        colors.textSecondary,
        'end',
      );
  return [
    `<image href="${assets.logoDataUri}" x="${MARGIN}" y="40" width="${logoSize}" height="${logoSize}"/>`,
    textRun(assets.medium, siteName, MARGIN + logoSize + 20, 84, 34, colors.text),
    kindMark,
    `<rect x="${MARGIN}" y="${HEADER_BOTTOM}" width="${OG_CARD_WIDTH - 2 * MARGIN}" height="2" fill="${colors.border}"/>`,
  ].join('');
}

function storyBody(
  assets: OgCardAssets,
  colors: ThemeColors,
  spec: Extract<OgCardSpec, { kind: 'story' }>,
  textWidthPx: number,
): string {
  const parts: string[] = [];
  let block = wrappedBlock(
    assets.medium,
    spec.title,
    MARGIN,
    156,
    textWidthPx,
    52,
    62,
    3,
    colors.text,
  );
  parts.push(block.markup);
  let y = block.bottom;
  const meta = [spec.genre, spec.publishedAt].filter(Boolean).join('  ·  ');
  if (meta) {
    y += 18;
    block = wrappedBlock(assets.regular, meta, MARGIN, y, textWidthPx, 28, 36, 1, colors.primary);
    parts.push(block.markup);
    y = block.bottom;
  }
  y += 30;
  block = wrappedBlock(
    assets.regular,
    spec.synopsis,
    MARGIN,
    y,
    textWidthPx,
    30,
    42,
    5,
    colors.textSecondary,
  );
  parts.push(block.markup);
  return parts.join('');
}

function postBody(
  assets: OgCardAssets,
  colors: ThemeColors,
  spec: Extract<OgCardSpec, { kind: 'post' }>,
  textWidthPx: number,
): string {
  const parts: string[] = [];
  let block = wrappedBlock(
    assets.medium,
    spec.title,
    MARGIN,
    156,
    textWidthPx,
    48,
    58,
    2,
    colors.text,
  );
  parts.push(block.markup);
  block = wrappedBlock(
    assets.regular,
    `${spec.authorLabel}  ·  ${spec.dateLabel}`,
    MARGIN,
    block.bottom + 14,
    textWidthPx,
    26,
    34,
    1,
    colors.textSecondary,
  );
  parts.push(block.markup);
  block = wrappedBlock(
    assets.regular,
    spec.excerpt,
    MARGIN,
    block.bottom + 26,
    textWidthPx,
    30,
    42,
    6,
    colors.text,
  );
  parts.push(block.markup);
  return parts.join('');
}

function avatarArt(
  assets: OgCardAssets,
  colors: ThemeColors,
  spec: Extract<OgCardSpec, { kind: 'author' }>,
): string {
  const box = { x: MARGIN, y: 150, width: 230, height: 230 };
  const background = spec.avatarColor ?? colors.primary;
  // The app's avatar rules (OwnerAvatar): the icon sits inset 21% on every side inside the
  // colour tile, tinted by the background's luminance so it never competes with it.
  const onLight = isColorLight(background);
  const tint = onLight ? '#000000' : '#FFFFFF';
  const tintOpacity = onLight ? 0.6 : 0.75;
  const rect = `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="28" fill="${background}"/>`;
  if (spec.avatarInner) {
    const iconSize = box.width * (1 - 2 * 0.21);
    const scale = iconSize / 512;
    const offsetX = box.x + (box.width - iconSize) / 2;
    const offsetY = box.y + (box.height - iconSize) / 2;
    return (
      rect +
      `<g fill="${tint}" fill-opacity="${tintOpacity}" transform="translate(${offsetX} ${offsetY}) scale(${scale})">${spec.avatarInner}</g>`
    );
  }
  // No artwork resolved anywhere: a monogram at full box size, centred - never the icon-sized
  // rendering, which would shrink it to a speck in the corner.
  const char = spec.username.charAt(0).toUpperCase() || '?';
  const fontSize = 150;
  const advance = assets.medium.getAdvanceWidth(char, fontSize);
  const x = box.x + (box.width - advance) / 2;
  const baselineY = box.y + box.height / 2 + fontSize * 0.35;
  const glyph = assets.medium.getPath(char, x, baselineY, fontSize).toPathData(2);
  return rect + `<path d="${glyph}" fill="${tint}" fill-opacity="${tintOpacity}"/>`;
}

function authorBody(
  assets: OgCardAssets,
  colors: ThemeColors,
  spec: Extract<OgCardSpec, { kind: 'author' }>,
): string {
  const textX = MARGIN + 230 + 36;
  const textWidthPx = OG_CARD_WIDTH - MARGIN - textX;
  const parts: string[] = [];
  let block = wrappedBlock(
    assets.medium,
    spec.username,
    textX,
    150,
    textWidthPx,
    56,
    64,
    1,
    colors.text,
  );
  parts.push(block.markup);
  if (spec.tag) {
    block = wrappedBlock(
      assets.regular,
      `@${spec.tag}`,
      textX,
      block.bottom + 6,
      textWidthPx,
      28,
      36,
      1,
      colors.textSecondary,
    );
    parts.push(block.markup);
  }

  const rowsY = 430;
  spec.rows.forEach((row, index) => {
    parts.push(textRun(assets.medium, row.title, MARGIN, rowsY + index * 52 + 34, 32, colors.text));
    if (row.genre) {
      const titleWidth = textWidth(assets.medium, row.title, 32);
      parts.push(
        textRun(
          assets.regular,
          `· ${row.genre}`,
          MARGIN + titleWidth + 14,
          rowsY + index * 52 + 34,
          28,
          colors.textSecondary,
        ),
      );
    }
  });
  if (spec.moreCount > 0) {
    parts.push(
      textRun(
        assets.regular,
        `+ ${spec.moreCount} ${spec.moreCount === 1 ? 'story' : 'stories'}`,
        MARGIN,
        rowsY + spec.rows.length * 52 + 34,
        32,
        colors.textSecondary,
      ),
    );
  }
  return parts.join('');
}

function packBody(
  assets: OgCardAssets,
  colors: ThemeColors,
  spec: Extract<OgCardSpec, { kind: 'pack' }>,
): string {
  const parts: string[] = [];
  let block = wrappedBlock(
    assets.medium,
    spec.title,
    MARGIN,
    170,
    OG_CARD_WIDTH - 2 * MARGIN,
    54,
    64,
    3,
    colors.text,
  );
  parts.push(block.markup);
  if (spec.description) {
    block = wrappedBlock(
      assets.regular,
      spec.description,
      MARGIN,
      block.bottom + 28,
      OG_CARD_WIDTH - 2 * MARGIN,
      31,
      44,
      4,
      colors.textSecondary,
    );
    parts.push(block.markup);
  }
  return parts.join('');
}

function genericBody(
  assets: OgCardAssets,
  colors: ThemeColors,
  spec: Extract<OgCardSpec, { kind: 'generic' }>,
  siteName: string,
): string {
  const center = OG_CARD_WIDTH / 2;
  return (
    `<image href="${assets.logoDataUri}" x="${center - 80}" y="150" width="160" height="160"/>` +
    textRun(assets.medium, siteName, center, 420, 68, colors.text, 'middle') +
    textRun(assets.regular, spec.tagline, center, 482, 32, colors.textSecondary, 'middle')
  );
}

/**
 * The card's SVG and, when the entity carries its own image, the slot it must be
 * composited into (the service crops the real image into it with the rasterizer).
 */
export function buildCardSvg(
  spec: OgCardSpec,
  assets: OgCardAssets,
  colors: ThemeColors,
  siteName: string,
): OgCardLayout {
  const hasVisual =
    (spec.kind === 'story' && spec.hasVisual) || (spec.kind === 'post' && spec.hasVisual);
  const visualSlot: VisualSlot | null = hasVisual
    ? { x: 804, y: 156, width: 340, height: 340 }
    : null;
  const textWidthPx = visualSlot ? visualSlot.x - MARGIN - 36 : OG_CARD_WIDTH - 2 * MARGIN;

  let body = '';
  if (spec.kind === 'story') body = storyBody(assets, colors, spec, textWidthPx);
  else if (spec.kind === 'post') body = postBody(assets, colors, spec, textWidthPx);
  else if (spec.kind === 'author')
    body = avatarArt(assets, colors, spec) + authorBody(assets, colors, spec);
  else if (spec.kind === 'pack') body = packBody(assets, colors, spec);
  else body = genericBody(assets, colors, spec, siteName);

  const footer =
    spec.kind === 'post' && spec.footer
      ? `<rect x="${MARGIN}" y="536" width="${OG_CARD_WIDTH - 2 * MARGIN}" height="2" fill="${colors.border}"/>` +
        textRun(assets.regular, spec.footer, MARGIN, 578, 27, colors.textSecondary)
      : '';

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_CARD_WIDTH}" height="${OG_CARD_HEIGHT}" viewBox="0 0 ${OG_CARD_WIDTH} ${OG_CARD_HEIGHT}">` +
    `<rect width="${OG_CARD_WIDTH}" height="${OG_CARD_HEIGHT}" fill="${colors.background}"/>` +
    `<rect x="28" y="28" width="${OG_CARD_WIDTH - 56}" height="${OG_CARD_HEIGHT - 56}" rx="24" fill="${colors.card}"/>` +
    // The generic card composes logo and name in the body; a header there would repeat both.
    (spec.kind === 'generic'
      ? ''
      : header(assets, colors, siteName, spec.kind, spec.kind === 'post' && spec.official)) +
    body +
    footer +
    '</svg>';
  return { svg, visualSlot };
}
