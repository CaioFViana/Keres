# Narrative structure: chapters, scenes, events, anchors, plots, routes and choices

This document describes how Keres's narrative objects connect. It is a reference for the model and its behaviour: the names can change through the story's Vocabulary, but the types, ids, synchronization and rules below stay the same.

## Overview

```text
Story
├── Chapter / Event (editorial containers)
│   ├── Scene (narrative and temporal unit)
│   └── ChapterAnchor (when the container happens on the timeline)
├── Plot ──< PlotScene >── Scene       (plot: N:N membership)
└── [branching]
    ├── Scene ── Choice ──> Scene      (reading graph)
    ├── ChoiceCheckGroup ─< ChoiceCheck (when a choice is available)
    ├── Scene / Choice ── Effect        (changes the simulation state)
    └── Route ──< RouteStep              (an authored path through the graph)
```

One scene can belong to a chapter, to several plots, to a route and to several choices. These relations answer different questions; none of them should stand in for another.

## The story's three axes

There are three independent ways to organize the same narrative.

| Axis | Question it answers | Main objects |
|---|---|---|
| Editorial | "In what order does the author present this?" | Chapter, Event and the Scene `index` |
| Temporal | "When does this happen in the universe?" | gap, duration, start date, calendar, fixed date and ChapterAnchor |
| Causal / reading | "Where can the reader go?" | Choice, checks, effects and Route |

For example, a flashback can be the fifth chapter in editorial order, happen before the first chapter on the timeline and be reachable through one specific choice in the graph. That is valid, and it is exactly why the axes do not share a single "order".

## Chapter and Event

`Chapter` and `Event` use the same persisted container, told apart by `type`:

- **Chapter** groups scenes and stands for the ordinary editorial organization of a story.
- **Event** stands for an occurrence, period or historical layer that can cut across scenes or exist only as temporal context.

Each type has its own index space. The chapters' index forms the editorial spine used by the linear timeline; the events' index serves the author's organization and does not claim a universal chronology. Scenes may have no chapter: fragments, studies and narrative notes do not have to be forced into a container.

A chapter or event can exist without an anchor. It then does not declare when it takes place, and remains useful as editorial or thematic structure.

## Scene: the fundamental unit

A `Scene` is the smallest narrative unit the system measures. It can have:

- an optional Chapter and an `index` within the editorial organization;
- an optional Location;
- `gap` + unit: the interval between the end of the previous scene on the spine and the start of this one;
- `duration` + unit: how long the scene itself lasts;
- an optional fixed date (`calendarDateOverride`), in normalized coordinates, tied to the internal Gregorian calendar or to a custom calendar;
- start/end markers and descriptive content.

In a linear story, scenes of consecutive chapters form the **temporal spine**: gap, start, duration and end are computed cumulatively from the Story's initial date/time, when there is one. A Scene with a fixed date is an explicit exception to that relative reading for that scene; the value is stored as coordinates, not as month/era text, so that it survives calendar renames.

`gap` is not an absolute date. It keeps describing the relative narrative interval. Dates, calendars and anchors only offer ways to interpret or position that spine.

In a branching story, the choice graph does not invent a chronology. The temporal screens use the editorial spine that is available; an author should not infer that two scenes on different branches happen in sequence just because a Choice points from one to the other.

## ChapterAnchor: placing a container in time

`ChapterAnchor` does not anchor a Scene. It anchors a Chapter or Event to one or more stretches of the scene spine.

Each anchor defines:

- the container (`chapterId`);
- a start point: Scene + position `start`, `middle` or `end`;
- an optional offset, negative included, in a time unit;
- an optional end point, with the same structure.

Without an end point the stretch stays open and the duration is read from the container's own scenes. With an end point it declares an explicit interval. A container that pauses and resumes can have several stretches, ordered by `order`; an open stretch cannot coexist with another one of the same container, because there would be no way to tell where to split its contents.

