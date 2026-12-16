import type { ManuscriptMark, ManuscriptSpan, TextRange } from '@keres/shared';
import {
  findAllCaseInsensitiveMatches,
  findFirstExcerptMatch,
  parseMarkdownToDocument,
  sliceMatchAcrossSpans,
} from '@keres/shared';
import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import {
  AccessibilityInfo,
  type HostInstance,
  StyleSheet,
  Text,
  type TextStyle,
  View,
} from 'react-native';
import MarkedText from '@/src/components/common/display/MarkedText/MarkedText';
import { useTheme } from '@/src/theme';
import { manuscriptTextMetrics } from '@/src/components/features/manuscript/manuscriptTextMetrics';

const SHAKY_FRAMES = [
  { x: 0, y: 0, r: '0deg' },
  { x: 0.6, y: -0.6, r: '0.4deg' },
  { x: -0.6, y: 0.6, r: '-0.4deg' },
  { x: 0.6, y: 0.6, r: '0.3deg' },
];

function decorationLine(marks: ManuscriptMark[]): TextStyle['textDecorationLine'] {
  // Wavy has no native underline style; the plain underline carries it until an animated wave lands.
  const underline = marks.includes('underline') || marks.includes('wavy');
  const strike = marks.includes('strikethrough');
  if (underline && strike) return 'underline line-through';
  if (underline) return 'underline';
  if (strike) return 'line-through';
  return 'none';
}

function InlineText({
  span,
  ranges,
  commentRanges,
  onCommentPress,
  activeRangeIndex,
  activeTextRef,
}: {
  span: ManuscriptSpan;
  ranges: TextRange[];
  commentRanges: TextRange[];
  onCommentPress?: () => void;
  activeRangeIndex: number | null;
  activeTextRef?: React.Ref<HostInstance>;
}) {
  const animateShaky =
    span.marks.includes('shaky') && ranges.length === 0 && commentRanges.length === 0;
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
  const shakyTransform =
    animateShaky && !reduceMotion
      ? [{ translateX: offset.x }, { translateY: offset.y }, { rotate: offset.r }]
      : undefined;
  return (
    <MarkedText
      text={span.text}
      ranges={ranges}
      commentRanges={commentRanges}
      onCommentPress={onCommentPress}
      activeRanges={
        activeRangeIndex !== null && ranges[activeRangeIndex]
          ? [ranges[activeRangeIndex]]
          : undefined
      }
      activeRef={activeRangeIndex !== null ? activeTextRef : undefined}
      style={{
        fontWeight: span.marks.includes('bold') ? '700' : '400',
        fontStyle: span.marks.includes('italic') ? 'italic' : 'normal',
        textDecorationLine: decorationLine(span.marks),
        fontSize: manuscriptTextMetrics.fontSize,
        transform: shakyTransform,
      }}
    />
  );
}

/**
 * Read-mode renderer over the shared document model -- the same model the
 * editor writes, so combined marks (`***both***`) render exactly as typed and
 * write mode and read mode can never diverge. The export pipeline owns its
 * own reader AST in `@keres/shared`.
 */
