# Keres screen flow

> The real navigation lives in `apps/client/src/navigation/`. This document summarises what is there, not the other way round; if they diverge, the code wins. The drawer menus are built by `navigation/drawer/mainDrawerMenu.ts` and `navigation/drawer/storySelectionMenu.ts`.

Screens in React Navigation work through stacks. The main system is a drawer on top of several nested stacks, and the drawer is a grouped menu (groups remember being open or shut, per story).

`AppNavigator.tsx` is the root and switches between five root screens, according to the app's state: `ColdInstall` (`ColdInstallStack`), `LegalUpdate` (re-agreement with a changed app terms text), `RequiredAccount` (the hosted web client only, when its server asks for an account before anything else: the registration form locked to that server, no way past it), `StorySelection` (`StorySelectionStack`) and `MainSystem` (`MainSystemDrawer`).

## Root 1 - Cold Install

- The welcome / initial setup (`ColdInstallStack`): a guided preferences step (language, light/dark theme, story date format, 24-hour clock, literary devices, tutorials and contextual help — skippable, defaults kept, and never the experimental music tools), then the local username, the app terms and privacy policy (each must be opened and agreed to before **Proceed** opens; rows show which are accepted and a note lists what is still missing).
  - Behind the scenes the system initialises the local database, populating the necessary tables (`ClientSettings`, etc.).
  - Once that is done, it moves on to Story Selection.

## Root 3 - Story Selection (`StorySelectionStack`)

A drawer with the list of stories on top, then groups:

- **Stories** (`StorySelectionScreen`): lists all the user's stories and which server each is linked to (or none, if offline-only). Story creation (`StoryFormScreen`) asks how to begin (the medium of the first work), whether the story is adults-only (+18) and its `type` (`linear`/`branching`); editing restricts some fields.
- **Create** group: packs (`PacksDrawer`: `PackList`, `PackForm`, `PackBrowse`, `ShippedPacks`), example stories (`ExampleStories`) and story import from a package file (`ImportStory`).
- **Server** group (absent in a serverless build): servers, the showcase, news and friends.
  - Showcase (`ShowcaseDrawer`: `ShowcaseBrowse`, `ShowcaseStory`, `ShowcaseAuthor`, `ShowcasePack`, `ShowcasePostDetail`): a server's public site inside the app — the catalogue door: works to browse and pick up. `ShowcaseBrowse` is the root and aggregates every readable server (registered, visited, and the default): underlined Stories, Authors and Packs tabs (sticky, with the search and filters), search and facet filters counted across the servers, active-filter and server chips, and stories as portrait-covered entries; `ShowcaseStory` has the password gate and, per version, read online, package, manuscript and import a copy; `ShowcaseAuthor` and `ShowcasePack` show an author's page and a pack (with its install). There is no paste-a-link field: a server without an account is added as a guest in Server management. Shortcuts into it: `ServerDetail` and `FriendDetail` (which opens the friend's author page and stories there, under the showcase's lists).
  - Timeline (`TimelineDrawer`: `TimelineBrowse`, `ShowcasePostDetail`, `TimelinePostCreate`): the server posts read inside the app — the reading door, kept unlike the catalogue: `TimelineBrowse` is the root and aggregates every readable server, Timeline first and official News after it, newest first, as articles (byline with server and `@author`, title, excerpt, banner cover, reactions) under underline tabs, with author and server filters. The drawer header names the tab on show (Timeline or News); on the Timeline tab, with a signed-in server, a `+` in the header opens `TimelinePostCreate` — the post editor (`NewsPostEditorScreen`, shared with My posts) with the server picked there, its title and text, and media only when the post carries it. The selected server's plan is asked from the API first and shapes that screen alone (daily posts, images per post, media bytes and storage; the server enforces the same ceilings on save and publish). A new official post puts a dot on the drawer entry until it is opened.
  - Servers (`ServerManagement`, `ServerDetail`, `ServerRegistration`, `ServerReLogin`, `ServerPlan`, `ServerPaymentHistory`, `ServerVerification`, `Conversation`, `MyProfile`, `PublicProfile`, `MyNewsPosts`, `NewsPostEditor`, `ChangePassword`): the screen opens on the default server (the official one, or the server that serves the hosted client) - an invitation to register there when there is no account, the server's own row once there is - and lists the other servers below it. Below them, the servers the person only visits (`guest_servers`, no account): adding one as a guest there - asked first whether its public site is on - saves a visit that then joins the aggregated Showcase and News lists, and removing it forgets the address on this device. A registered server whose saved session can no longer renew itself carries its own re-login button on its management row (labelled on wider screens, icon-only on compact ones), opening `ServerReLogin` in this stack; the story list's expired-session card lands on the same screen. Adding a server by address (the `+` and the button) exists only while *Allow community servers* is on in Settings; without it the registration form is locked to the default server. A device with no account also gets a bar over the story list, until it is answered once, saying that synchronization and collaboration need one. The list shows each registered server compactly (address, user and `@tag`, last sync, and whether it answers); opening one shows `ServerDetail`, which has everything that can be done with it - the `@tag` (inline), the plan with its use and the person's own stories there with their entity count, plan and payment screens (only when the server sells plans), finishing the age check, messages to its administrators, profile and avatar, the author page (biography, links and palette shown on the server's public showcase), password and recovery codes, terms and privacy as accepted, *Download my data*, *Delete my account*, the connection and removal. Registering a remote Keres server (login/password) is how stories get sent/linked to it.
  - Friends (`FriendshipList`, `FriendshipForm`, `FriendDetail`) and messages (`MessageInbox`, `Conversation`): friendships live per server; the inbox has one line per conversation over every server. Messages are online-only: the server is the only copy.