Use an anchor to state, for instance, "this war began 300 years before Scene A" or "this flashback chapter takes place between the middle of Scene X and the end of Scene Y". It does not reorder scenes, does not change a Choice and does not write a new date onto the reference scenes.

## Plot and PlotScene: a plot is not a path

`Plot` is a thematic/narrative line: a romance, a conspiracy, a character arc, a mystery and so on. It works in both linear and branching stories.

A scene joins a plot through `PlotScene`, an N:N relation with:

- `plotId`;
- `sceneId`;
- a required short note explaining that scene's role in the plot.

A scene can belong to several plots, and a plot can start empty. In a linear story the membership can be read by following the editorial order; in a branching one the interface shows the distribution over the graph, without pretending there is a single reading order.

A Plot does not pick transitions, does not limit Choices and is not a Route. The Plot answers "what is this scene about in this narrative line?", not "which path did the reader take?".

## Choice, checks and effects: the branching graph

A `Choice` is an explicit edge:

```text
Source Scene (sceneId) ── Choice: text ──> next Scene (nextSceneId)
```

It exists only in branching stories. Linear stories advance by scene order, with no explicit Choices.

### Availability of a choice

A Choice can have groups of conditions (`ChoiceCheckGroup`).

- Inside a group, checks combine with **AND** or **OR**.
- Between groups of the same Choice, every group must pass (**AND**).
- A check in `enable` mode passes when its condition is true.
- A check in `block` mode passes when its condition is false; if the condition becomes true, it blocks the Choice.

Checks can evaluate:

- the number of visits to a Scene;
- the presence/absence of an Item in the simulated inventory;
- the set/unset state of a named trigger.

`Effect` is the side that writes that state. A Scene or Choice can grant/remove an Item or set/unset a trigger. When the story is simulated, entering a scene records the visit and applies the scene's effects; picking a Choice applies its effects. That state is transient to the Navigator or Reader: it does not change the Story's data, real items or persisted triggers.

### Choice management and conversion

The `Choice` entity (`id`, `sceneId`, `nextSceneId`, `text`, timestamps) always connects scenes to scenes: there is no smaller "moment" inside a scene that a choice could start or end at. `Story.type` decides how choices are managed (in `StoryService.convertStoryType`/`checkLinearCompatibility`, `apps/client/src/services/storymanagement/story-lifecycle/storyTypeConversion.ts`):

- **Linear:** no `Choice` row ever exists. Navigation follows the scenes' `index` within each chapter (`SceneService.getPreviousNextScenes`); there is no explicit edge between consecutive scenes.
- **Branching:** choices are created, edited and deleted explicitly, and navigation follows them, not the `index`.
- **Linear → branching:** always allowed. An explicit choice is generated for each pair of consecutive scenes (by `index`, within each chapter), including the "bridge" choice from a chapter's last scene to the next chapter's first, which preserves the sequence between chapters as editable data.
- **Branching → linear:** only when the graph is a simple sequence — no forks, no convergences, no cycles, no scenes disconnected from their chapter, and no chapter-crossing choices outside the last-scene → first-scene pattern. Scenes are then reindexed following the chain and every choice is deleted.

## Route and RouteStep: a verifiable authored path

A `Route` belongs only to a branching story and stands for a possible path the author wants to name, review or offer to the Reader. It is neither a save game nor a Plot.

`RouteStep` records a **visit**, not just a Scene:

- `position` is continuous, from 1 to N;
- `sceneId` is the visited scene;
- `selectedChoiceId` is the Choice taken when leaving it;
- on the last step, `selectedChoiceId` is `null`.

Storing steps instead of a list of scene ids makes loops unambiguous: a route can visit the same Scene more than once. Validation confirms that each Choice exists, leaves the step's scene and arrives at the next step's Scene. Invalid routes are not deleted automatically: they remain the author's historical intent and are shown as needing review.

The Story Navigator uses the same check/effect rules for a shallow simulation. The visited path can become a Route; the simulated state of items and triggers is not saved in the Route.

