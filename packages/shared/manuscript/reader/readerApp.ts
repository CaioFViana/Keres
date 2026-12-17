/**
 * The page code of the published reader, as strings (the reader is one self-contained HTML file).
 *
 * Three pieces: the part both readers share (the bridge to the showcase that keeps saves and
 * preferences, the panels, the theme and text size), the branching reader (one scene at a time
 * over `KeresEngine`) and the linear reader (the manuscript page with a bar and a remembered
 * place). Plain ES5-flavoured JavaScript, no dependencies, and nothing here touches the network:
 * the page runs sandboxed, without a storage of its own, and talks only to the page that embeds
 * it, by `postMessage` (see `readerBridge` below).
 */

export * from './readerBranchingSource';
export * from './readerCommonSource';
export * from './readerLinearSource';