- **Footer**: help (`HelpDrawer`) and app settings (`SettingsHome`, `Credits`): theme, language, terms and privacy, guided tours, the music tools switch, reset.

## Root 4 - Main System (`MainSystemDrawer`)

A grouped menu gives access to every module of the story, with one stack per module. Groups and leaves, in order:

**Search** (above the groups): **Global Search** (`GlobalSearch`) - a single field that searches by text in any table and any searchable field (native or custom attribute), with results grouped by entity type and labelled with their arc; tapping a result navigates straight to that entity's detail (`utils/entity/entityNavigation.ts`).

1. **Write** (open by default)
   - **Dashboard** (`MainDashboard`) - works as cards, a twelve-tile story overview and shortcuts; the label can show the story's own title.
   - **Narrative elements** (`NarrativeElementsStack`) - chapters, events, scenes and choices. Expanding a chapter shows its scenes; linear stories use the scene order and branching stories use layers. The stack also hosts the scene editor (`SceneEditor`), scene pages (`ScenePages`), scene music (`SceneMusic`), campaign `NewSession`, `FountainImport`, and the header opens the timeline/Gantt in linear stories (`StoryTimeline`) and the choice map in branching ones (`ChoiceView`).
   - **Manuscript** (the same stack: `Manuscript`, `ManuscriptExport`) - the compiled text, with options per format.
   - **Share** (`StoryShare`: `StoryShareIndex`, `StoryPublish`, `ManuscriptExport`) - publish a work to a server or export the story.
2. **Components** (open)
   - **Characters** (`CharactersStack`, with the relation graph `CharacterRelationView`), **Locations** (`LocationsStack`: list, detail, form, `LocationView` graph, `LocationMapList` and `LocationMap`), **Items** (`ItemsStack`, with item journeys), **Plots** (`PlotsStack`) and **Stats** (`StatsStack`, only visible when `Story.statSystem` is on: list, ladder, comparison, ranking). The entity labels follow the story's vocabulary.
   - `PlotsStack` holds Plot list/detail/form, `PlotMatrix`, `PlotProgress` and the linear-only `PlotReader`, and for branching stories also Routes (`Routes`, `RouteForm`, `RouteDetail`, `RouteSteps`, `RouteReader`, `RouteTimeline`) and `StoryNavigator`.
3. **World** (shut by default)
   - **World pieces**: "All" and one leaf per category (`WorldRulesStack`: rules, people, mythology, knowledge, fauna, flora) and **Calendars** (`CalendarsStack`: `StoryCalendarList`, `StoryCalendarForm`, `StoryAgenda`).