## Stats: measuring characters on author-made axes

An optional system, turned on per story (`Story.statSystem`, default off; off hides the menu item and panel but deletes nothing), with `Story.statNotation` (`'letter'` shows the tier label, `'number'` the value) choosing the display. Both synchronize with the `Story`.

| Entity | What it is | Own fields |
|---|---|---|
| `Stat` | A measurable axis | `name`, `isPrimary`, `order` |
| `StatStrength` | A tier of the value ladder | `statId` (nullable), `label`, `minValue` |
| `StatRelation` | A stat's value for a character | `characterId`, `modeId` (nullable), `statId`, `value` |
| `Mode` | An alternative form of a character | `characterId`, `name`, `modeChanges`, `order` |

Only primary stats become radar axes: at most **12** (`MAX_PRIMARY_STATS`), and the chart needs at least **3** (`MIN_PRIMARY_STATS_FOR_CHART`); secondary stats are a text list only. A `Mode` with no row of its own for a stat inherits the normal mode's value (marked inherited in the UI); writing a value stops inheriting, clearing returns to inheritance — the rule lives in `apps/client/src/utils/stats/statValues.ts`. Deleting a mode deletes its own values with it.

**The tier ladder.** Each tier stores only its floor; its interval is `[minValue, next floor[`, and the ladder always opens at zero (`sortLadder` inserts an implicit tier when the lowest starts above 0). A null `StatStrength.statId` is the story-default ladder; a filled one is that stat's override. Numeric notation uses the same table (the label is the number itself). On the radar, ring *k* of *n* sits at radius `k/n` and a value inside a tier at `(k + fraction)/n`; above the top tier a reserved 20% band (`OVERSHOOT_RATIO`, dashed outer ring) shows "above the scale" without rescaling. The character form draws the same ladder as a numeric tier bar with a label badge, so a bare number also says which tier it fell into.

**Invariants.** Postgres NULLs are distinct, so the guarantees live in the sync handlers (which raise `SyncConflictError` for the resolution screen) and are repeated client-side as immediate form errors: no two tiers with the same floor on one ladder, no two values for one `(character, mode, stat)`, no 13th primary stat, and no foreign keys to missing or cross-character rows.

**Where it is.** Pure maths in `packages/shared/graphs/stats/` (`statLadder.ts`, `statRadarLayout.ts`, `statRadarSvg.ts`, `statLadderBarLayout.ts`), so the interactive chart and the exported SVG — and the showcase's — always agree. Screens in `apps/client/src/screens/stats/` (list, form, ladder, comparison, ranking); on the character, the detail panel displays and the form edits (`CharacterStatPanel`, `ModeManager`, `CharacterStatValuesEditor`). The four collections entered the export format in **V5** (`CURRENT_STORY_FORMAT_VERSION` is now 12); the `V4 -> V5` migration materialises empty lists with `statSystem` off.

## Practical examples

### Linear story with a flashback

1. The chapter "Return" is chapter 5 in editorial order.
2. Its scenes have ordinary gaps/durations for reading.
3. A ChapterAnchor places it 20 years before Scene 1.
4. The Plot "Origin of the conflict" includes two scenes of that chapter and one present-day scene.

The reader still meets the flashback at the chosen editorial point. The timeline explains that it happens earlier; the Plot explains why the three scenes belong to the same arc.

### Branching story with a route

1. Scene A has Choices to B and C.
2. The Choice A → B requires the trigger `hasKey` to be set.
3. The earlier scene, or the Choice that finds the key, has the effect `triggerSet(hasKey)`.
4. The Route "Escape through the archive" records A, the Choice A → B, B and so on.

If the Choice is changed to point at D, the Route is not silently rewritten. Validation reports that it no longer represents a valid path, and the author can adjust it consciously.

## Quick-pick rules

