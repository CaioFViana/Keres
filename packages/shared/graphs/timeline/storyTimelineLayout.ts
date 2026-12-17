import { SCENE_POSITION_FRACTION } from '../../metadata/ScenePosition';
import {
  calendarSecondsPerDay,
  calendarUnitDays,
  FALLBACK_SECONDS_PER_DAY,
} from '../../utils/storyCalendar';
import {
  buildRulerTicks,
  compactLength,
  insertInlineEventRows,
  measureContained,
  segment,
  shiftRow,
  timingSeconds,
} from './storyTimelineGeometry';
import {
  MIN_DURATION_WIDTH,
  MIN_GAP_WIDTH,
  PROPORTIONAL_MAX_WIDTH,
  PROPORTIONAL_PIXELS_PER_HOUR,
  TIMELINE_EVENT_LANE_HEIGHT,
  TIMELINE_HEADER_HEIGHT,
  TIMELINE_LABEL_WIDTH,
  TIMELINE_PADDING,
  TIMELINE_ROW_HEIGHT,
} from './storyTimelineConstants';
import type {
  StoryTimelineChapterSpan,
  StoryTimelineEventSpan,
  StoryTimelineLayout,
  StoryTimelineLayoutOptions,
  StoryTimelineScene,
  TimelineAnchorPoint,
} from './storyTimelineTypes';

export * from './storyTimelineTypes';
export {
  TIMELINE_EVENT_LANE_HEIGHT,
  TIMELINE_HEADER_HEIGHT,
  TIMELINE_LABEL_PADDING,
  TIMELINE_LABEL_WIDTH,
  TIMELINE_PADDING,
  TIMELINE_ROW_HEIGHT,
} from './storyTimelineConstants';

/**
 * A pure layout for the narrative timeline. The order of the scenes never changes; the horizontal
 * axis only gives a compacted sense of duration. That avoids pretending that months, years and eons
 * have universal conversions.
 */
/**
 * Builds a timeline for already-ordered scenes. The selection's first gap is prior context and takes
 * up no space: without the preceding scene drawn, showing it would suggest a continuity the
 * selection does not contain.
 */