4. **Material** (open)
   - **Gallery** (`GalleryStack`), **Boards** (`BoardsStack`: `BoardList`, `BoardCanvas`), **Sketches** (`SketchStack`: `SketchList`, `SketchCanvas`) and **Songs** (`SongStack`: `SongList`, `SongEditor`).
5. **Organize and review** (shut by default)
   - **Notes** (`NotesStack`), **Tags** (`TagsStack`), **Story Analysis** (`StoryAnalysisStack`: the report and `StoryEntityCount`), **Comments** (`CommentsStack`), **Operation Logs** (`OperationLogStack`, an auditable history of synchronized changes) and **Story devices** (`StoryDevicesDrawer`, visible when the app setting is on).

**Footer**: **Story settings** (`StorySettings`: general, appearance, collaboration, vocabulary, custom attributes, suggestions; `StorySettingsStack`), **Help** (`HelpDrawer`) and **Story selection** (`StorySelection`) - the "back" item: it resets the root stack to the story list, without being stacked in the navigation history.

The Arcs (works) of the story are listed and edited from the dashboard (`ArcsStack`: `StoryArcList`, `StoryArcForm`), and the drawer can switch the active Arc when there is more than one; chapter/event lists and the timeline follow that filter.

### The per-entity screen pattern (Characters, Locations, Items, Item Journeys, Tags, World Pieces, Notes, Chapters)

Each entity has its **own** set of dedicated screens:

- **List** (`<Entity>ListScreen`) - a contacts-style list, with text search (matches highlighted), a tag filter, sorting, a favourites filter, and an **Advanced Search** button (`AdvancedSearchModal`) that exposes every searchable field of the entity (native + the story's custom attributes, if there are any). Implemented on top of the generic `GenericFilterSortList` component, which is reused by every entity - the genericity is in the *list component*, not in a *screen* behind it.
  - Tapping an item opens that entity's Detail screen with the `id` as a parameter.
- **Detail** (`<Entity>DetailScreen`) - it displays all the entity's fields in tabs (Details, Relations, Other), its relations (tags, anchored notes, linked gallery, mentioned-in backlinks, relations with other entities according to the type), and an edit button (a pencil) in the header that leads to the Form.
- **Form** (`<Entity>FormScreen`) - creation and editing use the same screen; it includes the custom fields defined in Custom Attributes, where applicable.

Exceptions to the pattern:
- **Locations** have a **graph** screen (`LocationGraphScreen`) and **maps** (`LocationMapListScreen`, `LocationMapScreen`). The choice map (`ChoiceViewScreen`) is a Narrative elements tool in branching stories.
- **Character Relations** have no Form of their own (creating/editing a relation happens from a Character's Detail screen) - they have a List and a Graph.
- **Gallery** does not follow List→Detail→Form: it is a grid of imported media (`GalleryListScreen`, visual cards instead of list rows) with one Detail screen per item (`GalleryDetailScreen`); "creation" is the file import flow, not a form of fields.
- **Boards, Sketches and Songs** are lists that open a dedicated editor (canvas or lead-sheet editor) instead of Detail/Form pairs.
- **Custom Attributes** (Story Schema) has a field List and Form inside Story settings, but no "Detail" - the field itself has no visualization separate from editing.
- **The Operation Log** is read-only: it has a List and a Detail, with no Form.
- **Comments** are cross-cutting: they can be opened beside a field on the detail screen and also appear in the centralised list; they have no entity form of their own.
- **Stats** are a story feature, not an ordinary entity: they have their own list, form, ladder, comparison and ranking screens; the character's detail/form concentrates modes and values.
- **Plots** follow List→Detail→Form only for the plot's own fields. The Plot form also owns N:N Scene membership (`PlotScene`) and its one-line notes. `PlotMatrixScreen` and `PlotProgressScreen` use linear order for linear stories and labelled graph distribution for branching stories; `PlotReaderScreen` remains linear-only.
- **The presence/journey matrix** is opened from the Character or Item lists or details. It compares character presence or item journeys across the scenes of linear stories.
- **Scenes** have no drawer entry or list of their own: they appear nested in the chapter, but keep a Detail and Form inside `NarrativeElementsStack`.

## Help

The **Help** entry is available in the main menu and in a story's menu. The index is searchable and every mapped screen shows a contextual help icon that opens the corresponding page. Guided tours anchor to screen elements (see "Guided tours" below).

## Guided tours


Short first-open tours, one per screen. The rationale and the rollout history are in the
commits that introduced them (`git log -- apps/client/src/guides`); this note is the
how-to for adding the next one.

### Rules (from the onboarding research)

- At most 4 steps per tour, one idea per step, benefits over feature lists.
- Skip is always visible; finishing or skipping marks the tour seen.
- Drawer guidance uses semantic groups (max 3 per drawer), never item by item —
  and only the two entry tours walk the drawer at all. Later tours stay
  screen-only so the drawer is toured exactly once.
- No tours in ColdInstall (no settings row yet), AppSettings (the control
  panel), Help, or Detail/Form screens — except creation forms on the
  first-story trail.
- ColdInstall has no tour because the settings row that remembers tours does not exist yet.
  It has its own four-step welcome instead (what Keres is, where things live by build, the
  guided preferences, the name), shown whenever there is no profile; nothing is persisted until
  the profile is created with the choices (or the defaults, when skipped). Only the name, terms
  and privacy gate **Proceed**; the preferences step can be skipped at any point. Its copy per
  build lives in `components/features/welcome/welcomeContent.ts` (the choices themselves in
  `components/features/welcome/WelcomePreferences.tsx`), and the build itself comes from
  `utils/platform/clientFlavor.ts`.

### Adding a tour

1. Register the guide in `apps/client/src/guides/registry.ts`, keyed by route
   name (the same vocabulary as `screenHelpPage`). Keep 1–4 steps; point
   `helpPageId` at the matching help page.
2. Place anchors with `useGuideAnchor(id)` on host `View`s
   (`collapsable={false}` on Android). Screen ids come from `screenAnchorId`,
   drawer entries from `drawerAnchorId` (already registered per item by
   `AnchoredDrawerItemList`). Steps without measurable anchors degrade to a
   card — by design, not by accident.
3. Call `useScreenTour('<route>')` in the screen. For creation-only tours,
   resolve edits to an id with no guide (see `StoryFormScreen`).
4. Write the copy in `en.json` + `pt.json` (`tour_*` keys, alphabetical) and
   run `bun run locales:audit` from the repo root.
5. Cover the wiring: extend `test/guides/registry.test.ts` keys, and mock
   `useScreenTour` in the screen's test with a called-with assertion.

### Plumbing

- `state/guideStore` holds the playing tour; `components/.../GuideHost`
  (mounted once in `App.tsx`) renders the overlay: a touch-blocking backdrop,
  a 4-view spotlight mask, and the card. The card renders first; the
  spotlight is an enhancement.
- Persistence is `client_settings.show_tutorials` + `seen_tutorials`
  (`{version, seen[]}`, plus the `firstStory` trail object), mirrored in
  `userSettingsStore`. `AppSettingsScreen` owns the switch and the reset.
- Dismissing is recorded twice: synchronously in
  `guideStore.dismissedGuideIds` (otherwise the focus effect re-fires before
  the database write lands and replays the tour), then durably via
  `useGuidePersistence`. A failed write undismisses so the tour can show
  again; the tutorials reset and `resetAllClientStores` clear the session
  record.
- "Later" (`snoozeTour`) only closes the card: `snoozedGuideId` blocks the
  reopen while the focus lasts, and `useScreenTour` lifts it on blur, so the
  tour returns on the next visit without ever being marked seen.
- The first-story trail is entered from a persistent banner on
  `StorySelectionScreen` (visible with or without stories until done or
  dismissed) and completes on the first dashboard arrival.
- Showcase captures set `showTutorials: false` in `prepareShowcase`, and
  `useScreenTour` also refuses to start under a showcase request.
