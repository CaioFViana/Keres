# Story fonts: required faces and coverage

Follow-up to [keres-story-fonts.md](keres-story-fonts.md), checking one technical question:
does a downloadable story font have to ship bold, italic or both? Findings only; no code
was changed.

## Verdict

- **No, not universally.** Many decorative OFL faces are regular-only, and graph labels
  and regular-weight titles work fine with a single face.
- **Manuscript reading does use bold and italic**, and it uses them as *content marks*,
  not decoration. Ignoring them loses the author's formatting and literal meaning.
- The practical rule is therefore per surface, not a global "every font must have four
  styles" filter:
  - **Minimum for every registry font:** regular face with the glyph coverage below.
  - **For a font allowed on manuscript reading:** either ship real bold and italic faces
    (ideally bold-italic too) or explicitly accept synthetic/fallback rendering for the
    missing styles. Requiring all four real faces would exclude most display families.
  - **For graph labels:** only the regular face is required; Skia has no synthetic weight
    or slant. The `medium` call sites can fall back to the regular file, which drops a
    small emphasis difference, or pay for a second file.
  - **For titles/headers:** titles are drawn bold today, but a decorative display title
    can deliberately use the regular face — size and family already carry the hierarchy.
    If bold is preserved there, it needs a bold face or browser synthesis.

## Where bold and italic are actually requested

### Manuscript reading body — both, as real content marks

`apps/client/src/components/features/manuscript/MarkdownPreview/MarkdownPreview.tsx`
renders each span with:

- `fontWeight: span.marks.includes('bold') ? '700' : '400'`
- `fontStyle: span.marks.includes('italic') ? 'italic' : 'normal'`
- underline and strikethrough as `textDecorationLine`

The marks come from `ManuscriptMark` in `packages/shared/manuscript/ManuscriptDocument.ts`
(`bold`, `italic`, `underline`, `strikethrough`), and combined marks are supported
(`***both***` asks for 700 + italic at once). Underline and strikethrough need no font face;
they are decorations. Bold and italic do need a face, synthesis or fallback. The editor's
toolbar (`SceneBodyToolbar`) writes exactly these marks, so this is ordinary story content,
not an edge case. This also means the existing plan's phrase "manuscript and titles first
(pure family swap)" is inaccurate for read mode.

### Comments — regular body, italic excerpts

`CommentThreadModal.tsx` renders the comment body as plain regular text; excerpts and the
empty-state line use `fontStyle: 'italic'`. Comments carry no bold/italic markdown. A
display font on comments therefore needs regular, plus italic only if excerpts keep their
slanted styling.

### Manuscript titles and secondary headings — bold titles, italic auxiliaries

`ManuscriptScreen.tsx` uses bold (`700`) for titles and italic for loose/empty/event
labels; `ManuscriptIndexModal.tsx` uses bold for chapter/current-scene titles and italic
for a secondary line. `ScreenplaySceneHeader.tsx` pins Courier bold for the screenplay
slugline, which is a format rule and should probably stay outside a decorative override.
If the chosen font only ships regular, rendering display titles regular is a valid design
choice; otherwise bold (real or synthesized) is required.

### Graph labels — regular, no italic, optional medium

`useEdgeFont` in `apps/client/src/components/features/graphs/SkiaEdgeCanvas/useEdgeFont.ts`
and its web twin load a specific TTF into Skia. Callers use the regular face for story and
character graphs, location maps and stat labels; `BoardCanvas.tsx` and
`SketchCanvas.tsx` pass `medium = true` for 11px labels. Skia selects the loaded face
directly and does not synthesize bold or italic from it, and there is no italic label use.
So: regular is mandatory; a medium face is optional; italic is unnecessary.

### Wider UI (if ever included)

The broader surfaces mentioned as undecided (detail screens, collapsible cards, headers)
use `500`/`600`/`700` heavily (`packages` tokens in `apps/client/src/theme/tokens.ts`, plus
e.g. `SummaryCard.tsx` and `CollapsibleCard.tsx`) and occasional italics for hints and
empty states. Pulling them in would make bold support widespread; they should stay out
until the face policy is settled.

## What can be forced, and where it differs

- **Web (`react-native-web`):** CSS `font-synthesis` defaults to synthesizing missing
  weight and style. A regular-only face renders bold as thickened strokes and italic as a
  slanted (oblique) version. Setting `font-synthesis: none` would disable that and expose
  the fallback instead. It is usable but not the designer's real bold/italic letterforms.
- **Native React Native / `expo-font`:** there is no CSS-style global synthesis switch.
  A requested face that was not registered may be synthesized differently per platform or
  fall back to the system font, which silently drops the selected family. Each face should
  be registered and chosen explicitly, or missing styles should deliberately fall back to
  the default manuscript family. This needs a short iOS/Android check; do not assume
  `fontWeight`/`fontStyle` on a regular-only custom family works everywhere.
- **Skia:** no synthesis at all. Only the loaded file is drawn; faking emphasis would mean
  a manual skew/stroke transform, which is out of scope. Load a separate face file or use
  the regular one.

## Mandatory glyph coverage

Google Fonts' display catalogue often drops characters, so coverage must be checked
programmatically when a descriptor is added, not assumed from the family page.

- Latin letters in both cases and **Portuguese diacritics**: `á à â ã é ê í ó ô õ ú ü ç`
  and their uppercase forms (the app ships English and Portuguese; stories can contain
  either, and user prose can contain more). Latin Extended-A is the safe baseline.
- Digits `0-9` — ordered list markers and numbers in prose.
- Bullet `U+2022` — `MarkdownPreview` hardcodes it as the bullet-list marker.
- Punctuation the help text and prose invite: em dash `—` (recommended for dialogue in
  the manuscript help), ellipsis `…`, curly single/double quotes `‘ ’ “ ”`, plus ASCII
  punctuation and space.
- Missing glyphs can fall through to the fallback stack on web, but native fallback
  behaviour should be checked; a decorative face missing basic punctuation produces a
  visibly mixed line.

## Suggested clarification for the main audit

Add a per-surface requirement table and replace "pure family swap" for manuscript reading
with an explicit decision: ship real bold/italic where available, and define whether a
regular-only font is allowed on reading (then synthesise on web and fall back on native
for marked spans). That choice belongs in the font descriptor/registry rules, not in each
component.