export function buildStoryTimelineLayout(
  scenes: StoryTimelineScene[],
  options: StoryTimelineLayoutOptions = {},
): StoryTimelineLayout {
  const {
    scaleMode = 'compact',
    anchored = [],
    placement = 'overlay',
    calendar = null,
    sceneElapsedOverrides = {},
  } = options;
  /*
   * The scale table, derived per call instead of being a module constant.
   *
   * With no calendar it reproduces the Gregorian averages the timeline was always drawn with, so an
   * existing story's picture is unchanged to the pixel.
   */
  const unitDays = calendarUnitDays(calendar);
  const secondsPerDay = calendar ? calendarSecondsPerDay(calendar) : FALLBACK_SECONDS_PER_DAY;
  const unitSeconds: Record<string, number> = Object.fromEntries(
    Object.entries(unitDays).map(([unit, days]) => [unit, (days as number) * secondsPerDay]),
  );
  const visibleSegments = scenes.flatMap((scene, index) => {
    const segments = [] as { value: number; unit: string; minimum: number }[];
    if (index > 0 && !scene.hideGapBefore) {
      const gap = segment(scene.gap, scene.gapType);
      if (gap && gap.value !== 0) segments.push({ ...gap, minimum: MIN_GAP_WIDTH });
    }
    const duration = segment(scene.duration, scene.durationType);
    if (duration && duration.value !== 0)
      segments.push({ ...duration, minimum: MIN_DURATION_WIDTH });
    return segments;
  });
  const totalSeconds = visibleSegments.reduce(
    (total, timing) => total + timingSeconds(timing.value, timing.unit, unitSeconds),
    0,
  );
  const proportionalPixelsPerSecond =
    totalSeconds > 0
      ? Math.min(PROPORTIONAL_PIXELS_PER_HOUR / 3600, PROPORTIONAL_MAX_WIDTH / totalSeconds)
      : PROPORTIONAL_PIXELS_PER_HOUR / 3600;
  const segmentLength = (value: number, unit: string, minimum: number) =>
    scaleMode === 'proportional'
      ? timingSeconds(value, unit, unitSeconds) * proportionalPixelsPerSecond
      : compactLength(value, unit, minimum, unitSeconds);
  const hasProportionalScaleWarning =
    scaleMode === 'proportional' &&
    visibleSegments.some(
      (timing) =>
        timingSeconds(timing.value, timing.unit, unitSeconds) * proportionalPixelsPerSecond < 4,
    );
  let cursor = TIMELINE_PADDING + TIMELINE_LABEL_WIDTH;
  let timeCursor = 0;
  let minSeconds = 0;
  let maxSeconds = 0;
  let minX = cursor;
  let maxX = cursor;
  const rows = scenes.map((scene, rowIndex) => {
    const declaredStart = sceneElapsedOverrides[scene.id];
    const gap =
      declaredStart === undefined
        ? rowIndex === 0 || scene.hideGapBefore
          ? undefined
          : segment(scene.gap, scene.gapType, scene.gapLabel)
        : { value: declaredStart - timeCursor, unit: 'seconds', label: '' };
    const duration = segment(scene.duration, scene.durationType, scene.durationLabel);
    const gapStart = cursor;
    if (gap) {
      cursor += Math.sign(gap.value) * segmentLength(Math.abs(gap.value), gap.unit, MIN_GAP_WIDTH);
      timeCursor += gap.value * (unitSeconds[gap.unit] ?? 1);
    }
    const gapEnd = cursor;
    const barStart = cursor;
    const timeStart = timeCursor;
    const instant = duration?.value === 0;
    if (duration && duration.value !== 0) {
      cursor +=
        Math.sign(duration.value) *
        segmentLength(Math.abs(duration.value), duration.unit, MIN_DURATION_WIDTH);
      timeCursor += duration.value * (unitSeconds[duration.unit] ?? 1);
    } else if (!duration && scaleMode === 'compact') cursor += MIN_DURATION_WIDTH;
    const barEnd = cursor;
    minSeconds = Math.min(minSeconds, timeStart, timeCursor);
    maxSeconds = Math.max(maxSeconds, timeStart, timeCursor);
    minX = Math.min(minX, gapStart, gapEnd, barStart, barEnd);
    maxX = Math.max(maxX, gapStart, gapEnd, barStart, barEnd);
    return {
      id: scene.id,
      chapterId: scene.chapterId,
      sequence: rowIndex + 1,
      name: scene.name,
      chapterName: scene.chapterName,
      chapterColor: scene.chapterColor,
      summary: scene.summary,
      barStart,
      barEnd,
      kind: 'scene' as const,
      instant,
      elapsedSeconds: timeStart,
      ...(gap ? { gapStart, gapEnd, gap } : {}),
      ...(duration && duration.value !== 0 ? { duration } : {}),
    };
  });

  const shift =
    minX < TIMELINE_PADDING + TIMELINE_LABEL_WIDTH
      ? TIMELINE_PADDING + TIMELINE_LABEL_WIDTH - minX
      : 0;
  if (shift) {
    rows.forEach((row) => shiftRow(row, shift));
    maxX += shift;
  }
  /*
   * Anchors resolved to pixels, here and not earlier: this is the only place that knows the scale.
   *
   * A point is a place inside a scene plus a distance from it. The place interpolates across the
   * scene's own bar - the timeline already measured it - and the distance is converted with exactly
   * the same scale the scene bars used, so "three hundred years before the first scene" lands as far
   * to the left as three hundred years is wide anywhere else on the drawing.
   */
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const resolvePoint = (point: TimelineAnchorPoint): number | undefined => {
    const row = rowById.get(point.sceneId);
    if (!row) return undefined;

    const base =
      row.barStart + (row.barEnd - row.barStart) * (SCENE_POSITION_FRACTION[point.position] ?? 0);
    if (!point.offset || !point.offsetUnit) return base;
    return (
      base + Math.sign(point.offset) * segmentLength(Math.abs(point.offset), point.offsetUnit, 0)
    );
  };

  const eventSpans: StoryTimelineEventSpan[] = [];
  const unanchoredNames: string[] = [];
  for (const container of anchored) {
    const resolved = container.stretches.flatMap((stretch, stretchIndex) => {
      const from = resolvePoint(stretch.start);
      if (from === undefined) return [];
      if (!stretch.end) {
        const measured = measureContained(container, from, scaleMode, segmentLength);
        return [
          {
            id: container.id,
            name: container.name,
            color: container.color,
            isEvent: container.isEvent,
            stretchIndex,
            start: Math.min(from, measured.endX),
            end: Math.max(from, measured.endX),
            lane: 0,
            instant: measured.instant,
            childRows: measured.childRows,
          },
        ];
      }
      const to = resolvePoint(stretch.end);
      if (to === undefined) return [];
      return [
        {
          id: container.id,
          name: container.name,
          color: container.color,
          isEvent: container.isEvent,
          stretchIndex,
          // Sorted, so a stretch stated back to front still draws as a band rather than as nothing.
          start: Math.min(from, to),
          end: Math.max(from, to),
          lane: 0,
          instant: from === to,
        },
      ];
    });
    if (resolved.length === 0) unanchoredNames.push(container.name);
    eventSpans.push(...resolved);
  }

  /*
   * Lane packing, the same as the chapter spans below: a band drops to the next lane only when it
   * would sit on top of one already there. Every stretch of one container shares its lane, or a war
   * that pauses would read as two different wars.
   *
   * Inline placement draws events as rows, so only anchored chapters (dashed overlays) consume lanes
   * there. Overlay placement packs every band.
   */
  const overlaySpans =
    placement === 'inline' ? eventSpans.filter((span) => !span.isEvent) : eventSpans;
  overlaySpans.sort((a, b) => a.start - b.start || a.end - b.end);
  const eventLaneEnds: number[] = [];
  const laneOfContainer = new Map<string, number>();
  for (const span of overlaySpans) {
    const own = laneOfContainer.get(span.id);
    if (own !== undefined) {
      span.lane = own;
      eventLaneEnds[own] = Math.max(eventLaneEnds[own] ?? span.end, span.end);
      continue;
    }
    let lane = eventLaneEnds.findIndex((end) => end <= span.start);
    if (lane === -1) {
      lane = eventLaneEnds.length;
      eventLaneEnds.push(span.end);
    } else {
      eventLaneEnds[lane] = span.end;
    }
    span.lane = lane;
    laneOfContainer.set(span.id, lane);
  }
  const eventLaneCount = eventLaneEnds.length;

  /*
   * Anchors can reach outside the scenes, so the drawing has to move again to hold them.
   *
   * A second correction rather than a wider first one: the ghost anchor is measured from a scene bar,
   * and the bars do not exist until the first shift has run. Without this, "three hundred years before
   * the first scene" resolved to a negative x and was drawn underneath the label column.
   */
  const anchorMinX = eventSpans.reduce((left, span) => Math.min(left, span.start), minX);
  const anchorShift =
    anchorMinX < TIMELINE_PADDING + TIMELINE_LABEL_WIDTH
      ? TIMELINE_PADDING + TIMELINE_LABEL_WIDTH - anchorMinX
      : 0;
  if (anchorShift) {
    rows.forEach((row) => shiftRow(row, anchorShift));
    eventSpans.forEach((span) => {
      span.start += anchorShift;
      span.end += anchorShift;
      span.childRows?.forEach((child) => shiftRow(child, anchorShift));
    });
    maxX += anchorShift;
  }
  for (const span of eventSpans) maxX = Math.max(maxX, span.end);

  const laidRows = placement === 'inline' ? insertInlineEventRows(rows, eventSpans) : rows;

  const chapters = new Map<string, StoryTimelineChapterSpan>();
  laidRows.forEach((row) => {
    if (row.kind !== 'scene') return;
    const start = Math.min(
      row.gapStart ?? row.barStart,
      row.gapEnd ?? row.barStart,
      row.barStart,
      row.barEnd,
    );
    const end = Math.max(
      row.gapStart ?? row.barStart,
      row.gapEnd ?? row.barStart,
      row.barStart,
      row.barEnd,
    );
    const existing = chapters.get(row.chapterId);
    if (existing) {
      existing.start = Math.min(existing.start, start);
      existing.end = Math.max(existing.end, end);
    } else {
      chapters.set(row.chapterId, {
        id: row.chapterId,
        name: row.chapterName,
        color: row.chapterColor,
        durationLabel: scenes.find((scene) => scene.chapterId === row.chapterId)
          ?.chapterDurationLabel,
        start,
        end,
        lane: 0,
      });
    }
  });

  const chapterSpans = [...chapters.values()];
  const laneEnds: number[] = [];
  for (const chapter of chapterSpans) {
    let lane = laneEnds.findIndex((end) => end <= chapter.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(chapter.end);
    } else {
      laneEnds[lane] = chapter.end;
    }
    chapter.lane = lane;
  }
  const chapterLaneCount = Math.max(1, laneEnds.length);
  const headerHeight =
    scaleMode === 'compact'
      ? TIMELINE_HEADER_HEIGHT + (chapterLaneCount - 1) * 18
      : TIMELINE_HEADER_HEIGHT;
  const rulerTicks =
    scaleMode === 'proportional'
      ? buildRulerTicks(
          minSeconds,
          maxSeconds,
          TIMELINE_PADDING + TIMELINE_LABEL_WIDTH + shift,
          proportionalPixelsPerSecond,
          unitSeconds,
        )
      : [];
  return {
    rows: laidRows,
    chapters: chapterSpans,
    eventSpans: overlaySpans,
    eventLaneCount,
    unanchoredNames,
    rulerTicks,
    width: Math.max(620, Math.ceil(maxX + TIMELINE_PADDING)),
    // Overlay bands sit above the scenes; inline events occupy body rows instead.
    height:
      TIMELINE_PADDING * 2 +
      headerHeight +
      eventLaneCount * TIMELINE_EVENT_LANE_HEIGHT +
      laidRows.length * TIMELINE_ROW_HEIGHT,
    scaleMode,
    hasProportionalScaleWarning,
    headerHeight,
    chapterLaneCount,
  };
}
