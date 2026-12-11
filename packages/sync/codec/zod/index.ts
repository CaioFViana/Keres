/**
 * Opt-in zod-backed wire codec helper. Importing this subpath is the only way `zod` enters the
 * package graph; `zod` is an optional peer of `@keres/sync`.
 */
export { createZodWireCodec, type ZodWireCodecConfig } from './createZodWireCodec.js';
