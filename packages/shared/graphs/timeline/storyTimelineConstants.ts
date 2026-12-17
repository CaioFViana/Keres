/** Layout metrics and scale constants of the narrative timeline (see storyTimelineLayout.ts). */

export const TIMELINE_PADDING = 28;
export const TIMELINE_LABEL_WIDTH = 196;
export const TIMELINE_LABEL_PADDING = 12;
export const TIMELINE_HEADER_HEIGHT = 82;
export const TIMELINE_ROW_HEIGHT = 58;
/** Vertical room one band of anchored containers takes above the scenes. */
export const TIMELINE_EVENT_LANE_HEIGHT = 24;
export const MIN_DURATION_WIDTH = 26;
export const MIN_GAP_WIDTH = 10;

export const UNIT_RANK: Record<string, number> = {
  seconds: 0,
  minutes: 1,
  hours: 2,
  days: 3,
  weeks: 4,
  months: 5,
  years: 6,
  millennia: 7,
  eons: 8,
};

export const PROPORTIONAL_PIXELS_PER_HOUR = 30;
export const PROPORTIONAL_MAX_WIDTH = 100_000;
