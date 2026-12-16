import type { StoryDocumentBlock, StoryDocumentSpan } from '@keres/shared';
import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Image, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { manuscriptTextMetrics } from '@/src/components/features/manuscript/manuscriptTextMetrics';
import { type ThemeColors, useTheme } from '@/src/theme';

const SHAKY_FRAMES = [
  { x: 0, y: 0, r: '0deg' },
  { x: 0.6, y: -0.6, r: '0.4deg' },
  { x: -0.6, y: 0.6, r: '-0.4deg' },
  { x: 0.6, y: 0.6, r: '0.3deg' },
];

/** The text a reveal counts over: text blocks joined by one separator each. */
export function sceneRevealText(blocks: readonly StoryDocumentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.kind === 'page') continue;
    parts.push(block.spans.map((span) => span.text).join(''));
  }
  return parts.join('\n');
}

function spanStyle(span: StoryDocumentSpan, colors: ThemeColors): TextStyle {
  const underline = span.underline === true || span.wavy === true;
  const strike = span.strikethrough === true;
  return {
    color: colors.text,
    fontSize: manuscriptTextMetrics.fontSize,
    lineHeight: manuscriptTextMetrics.lineHeight,
    fontWeight: span.bold ? '700' : '400',
    fontStyle: span.italic ? 'italic' : 'normal',
    textDecorationLine:
      underline && strike
        ? 'underline line-through'
        : underline
          ? 'underline'
          : strike
            ? 'line-through'
            : 'none',
  };
}

function DocumentSpan({ span, colors }: { span: StoryDocumentSpan; colors: ThemeColors }) {
  const animateShaky = span.shaky === true;
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive) setReduceMotion(value);
      })
      .catch(() => setReduceMotion(false));
    return () => {
      alive = false;
    };
  }, []);
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!animateShaky || reduceMotion) return;
    const id = setInterval(() => setFrame((value) => (value + 1) % SHAKY_FRAMES.length), 140);
    return () => clearInterval(id);
  }, [animateShaky, reduceMotion]);
  const offset = SHAKY_FRAMES[frame];
  const transform =
    animateShaky && !reduceMotion
      ? [{ translateX: offset.x }, { translateY: offset.y }, { rotate: offset.r }]
      : undefined;
  return <Text style={{ ...spanStyle(span, colors), transform }}>{span.text}</Text>;
}

function sliceSpans(
  spans: readonly StoryDocumentSpan[],
  budget: number | null,
): { spans: StoryDocumentSpan[]; remaining: number | null } {
  if (budget === null) return { spans: [...spans], remaining: null };
  const out: StoryDocumentSpan[] = [];
  let remaining = budget;
  for (const span of spans) {
    if (remaining <= 0) break;
    if (span.text.length <= remaining) {
      out.push(span);
      remaining -= span.text.length;
    } else {
      out.push({ ...span, text: span.text.slice(0, remaining) });
      remaining = 0;
    }
  }
  return { spans: out, remaining };
}

/**
 * One scene of a compiled document, painted natively. `visibleChars` is the
 * reveal budget over `sceneRevealText` (`null` shows everything); page
 * pictures appear once the reveal has reached them.
 */
export function DocumentSceneBlocks({
  blocks,
  mediaUriById,
  visibleChars,
}: {
  blocks: readonly StoryDocumentBlock[];
  mediaUriById: Readonly<Record<string, string>>;
  visibleChars: number | null;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  let remaining = visibleChars;
  let textBlockSeen = 0;
  const elements: React.ReactNode[] = [];

  for (const [blockIndex, block] of blocks.entries()) {
    if (block.kind === 'page') {
      if (remaining !== null && remaining <= 0) break;
      const uri = block.mediaId ? mediaUriById[block.mediaId] : undefined;
      elements.push(
        <View key={block.id} style={styles.page}>
          {uri ? (
            <Image source={{ uri }} style={styles.pageImage} resizeMode="contain" />
          ) : (
            <Text style={styles.placeholder}>{block.placeholder}</Text>
          )}
          <Text style={styles.caption}>{block.label}</Text>
        </View>,
      );
      continue;
    }

    if (textBlockSeen > 0 && remaining !== null) {
      remaining -= 1;
      if (remaining < 0) break;
    }
    textBlockSeen += 1;

    const sliced = sliceSpans(block.spans, remaining);
    remaining = sliced.remaining;
    if (sliced.spans.length === 0 && block.spans.length > 0) break;

    const prefix =
      block.kind === 'bullet' ? '\u2022 ' : block.kind === 'ordered' ? `${block.index}. ` : '';
    elements.push(
      <Text key={`${block.kind}-${blockIndex}`} style={styles.paragraph}>
        {prefix ? <Text style={styles.listMarker}>{prefix}</Text> : null}
        {sliced.spans.map((span, spanIndex) => (
          <DocumentSpan key={spanIndex} span={span} colors={colors} />
        ))}
        {sliced.spans.length === 0 ? '\n' : null}
      </Text>,
    );
    if (remaining !== null && remaining <= 0 && sliced.spans.length > 0) {
      // Budget spent inside this block: later blocks stay hidden until the
      // reveal reaches them (the caller re-renders as it grows).
      if (sliced.spans.some((span) => span.text.length === 0)) break;
      const reachedEnd =
        sliced.spans.reduce((sum, span) => sum + span.text.length, 0) <
        block.spans.reduce((sum, span) => sum + span.text.length, 0);
      if (reachedEnd) break;
    }
  }

  return <View>{elements}</View>;
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    paragraph: {
      color: colors.text,
      fontSize: manuscriptTextMetrics.fontSize,
      lineHeight: manuscriptTextMetrics.lineHeight,
      marginBottom: manuscriptTextMetrics.paragraphSpacing,
      textAlign: 'justify',
    },
    listMarker: { color: colors.text },
    page: { alignItems: 'center', marginBottom: manuscriptTextMetrics.paragraphSpacing },
    pageImage: { width: '100%', height: 280 },
    caption: { color: colors.textSecondary, fontSize: 13, marginTop: 6 },
    placeholder: {
      color: colors.textSecondary,
      fontSize: manuscriptTextMetrics.fontSize,
      paddingVertical: 24,
    },
  });
