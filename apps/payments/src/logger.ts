/**
 * The payments service's log sink: the one module that touches `console`, so every other file
 * reports through here and a future destination (a file, a log service) is a change in one
 * place. Messages are passed through verbatim.
 */
export const logger = {
  info: (message: string, ...rest: unknown[]) => console.log(message, ...rest),
  warn: (message: string, ...rest: unknown[]) => console.warn(message, ...rest),
  error: (message: string, ...rest: unknown[]) => console.error(message, ...rest),
};