| If you want to… | Use… |
|---|---|
| Group scenes the way the reader meets them | Chapter |
| Record an occurrence/period that can cut across the story | Event |
| Measure what happens and how long it lasts | Scene + gap/duration |
| Say when a chapter or event happened relative to the story | ChapterAnchor |
| Show a scene's role in a thematic arc | Plot + PlotScene |
| Create a reading fork | Choice |
| Restrict a Choice by narrative state | ChoiceCheckGroup + ChoiceCheck |
| Change the state that checks use | Effect |
| Declare one possible path from end to end | Route + RouteStep |

## Persistence and synchronization

Every object in this document is a synchronizable entity of the Story. They take part in export and import, the operation log, tombstones and conflict resolution. Relations such as `PlotScene`, `RouteStep`, `ChapterAnchor`, checks and effects are not disposable interface details: they are authored data and must travel with the Story when it leaves or returns to the device.

For the screen flow, see [screen_flow.md](screen_flow.md).

## Appendix: example story feature matrix

What each bundled example deliberately demonstrates.

The bundled stories are both a public-domain starter catalogue and a stable source of import/export
fixtures. Each package must contain every collection of the current full-story format, even when a
collection is empty because it does not fit the story. The matrix below decides where a feature is
shown with real data; it prevents new features from being silently absent from the catalogue.

### Shared baseline

Every example demonstrates chapters, scenes, scene timing, characters, locations, location
relations, items and journeys, world rules, notes, tags, suggestions, comments, see-also links,
favourites, custom fields, attributes, stats, modes, effects and a linked gallery item. Story
settings are written explicitly rather than relying on schema defaults.

Every package also includes all export collections, including empty ones where a feature is not
applicable. English and Portuguese copies keep the same identifiers and graph structure.

### Narrative-specific showcases

| Story | Narrative type | Features deliberately demonstrated |
| --- | --- | --- |
| Alice in Wonderland | Branching | Choice graph, AND/OR conditions, effects, and a board that connects characters, scenes, items and an editorial note. Two public-domain songs the characters sing (`songs`, `sceneMusic`): Alice recites part of one (a named section), the Hatter sings the other whole, with chords, key, tempo and meter. |
| Beauty and the Beast | Branching | Choice graph and a location map of the castle, with location pins and the story's containment/connection relations. |
| Cinderella | Linear | Primary custom calendar, starting date and time, chapter anchors, calendar-aware scene timing, and a `story_date` custom attribute. |
| Goldilocks and the Three Bears | Linear | The normal Gregorian timeline: explicit epoch day/time with no custom calendar, keeping normal-date behavior visible. |
| The Little Mermaid | Linear | Location map of sea and shore locations, including navigable location pins and their real relations. |
| The Tale of the Bamboo Cutter | Linear | A non-primary parallel calendar with a backward era, including years before its era boundary. |

### Media rule

Bundled examples are installed from JSON, whereas image/video/audio bytes belong to the ZIP media
path. They therefore demonstrate gallery metadata through external links and gallery relations,
but do not claim to bundle local bitmap files. The API export/import round-trip fixture owns the
separate guarantee that a location-map image and its gallery identifier survive remapping.

### Maintenance rule

When a new entity, story field, or export collection is added, update this matrix, the example
generator, and the catalogue test in the same change. A current-format bundled example must never
depend on a legacy optional collection or an implicit schema default.

### Sketches and scene pages

The bundled examples carry `storySketches` and `scenePages` as empty collections. A sketch is drawing
data and a scene page points at a sketch or at a gallery image; the bundled stories ship no bitmaps
(see the media rule) and none of them is a comic or a storyboard, so there is nothing real to show.
`cloneExampleStory` still maps both collections, and the API export/import round-trip fixture owns
the guarantee that a scene page survives remapping, with a sketch and with a gallery image, and that
a page whose image is gone keeps its text.

### Songs