export function MarkdownPreview({
  text,
  testID,
  selectable = true,
  highlightQuery,
  activeMatchIndex,
  activeTextRef,
  commentExcerpts,
  onCommentPress,
}: {
  text: string;
  testID?: string;
  selectable?: boolean;
  /** Manuscript search query: every case-insensitive hit reads as a highlighter mark. */
  highlightQuery?: string | null;
  /** Comment excerpts: each anchor reads as a tappable highlighter mark. */
  commentExcerpts?: string[];
  /** Fired when a comment-marked span is tapped (opens that field's thread). */
  onCommentPress?: () => void;
  /**
   * Body-global 0-based hit drawn as the current one (manuscript search's ordinal hit
   * within this body). Nullish draws every hit equally. Counted in mark order, which is
   * what the reader sees; a query spanning a mark boundary counts in the counter but
   * marks in no span, the same drift the plain marks already have.
   */
  activeMatchIndex?: number | null;
  /** Attached to the current hit's host, so the manuscript can scroll it into view. */
  activeTextRef?: React.Ref<HostInstance>;
}) {
  const { colors } = useTheme();
  const doc = useMemo(() => parseMarkdownToDocument(text), [text]);
  // Trailing Enters are storage, not reading: a body ending in blank lines
  // would otherwise air the section end (and, between scenes, pile a blank
  // join onto the divider). Leading and interior blanks stay byte-honest.
  const blocks = useMemo(() => {
    const visible = [...doc.blocks];
    while (visible.length > 0 && visible[visible.length - 1].spans.length === 0) {
      visible.pop();
    }
    return visible;
  }, [doc]);
  const spanRanges = useMemo(
    () =>
      blocks.map((block) =>
        block.spans.map((span) =>
          highlightQuery ? findAllCaseInsensitiveMatches(span.text, highlightQuery) : [],
        ),
      ),
    [blocks, highlightQuery],
  );
  // Each excerpt marks its anchor only: the first hit in the first block whose
  // rendered text holds it, sliced back onto the spans it crosses - a block
  // renders its spans concatenated, so passages spanning a style boundary
  // (`**bold** word`) anchor whole instead of matching no span. Blocks partition
  // the body in order, so that is the body's first match - the same passage the
  // modal's snapshot points at.
  const spanCommentRanges = useMemo(() => {
    const anchored = new Set<number>();
    return blocks.map((block) => {
      const spanTexts = block.spans.map((span) => span.text);
      const full = spanTexts.join('');
      const perSpan: TextRange[][] = block.spans.map(() => []);
      (commentExcerpts ?? []).forEach((excerpt, excerptIndex) => {
        if (anchored.has(excerptIndex)) return;
        const hit = findFirstExcerptMatch(full, excerpt);
        if (hit) {
          anchored.add(excerptIndex);
          sliceMatchAcrossSpans(spanTexts, hit).forEach((local, spanIndex) => {
            perSpan[spanIndex] = local;
          });
        }
      });
      return perSpan;
    });
  }, [blocks, commentExcerpts]);
  // Which span holds the current hit: spans partition the body in order, so the hits
  // count up across them exactly as the reader meets them.
  const activeRef = useMemo(() => {
    if (activeMatchIndex === null || activeMatchIndex === undefined || activeMatchIndex < 0) {
      return null;
    }
    let seen = 0;
    for (let blockIndex = 0; blockIndex < spanRanges.length; blockIndex += 1) {
      const blockRanges = spanRanges[blockIndex];
      for (let spanIndex = 0; spanIndex < blockRanges.length; spanIndex += 1) {
        const ranges = blockRanges[spanIndex];
        if (activeMatchIndex < seen + ranges.length) {
          return { blockIndex, spanIndex, rangeIndex: activeMatchIndex - seen };
        }
        seen += ranges.length;
      }
    }
    return null;
  }, [spanRanges, activeMatchIndex]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        block: { marginBottom: manuscriptTextMetrics.paragraphSpacing },
        paragraph: {
          color: colors.text,
          fontSize: manuscriptTextMetrics.fontSize,
          lineHeight: manuscriptTextMetrics.lineHeight,
        },
        // Blank lines read as full beats with no text node to pollute copies:
        // exactly one line-height, no margins, so each stored blank line
        // costs one line -- the same beat as the editor's empty line.
        blankBlock: {
          height: manuscriptTextMetrics.lineHeight,
        },
        listRow: {
          flexDirection: 'row',
          marginBottom: manuscriptTextMetrics.paragraphSpacing,
          paddingLeft: 16,
        },
        listMarker: {
          color: colors.text,
          fontSize: manuscriptTextMetrics.fontSize,
          lineHeight: manuscriptTextMetrics.lineHeight,
          minWidth: 22,
        },
        listBody: { flex: 1 },
      }),
    [colors],
  );
  // Display numbers of one ordered run; any other block restarts the run at 1.
  let orderedNumber = 0;
  return (
    <View testID={testID}>
      {blocks.map((block, index) => {
        const isListItem = block.kind === 'bullet' || block.kind === 'ordered';
        if (block.kind === 'ordered') orderedNumber += 1;
        else if (!isListItem) orderedNumber = 0;
        if (block.spans.length === 0 && !isListItem) {
          return <View key={`block-${index}`} style={styles.blankBlock} />;
        }
        const inline = (
          <Text selectable={selectable} style={styles.paragraph}>
            {block.spans.map((span, spanIndex) => (
              <InlineText
                key={spanIndex}
                span={span}
                ranges={spanRanges[index][spanIndex]}
                commentRanges={spanCommentRanges[index][spanIndex]}
                onCommentPress={onCommentPress}
                activeRangeIndex={
                  activeRef !== null &&
                  activeRef.blockIndex === index &&
                  activeRef.spanIndex === spanIndex
                    ? activeRef.rangeIndex
                    : null
                }
                activeTextRef={activeTextRef}
              />
            ))}
          </Text>
        );
        if (!isListItem) {
          return (
            <View key={`block-${index}`} style={styles.block}>
              {inline}
            </View>
          );
        }
        return (
          <View key={`block-${index}`} style={styles.listRow}>
            <Text selectable={false} style={styles.listMarker}>
              {block.kind === 'bullet' ? '\u2022' : `${orderedNumber}.`}
            </Text>
            <View style={styles.listBody}>{inline}</View>
          </View>
        );
      })}
    </View>
  );
}
