/**
 * Text-speed reveal timing for readers: how long to wait after each
 * character so prose appears like a visual novel, with longer beats after
 * punctuation. Pure functions over plain text; the web reader carries the
 * same table as string data (see `readerApp.ts`), guarded by parity tests.
 */

export const TEXT_SPEEDS = ['instant', 'fast', 'normal', 'slow'] as const;
export type TextSpeed = (typeof TEXT_SPEEDS)[number];

export const DEFAULT_TEXT_SPEED: TextSpeed = 'instant';

export type TextSpeedTiming = {
  /** Milliseconds per ordinary character. */
  perCharMs: number;
  /** Extra pause after `,;:`. */
  commaPauseMs: number;
  /** Extra pause after `.!?`. */
  sentencePauseMs: number;
  /** Extra pause at a paragraph turn (after a blank line). */
  paragraphPauseMs: number;
};

export const TEXT_SPEED_TIMING: Record<TextSpeed, TextSpeedTiming> = {
  instant: { perCharMs: 0, commaPauseMs: 0, sentencePauseMs: 0, paragraphPauseMs: 0 },
  fast: { perCharMs: 6, commaPauseMs: 60, sentencePauseMs: 180, paragraphPauseMs: 350 },
  normal: { perCharMs: 14, commaPauseMs: 120, sentencePauseMs: 350, paragraphPauseMs: 600 },
  slow: { perCharMs: 28, commaPauseMs: 220, sentencePauseMs: 600, paragraphPauseMs: 1000 },
};

const COMMA_PAUSES = new Set([',', ';', ':']);
const SENTENCE_PAUSES = new Set(['.', '!', '?']);

/**
 * The delay before the character after `index` appears: the base per-char
 * wait plus the pause owed to the character just revealed. A paragraph turn
 * (two newlines) owes the paragraph pause once, after the second newline.
 */
export function revealDelayAfter(text: string, index: number, speed: TextSpeed): number {
  const timing = TEXT_SPEED_TIMING[speed];
  if (timing.perCharMs === 0) return 0;
  const char = text[index];
  let delay = timing.perCharMs;
  if (COMMA_PAUSES.has(char)) delay += timing.commaPauseMs;
  else if (SENTENCE_PAUSES.has(char)) delay += timing.sentencePauseMs;
  if (char === '\n' && text[index - 1] === '\n') delay += timing.paragraphPauseMs;
  else if (char === '\n') delay += Math.round(timing.paragraphPauseMs / 3);
  return delay;
}

/** Total milliseconds to reveal the whole text at a speed. */
export function totalRevealMs(text: string, speed: TextSpeed): number {
  let total = 0;
  for (let index = 0; index < text.length; index += 1) {
    total += revealDelayAfter(text, index, speed);
  }
  return total;
}

/** How many characters are visible after `elapsedMs` at a speed. */
export function visibleCountAt(text: string, elapsedMs: number, speed: TextSpeed): number {
  if (speed === 'instant' || elapsedMs <= 0) {
    return speed === 'instant' ? text.length : 0;
  }
  // The first character owes the per-char wait; each later one owes the delay of the
  // character before it, so a punctuation pause elapses while the punctuation itself
  // is already on screen — the beat comes after the comma or period, never before it.
  let elapsed = TEXT_SPEED_TIMING[speed].perCharMs;
  for (let index = 0; index < text.length; index += 1) {
    if (elapsed > elapsedMs) return index;
    elapsed += revealDelayAfter(text, index, speed);
  }
  return text.length;
}
