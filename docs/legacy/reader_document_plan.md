# Compiled story document, text speed and wavy/shaky marks

**Status:** implemented (phases 1–9), 2026-12-16. One recorded caveat:
the Phase 0 browser spike was verified by code inspection and the jsdom
reader test, not on a real browser or device — the desktop editor's
`setValue` + selection restore after a mark button still deserves one
manual pass on a real desktop browser.

This plan combines four requests into one programme:

1. A compiled story document that the app can read natively, in-app, instead of
   opening the website reader in the external browser.
2. A reader text-speed mode (typewriter reveal with punctuation pauses),
   configurable by the reader, with no author involvement.
3. Two new text marks, `wavy` and `shaky`, stored like bold/italic, shown by
   every reader, ignored (with an italic fallback) in Word/PDF and other
   documents.
4. Editor support so authors do not have to type the raw markers: buttons
   that wrap the current selection, at least on desktop. Android keeps raw
   typing.

## Decisions already taken

- The HTML online reader **coexists** with the new document. It is not
  replaced, and the website showcase keeps using it.
- **No base64 media embedding**, not even in v1. Page pictures travel as
  separate media entries (see "Compiled document" below), mirroring the
  story package shape. Base64 inflates size by a third and makes the
  artifact hostile to partial download and caching.
- Text speed is a **reader setting only**. The author never configures it.
- Wavy/shaky are marks for **every reader** (linear and branching), not
  branching-only. In DOCX/PDF and other documents they are ignored, with
  italic as fallback where a font choice exists.
- Editor buttons are **desktop-first**: the web build (browser plus the
  Electron desktop shell) gets selection-wrapping buttons. Native Android
  and iOS get raw-marker typing, which works through the same storage.

## How publishing and reading work today (baseline)

- A publication is an immutable `StoryPublication` outside incremental sync:
  labelled versions (keeps 5), visibility `public`/`password`, and optional
  artifacts — the story `.zip` package (`packageIncluded`), one manuscript
  rendition (`manuscriptFormat`), the online reader (`readerByteSize`). At
  least one artifact is required; the API refuses an empty version.
- Compilation has two paths. The device may compile and upload bytes
  (multipart file part; the server validates size cap `MAX_MANUSCRIPT_BYTES`,
  extension, MIME and magic bytes), or the server compiles from the full
  story export (`compileManuscript`, `compileReader` in
  `apps/api/src/services/publication/publicationCompile.ts`). Blobs live in
  `PublicationStorageService` (`store`, `storeManuscript`, `storeReader`).
- The branching online reader (`compileStoryReader` in
  `packages/shared/manuscript/reader/storyReader.ts`) is one self-contained
  HTML page: a JSON block (`ReaderStoryData`: title, author, labels, start,
  scenes with pre-rendered HTML, choices, effects, `choiceRules`,
  `choiceEffects`, `items`) plus inline script bundles. Its engine is
  generated from `packages/shared/manuscript/reader/readerEngineCore.ts`
  (the single source the typed `storySimulation` in
  `packages/shared/utils/storySimulation.ts` also adapts onto), guarded by
  a parity test. State is plain JSON: visits, inventory, triggers.
- `readerByteSize` precedent: the stored page carries its own CSP in
  `apps/api/src/modules/public/readerCsp.ts` (`sandbox allow-scripts`,
  `default-src 'none'`, SHA-256 hashes of the three script bundles). The web
  showcase embeds it in a sandboxed iframe and bridges saves via
  `postMessage` (`apps/web/src/showcase/pages/ReaderPage.tsx`).
- In-app today there is no native reader: "Read online" opens the external
  browser (`Linking.openURL` in
  `apps/client/src/screens/showcase/useShowcaseVersionActions.ts`). The app
  does have a read-mode preview over the same document model,
  `MarkdownPreview`, which parses stored markdown and paints spans by mark.
