/**
 * The desktop shell's log sink: the main process has no other destination, so every line goes
 * to the process console. Call sites live here so no other desktop file touches `console`
 * directly. Messages are passed through verbatim - the capture and smoke harnesses read the
 * prefixed lines back from the terminal.
 */
export const logger = {
  info: (message: string, ...rest: unknown[]) => console.log(message, ...rest),
  warn: (message: string, ...rest: unknown[]) => console.warn(message, ...rest),
  error: (message: string, ...rest: unknown[]) => console.error(message, ...rest),
};