`songs` and `sceneMusic` are filled for Alice only (`scripts/lib/buildExampleStorySongs.ts`): "How Doth
the Little Crocodile" and "Twinkle, Twinkle, Little Bat" (Carroll, 1865), each sung in a scene, the
first only in part. The Portuguese words are a free rendering written for the catalogue. The other
stories carry the collections empty; a link to a recording would need a Gallery medium, and the
bundled stories ship no audio (see the media rule). `cloneExampleStory` maps both collections.

### Arc medium

Every example's default arc is a prose work (`medium: generic`, no vocabulary, author or cover of its
own), so a bundled story reads exactly as it always has. The other forms of a work (screenplay, comic,
storyboard, tabletop campaign) are demonstrated by the shipped packs and the help pages, not by
bundled stories.

## Appendix: entity catalogue and diagrams

The narrative objects above (Chapter/Event, Scene, ChapterAnchor, Plot, Choice, Route, stats) are
described in the body of this document. This catalogue records the remaining entities in one place,
each as it is persisted in `packages/shared/entities`. Every synchronizable entity carries a
`version` field — the OCC base of [sync.md](sync.md).

- **Story** — the main table: `title`, `type` (`'linear' | 'branching'`), `description`, `genre`,
  `language`, `author`, settings. `userId` is the owner; the client-only `serverId` says which
  remote server the story is linked to, `null` meaning strictly local/offline.
- **User** — a single login may own any number of stories, with no story's tables leaking into
  another's. On the client, the local `User` table is a **cache of reference data** (remote users
  referenced by owned/interacted stories: `id`, `username`, `displayName`, `avatarUrl`, `version`),
  maintained by sync so referential integrity holds offline — not a copy of every server user and
  not a friend list.
- **Character** — the story's people; no story exists without characters.
- **Location** — general information about a place.
- **StoryArc** — the Story is the universe; an Arc is one work inside it (a book, a film, an issue,
  a season, a campaign module), with a `medium` (`generic`, `screenplay`, `comic`, `storyboard`,
  `campaign`: an output profile, never a data rule), optional vocabulary, author, cover
  (`coverGalleryId`) and page format; publishable on its own. Every story has a default Arc.
  Rationale: [arc_medium_plan.md](../legacy/arc_medium_plan.md).
- **StoryCalendar** — a story-owned custom calendar (months, eras, seasons, moons, negative years,
  time of day). Scenes and containers keep relative gaps or declare a calendar-coordinate override,
  stored independently of calendar labels.
- **Gallery / GalleryRelation** — `Gallery` is a media asset (image/video/audio) identified by
  content hash; `GalleryRelation` links it (N:N, `ownerId` + `ownerType`) to any owning entity, so
  the same image can illustrate a Character, a Location, a Note, etc.
- **Board** — a freeform spatial canvas (entity pins, free notes, arrows that are not story
  relations) saved as one JSON document.
- **LocationMap** — a map over gallery image bases with positioned Location points, map-only
  markers and point-to-map navigation.
- **Sketch** — a drawing (strokes and fills, no persisted bitmap) saved as one compact document and
  snapshotted to the Gallery on demand. Format and decisions: [sketch_canvas_plan.md](../legacy/sketch_canvas_plan.md).
- **ScenePage** — an ordered page of a comic or storyboard scene: exactly one of a `Sketch` or a
  Gallery image, plus the page's text and a `contain`/`cover` fit. A page outlives its image
  ("media removed") and stays out of the manuscript until replaced.
- **Song / SceneMusic** — `Song` is a lead sheet (ChordPro-subset lyrics, optional translation,
  melody in a closed ABC subset, key/tempo/meter). `SceneMusic` links a scene to exactly one of a
  `Song` or a Gallery item (audio or link), with a `role` (`in-world` or `score`), a cue and the
  sung `sections`. See [ALBUM_MUSICAL_PLAN.md](../legacy/ALBUM_MUSICAL_PLAN.md).