- Scene bodies are stored markdown strings (see
  `packages/shared/manuscript/ManuscriptDocument.ts`). Marks are a list on
  each span: `bold` (`**`), `italic` (`*`), `underline` (`__`),
  `strikethrough` (`~~`), with backslash escapes and literal degradation for
  unmatched markers. The editor is `react-native-enriched-html`; its HTML
  boundary (`packages/shared/manuscript/enrichedHtml.ts`) knows only those
  four marks, and the library exposes no custom-mark toggle.

## 1. Compiled story document (native in-app reading)

### Artifact shape

A new publication rendition compiled by a new `compileStoryDocument` in
`packages/shared/manuscript/reader/`, beside `storyReader.ts`. It reuses
`presentedManuscriptOf` and the scene-grouping logic of `scenesOfBlocks`,
but emits spans instead of HTML. The artifact is a **zip**:

- `document.json` — the versioned schema (v1 below);
- `media/<mediaId>.<ext>` — page pictures (PNG/JPEG only, the existing
  manuscript rule), listed in the manifest with mime type, width and height.

`document.json` v1:

- `version: 1`, `kind: 'linear' | 'branching'`, `title`, `author`,
  `language`, `labels` (reader labels, extended with text-speed words);
- `start: { prompt, options: [{ text, to }] }` as in `ReaderStoryData`;
- `scenes[]` in reading order: `id`, `number`, `name`, optional `chapterId`,
  `blocks[]` where each block is paragraph/bullet/ordered with
  `spans[]` of `{ text, bold, italic, underline, strikethrough, wavy, shaky }`
  (only true flags set, like `ManuscriptInline`), and `page` blocks carrying
  `mediaId` instead of bytes;
- `choices[]` per scene: `{ id, text, to }`, plus scene `effects[]`;
- `choiceRules`, `choiceEffects`, `items` — identical shapes to
  `ReaderStoryData`, so the branching rules data is already designed;
- `media[]` manifest: `{ id, file, mimeType, width, height }`.

Screenplay arcs are out of scope for the document (Fountain manuscript
renditions remain the way to publish them). Music cues and song print follow
the manuscript options of the reader path, decided at compile time on the
server/device like today.

### Server side

