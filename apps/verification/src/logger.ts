/**
 * The verification service's log sink: the one module (beside the CLI and startup entrypoints,
 * whose stdout is their interface) that touches `console`, so every runtime path reports
 * through here and a future destination is a change in one place.
 */
export const logger = {
  info: (message: string, ...rest: unknown[]) => console.log(message, ...rest),
  warn: (message: string, ...rest: unknown[]) => console.warn(message, ...rest),
  error: (message: string, ...rest: unknown[]) => console.error(message, ...rest),
};
