# Per-story custom fonts: feasibility findings

Findings from auditing the current theme system, the downloadable CJK font pack and the
font-loading surfaces, against adding an optional, per-story choice of display fonts
(cursive, horror-style, sci-fi, …) installed on demand like the CJK pack. No code was
changed for this document.

## TL;DR

- **Viable, and cheap.** Every mechanism the feature needs already exists and is proven:
  a per-story appearance choice with a preview, a downloadable font pack with
  missing/ready states and per-platform storage, and runtime font loading on web and
  native. The work is a shared font registry, one story field, a generalised pack
  service, a settings section and a picker — no architectural change.
- **Scope is inside the story, never the app chrome.** The chosen font applies to specific
  fields (manuscript body and titles, graph labels). The app's own UI keeps its typography;
  that boundary is what makes a decorative font safe for legibility.
- **"Trembling" is a font style, not an effect.** Horror faces with irregular baselines
  baked into the glyphs deliver the look statically. Per-glyph tremor animation is a
  separate rendering feature and is explicitly out of scope.
- **Packs download from Google Fonts at latest**, per the product decision recorded here —
  see the integrity trade-off below against the CJK pack's immutable pin.
- **Not obligatory for everyone**, as fallback is the font that is already used right now.
  New accessibility options will be made to disable those if needed
- **Not every component is dragged to this**, as only some components are affected
  like detail screens, headers, colapsible cards, manuscript (only reading and comment, not writing),
  and undecided others. Limited effect, maximum impact.

## What already exists

### The per-story rail a font choice would ride

Stories already carry a `theme` text field, picked in Story Settings → Appearance beside a
live `ThemePreview`, and synchronised through the same operation-log rail as every other
story field. A font choice is a sibling field (`fontId`) with a sibling picker and preview;
nothing new has to be invented for storage, sync or settings placement. Typography today is
size and weight only (the shared tokens map), so the family becomes a per-story override
applied at the fields named below.

### The downloadable-pack pattern (CJK today)

`cjkFontPack` is the template, and it is deliberately platform-split:

- a client-known pack descriptor (id, version, file name, byte size, URL);
- integrity by size + TrueType magic (+ a fontkit parse where the bytes are consumed);
- storage per flavor: native keeps the pack in the app-private `fonts/` directory, desktop
  keeps a real file behind the Electron bridge, hosted web keeps OPFS through the media
  store, with an in-memory session fallback when no store is available;
- a `missing`/`ready` state surfaced in Settings with download and delete actions, and
  graceful degradation when absent (exports fall back with an explanation instead of
  embedding garbage).
- credits screen for those fonts, accessible via AppSettings screen.

Generalising it means a descriptor per font (id, style label, URL, expected size) instead
of one hard-coded pack. Decorative faces are small — tens to a few hundred KB per file,
against the CJK variable font's 13 MB — so downloading **per font, on demand**, beats one
bundle: the settings list shows installed vs available, exactly like the CJK section.

### Runtime loading, per surface

- **Manuscript editor and RN/DOM text:** family swap only. Web loads the downloaded bytes
  through `FontFace` / `document.fonts`; native loads the downloaded file through
  `expo-font` (already a dependency), which accepts a file URI from the app-private fonts
  directory.
- **Graph labels (Skia):** the pattern exists — `useEdgeFont` loads a TTF by URI on web and
  a bundled asset on native into Skia's `useFont`. A downloaded font follows the same path.
  This is the one surface that needs a short spike: another font's metrics change label
  widths the layouts estimate from approximate metrics, so overflow behaviour must be
  checked rather than assumed.
- **PDF/export:** the CJK precedent already parses downloaded TTFs with fontkit at export
  time; embedding the story's display font in exports is the same move, later if wanted.

## Decisions recorded with the request

### Download at latest, straight from Google Fonts

The pack downloads the current version from Google Fonts (the `google/fonts` repository
via CDN, the same source family the CJK pack uses), rather than a commit-pinned immutable
URL. Note the contrast honestly: the CJK pack pins deliberately ("re-pin on purpose, never
live") because a drifting file would break its size check and silently change PDF output.
For decorative story fonts the product accepts drift — a font whose glyphs change upstream
changes the story's look slightly, which is tolerable there and not in print exports.

Latest does not mean unchecked. The download still verifies TrueType/OTF magic and a
successful parse, a bad file is never kept, and the fetched file's size/hash is recorded
with the installed pack so later integrity checks and support reports have something
concrete to compare against — the pin is just recorded at download time instead of ahead
of it.

### The trembling style is a typeface, not an animation

"Trembling letter for horror" means fonts *drawn* trembling — irregular baselines and
shaky glyph shapes baked into the outlines (the horror category of Google Fonts is full of
them). No per-glyph transform, no runtime jitter, no layout cost beyond the font's own
metrics. Animated tremor would be a separate rendering feature and is out of scope.

### Licensing is a hard filter

Only freely redistributable faces can be offered for download: the SIL Open Font License
catalogue that Google Fonts mostly carries. The styles in the request all have OFL
representatives (handwritten/cursive, sci-fi display, horror display families); each
candidate's license is verified when its descriptor is added, as the CJK pin does today.
No proprietary or merely-free-for-personal-use font enters the registry.

## Behaviour when the pack is missing

A story's `fontId` syncs like its theme, so a second device can hold a story naming a font
it has not installed. That state mirrors the CJK `missing` UX: the fields render in the
default family, and the surface offers to install the pack (Settings lists it as
available). The first paint may trade places when the font arrives — acceptable, and
mitigated by loading the pack when the story opens rather than at first render of each
field.

## Scope map (what implementing it touches)

1. **Shared registry** of font descriptors beside the theme palettes (id, label, style,
   fallback stack), following the palette pattern.
2. **Story field** for the choice, riding the theme's storage and sync rail; picker and
   preview in Story Settings → Appearance beside `ThemePreview`.
3. **Generalised pack service** out of `cjkFontPack`'s shape: per-font descriptor,
   latest-from-Google-Fonts download, magic/parse checks, per-platform storage,
   missing/ready state.
4. **Settings section** listing installable/installed fonts with sizes, modelled on the
   CJK section.
5. **Application points:** manuscript body and titles, graph labels (after the Skia
   spike); global UI explicitly excluded.

## Risks and open questions

- **Skia native metrics** for downloaded typefaces (spike item above).
- **Upstream drift** under latest downloads: a reissued file changes a story's look; the
  recorded-at-download hash at least makes the change diagnosable.
- **Loading flash** (fallback family shown until the pack loads) on first open per session.
- **Readability is the author's choice** — cursive and horror faces reduce legibility; the
  per-story scope keeps that opt-in where it belongs along with settings screen.

## Verdict

Feasible with the architecture as it stands, at the cost of one registry, one field, one
generalised pack service, one settings section and one picker — reusing rails the theme
and the CJK pack already proved. Phase it as: manuscript and titles first (pure family
swap), graph labels after the Skia spike, exports embedding last if ever wanted.