- **CharacterScene** — who was where and when (presence in a scene).
- **CharacterRelation** — fixed relations between characters ("siblings", "Master/Slave", ...).
- **LocationRelation** — between two locations, with `relationType`: `contains` (directional,
  `locationAId` is the parent) or `connected_to` (an unordered pair).
- **TagRelation / NoteRelation** — the same polymorphic pattern as `GalleryRelation`: a generic
  join linking a `Tag`/`Note` to any entity of the story instead of a fixed FK column per type.
- **Comment** — a conversation attached to a field of a navigable entity: it points at a native
  (`fieldKey`) or custom (`fieldId`) field, preserves the content/excerpt seen at the time, and
  records author and criticality. Collaborators and authorised readers may comment; the comment
  list brings those conversations together.
- **SeeAlsoRelation** — a free, reciprocal link between compatible entities, without replacing
  tags or notes.
- **Item / ItemJourney** — `Item` is an object in the story (a weapon, an artefact, ...);
  `ItemJourney` is its possession/state history told scene by scene: in which `sceneId` it changes,
  to what `newState`, and optionally a new owner (`newCharacterOwnerId`).
- **Tag** — its own entity (`name`, `color`) plus the `TagRelation` join, instead of a fixed enum
  per field.
- **Note** — free writing, never forced into organisation; anchoring to zero or more entities goes
  through `NoteRelation`.
- **StorySchemaField / AttributeValue** — custom fields per story for the entities in
  `StorySchemaEntityType` (`Character`, `Location`, `Item`, `Scene`, `Chapter`, `Note`,
  `WorldRule`). `StorySchemaField` defines the field (name, key, `AttributeType`: text, long text,
  number, boolean, date or suggestion); `AttributeValue` stores one entity's value (`entityType` +
  `entityId` + `fieldId` + `value`, always text, encoded/decoded by `attributeValueCodec.ts`).
  World-rule `type` suggestions are scoped per section (`world_piece_type:<section>`).
- **Suggestion** — a per-story synchronizable entity (`storyId`, `type`, `value`) underpinning the
  reusable suggestion system: `type` names the native or custom source catalogue, so values
  entered in one source can be reused wherever that source is offered. Besides plain text, named
  lists and custom suggestion/suggestion-list fields.
- **Favorite** — a story or element highlighted for filters and lists; in shared stories its
  behaviour is defined by the story's settings.
- **StoryPublication** — an immutable package of one version of the story for the showcase,
  deliberately outside incremental synchronization and the operation log; its metadata describes
  the package and that version's public snapshot.
- **WorldRule / WorldPiece** — the persisted entity behind World Pieces: a `section` (rules,
  fauna, flora, mythology, people, knowledge and others) plus creator-owned types scoped to the
  section. See [WORLD_PIECES_PLAN.md](../legacy/WORLD_PIECES_PLAN.md).
- Beyond the story: **NewsPost** (server-only posts, see the feature inventory) and
  **guest_servers** (client-only visited addresses, see the feature inventory).

### Entity relationship chart

> A diagram of the story's content structure. Administrative and infrastructure entities are in the separate diagram below. `Suggestion` is the story's reusable suggestion catalogue. The publication appears dotted because it is a derived package, outside the incremental synchronization.