- New nullable `documentByteSize` column on `story_publications` (all three
  dialects' migrations), mirroring `readerByteSize`.
- `PublicationStorageService`: `storeDocument` / `readDocument` /
  `presignedDocumentUrl`, same blob keying as `storeReader`.
- Publish accepts the document like the other artifacts: either the server
  compiles it from the full export, or the device uploads a pre-compiled
  zip. Upload validation is stronger than the HTML path: unzip with entry
  count/size caps, parse `document.json` against the shared Zod schema,
  verify every media entry (mime allowlist PNG/JPEG, magic-byte sniff,
  per-entry and total caps, manifest ids unique and referenced), then
  **rebuild a canonical zip** from the validated parts before storing.
  Nothing unvalidated is ever stored or served.
- Public endpoint mirroring `publicReader.route.ts`:
  `GET /stories/:storyId/publications/:publicationId/document` serving the
  zip (`application/zip`, `nosniff`), gated by `openShowcaseStory`, plus
  `POST .../document/url` for the 60-second signed URL used behind password
  or NSFW. Cache: immutable for public stories, `private, no-store` for
  password/NSFW — same rule as the reader page.
- Showcase version payloads expose document presence/size next to
  `manuscript` and reader info, so the app can offer "read in app" only
  when the version has one.

### Client side

- `ShowcaseApiService.downloadDocument` following `downloadManuscript` /
  `downloadPackage` (signed URL without session where needed, progress).
- Native reader screen (new screens under the showcase feature, calling a
  hook/service per house rules):
  - linear: chapters and scenes in order, scrollable, spans painted as
    nested `Text`;
  - branching: one scene at a time over `storySimulation`
    (`evaluateSimulatedChoice`, `applySimulationEffects`,
    `enterSimulatedScene`), with path, back, inventory and saves;
  - reading state is the plain JSON `{ visits, inventory, triggers }`
    persisted per publication id, so reading survives offline after the
    first download. Publications are immutable, so the extracted document
    and media are cached by publication id without invalidation logic.
- Unzip safety on the client: extract only manifest-listed entries, cap
  entry and total sizes, refuse absolute or `..` paths. Entry names are
  generated by our own writer, but the client does not trust the server.
- The existing "Read online" (browser) action stays untouched.

### Security summary

No script from the server ever executes in the app. Author text is data,
rendered as text nodes, so there is no HTML-injection surface. The gates
(password, NSFW, 60-second signed URLs, cache rules) are reused verbatim
from the reader/package paths. The HTML reader keeps its CSP unchanged.

## 2. Wavy and shaky marks

### Storage syntax

Two new `ManuscriptMark` values, stored in the same span `marks` list:

- `wavy` → `^^text^^`
- `shaky` → `%%text%%`

Double-character pairs match the existing grammar (`**`, `__`, `~~`) and are
rare in prose. Unmatched markers stay literal, as today. The parser stack
machine in `parseInlineLine` gains branches for `^` and `%` pairs;
`\^` and `\%` are literal escapes.

One deliberate asymmetry: the markdown serializer does **not** escape
`^^`/`%%` pairs found in plain spans. That is what makes raw authoring in
the editor work (see section 4) — the stored form keeps the markers the
author typed. Literal `^`/`%` characters in prose are unaffected unless
they form a pair, and the manual escape covers that case.

Touch points in `packages/shared/manuscript/`:

- `ManuscriptDocument.ts`: `ManuscriptMark`, `MARK_ORDER`, `MARKER`,
  `ESCAPABLE`, `parseInlineLine`, `stripInlineMarkup`, and the escape
  detectors in the serializer (no new detectors for `^`/`%`, per above).
- `compile/parseManuscriptMarkdown.ts`: `ManuscriptInline` gains
  `wavy`/`shaky`; `toInline` and `sameFlags` carry them;
  `stripManuscriptMarkers` strips the new pairs (counts and previews never
  show markers); escape stand-ins gain two codepoints for `\^` and `\%`.
- `compile/export/manuscriptCompiler.ts`: `CompiledSpan` gains
  `wavy`/`shaky` booleans (pure — no italic fallback baked in).

No data migration: bodies are synced markdown strings. Older clients show
`^^`/`%%` literally until updated. No story-format bump in v1.

### Rendering

- **HTML/EPUB (`spansToHtml`):** wrap marked spans in
  `<span class="k-wavy">` / `<span class="k-shaky">`. No CSS is added to
  document output, so standalone HTML and EPUB show plain text there.
- **Online reader (web):** the reader CSS defines the effects. Shaky is a
  keyframes animation (small translate/rotate) on the span. Wavy v1 is a
  static wavy underline (`text-decoration: underline wavy`); an animated
  per-letter wave is a later upgrade candidate and needs per-character
  spans, so it is not v1. `prefers-reduced-motion` disables animation.
- **Native document reader and `MarkdownPreview`:** spans with wavy/shaky
  render through one shared animated-span component (shaky: transform
  animation per span; wavy v1: underline style, animated per-letter wave
  deferred). `MarkdownPreview` composes this with its existing
  search/comment ranges, falling back to static styling when ranges are
  active on the span. Reduced-motion disables animation on native too.
- **DOCX:** marks ignored; italic fallback —
  `italics: span.italic || span.wavy || span.shaky`.
- **PDF:** marks ignored as drawing; the font choice in
  `manuscriptPdfLayout.ts` treats wavy/shaky as italic
  (`times-bolditalic` when bold, else `times-italic`).
- **Markdown/text/Fountain:** marks dropped, text emitted clean. Screenplay
  output is unaffected (Fountain path reads the same blocks and ignores the
  new flags).
- Counts/previews use the strip functions above, so word counts never see
  markers.

## 3. Text speed (typewriter reveal)

Reader-side setting, default **instant** (no behaviour change unless the
reader opts in). Speeds: instant / fast / normal / slow. Punctuation pauses
scale with the chosen speed: small after `,;:`, larger after `.!?`, a beat
at paragraph turns. The pause table lives as a pure function in shared
(`packages/shared`) for the native reader, with tests; the web reader's
inline script carries the same table as string data, guarded by the same
parity-test style as `readerEngine.test.ts`.

### Web HTML reader (branching only in v1)

- `renderPlay` in `readerApp.ts` currently sets `text.innerHTML =
  scene.html` and appends choices immediately. With speed on, walk the text
  nodes of that element and reveal by slicing `textContent` per tick —
  element structure and marks are preserved because only text changes.
- Click/tap on the text completes the scene instantly; choices render only
  after reveal completes.
- A generation token cancels pending timers on choose/back/restart/load
  (the reader has no timer management today).
- Setting lives in the appearance sheet: `readerPrefs` gains `speed`,
  persisted through the existing `writePrefs`/bridge path. New labels go
  through `ReaderLabelsSchema` with EN/PT defaults, so published readers
  pick the words up from the publisher's language at compile time.
- `prefers-reduced-motion` forces instant regardless of the setting.
- Linear and comic readers are out of v1: typewriter fights scroll/paged
  reading.

### Native document reader

- A `useTextReveal` hook over the flattened scene text (spans sliced at the
  visible prefix), driven by the shared pause function; tap completes,
  choices appear at completion.
- Speed persists in the user settings store next to the other reader
  preferences. Reduced motion (`AccessibilityInfo`) forces instant.

## 4. Editor authoring

### Raw markers in the editor (all platforms, base behaviour)

`documentToEnrichedHtml` emits wavy/shaky spans as raw text (`^^text^^`
around the escaped text, outermost), so the editor shows the markers and
the author can type, edit and delete them as ordinary characters. The
HTML→document boundary needs no change for raw text. Marks materialise
when the stored markdown is re-parsed (read mode, export, readers), which
is the existing architecture: the editor's HTML is a working surface, the
markdown string is the storage truth.

### Desktop buttons (web + Electron), route A: app-layer insertion

No library patch in v1. The web editor already exposes selection:

- `onChangeSelection` fires with native plain-text offsets (block boundary
  counts as one `\n`), converted in the lib's `positionMapping.ts`;
- the imperative handle offers `setSelection(start, end)` and `setValue`.

Plan:

- `RichBodyEditor` gains an optional selection-change subscription;
  `useSceneBodyDraft` stores the current `{ start, end }`.
- `SceneBodyToolbar` gains wavy/shaky actions, rendered **only on web**
  (`Platform.OS === 'web'`, which covers browser and Electron desktop).
  Glyphs and localized labels (`manuscript_format_wavy`,
  `manuscript_format_shaky`, EN+PT) follow the existing mark actions.
- On web, the button handler maps offsets onto the current document model
  (new shared/client utility, unit-tested): flatten blocks to plain text
  with the lib's offset semantics (blank blocks and soft breaks count one,
  list items contribute text without markers), split spans at the
  boundaries, and insert one marker pair per touched block — marks never
  cross blocks. Selection-edge whitespace is trimmed from the wrapped
  range. If the selection is already wrapped, the button unwraps instead
  (toggle-off).
