/**
 * Compatibility barrel: the block model lives in compiledBlocks.ts, the shared section walk in
 * sectionsToBlocks.ts, and the two compilers in compileLinear.ts / compileGamebook.ts.
 */
export * from './compiledBlocks';
export { compileGamebookManuscript, type CompileGamebookOptions } from './compileGamebook';
export { compileLinearManuscript, type CompileLinearOptions } from './compileLinear';
export { musicCueLine, withoutLooseSections } from './sectionsToBlocks';