```mermaid
graph LR
    users --> story

    story --> characters
    story --> gallery
    story --> chapters
    story --> locations
    story --> world_rules
    story --> notes
    story --> tags
    story --> items
    story --> plots
    story --> plot_scenes
    story --> modes
    story --> stats
    story --> stat_strengths
    story --> stat_relations
    story --> story_schema_fields
    story --> attribute_values
    story --> comments
    story --> see_also_relations
    story --> favorites
    story --> effects
    story --> suggestions
    story --> story_arcs
    story --> story_calendars
    story --> chapter_anchors
    story --> routes
    story --> route_steps
    story --> boards
    story --> location_maps
    story --> sketches
    story --> scene_pages
    story --> songs
    story --> scene_music
    story --> operation_log
    story -. immutable publication .-> story_publications

    story_arcs --> chapters
    chapters --> scenes
    chapters --> chapter_anchors
    chapter_anchors -- start/end point --> scenes
    locations -- occurs on --> scenes

    routes --> route_steps
    route_steps --> scenes
    route_steps -- selected --> choices

    scenes --> scene_pages
    scene_pages -- exactly one of --> sketches
    scene_pages -- exactly one of --> gallery
    scenes --> scene_music
    scene_music -- exactly one of --> songs
    scene_music -- exactly one of --> gallery

    location_maps -- positions --> locations
    location_maps -- image bases --> gallery
    boards -- pins --> chapters/scenes/characters/locations/items/notes

    plots --> plot_scenes
    plot_scenes --> scenes

    scenes -- source --> choices
    choices -- target next_scene_id --> scenes
    choices --> choice_check_groups
    choice_check_groups --> choice_checks
    scenes --> effects
    choices --> effects
    choice_checks -- scene/item condition --> scenes
    choice_checks -- item condition --> items
    effects -- grants/takes --> items

    tags -- via tag_relations (polymorphic) --> chapters/scenes/characters/locations/items/notes/world_rules
    notes -- via note_relations (polymorphic) --> chapters/scenes/characters/locations/items/world_rules
    gallery -- via gallery_relations (polymorphic) --> chapters/scenes/characters/locations/items/notes/world_rules/songs

    characters --> character_relations
    character_relations --> characters

    characters --> character_scenes
    character_scenes --> scenes

    locations --> location_relations
    location_relations --> locations

    items --> item_journeys
    item_journeys -- occurs on --> scenes
    item_journeys -- may reassign owner --> characters

    characters --> modes
    characters --> stat_relations
    modes -- optional override --> stat_relations
    stats --> stat_strengths
    stats --> stat_relations

    comments -- fieldId --> story_schema_fields
    comments -- fieldKey or entityType/entityId --> chapters/scenes/characters/locations/items/item_journeys/notes/tags/world_rules/choices
    see_also_relations -- reciprocal --> characters/locations/chapters/scenes/items/item_journeys/world_rules/choices
    favorites -- user marks --> story/characters/chapters/locations/scenes/notes/world_rules/items/gallery/tags

    story_schema_fields -- defines custom fields for --> attribute_values
    attribute_values -- value for entityType+entityId --> characters/locations/items/scenes/chapters/notes/world_rules
```

### Administrative and server entity diagram

> This diagram separates administration, server configuration, auditing and publication from the narrative graph. Where a relation reaches story content, it points at the **Story diagram** node without repeating its internal entities.

```mermaid
graph LR
    users[User]
    tiers[Tier]
    registration_settings[Registration settings]
    recovery_codes[Recovery codes]
    api_logs[API logs]
    showcase_settings[Showcase settings]
    media_storage_settings[Media settings]
    subscriptions[Subscriptions and payment ledger]
    audit_events[Activity record]
    access_records[Sign-in records]
    messages[Messages]
    evidence_holds[Evidence holds]
    showcase_entry[Story publication in the Showcase]
    publication[Published version]
    story_diagram[Story diagram]

    users -- belongs to / receives limits --> tiers
    registration_settings -- default tier --> tiers
    users -- owns --> recovery_codes
    users -- subscribes to --> subscriptions
    subscriptions -- priced by --> tiers
    users -- sends / receives --> messages
    users -- appear in --> access_records
    audit_events -- may reference --> users
    evidence_holds -- keep a copy of reported --> story_diagram

    api_logs -- may reference --> users
    api_logs -- may reference --> story_diagram

    showcase_settings -- enables --> showcase_entry
    media_storage_settings -- defines the blob destination for --> story_diagram

    story_diagram -- may have --> showcase_entry
    showcase_entry -- owner --> users
    showcase_entry -- gathers versions --> publication
    publication -- owner at publication time --> users
    publication -- snapshot of --> story_diagram
```