- The updated document is serialized with `documentToEnrichedHtml` and
  pushed via `setValue`; selection is restored shifted by the opening
  marker length. Collapsed selection (caret only) is a no-op in v1.
- Android/iOS: no buttons. Raw typing works through the base behaviour
  above. This is deliberate: full-document `setValue` during IME
  composition breaks caret/selection on Android.

### Deferred upgrade: real TipTap marks via library patch

If in-editor visual preview becomes a requirement, patch
`react-native-enriched-html` on web only (precedent:
`patches/react-native-enriched-html@1.3.0.patch`): add two TipTap marks
beside `EnrichedBold`, register them, add toggles to the imperative handle
and style state, animate via the app's injected editor CSS. That route
needs a platform-variant HTML boundary (span classes on web, raw markers
on native) and patch rebase maintenance, so it stays out of this plan
unless the spike in Phase 0 says otherwise.

## Implementation phases

Phases 1–3 (marks + editor) are independent of phases 4–8 (document +
native reader + text speed). Text speed on web (phase 8a) is also
independent of the native reader.

- **Phase 0 — spike checks (exit criteria before building on them):**
  real-browser verification that `setValue` + `setSelection` after a
  button press keeps focus and restores the expected selection in TipTap;
  confirm native offset semantics against a document with lists, blank
  lines and soft breaks. If `setValue` selection restore misbehaves on
  web, fall back to buttons inserting markers without selection restore
  (caret after the closing marker) and record the change here.
