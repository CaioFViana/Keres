import type { ScenePosition } from '../../metadata/ScenePosition';
import type { CalendarDefinitionType } from '../../schemas/story/StoryCalendarSchemas';

/**
 * A pure layout for the narrative timeline. The order of the scenes never changes; the horizontal
 * axis only gives a compacted sense of duration. That avoids pretending that months, years and eons
 * have universal conversions.
 */
export interface StoryTimelineScene {
  id: string;
  name: string;
  chapterId: string;
  chapterName: string;
  chapterColor: string;
  chapterDurationLabel?: string;
  index: number;
  summary?: string | null;
  gap?: number | null;
  gapType?: string | null;
  gapLabel?: string;
  duration?: number | null;
  durationType?: string | null;
  durationLabel?: string;
  /** The scene starts a chapter selection whose immediate predecessor is not selected. */
  hideGapBefore?: boolean;
}

/**
 * A purely visual convention: it approximates calendar units to preserve useful proportions. The
 * original value is never altered and stays explicit in the label. An eon is worth a billion years
 * visually, letting fictional worlds use the unit without breaking the drawing.
 */
export interface StoryTimelineSegment {
  value: number;
  unit: string;
  label: string;
}

export type StoryTimelineRowKind = 'scene' | 'event' | 'event-scene';

export interface StoryTimelineRow {
  /**
   * Story time from the first scene to this one, in the calendar's own seconds.
   *
   * Present only on spine rows, and only what the layout already computed to place them. With an
   * epoch it becomes a date; without one it is the number nothing asks for.
   */
  elapsedSeconds?: number;
  id: string;
  chapterId: string;
  sequence: number;
  name: string;
  chapterName: string;
  chapterColor: string;
  summary?: string | null;
  barStart: number;
  barEnd: number;
  gapStart?: number;
  gapEnd?: number;
  gap?: StoryTimelineSegment;
  duration?: StoryTimelineSegment;
  kind: StoryTimelineRowKind;
  /** Duration was stated as zero, or an open event has nothing to measure: a marker, not a bar. */
  instant?: boolean;
}

/** One end of a stretch, as the layout receives it. See `ChapterAnchorSchemas.ts`. */
export interface TimelineAnchorPoint {
  sceneId: string;
  position: ScenePosition;
  /** Negative is before the anchor. */
  offset?: number | null;
  offsetUnit?: string | null;
}

export interface TimelineAnchorStretch {
  start: TimelineAnchorPoint;
  /** Absent: the stretch lasts as long as `TimelineAnchoredContainer.scenes`. */
  end?: TimelineAnchorPoint | null;
}

/** A scene that lives inside an event, used only to measure an open stretch. */
export interface TimelineContainerScene {
  id: string;
  name: string;
  index: number;
  summary?: string | null;
  gap?: number | null;
  gapType?: string | null;
  gapLabel?: string;
  duration?: number | null;
  durationType?: string | null;
  durationLabel?: string;
}

/**
 * A container placed against the timeline rather than living on it.
 *
 * An event is the usual case: it has no chapter number, and where it sits comes from what it was
 * anchored to. A chapter may be anchored too, which is how a flashback says when it happened as
 * opposed to when it is told.
 */
export interface TimelineAnchoredContainer {
  id: string;
  name: string;
  color: string;
  isEvent: boolean;
  stretches: TimelineAnchorStretch[];
  /** The container's own scenes. Only consulted when a stretch has no end. */
  scenes?: TimelineContainerScene[];
}

/** A container drawn as a band across the scenes it covers. */
export interface StoryTimelineEventSpan {
  id: string;
  name: string;
  color: string;
  isEvent: boolean;
  /** Which stretch of that container this is, for one that pauses and resumes. */
  stretchIndex: number;
  start: number;
  end: number;
  lane: number;
  instant?: boolean;
  /** No scene it was anchored to is on screen, so there is nothing to draw it against. */
  unresolved?: boolean;
  /** Scene rows laid out along an open stretch; used by inline placement. */
  childRows?: StoryTimelineRow[];
}

export interface StoryTimelineChapterSpan {
  id: string;
  name: string;
  color: string;
  durationLabel?: string;
  start: number;
  end: number;
  lane: number;
}

export interface StoryTimelineRulerTick {
  x: number;
  label: string;
}

export interface StoryTimelineLayout {
  rows: StoryTimelineRow[];
  chapters: StoryTimelineChapterSpan[];
  /** Containers anchored to the scenes, drawn in bands above them. */
  eventSpans: StoryTimelineEventSpan[];
  eventLaneCount: number;
  /**
   * Containers whose anchors name no scene that is on screen.
   *
   * Listed rather than dropped: an anchor pointing at a scene the reader filtered out is still a
   * statement the writer made, and silently omitting it would read as the app having lost it.
   */
  unanchoredNames: string[];
  rulerTicks: StoryTimelineRulerTick[];
  headerHeight: number;
  chapterLaneCount: number;
  width: number;
  height: number;
  scaleMode: StoryTimelineScaleMode;
  /** The smallest stretch became almost imperceptible on the proportional scale. */
  hasProportionalScaleWarning: boolean;
}

export type StoryTimelineScaleMode = 'compact' | 'proportional';
/** Overlay: bands above the spine. Inline: events as rows among the chapters they fall between. */
export type StoryTimelineEventPlacement = 'overlay' | 'inline';

/**
 * Everything the drawing needs beyond the scenes themselves.
 *
 * An options object rather than four positional arguments: three of these are configuration with
 * defaults, and the fourth to be added would have been the fifth parameter of a function whose
 * call sites already read as a row of unlabelled literals.
 */
export interface StoryTimelineLayoutOptions {
  scaleMode?: StoryTimelineScaleMode;
  anchored?: TimelineAnchoredContainer[];
  placement?: StoryTimelineEventPlacement;
  /**
   * The story's own calendar, or `null` for the Gregorian averages the app has always used.
   *
   * It affects *widths only*. The axis is relative - every segment on it is converted through the
   * same chain - so a story that redefines its year draws an identical picture and differs only in
   * what the tick labels say.
   */
  calendar?: CalendarDefinitionType | null;
  /** Absolute elapsed positions declared by Scene date overrides; absent entries keep their stored gap. */
  sceneElapsedOverrides?: Record<string, number>;
}
