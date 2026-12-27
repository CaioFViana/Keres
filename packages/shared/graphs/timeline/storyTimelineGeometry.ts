import { MIN_DURATION_WIDTH, MIN_GAP_WIDTH, UNIT_RANK } from './storyTimelineConstants';
import type {
  StoryTimelineEventSpan,
  StoryTimelineRow,
  StoryTimelineRulerTick,
  StoryTimelineScaleMode,
  TimelineAnchoredContainer,
} from './storyTimelineTypes';

export function segment(
  value: number | null | undefined,
  unit: string | null | undefined,
  label?: string,
) {
  if (value == null || !Number.isFinite(value) || !unit || UNIT_RANK[unit] === undefined)
    return undefined;
  return { value, unit, label: label || `${value} ${unit}` };
}

/**
 * A second-order logarithmic scale: it avoids an infinite width for eons, while keeping the
 * difference between minutes, hours and days clearly visible. There is no artificial ceiling: the
 * chart grows horizontally and can be explored by pan/zoom.
 */
export function compactLength(
  value: number,
  unit: string,
  minimum: number,
  unitSeconds: Record<string, number>,
): number {
  const seconds = Math.abs(value) * (unitSeconds[unit] ?? 1);
  const logarithm = Math.log1p(seconds);
  return minimum + logarithm * logarithm * (minimum === MIN_GAP_WIDTH ? 1.1 : 1.85);
}

export function timingSeconds(
  value: number,
  unit: string,
  unitSeconds: Record<string, number>,
): number {
  return Math.abs(value) * (unitSeconds[unit] ?? 1);
}

export function formatRulerSeconds(seconds: number, unitSeconds: Record<string, number>): string {
  const absolute = Math.abs(seconds);
  const sign = seconds < 0 ? '−' : '';
  if (absolute >= unitSeconds.eons) return `${sign}${Math.round(absolute / unitSeconds.eons)} e`;
  if (absolute >= unitSeconds.millennia)
    return `${sign}${Math.round(absolute / unitSeconds.millennia)} ky`;
  if (absolute >= unitSeconds.years) return `${sign}${Math.round(absolute / unitSeconds.years)}y`;
  if (absolute >= unitSeconds.months)
    return `${sign}${Math.round(absolute / unitSeconds.months)}mo`;
  if (absolute >= unitSeconds.days) return `${sign}${Math.round(absolute / unitSeconds.days)}d`;
  if (absolute >= unitSeconds.hours) return `${sign}${Math.round(absolute / unitSeconds.hours)}h`;
  if (absolute >= unitSeconds.minutes)
    return `${sign}${Math.round(absolute / unitSeconds.minutes)}m`;
  return `${sign}${Math.round(absolute)}s`;
}

export function buildRulerTicks(
  minSeconds: number,
  maxSeconds: number,
  originX: number,
  pixelsPerSecond: number,
  unitSeconds: Record<string, number>,
): StoryTimelineRulerTick[] {
  const minimumStepPixels = 115;
  const baseSteps = [
    60,
    5 * 60,
    15 * 60,
    30 * 60,
    60 * 60,
    3 * 60 * 60,
    6 * 60 * 60,
    12 * 60 * 60,
    24 * 60 * 60,
    3 * 24 * 60 * 60,
    7 * 24 * 60 * 60,
    30 * 24 * 60 * 60,
    90 * 24 * 60 * 60,
    365.25 * 24 * 60 * 60,
  ];
  let step =
    baseSteps.find((entry) => entry * pixelsPerSecond >= minimumStepPixels) ?? baseSteps.at(-1)!;
  while (step * pixelsPerSecond < minimumStepPixels) step *= 10;
  const first = Math.ceil(minSeconds / step) * step;
  const ticks: StoryTimelineRulerTick[] = [];
  for (let value = first; value <= maxSeconds + step * 0.001; value += step) {
    ticks.push({
      x: originX + value * pixelsPerSecond,
      label: formatRulerSeconds(value, unitSeconds),
    });
  }
  return ticks;
}

export function shiftRow(row: StoryTimelineRow, amount: number) {
  row.barStart += amount;
  row.barEnd += amount;
  if (row.gapStart !== undefined) row.gapStart += amount;
  if (row.gapEnd !== undefined) row.gapEnd += amount;
}

export function measureContained(
  container: TimelineAnchoredContainer,
  startX: number,
  scaleMode: StoryTimelineScaleMode,
  segmentLength: (value: number, unit: string, minimum: number) => number,
): { endX: number; instant: boolean; childRows: StoryTimelineRow[] } {
  const contained = [...(container.scenes ?? [])].sort((a, b) => a.index - b.index);
  if (contained.length === 0) return { endX: startX, instant: true, childRows: [] };

  let cursor = startX;
  const childRows: StoryTimelineRow[] = [];
  contained.forEach((scene, index) => {
    const gap = index === 0 ? undefined : segment(scene.gap, scene.gapType, scene.gapLabel);
    const gapStart = cursor;
    if (gap)
      cursor += Math.sign(gap.value) * segmentLength(Math.abs(gap.value), gap.unit, MIN_GAP_WIDTH);
    const gapEnd = cursor;
    const duration = segment(scene.duration, scene.durationType, scene.durationLabel);
    const barStart = cursor;
    const instant = duration?.value === 0;
    if (duration && duration.value !== 0) {
      cursor +=
        Math.sign(duration.value) *
        segmentLength(Math.abs(duration.value), duration.unit, MIN_DURATION_WIDTH);
    } else if (!duration && scaleMode === 'compact') {
      cursor += MIN_DURATION_WIDTH;
    }
    childRows.push({
      id: scene.id,
      chapterId: container.id,
      sequence: index + 1,
      name: scene.name,
      chapterName: container.name,
      chapterColor: container.color,
      summary: scene.summary,
      barStart,
      barEnd: cursor,
      kind: 'event-scene',
      instant,
      ...(gap ? { gapStart, gapEnd, gap } : {}),
      ...(duration && duration.value !== 0 ? { duration } : {}),
    });
  });
  return { endX: cursor, instant: cursor === startX, childRows };
}

export function insertInlineEventRows(
  spine: StoryTimelineRow[],
  eventSpans: StoryTimelineEventSpan[],
): StoryTimelineRow[] {
  const events = eventSpans
    .filter((span) => span.isEvent && span.stretchIndex === 0)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const grouped = new Map<number, StoryTimelineRow[][]>();
  for (const span of events) {
    let afterIndex = -1;
    for (let i = 0; i < spine.length; i++) {
      if (spine[i].barStart <= span.start) afterIndex = i;
    }
    const block =
      span.childRows && span.childRows.length > 0
        ? span.childRows
        : [
            {
              id: span.id,
              chapterId: span.id,
              sequence: 0,
              name: span.name,
              chapterName: span.name,
              chapterColor: span.color,
              barStart: span.start,
              barEnd: span.end,
              kind: 'event' as const,
              instant: span.instant,
            },
          ];
    const list = grouped.get(afterIndex) ?? [];
    list.push(block);
    grouped.set(afterIndex, list);
  }
  const out: StoryTimelineRow[] = [];
  for (const block of grouped.get(-1) ?? []) out.push(...block);
  for (let i = 0; i < spine.length; i++) {
    out.push(spine[i]);
    for (const block of grouped.get(i) ?? []) out.push(...block);
  }
  return out;
}