- **Phase 1 — marks in storage (shared):** syntax, parser, serializer,
  strips, counts, `toInline`. Tests: `ManuscriptDocument`,
  `parseManuscriptMarkdown`, round-trips, literal-pair degradation.
- **Phase 2 — marks in renderers:** `CompiledSpan` flags, `spansToHtml`
  classes, reader CSS (web), DOCX/PDF italic fallback, native preview
  rendering in `MarkdownPreview`. Tests per renderer (golden-ish span
  assertions following existing manuscript tests).
- **Phase 3 — editor:** raw-marker emission in the HTML boundary,
  selection subscription, offset-mapping utility + tests, web-only
  toolbar buttons, locales EN+PT, help-centre manuscript page and guided
  tour keys. Architecture tests must pass (no new `../` imports, aliases).
- **Phase 4 — document schema + compiler (shared):** `document.json` Zod
  schema, `compileStoryDocument`, media manifest, zip assembly. Tests:
  schema limits, linear/branching fixtures, parity of rules data with
  `ReaderStoryData` for the same input.
- **Phase 5 — server publication:** migration, storage methods, publish
  options (compile server-side or validate-upload-and-rebuild), public
  document endpoint + signed URL, showcase payload fields. Tests:
  validation rejections (bad schema, entry caps, mime sniff, duplicate
  media ids), gate behaviour (password/NSFW cache headers), publish
  requires at least one artifact including document-only versions.
- **Phase 6 — client publish:** publish screen option, device compile in
  `PublishCompileService` pattern, upload. Tests for the compile service
  against shared fixtures.
- **Phase 7 — native reader:** download/extract/cache, linear and
  branching screens over `storySimulation`, persisted reading state,
  saves/path/inventory UI, `MarkdownPreview`-shared span rendering.
  Tests: state transitions via `storySimulation` fixtures, cache keying by
  publication id, refusal of corrupt documents (schema parse failure
  surfaces as a friendly error, never a crash).
- **Phase 8 — text speed:** (a) web reader reveal + prefs + labels;
  (b) native reveal hook + shared pause function + settings. Tests:
  pause-table units, parity note for the web string copy, reduced-motion
  forcing instant on both.
- **Phase 9 — docs and gates:** feature inventory + landscape updates,
  help pages, full check set (`typecheck`, `lint`, `check`, `knip`,
  `docs:audit`, targeted tests per touched workspace).

## Risks and open points

- Offset mapping (Phase 3) is the fiddliest piece: blank-line blocks, soft
  breaks and list items must flatten exactly like the lib's native text.
  Mitigation: one utility, unit tests built from the lib's own mapping
  examples, Phase 0 browser check.
- `setValue` on the web editor replaces content; focus/selection restore
  is the known hazard area (see comments in `RichBodyEditor`). Phase 0
  exists to measure it before Phase 3 builds on it.
- Total document size cap: reuse `MAX_MANUSCRIPT_BYTES` for the whole zip
  in v1, with a separate per-media cap from the existing image limits.
  Revisit if comic publications approach the cap.
- Wavy differs by reader in v1 (static wavy underline on web, underline
  style natively; animated wave deferred). Recorded here so nobody reads
  it as a bug later.
- The web text-speed pause table duplicates the shared one as a string;
  the parity pattern from `readerEngine.test.ts` is the guard.

## Non-goals

- Replacing or sunsetting the HTML online reader.
- Effects in EPUB/standalone HTML documents (classes present, no CSS).
- Android/iOS editor buttons in v1.
- Typewriter in linear/comic web readers.
- Screenplay rendition of the compiled document.
- Base64-embedded media anywhere in the new artifact.
