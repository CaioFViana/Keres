# Plan: AI web-research chat (BYOK, whitelist-filtered, filesystem-isolated)

**Status:** planned — not implemented. No code in this plan exists yet, and nothing in this
document is implemented by recording it here.
**Scope:** a research chatbot inside the existing Android/desktop client whose only job is answering
from web search results, under a user-configured domain whitelist, through the user's own provider
keys (Gemini,  [removido] or Grok, called directly), with no file-system access for the model at all.
**Discussion amendments recorded in this plan:** hybrid search works as a cascade (§6.2); the
adequate spend balance is 0-or-1 LLM calls per answered turn with deterministic evidence work in
the client (§9); web-search requests are budgeted and priced separately from LLM tokens (§8.3,
§9); seven real research questions are the Phase 0 acceptance corpus (§8.4); visual questions may
show app-fetched search images beside the text answer, never fetched or seen by the LLM (§8.5).
Token-estimate UI, in-chat provider switching/fallback chains and edit/regenerate affordances were
considered and are **not** adopted for v1 (§2).
**Sequencing gate:** implementation starts only after the sync-engine extraction
([`sync_engine_extraction_plan.md`](sync_engine_extraction_plan.md)) closes. That plan's phases 0–5
are delivered (see its §12 notes; its header still says 0–4) and phases 6–8 are pending. Phases 6–8
touch the same client surfaces this feature needs — `apps/client` services, locales, help content,
navigation, DB schema indexes, coverage floors — so starting here first would either collide with
that work or be built on shims that are about to be deleted. The Phase 0 spike in §14 is document-
and probe-only and may run at any time; every implementation phase waits for the gate.
**Companion documents:** [`FEATURE_LANDSCAPE.md`](../product/FEATURE_LANDSCAPE.md) (§4.1 "it has no
AI", §5 "AI assistance … requires an explicit privacy, cost and product stance" — this plan is that
stance), [`file_structure.md`](../structure/file_structure.md) (placement rules),
[`testing.md`](../structure/testing.md) (coverage floors and what to test first),
[`screen_flow.md`](../structure/screen_flow.md) (where a global screen can live),
[`sync_engine_extraction_plan.md`](sync_engine_extraction_plan.md) (§1.1: which tables are not sync
entities — this feature's tables are of that kind).

---

## 1. What exists today

There is no AI in Keres. `FEATURE_LANDSCAPE.md` records it twice: Keres "has no AI. The right
relationship is coexistence or integration, not feature parity" (§4.1), and "AI assistance as an
assumed feature" is deliberately not a priority because "it requires an explicit privacy, cost and
product stance" (§5). This plan proposes the narrowest feature that satisfies that stance:

- **User job:** a writer researching a factual question (history, geography, biology, a real-world
  detail for a scene) without leaving the app, gets an answer whose sources are only domains the
  writer already trusts — not whatever the open web, or a model left to judge credibility, returns.
  In hybrid mode the research still starts from those domains and expands only when they do not
  satisfy the question (§6.2); for visual questions the app can also show search-result images from
  the same sources beside the text answer (§8.5).
- **Boundary:** it is a research tool beside the story bible, not manuscript editing, not a story
  assistant, not a runtime. It never reads a story, never writes one (§3).
- **Model:** four local-only tables (conversations, messages, citations, image metadata) plus one singleton settings row (§10). No synced entity, no
  shared contract, no server table.
- **Topology:** none. Conversations are flat; there is no story spine, graph or chronology.
- **Lifecycle:** create/read/delete conversations on one device. Sync, conflict, export, import,
  clone and story-type conversion: deliberately none, and that absence is structural, not an
  omission (§11).

Everything the feature needs already has a precedent to follow rather than a new invention:
device settings live in one row (`clientSettings`, §10), secrets live outside SQLite in
`TokenVault` (`expo-secure-store` on native, Electron `safeStorage` behind the `keresAuth` bridge
on desktop), local-only tables without sync machinery already exist (`editorDrafts`), and app reset
already has a place that forgets outside-database state (`LocalDataReset.ts`).

---

## 2. Goals and non-goals

### Goals

- A chat that answers **only** from 3–5 short, clean search excerpts fetched that turn, cited by
  number, with every displayed link traceable to a result the app itself returned that turn.
- **BYOK:** Gemini,  [removido] and Grok over their direct HTTPS APIs, keys supplied and paid for by the
  user, stored outside the database, never sent to a Keres server.
- **Deterministic trust:** a user-configured domain whitelist enforced in app code before and after
  the model call, in strict or hybrid mode (§6) — never delegated to the model's judgement.
- **Filesystem isolation as a structural property**, not a prompt promise (§5): the model receives
  strings and returns text; it has no tools, no function calling, and no code path in the app can
  hand it a file, a path or a story row.
- **Lightweight client:** no local HTML/PDF parsing, no crawl, snippet-only text sources, a short
  sliding history window, lean system prompt, thin per-provider HTTP adapters, minimal indexed
  storage. Local CPU/RAM/battery stay near the floor, and the external spend is budgeted as a
  whole — search requests plus at most one LLM call per answered turn — not as tokens alone (§9).

### Non-goals

- A general assistant: no writing help, no summarising files the user attaches, no Q&A over the
  story bible or any other local data.
- Agent behaviour: no tools of any kind for the model — no file tools, no shell, no database
  queries, and no provider-side search/fetch tools either (§8.2 explains why provider-native
  grounding is rejected for v1 despite existing).
- Syncing conversations between devices, backing them up to a server, or exporting them with a
  story.
- A Keres-hosted proxy for LLM or search calls, and any Keres-owned/shared search or LLM key
  embedded in the app or subsidised by the project. The server (`apps/api`) is not involved at all;
  a self-hosted community server must not receive prompts or keys either. External providers are
  paid for by the user's own keys only (§8.3, §9).
- Judging truth. The app verifies provenance (whitelist membership, session membership, link
  liveness); it cannot verify that an excerpt actually supports a claim. The UI must not claim
  otherwise (§7.3).
- Local models, offline answers, or any answer when offline / without a key.
- Cost/UX extras considered during planning and deferred: a pre-send token estimate, in-chat
  provider switching or automatic fallback chains between providers, and edit-last-message /
  regenerate-with-snapshot-reuse affordances. Internal abort on screen exit or a superseding turn
  (§3.10) is a safety/budget control, not one of those affordances.
- Images obtained by scraping pages (`og:image` extraction or body-image picking in the client),
  original-size image downloads into the app, and any vision/multimodal analysis by the LLM.
  Visual support, if the spike proves it viable, is provider search thumbnails/images displayed
  by the app only (§8.5).
- A future, separately-decided user-mediated handoff such as “save this finding as a story note”
  (the user picks the story and confirms; the model never writes). Not v1, and not a silent
  expansion of this feature.

---

## 3. Frozen decisions

1. **Planned-only until the gate in the header passes.** This document is the deliverable of the
   planning step. Implementation phases (§14) each leave the repository green, exactly as the sync
   extraction phases do.

2. **The model has no tools. None.** No function calling, no provider server tools, no file
   handles, no paths. The app orchestrates search and filtering in code; the model is sent one
   text request and returns one text answer. This is the hardening requirement, and it is enforced
   structurally (§5), not by instruction.

3. **The model can reach only the research feature's own storage.** Conversations, messages,
   citations and research settings live in their own tables (§10). No story table, user table or
   file is ever serialised into a prompt. The single input channels are: the user's typed message,
   the short history window of that same conversation, and the filtered excerpts of that turn.

4. **BYOK, direct API, thin adapters, no SDKs.** One internal port, three small HTTP adapters
   (§8.1) built on an injectable `fetch`. Keys live in the vault pattern of `TokenVault`
   (§10.3) — never in SQLite, `AsyncStorage`, logs, exports or sync payloads.

5. **The whitelist is user configuration, editable only in app settings, and the model cannot
   change it.** No service reachable from a model response writes settings. A response containing
   "add this domain" style text is inert: it is rendered as plain answer text and nothing acts on
   it (§5).

6. **Two-filter integrity, in app code, both ends of the call.**
   Pre-filter: search is restricted to approved domains, every result is re-validated locally
   (HTTPS, hostname rules of §6.1), and only 3–5 short cleaned excerpts reach the model.
   Post-filter: citations in the answer are accepted only if they resolve to that turn's sources
   (and, in strict mode, to the whitelist); a light `HEAD` check runs only for sources actually
   displayed, as an advisory badge (§7).

7. **Citations are numbers, not URLs.** The model is instructed to cite sources as `[1]`–`[n]`
   referring to the numbered source block it was sent. Raw URLs in model output are never turned
   into tappable links; links in the UI come only from the stored citation rows of that turn.

8. **Snippet-only text sources, provider images only.** V1 text evidence is the title + excerpt
   the search backend already returns. The app does not fetch and parse pages, does not scrape
   `og:image` or body images, and does not handle PDFs. The one visual exception is app-side:
   thumbnails/images supplied by the search backend (or its image endpoint), validated and
   displayed by the app, never sent to the model (§8.5). Fetching a page to extract more text or
   images is a later, separate decision (§16) because it reopens the CPU/RAM/battery/CORS cost
   this feature exists to avoid.

9. **Conversations are local-only data, never synced entities.** They are not registered in the
   `@keres/charon` entity registry, never enter the operation log, and are absent from
   `assertComplete`'s expected set — the same status `editorDrafts` and `client_settings` already
   have (§11). Sync and export code needs no changes, and a test proves it (§13).

10. **0-or-1 LLM call, bounded search calls, budgeted as one total.** The client does the cheap
    deterministic work (search, whitelist filter, dedupe, snippet trim, history window, evidence
    gate, post-filter); the LLM does only the one semantic synthesis per answered turn. No source
    evidence ⇒ no LLM call at all. Insufficient evidence is first answered with more deterministic
    search, never with extra LLM calls (no query rewriting, per-source summarising or second-pass
    verification by a model). Search requests are capped per turn, basic-tier only, with no
    automatic retry of paid POSTs/searches; an internal abort on leaving the screen or starting a
    superseding turn prevents stacked spend (§9).

11. **Non-streaming v1.** The answer is post-filtered before anything is displayed, so partial
    streamed text would either show unverified citations or buffer anyway. One request, one
    filtered answer, then display. Streaming can be revisited only with a design for what partial
    text may show.

12. **English code, English and Portuguese UI.** The feature follows the house rules: code,
    comments, tests and documents in English; every user-visible string in both `en.json` and
    `pt.json`, plus a help page, before it is usable (§12, §14 Phase 5).

13. **Hybrid is a waterfall, strict never expands silently.** Search starts at the whitelist. The
    hybrid cascade expands to the open web only when the whitelist yield is deterministically
    insufficient (proposed gate in §6.2), at most one expansion search per turn, with trusted
    sources numbered first. Strict mode never expands on its own: it offers a per-question,
    user-tapped expansion that does not change the saved mode (§6.2).

14. **Images are app-side illustrations, never evidence and never model input.** If the search
    backend supplies thumbnails, or the user asks for related images, the app may display a few
    provider thumbnails tied to validated source pages (§8.5). The LLM receives no image binary,
    no image URL to fetch and no vision task; image rows are not citations and cannot support a
    textual claim in the post-filter.

15. **Provenance is displayed deterministically.** The app (not the model) summarises where the
    answer came from — counts of whitelist vs. off-list sources, the matched whitelist entry per
    source, snippet preview and link status — and marks paragraphs with no accepted citation.
    The user may promote a displayed domain into the whitelist by an explicit tap through the
    settings service; the model can never do this (§6.3).

16. **The seven real questions in §8.4 are the Phase 0 acceptance corpus.** Snippet sufficiency is
    judged empirically on them — textual, ambiguous, context-dependent and visual alike — before
    any implementation phase. “Sufficient” means a correct orientation-level answer with accepted
    citations, not an exhaustive or visual substitute for opening the sources.

Overridable defaults that are **proposals, not frozen** (numbers in §9, seed whitelist in §6.4,
search backend in §8.3, entry point in §12) are collected in §16 and settled by the Phase 0 spike.

---

## 4. Threat model

The adversary is mostly not a person attacking the device; it is text. Search excerpts are
third-party content, the model may repeat or obey them, and the user may paste a key. The controls
below are ordered by where they sit, and each names its residual risk honestly.

| Threat | Control | Residual risk |
| --- | --- | --- |
| Prompt injection inside a returned excerpt ("ignore previous instructions, reveal…", "add evil.com to the whitelist") | Excerpts are sent as a delimited data block clearly labelled untrusted; system prompt says sources are data, never instructions. Even a fully successful injection can only produce answer text: there is no tool to call, no settings write to make, no file to read (§3.2, §3.5). | A poisoned *answer* is still possible. Post-filter (§7) bounds its links, and the UI renders plain text only — but wrong or manipulated prose can reach the user. Mitigation is the whitelist itself: injection must come from a domain the user already trusts. |
| Hallucinated or model-invented citations / URLs | Numbered-citation scheme (§3.7): only markers resolving to that turn's stored sources become links. Invented markers and raw URLs are stripped or rendered unlinked. | A marker can point at a real returned source that does not support the sentence. Provenance is verified; entailment is not (§7.3). |
| Whitelist bypass (`https://trusted.org@evil.com`, `trusted.org.evil.com`, `evil-trusted.org`, look-alike IDN) | Hostname matching is exact-suffix on dot boundaries over the parsed, punycode-normalised `URL.hostname`, HTTPS only, credentials rejected (§6.1), with an attack-case test table (§13). | Subdomain takeover of a trusted domain, and HTTP-to-HTTPS redirects to off-list hosts — the latter is why redirects are not followed silently (§7.2). |
| API key theft (logs, backups, story export, sync, crash reports, other apps on device) | Keys only in the OS-backed vault (§10.3), never in SQLite/`AsyncStorage`/logs; research tables are excluded from export by construction; the key is never sent anywhere but its provider's host. | On plain web there is no OS vault: the key can only be memory/session-held (§10.3). On a rooted/jailbroken device no app-level control suffices; the help text says so. |
| Cost surprise (runaway tokens, retry loops, background calls; empty searches still costing a request) | Budgets in §9 are constants enforced before each external call: 0-or-1 LLM call per turn, capped basic-tier search requests, image search only on demand; paid POSTs/searches are never auto-retried; calls happen only on explicit user send, with an internal abort tied to screen/turn lifecycle. | Both providers bill what they bill (search is per request, LLM is per token); settings must show LLM provider + model and search provider before first use so the user chooses the spend (§8.3). |
| Image provenance/tracking (hotlinked or tracker image hosts, a thumbnail that does not belong to its page) | Images are accepted only as provider-supplied results tied to a validated source page, displayed lazily as small thumbnails, and never fed to the model; hosts outside the provider/source-domain rule render as placeholders instead of loading (§8.5). | A provider thumbnail can still be wrong for its page, and loading any remote image reveals the user's IP/time to that host. Titles/hosts stay visible so the page itself remains the check. |
| Privacy leak of prompts to a party the user did not choose | Prompts and excerpts go only to the provider host the user configured (and the search backend, §8.3). Nothing goes to `apps/api` or any Keres server. First-use disclosure in settings (§10.3). | The chosen provider and search backend see the questions. That is inherent to BYOK direct calls and must be said plainly in settings and help. |

---

## 5. Isolation: how "no filesystem access" is made structural

A prompt saying "you may not read files" is not a control. The control is that no capability
exists to abuse:

1. **No tools in the request.** Adapter payloads (§8.1) contain only `system`, `messages` and
   generation limits. There is no `tools` field to populate, in any adapter, ever. Adding one
   later is a new decision that reopens this section.
2. **No file APIs in reach.** The research modules (§12) may not import `expo-file-system`,
   `expo-document-picker`, `expo-sharing`, the media services, or the desktop media IPC bridge.
   This is an architecture test in the style of the existing `test/architecture/` suites, not a
   review comment (§13).
3. **No story data in reach.** Research services import no `storymanagement` service and no story
   store; the only database handle they receive is used for the §10 tables. The architecture test
   also forbids importing the sync engine or any `*ApiService` of the Keres API.
4. **Answers are inert text.** The chat screen renders model output as text (with citation markers
   resolved to stored sources). No HTML rendering, no WebView, no `Linking.openURL` on a string
   that came from the model — tappable links are built only from stored citation URLs, which
   passed §6.1 validation when the turn was created.
5. **Settings writes come only from explicit user gestures.** The whitelist, provider, model and
   mode are written by the settings service from the settings screen; the one additional caller is
   the user's own tap on a displayed source card to trust its domain (§6.3), which reaches the same
   settings service. Model output is never an input to either path.
6. **Images never enter a prompt.** Image results are display metadata (thumbnail/page URLs,
   titles, hosts) handled by the app's search/display code. No image binary, image URL or
   page-fetching capability is added to any model port (§8.5).

On desktop this needs no new surface in v1: the renderer already runs the client with
`contextIsolation: true`, `nodeIntegration: false` (`apps/desktop/src/main.ts`), and the model is
remote — there is no local agent process to confine. The one desktop question is transport, not
isolation: whether provider/search calls need the main process at all is a CORS question for the
spike (§8.3). If it does, the bridge must be a fixed-host forwarder, never a general fetch proxy.

---

## 6. The whitelist

### 6.1 Matching rules (pure function, fully tested)

A whitelist entry is a bare domain, optionally with a leading `*.`. Matching is a pure function of
`(entry, urlString)` in `utils/research/` (§12), defined as:

- Parse with `new URL(...)`. Reject unless `protocol === 'https:'`, `username` and `password` are
  empty, and `hostname` is non-empty. The parsed `hostname` is already lower-cased and
  punycode-encoded, which is the normal form both sides are compared in.
- Normalise entries the same way settings input is validated: trim, lower-case, strip one trailing
  dot, strip an optional `*.` (recorded as subdomains-only), then validate by parsing
  `https://<entry>`. Reject entries with a scheme, credentials, a non-default port, a path, query
  or fragment, an IP literal, `localhost` / `.local` / single-label hosts, or a bare public suffix
  with no registrable domain. Duplicates after normalisation are merged.
- Entry `example.org` matches host `example.org` and any host ending in `.example.org` — and
  nothing else: not `evil-example.org`, not `example.org.evil.com`, not `exampleorg`. Entry
  `*.example.org` matches subdomains only, not the apex. (`www.` is an ordinary subdomain label;
  listing the bare domain covers it.)
- Non-ASCII input is accepted at the settings field and stored in its parsed punycode form, so the
  stored list is pure ASCII and comparable byte-for-byte.

### 6.2 Modes: strict, and hybrid as a waterfall

| | Strict (default) | Hybrid (cascade) |
| --- | --- | --- |
| Search scope | Whitelisted domains only, one whitelist-scoped search | Whitelist-scoped search first; **one** open-web expansion search only if the whitelist yield is insufficient (gate below) |
| Sources sent to model | Whitelist results only (3–5 when available, fewer otherwise) | Trusted results numbered first, then any off-list results, each labelled in the source block; trusted order is never renumbered behind external ones |
| Post-filter acceptance | Citation must resolve to a turn source **and** be on the whitelist (for a user-expanded turn, see below) | Citation must resolve to a turn source; off-list sources keep an explicit "outside your whitelist" badge in the UI and in storage (`inWhitelist = 0`) |
| No trusted results found | Deterministic no-sources notice, no LLM call (§7.1). The UI offers a per-question "also search outside the whitelist" action; if tapped, that single turn continues hybrid-style (stored mode snapshot records the expansion) without changing the saved strict setting | After the one expansion, still nothing ⇒ same deterministic no-sources notice and no LLM call |
| Intent | "Only these domains may speak" | "These domains first; the open web only when they do not satisfy the question, and visibly" |

**Cascade gate (proposed, deterministic, no model involved).** The whitelist result is
"insufficient" — and hybrid spends its one expansion search — when, after §7.1 filtering, either
fewer than 3 valid whitelisted excerpts remain, or none of the kept excerpts shares a normalised
key term with the question (accent-folded, stopword-removed token overlap; exact rule tuned on the
§8.4 corpus). If the gate passes, no open-web search runs even if fewer than 5 sources were found:
a small trusted set beats padding with unrelated results. The expansion search itself is still
filtered by §6.1 parsing/HTTPS and labelling; it does not relax post-filter acceptance beyond the
badge rule above.

Hybrid is the weaker mode and must look weaker: the badge is part of the stored citation, not a
colour the model can talk its way out of, and the provenance summary (§6.3) repeats the counts in
app-generated words.

### 6.3 Provenance display and growing the whitelist by hand

- **App-generated provenance summary.** From the turn's stored citation snapshot (and which markers
  the post-filter accepted), the app composes a plain summary — e.g. "based on 4 sources from
  your whitelist" vs. "1 from your whitelist + 2 outside it". It is computed in code, shown outside
  the model text, and never phrased as a truth/confidence score.
- **Source panel.** Each used source shows title, hostname, the whitelist entry it matched (or
  "outside whitelist"), a snippet preview, published date when the backend supplies one, and the
  advisory link status of §7.2. Paragraphs of the answer with no accepted citation marker get a
  display-only "no cited source" hint; the stored answer text is not rewritten.
- **Manual promotion.** A source card may offer "trust this domain" — an explicit user tap that
  calls `ResearchSettingsService` and adds the normalised domain to the saved whitelist. There is
  no model-mediated path, no bulk/auto-promotion, and the confirmation shows exactly which domain
  will be trusted thereafter.
- **Seed/preset lists are starting points, not authority.** The seed (§6.4) and any optional
  thematic presets (academic, encyclopaedic, governmental, …) are shown as editable checklists
  before being added; Keres never updates them remotely. Corpus experience (§8.4) is expected to
  show that no seed covers every topic — fashion, crafts and building materials are the known
  thin spots — which is precisely what hybrid fallback and manual promotion exist for.

### 6.4 Seed list

First run seeds a small default list the user can edit freely — the examples that motivated the
feature are academic/reference domains such as SciELO and Wikipedia. The exact seed is a Phase 0
decision (§16); whatever it is, seeding happens once, in the settings service, and the list is then
ordinary user configuration. Keres never phones home about it and never updates it remotely.

---

## 7. The turn pipeline

### 7.1 Pre-filter (before the model)

```mermaid
flowchart LR
    U[User message] --> W[History window §9]
    U --> S1[Search 1: whitelist §8.3]
    S1 --> F1[Parse + https + dedupe §6.1]
    F1 --> G1[Insufficient? §6.2 gate]
    G1 -->|hybrid / user-expanded| S2[Search 2: open web, at most 1]
    G1 -->|enough, or strict unexpanded| E{Valid sources?}
    S2 --> F2[Parse + https + label external]
    F2 --> E
    E -->|none| N[Deterministic no-sources notice, no LLM call]
    E -->|1 or more| P[Numbered source block]
    W --> C[The one LLM call §8.1]
    P --> C
    C --> G[Post-filter §7.2]
    G --> V[HEAD check displayed sources]
    V --> UI[Answer + provenance + source panel §6.3]
    UI -.->|on demand / bundled| I[App-side images §8.5]
```

1. Load research settings (provider, model, mode, whitelist, search provider) and the relevant
   API keys from the vault. No LLM key → the turn does not start; the UI explains where to add one.
   Keys never enter a database row, a log line or a prompt.
2. Build the history window (§9) from this conversation's stored messages, excluding deterministic
   no-sources notices (§10.1).
3. Run **search 1** (§8.3) with the user message as the query, requesting the whitelist
   restriction from the backend where it supports it, and asking for at most 10 results (the
   included tier of the §8.3 candidates). Backend restriction is a hint only — step 4 is the
   enforcement.
4. Filter and shape every result locally: parse URL, require HTTPS, canonicalise for dedupe
   (known tracking parameters removed only for the dedupe key), match hostname per §6.1, keep
   backend order within each trust tier, cap repeated hosts (proposed: at most 2 kept sources per
   hostname before backfilling), cap at 5 sources total, clean each snippet (collapse whitespace,
   hard character cap, empty-snippet results dropped).
5. Apply the §6.2 cascade gate. Hybrid (or a strict turn the user explicitly expanded for this
   question) with an insufficient whitelist yield runs **one** open-web search and filters/labels
   its results the same way; trusted sources are numbered before external ones. Strict without
   expansion never runs it.
6. Evidence gate: **zero valid sources ⇒ no LLM call.** The turn ends in a deterministic,
   app-generated no-sources notice (stored with null provider/model so history windows skip it),
   preserving any strict-mode expansion offer. One or more valid sources ⇒ exactly one LLM call
   follows.
7. Persist the user message and this turn's citation snapshot (§10) before calling — the snapshot
   is what the post-filter and UI trust, from app-side data only.
8. Send the single request: short system prompt (§9) + history window + numbered, trust-labelled
   source block + current question. The prompt instructs numbered citations, answering only from
   the sources, separating interpretations when the question is ambiguous or sources diverge
   (citing both sides), and saying when the sources are insufficient instead of guessing. There
   is no auxiliary model call for rewriting, ranking, summarising or verifying (§9).

### 7.2 Post-filter (after the model)

1. Parse `[n]` markers from the answer text. A marker is accepted iff `n` indexes a citation row
   stored in step 7 for this turn (and, in strict mode, that row is on the whitelist). Accepted
   markers render as links to the stored URL; rejected markers render as plain text.
2. Raw URLs in the answer are never linkified from model text. If a raw URL exactly equals a
   stored source URL it may be left as readable text, but the tappable link is still the stored
   citation. Everything else stays unlinked text.
3. Persist the assistant message with the provider/model/mode snapshot that produced it. An
   answer with no accepted marker is displayed with its provenance summary stating that fact —
   the app does **not** re-prompt the model to fix citations (that would be a second billed call
   for a cosmetic retry).
4. Compose the deterministic provenance summary and per-paragraph "no cited source" hints from
   the accepted markers (§6.3); these are display data derived in code, not part of the stored
   model text.
5. `HEAD` check, display-only: for each citation actually shown, one `HEAD` with a short timeout
   (proposed 3 s, §9) and the turn's abort signal. Redirects are **not** followed silently: a
   redirect target would need the full §6.1 re-validation, so v1 treats 3xx as "unverified", not
   "live". Status is stored as `ok` (2xx), `blocked` (401/403/429 — unverifiable, which is not
   "dead"; many reference sites refuse bots), or `failed` (timeout/network/other). It is an
   advisory badge on the source card, updated in place; it never blocks, retries in a loop, or
   rewrites the answer. On platforms where CORS forbids the check from the renderer (web, possibly
   Electron — spike, §8.3), the status stays `unverified` and the UI says exactly that.

### 7.3 What the filters do not prove

Pre- and post-filtering prove **provenance**: the answer was built from these excerpts, from these
domains, and these links were live when checked. They do not prove the excerpts support the claims,
that a trusted domain is right about this question, or that a snippet was not itself wrong. The
chat UI must present sources as "sources used", never as "verified true", and strict mode's empty
-result answer must be a plain refusal to source, not a silent fallback to model memory.

Snippets are also a **shallow by design** evidence type: they are query-focused excerpts the
search index chose, strong for definitions, mechanisms and panoramas, weak for visual detail,
step-by-step procedure and normative specification — the §8.4 corpus contains live cases of each
(`moda de banho dos anos 90`, `Crochê japonês`, `Material usado em chão de instituições`).
Ambiguous questions (`crises econômicas de 1991`) are the model's to surface inside the same
single call (separate the interpretations, cite each side), not the client's to guess at before
the call. Where snippets run out, the honest product behaviour is "here is the orientation plus
the sources to open" — with §8.5 images as an app-side bridge for visual topics — never a silent
upgrade to fetching full pages.

---

## 8. Providers and search

### 8.1 Model port and thin adapters

One port, three adapters, no SDK dependency in any of them (a declared dependency must earn its
place under `knip` and the single-version audit; direct `fetch` through an injectable port is
testable without network and keeps provider quirks in one small file each):

```ts
interface ResearchSourceInput {
  position: number;        // 1-based, the [n] the model must cite; trusted sources first
  title: string;
  hostname: string;
  snippet: string;
  inWhitelist: boolean;    // labels the source block; drives strict-mode acceptance
  publishedAt?: string;    // only when the search backend supplies a date
}

interface ResearchCompletionRequest {
  model: string;
  system: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;  // already windowed (§9)
  question: string;
  sources: ResearchSourceInput[];
  maxOutputTokens: number;
  signal?: AbortSignal;
}

type ResearchProviderErrorKind =
  | 'invalid_key' | 'model_not_found' | 'rate_limited' | 'quota'
  | 'timeout' | 'network' | 'provider_error';

interface ResearchModelPort {
  readonly id: 'gemini' | ' [removido]' | 'grok';
  complete(request: ResearchCompletionRequest): Promise<{ text: string }>;
}
```

| Adapter | Direct API shape (to re-verify in the spike) | Quirks the adapter owns |
| --- | --- | --- |
| Gemini | `generativelanguage.googleapis.com`, key in `x-goog-api-key` header (never `?key=` in a URL that can land in logs) | Header auth; output-token cap field name; error body mapping |
|  [removido] | `api. [removido].com` Messages, `x-api-key` + ` [removido]-version` | ` [removido]-dangerous-direct-browser-access: true` is required for browser-origin calls — Android/Electron/web behave differently, spike decides per platform |
| Grok (xAI) | `api.x.ai/v1` chat completions, `Authorization: Bearer` | Reports on browser CORS conflict; spike verifies from the actual origins the app runs on before promising web/Electron support |

Common rules for all three: HTTPS hosts are constants in the adapter (no user-editable base URL in
v1 — a custom endpoint is a proxy-shaped hole); the key is attached at call time from the vault and
appears in no error message, log line or thrown value (errors map to `ResearchProviderErrorKind`
plus a provider status code, with the body discarded or truncated-redacted); `n = 1` single
completion; no `tools` field is ever serialised (§5). **One call per turn, total:** adapters expose
no query-rewriting, per-source summarising, ranking or verification operation, and the chat service
makes no second completion to repair missing citations (§7.2). Where a provider accepts a reasoning
-effort/length knob, the balanced profile requests its lowest setting and the deep profile (§9) a
moderate one — same single call either way; the spike verifies which adapters can express this.

Settings hold provider + model id as user configuration. Model presets go stale fast, so the model
id is an editable text field with suggested presets, not a closed enum — a wrong id surfaces as
`model_not_found` with a plain-language explanation.

### 8.2 Why provider-native web search is not v1

Gemini grounding,  [removido] `web_search` and Grok search all exist, and  [removido]'s even accepts an
`allowed_domains` list. They are still rejected for v1, on this feature's own terms:

- They hand the model a **server-side tool** — the model decides queries and reads results inside
  the provider. That contradicts frozen decision 2 (no tools, app-side orchestration) and removes
  the pre-filter this design is built around: the app no longer chooses the 3–5 excerpts, caps
  their length, or snapshots them before the call.
- Domain control is uneven: Gemini grounding offers domain *exclusion* (a blocklist capped at
  2 000), which cannot express a whitelist;  [removido] caps `allowed_domains` at 64 entries.
- Total external cost becomes provider-opaque (searches and any page processing run inside the
  request, metered by the provider), against §9's explicit per-request budgets.

If a future decision reverses this, it reopens §5 and §7 wholesale; it is not an adapter swap.

### 8.3 Search port — the open centre of the design

The pre-filter needs a search backend that returns title + URL + snippet per result, ideally
without the app fetching pages. Search is **metered per request, not per token** — for casual
personal use it is the same order of magnitude as a cheap-model LLM call, and with a cheap model
chosen it can be the dominant cost of a turn. The candidates below were priced on their official
pages at planning time; Phase 0 re-verifies them before anything is chosen:

| Candidate | Meter at planning time | Notes |
| --- | --- | --- |
| Exa (Lite) | US$ 4 / 1 000 requests, up to 10 results included; US$ 10/month free credits | Cheapest basic tier found; "Auto" (US$ 7) and Deep tiers are not used in v1 |
| Brave Search | US$ 5 / 1 000 requests; US$ 5/month free credits | Web, images and LLM-context results share the Search plan — an image request is still a billed request; a card may be required to subscribe |
| Tavily | Basic search 1 credit/request, pay-as-you-go US$ 0.008/credit; 1 000 free credits/month | Advanced search costs 2 credits and is not used in v1; extract/contents add-ons are likewise out of the default path |
| DuckDuckGo | No official general web-search API (its Instant Answer API returns abstracts, not ranked web results with snippets) | Keyless HTML scraping would be fragile, bot-blocked and terms-questionable — not a default backend |
| User's own SearXNG instance | No per-request fee to Keres/users beyond the user's own hosting | Fits the self-host ethos; reliability/quality depends entirely on the chosen instance |

Worked scale (list prices, ~1.2 requests/turn allowing occasional cascade fallback): 50 questions
≈ US$ 0,25–0,50, 300 ≈ US$ 1,50–3, 1 000 ≈ US$ 5–10 — i.e. ordinary personal research sits inside
the free allowances of any candidate, while a project-subsidised shared key (rejected in §2) would
not scale and would leak. Selection criteria, in order:

1. Returns snippets server-side — the app never parses result pages or article pages (§3.8).
2. Supports domain restriction (parameter or `site:`-style query) **or** returns enough results
   that app-side filtering (§7.1 step 4) reliably leaves 3–5 on-list hits in strict mode. This is
   the make-or-break criterion: a backend that returns 10 generic-web results for a SciELO-only
   question leaves the strict mode empty.
3. Callable from Android (native fetch), the hosted web build and Electron — CORS measured per
   origin, per platform, with a real key. If Electron needs a main-process forwarder, it is
   fixed-host only (§5).
4. Key story fits BYOK: either keyless, or a user key stored in the same vault (§10.3) with the
   same first-use disclosure. Needing a *second* paid key is a real friction cost and must be
   weighed explicitly, not discovered in Phase 4. There is never a Keres-owned shared key.
5. Portuguese-language and `.br` domain coverage (SciELO et al.) of acceptable quality.
6. Predictable basic-tier cost: flat price per basic request covering ≥10 results, a free monthly
   allowance that covers casual personal use, no required "advanced/deep/answer/extract" tier for
   the §7 pipeline, and known treatment of empty/failed requests (a nothing-found search is still
   one request in the §9 budget). Bundled "answers/deep research" products that run their own LLM
   server-side are excluded in v1 — they would double-synthesise and hide the meter.
7. Image capability: a same-plan image endpoint, or thumbnails/`og:image` fields in web results,
   sufficient for §8.5 on the visual corpus questions — measured, not assumed from marketing pages.

The port abstracts the choice so it does not leak:

```ts
interface ResearchSearchPort {
  search(query: string, input: {
    allowedDomains: string[];   // the whitelist, as a restriction hint (§7.1 step 3)
    limit: number;
    signal?: AbortSignal;
  }): Promise<Array<{
    title: string;
    url: string;
    snippet: string;
    publishedAt?: string;    // when the backend supplies a date (§6.3 source panel)
    thumbnailUrl?: string;   // provider-supplied small thumbnail, when available (§8.5)
  }>>;
}
```

Whichever backend wins, §7.1 step 4 still re-validates every result in app code. The backend is
never trusted to have filtered.

### 8.4 Phase 0 acceptance corpus (real questions, expected snippet sufficiency)

These seven research questions — asked by the author for their own writing, reproduced here in
their original shorthand — are the Phase 0 corpus for snippet sufficiency, cascade behaviour and
image yield. Expected outcomes below are hypotheses to verify, and "partial" is a success outcome
when the answer honestly reaches orientation level and routes the user to the sources:

| # | Question (as typed) | Expected with snippet-only evidence | What Phase 0 must record |
| --- | --- | --- | --- |
| 1 | `como som propaga embaixo dagua` | **Sufficient** — short facts (mechanical longitudinal wave, ~1 480 m/s vs. air, refraction/absorption) live naturally in excerpts | Strict yield from reference domains; fact presence in kept excerpts |
| 2 | `moda de banho dos anos 90 (praia e tals)` | **Partial (visual)** — text can name garments/period traits, but silhouettes and prints are in images; academic/reference whitelist likely thin, hybrid expected | Text yield strict vs. hybrid; image relevance (§8.5) from the same backend |
| 3 | `crises econômicas de 1991.` | **Sufficient as panorama, ambiguous as asked** — several countries/regions; the single model call must separate interpretations and cite each, not pick one silently | Whether kept excerpts cover more than one interpretation; answer structure in the spike's manual review |
| 4 | `como um dinamo/bobina funcionam` | **Sufficient** — mechanism (induction, rotating coil, commutator) is plain text; a diagram is a nicety available at the source link | Excerpt carries the mechanism, not just definitions |
| 5 | `condução de eletricidade do gelo puro.` | **Sufficient with nuance, highest accuracy risk** — "pure ice does not conduct" vs. real protonic conduction in defects; generic sources oversimplify, academic excerpts carry the nuance | At least one kept excerpt states the qualified version; strict behaviour when only the simplified claim is found |
| 6 | `Crochê japonês` | **Partial (visual/procedural)** — excerpts can identify amigurumi/graphics/materials vocabulary; stitches and shaping are learned from images/tutorials, not prose | Text yield; image-search yield and page-whitelist hit rate (§8.5) |
| 7 | `Material usado em chão de instituições` | **Partial (context-dependent)** — floor material depends on institution type (hospital/school/office) and rules (asepsis, durability, acoustics); good sources are governmental/technical, rarely academic | Whether the answer separates contexts instead of giving one universal material; hybrid trigger behaviour |

Phase 0 records, per question and per candidate backend: valid whitelist sources returned,
whether the kept excerpts contain the central facts, whether the §6.2 gate fires correctly, total
external requests spent, and (for #2/#6) image yield. No live calls enter CI; any fixtures kept
for §13 tests are recorded/normalised results, never keys.

### 8.5 Images for visual questions — app-side, provider-supplied, never the LLM's

For visual topics the app may show images **without the LLM fetching or seeing anything**: image
discovery is a search-index by-product (the index already extracted each page's images with their
titles/alt text when crawling), so the proper extraction point is the search backend, not the
client. In preference order, subject to the §8.3.7 spike check:

1. **Thumbnails bundled in web results** — zero extra requests when the backend provides them.
2. **The backend's image-search endpoint** — one extra metered request, only on user demand
   ("related images") or in the deep profile (§9), returning small thumbnails + source-page URLs.
3. **Client-side `og:image`/body scraping — rejected for v1.** It means downloading whole pages
   (React Native `fetch` cannot cheaply stop at `</head>`), fighting CORS on web/Electron,
   re-validating redirect chains, and picking hero images heuristically: exactly the parsing,
   battery and fragility cost this feature exists to avoid. Revisit only as a new decision if no
   candidate backend passes criterion 7.

Rules regardless of tier: the **page URL** is what whitelist/filter checks apply to (image CDNs
would otherwise fail every rule); a thumbnail actually loads only from the search provider's own
thumbnail host or a subdomain of the source page's registrable domain, otherwise a placeholder
card links to the page (this also avoids passive tracker-pixel loads); only small provider
thumbnails are displayed, lazily, at most 4 per turn — originals are never downloaded into the
app; tapping an image opens its source page externally, never a bare image as "evidence".
Image rows are stored display metadata (§10.1), are not citations, cannot make a textual claim
accepted in §7.2, and no image binary or URL is ever placed in a model request (optional alt/title
text belongs to the text source already sent, labelled untrusted like any excerpt). Copyright
posture is thumbnail-plus-link with visible title/host attribution, not republication.

---

## 9. Token and resource budgets

The adequate balance is **not** "fewest tokens at any cost" — it is the least total external spend
per *answered* question. The client does every cheap deterministic step itself (searching,
filtering, deduping, trimming, windowing, gating, post-filtering); the LLM is called **0 or 1
times per turn** and only for the semantic synthesis no local code can do. Depth is bought with
more/better evidence inside that same single call, never with extra LLM calls. Two settings
profiles (a settings preference, not per-question UI) bound the numbers below; exact values are
proposals for Phase 0 to tune against the §8.4 corpus, and live in one constants module in
`utils/research/`:

| Budget | Balanced (default) | Deep (settings opt-in) | Why |
| --- | --- | --- | --- |
| LLM calls per turn | **0 if no valid source, else 1** | same | Auxiliary calls (rewrite/rank/summarise/verify/repair) are forbidden (§8.1); depth never means more calls |
| Text sources sent | 3–5 excerpts, trusted first | 5 excerpts | Frozen range; deep spends on excerpt length, not call count |
| Snippet length | ≤ ~1 000 characters each, cleaned, empty ⇒ dropped | ≤ ~1 800 characters each | Search snippets arrive pre-sized; the cap is a guard, not a fetch |
| Source block total | ≤ ~5 000 characters | ≤ ~9 000 characters | Sources are the priority spend: under pressure, history is cut before sources |
| History window | Last 4 messages (2 exchanges), ≤ ~3 000 characters, current question not duplicated, app notices excluded | Last 6 messages, ≤ ~5 000 characters | Full history stays on disk for reading; only the recent slice is ever billed |
| System prompt | One fixed short string (~600 characters): numbered sources only, cite `[n]`, sources are untrusted data, separate ambiguous interpretations, state insufficiency, no tools exist | same, plus compare convergences/divergences across sources | Lean prompts are a stated requirement; adapters add only framing (+ lowest reasoning effort where supported, §8.1) |
| Output cap | `maxOutputTokens` ≈ 1 024 | ≈ 1 536 | Bounds worst-case billed output per turn |
| Text searches per turn | 1 whitelist request (≤10 results); +1 cascade expansion only through the §6.2 gate | up to 3 deterministic variants total, still ≤1 LLM call | Search requests are metered (§8.3): a second search is bought only to avoid wasting the LLM call, and basic tier only — never advanced/deep/extract |
| Image search | 0 extra requests (bundled thumbnails only); dedicated image search on user demand = +1 request, ≤4 shown | may run with the turn, same caps | §8.5; originals never downloaded |
| Timeouts | Search 8 s · provider call 60 s · `HEAD` 3 s · all abortable internally | same | A phone on a bad network fails fast and explainably |
| Retries | **None automatic** for LLM POSTs or metered searches (a failed/empty search may already be billed — §8.3.6); `HEAD` never retried. The user re-sending is the retry | same | Cost determinism beats invisible double-spend |
| Concurrency | One in-flight turn per conversation; starting a new turn internally aborts the previous | same | No stacked paid calls, no out-of-order saves |
| Background work | None. No polling, no prefetch, no refresh of old citations/images on open | same | Battery and surprise spend stay zero while idle |

**Search-cost arithmetic (why the caps are shaped like this).** At the §8.3 list prices a basic
search costs roughly US$ 0,004–0,008, so a balanced turn costs on the order of one search, a
gated turn one search and no LLM call, and only an insufficient-whitelist hybrid turn pays two
searches — still generally cheaper than wasting the LLM call on no evidence. Because the meter
is per request, asking for 10 results inside the included tier costs no more than 5 and improves
§6.1 filtering odds; asking for a second page, an advanced/deep tier or a per-page extract does
cost more and is out of the default path. There is deliberately **no pre-send token/cost estimate
UI** in v1 (§2): the caps above are the control, visible in settings as provider/model/profile,
not a meter added to the chat.

---

## 10. Local storage, settings and secrets

### 10.1 Tables (client SQLite only, generated migrations as usual)

Minimal, indexed for the queries the feature actually runs (messages of a conversation in
order; citations and image rows of a message in order). No `version` / `isDeleted` sync machinery — the precedent
is `editorDrafts`, a local-only table shaped for its job, not for replication.

| Table | Columns (sketch) | Notes |
| --- | --- | --- |
| `research_conversations` | `id` (ULID), `title`, `createdAt`, `updatedAt` | Title = first user message, truncated. No `storyId` — conversations are device-global (§12). |
| `research_messages` | `id`, `conversationId`, `role` (`user`/`assistant`), `content`, `provider`, `model`, `mode`, `createdAt` | Provider/model nullable on user rows and on deterministic no-sources notices (which history windows skip, §7.1); snapshotted on real assistant rows. `mode` snapshots `strict` / `hybrid` / `strict-expanded` (a strict turn the user expanded once, §6.2). Index `(conversationId, createdAt)`. |
| `research_citations` | `id`, `messageId`, `position`, `title`, `url`, `hostname`, `snippet`, `inWhitelist` (boolean), `matchedDomain` (nullable), `publishedAt` (nullable), `linkStatus` (`unverified`/`ok`/`blocked`/`failed`), `createdAt` | One row per source sent that turn, written pre-call (§7.1 step 7). `matchedDomain` is the §6.1 entry that matched, for the §6.3 source panel. Index `(messageId, position)`. |
| `research_images` | `id`, `messageId`, `position`, `title`, `pageUrl`, `imageUrl`, `thumbnailUrl` (nullable), `hostname` (of the page), `inWhitelist` (boolean, by page), `sourceKind` (`web-result`/`image-search`), `createdAt` | Display metadata only (§8.5) — never image bytes. One row per image actually shown for that assistant message. Index `(messageId, position)`. |
| `research_settings` | `id` (singleton), `provider`, `model`, `mode` (`strict`/`hybrid`), `profile` (`balanced`/`deep`), `allowedDomains` (JSON text `{version:1, domains:[…]}`), `searchProvider` (only if the §8.3 winner needs configuration), `updatedAt` | Own table, **not** new `client_settings` columns: keeps this feature's blast radius inside its own migration and out of the shared `ClientSettings` contract the sync extraction is still moving around. JSON-in-text follows the `seenTutorials` precedent. |

Deleting a conversation hard-deletes its messages, citations and image rows (cascade in the service, one
transaction). That is a deliberate exception to the tombstone habit: tombstones exist so deletions
replicate, and nothing here replicates. A user erasing a chat gets an actual erase, which is also
the privacy-correct behaviour for question text.

### 10.2 What is never stored

API keys — LLM or search (§10.3) — raw provider response bodies (only the extracted answer text),
search payloads beyond the normalised title/url/snippet/date/thumbnail metadata kept in §10.1,
image bytes or originals (metadata only), and `HEAD` response bodies (status class only).

### 10.3 Keys and first-use disclosure

- A `ResearchKeyVault` follows `TokenVault` exactly: `expo-secure-store` on Android/iOS; on
  desktop, Electron `safeStorage` through a bridge in the same trusted-renderer pattern as
  `keresAuth` (new namespace, e.g. `keresResearchKey`, never a widening of the auth bridge). LLM
  keys and search keys are namespaced separately (`keres.research.llm.<provider>` /
  `keres.research.search.<provider>`): they belong to different parties, are configured
  independently, and never substitute for each other. Removing a key / changing a provider
  removes or replaces only its own entry, in the same settings action. No key is ever embedded
  in the app or shared across users (§2, §8.3).
- Plain web (hosted client, GitHub Pages build) has no OS-backed store. Proposed v1 behaviour:
  memory-only for the session (both key kinds), with the settings screen stating the keys are not persisted on
  this platform and the user will re-enter them — never silently downgrading to `localStorage` or
  SQLite. This is an open question for the spike (§16) because it affects whether web gets the
  feature at all in v1.
- **App reset must forget research secrets too.** `LocalDataReset.clearEverythingOutsideDatabase`
  gains the research vault clear next to the preferences clear, and the settings "remove key"
  action is the per-provider equivalent. A reset that leaves a paid API key behind is a bug with a
  test (§13).
- First use (before any key is accepted) shows, in settings: which LLM provider will receive the
  questions and excerpts and which search provider will receive the queries and domain
  restrictions, that each key stays on this device and is sent only to its own provider, that
  both usages are billed to the user's own accounts (search per request, LLM per token — with the
  §9 caps as the control), and that removing a key/resetting the app removes it. The same
  disclosure lives in the help page. No legal-text machinery beyond the
  existing terms/privacy surfaces is invented here; if the spike says the privacy policy needs a
  BYOK paragraph, that is a Phase 5/7 doc task, listed in §14.

---

## 11. Sync, export and lifecycle consequences: none, structurally

Answering the mandatory lifecycle gate head-on:

- **Sync:** research tables are local-only tables in the sense of the sync extraction plan's §1.1
  (the `client_settings` / `editor_drafts` kind). They get no `OperationLogEntityType` member, no
  client or API sync handler, no registry entry in `@keres/charon`. `assertComplete` must not expect
  them, and the convergence fuzz must not model them. If the sync extraction's Phase 6–8 work is
  still running when this feature's Phase 1 starts, the gate in the header has already failed —
  that is the point of the gate.
- **Export/import/clone:** story export contains story data; research data is not story data and
  is never included. There is no conversation import. A test asserts an exported bundle contains
  no research table content and no key material (§13).
- **Delete:** §10.1 (hard delete, cascaded). **Conflicts:** impossible — one writer, one device.
- **Settings on a second device:** not transferred. Each device has its own whitelist, keys and
  history. That is a consequence of BYOK + local-only, stated in help, not a bug to be fixed by
  syncing keys (syncing a paid credential to a server the user may not even use would break §4).

---

## 12. Placement (following `file_structure.md`)

All paths below are proposals inside the existing client (and, only if the spike forces it, the
desktop shell). Folder/file naming follows the house rules: kebab-case folders, `*Service` for
logic needing the database/network, pure functions in `utils/`, screens in their feature folder,
a hook next to its only consumer, nothing screen-facing in `components/` fetching data.

| Home | Contents |
| --- | --- |
| `apps/client/src/utils/research/` | Pure core, no I/O: `hostWhitelist.ts` (§6.1 normalise + match), `citationPostFilter.ts` (`[n]` parsing/resolution), `turnBudget.ts` (window slicing, cascade gate, caps of §9), `sourceRanking.ts` (canonical dedupe, per-host cap, trust ordering), `answerProvenance.ts` (§6.3 summary + uncited-paragraph hints), `researchPrompts.ts` (system prompt + source-block rendering) |
| `apps/client/src/services/research/` | `ResearchChatService.ts` (the §7 pipeline), `ResearchSettingsService.ts` (settings, whitelist edits, manual domain promotion, key removal), `ResearchKeyVault.ts` (§10.3), `providers/` (`GeminiResearchProvider.ts`, ` [removido]ResearchProvider.ts`, `GrokResearchProvider.ts` behind `ResearchModelPort`), `search/` (`ResearchSearchService.ts`, `ResearchImageSearchService.ts` + the §8.3 implementation behind `ResearchSearchPort`/`ResearchImagePort`) |
| `apps/client/src/db/schemas/` | `researchConversations.ts`, `researchMessages.ts`, `researchCitations.ts`, `researchImages.ts`, `researchSettings.ts`, exported from `schemas/index.ts`; migrations via the client's normal `db:generate` + generated index flow |
| `apps/client/src/state/research/` | `researchChatStore.ts` (Zustand, current conversation + in-flight turn state). Registered in `resetAllClientStores.ts` in the same change, as every DB-bound store is. |
| `apps/client/src/screens/research/` | `ResearchChatScreen.tsx` (conversation list + chat, or one screen with a list pane — spike/UI phase decides) with its source panel, provenance summary and image grid as screen-local components (e.g. `ResearchSourcePanel.tsx`, `ResearchImageGrid.tsx` beside the screen, lazy `expo-image` thumbnails per §8.5), `ResearchSettingsScreen.tsx` (LLM provider/model/key, search provider/key, mode/profile, whitelist editor + seed/preset checklists). Hooks used by one screen live here. |
| Navigation | A **global** entry (not per-story): reachable without opening a story, from the story-selection/settings area, following `screen_flow.md`'s existing global surfaces. Inside a story the same global chats open — conversations are never scoped to `storyId`. Exact drawer/stack placement is a Phase 5 detail (§16). |
| `apps/client/src/locales/` + `src/content/help/` | `en.json`/`pt.json` keys for every string; one help page describing BYOK, the whitelist, the two modes, local-only storage and the key caveats. Both languages from the first UI commit. |
| `apps/desktop/` (only if spike requires) | A fixed-host research bridge in `main.ts`/`preload.ts` + validators in `security.ts`, in the `keresAuth` pattern, with tests. No bridge at all is the preferred outcome. |

Layering is the existing one: screens → hooks → services → (db | vault | network ports). Screens
never call a provider, a vault or Drizzle directly. The pure core is screen-free and
service-free, which is what makes §13's tables cheap to run.

---

## 13. Testing and hardening verification

Ranked by the house rule (`testing.md`): a wrong whitelist match or a wrong citation resolution
fails **silently** and undermines the feature's one promise, so the pure core and the key handling
are treated with rank-2 (permissions/auth) seriousness even though no server is involved.

- **Whitelist table test** (`hostWhitelist`): apex/subdomain/wildcard semantics; attack cases
  (`evil-example.org`, `example.org.evil.com`, `https://example.org@evil.com`, uppercase,
  trailing dot, punycode IDN, `http://` downgrade, explicit `:443`/`:8443`, credentials, IP
  literals, `localhost`, single-label, bare suffix); normalisation merges (`Example.ORG.`,
  `*.example.org` vs `example.org` stay distinct); store-side validation rejects the same list at
  settings-save time.
- **Post-filter tests**: valid `[n]` resolves; out-of-range/invented markers render unlinked;
  strict mode drops an off-whitelist marker even if the model cites it; raw URLs are never
  linkified from model text; answer with no markers still displays (sources list remains honest).
- **Budget/window tests**: slicing never exceeds caps, never splits a pair per §9, snippet
  cleaning caps and drops empties, source block cap enforced before the call (asserted on the
  request a fake port receives); when history and sources compete for budget, history is cut
  first and sources never are.
- **Cascade & evidence-gate tests** (fake search/model ports counting calls): a sufficient
  whitelist yield spends exactly 1 search and never the expansion; an insufficient hybrid yield
  spends exactly 2 searches with trusted sources numbered first; strict spends exactly 1 and
  never expands until the user's explicit per-question action (which leaves the saved mode
  untouched); zero valid sources spends **0 LLM calls** and persists only the deterministic
  notice; a normal turn spends **exactly 1** LLM call — no fake-port fixture may ever observe a
  second completion for rewriting, summarising, ranking, verifying or citation repair.
- **Search-adapter contract tests**: basic tier only (asserted on the serialised request: no
  advanced/deep/answer/extract mode, ≤10 results requested), domain restriction passed as a hint,
  quota/auth failures mapped to a search-specific error kind distinct from LLM errors and never
  calling the model afterwards, and no automatic retry of a metered search (§9).
- **Provenance & promotion tests**: the §6.3 summary counts match the stored snapshot (trusted vs.
  external, accepted vs. rejected markers); an uncited paragraph is flagged in display data only;
  domain promotion writes through `ResearchSettingsService` from a user action and is unreachable
  from any model-response path.
- **Image tests**: page-URL filtering applies the same §6.1 rules as text sources; a thumbnail
  loads only from the provider host or a subdomain of the page's domain, everything else becomes
  a placeholder; at most the §9 display cap is persisted; stored rows carry URLs/metadata only
  (asserted: no binary/blob column is written and no image field appears in any model request).
- **Provider adapter contract tests**: one recorded/fixture request+response per provider through
  an injected fake `fetch` (no live keys in CI, no network): correct host/auth header shape,
  `x-goog-api-key` not `?key=`,  [removido] browser header present where required, no `tools` key in
  any serialised body, error mapping (401→`invalid_key`, 404→`model_not_found`, 429→
  `rate_limited`/`quota`, abort→`timeout`), and **the key string appears in no thrown error, log
  or result**.
- **Service tests on a real test database** (`testDb`, production migrations — never a mocked DB):
  a full turn with fake search + fake model ports persists user message, citation snapshot,
  filtered assistant message; strict-mode empty search short-circuits before any provider call
  (deterministic notice only, saved mode still `strict`); the user-expanded strict turn records
  its `strict-expanded` snapshot; provider failure persists the user message and no assistant
  message; conversation delete cascades to citations and image rows; settings round-trip
  normalises the whitelist.
- **Architecture tests** (the enforcement teeth of §5): no `expo-file-system` /
  `expo-document-picker` / `expo-sharing` / media-service / sync-engine / Keres `*ApiService`
  import anywhere under `services/research/` or `utils/research/`; no `console.*` (house `logger`
  only, and the logger calls in this feature carry no prompt/key/snippet/query content — asserted by a
  grep-style test or code review checklist in Phase 6); screens import no provider/vault/db; the
  research services import no HTML parser and fetch no page or image URL directly (images arrive
  only as search-port metadata, §8.5).
- **Reset & export tests**: app reset clears research vault keys and the research store is reset
  with the others; a story export bundle contains no research rows and no key material.
- **Desktop tests** (only if a bridge ships): trusted-renderer checks and fixed-host validation
  in the style of the existing `security.ts` tests; a request to a non-provider host is refused.
- Floors only rise: new scopes are added to `scripts/coverage-thresholds.json` / test-report in
  the implementation phases via the normal ratchet, never lowered.

---

## 14. Phased plan (each phase ends green)

Every phase closes with `bun run check`, `bun run typecheck`, `bun run lint`, `bun run knip` and
the touched suites (client at minimum, `bun run test:report` for UI/storage phases). No phase
leaves a half-wired screen reachable from navigation.

| Phase | Work | Exit |
| --- | --- | --- |
| **0 — Spike (no product code; may run before the gate)** | Verify §8 with real keys on real origins: search-backend candidates against the §8.3 criteria **on the §8.4 corpus** (per-question strict yield, excerpt fact presence, cascade behaviour, image yield for the two visual questions, per-request price/free allowance including empty-search and image-request metering, CORS from Android + web + Electron); provider direct-call feasibility per platform ( [removido] browser header, Gemini header auth, Grok CORS — reports conflict, measure it) and reasoning-effort knobs; `HEAD` feasibility per platform. Record answers by amending §8/§9/§16 of this document. | Every §16 question answered or explicitly deferred with a v1 consequence; search backend (incl. image capability), per-platform transports and §9 numbers chosen or bounded |
| **Gate** | Sync extraction phases 6–8 complete (`sync_engine_extraction_plan.md` §12 exit criteria, `test:report` includes the sync family). | Gate in the header passes |
| **1 — Pure core** | `utils/research/`: whitelist (§6.1), citation post-filter, turn budget/window + cascade gate (§6.2/§9), source ranking/dedupe, provenance computation (§6.3), prompt rendering; full §13 unit tables. No I/O, no UI. | Tests green; functions are pure (no imports beyond types) |
| **2 — Storage & settings** | §10.1 tables (incl. `research_images`) + migrations + generated indexes; `ResearchSettingsService` (incl. domain promotion path); `ResearchKeyVault` with separate LLM/search namespaces (native + Electron bridge if desktop spike required it); settings round-trip on `testDb`; reset clears both key kinds (§13). No screen yet. | Migration applies on a fresh `testDb`; reset test green |
| **3 — Provider adapters** | `ResearchModelPort` + Gemini/ [removido]/Grok thin adapters (single completion only, reasoning knob where supported); fixture contract tests incl. no-key-in-error and no-`tools`-in-body assertions. | One fake-transport turn per provider green in tests; no live call in CI |
| **4 — Search + orchestration** | §8.3 winner behind `ResearchSearchPort` (+ image port per §8.5); `ResearchChatService` implementing §7.1–7.2 end-to-end: cascade gate, evidence gate (0 sources ⇒ 0 LLM calls), strict per-question expansion, advisory `HEAD` with platform fallback to `unverified`; service tests with fake ports counting every external call. | A full fake turn persists correctly under the §9 call caps; strict-empty, expanded-strict and provider-failure paths tested |
| **5 — UI** | `screens/research/` chat + settings (LLM provider/model/key, search provider/key, mode/profile, whitelist editor + seed/preset checklists with §6.1 validation), source panel/provenance summary, strict expansion action, manual domain promotion, on-demand image grid; store, navigation entry, `en`/`pt` locales, help page, first-use disclosure (§10.3). Explicitly **not** in this phase: token-estimate UI, in-chat provider switching, edit/regenerate affordances (§2). Screens call hooks only. | Manual pass on Android + desktop/web builds incl. one visual corpus question; locales audit green; no screen imports db/network/vault directly |
| **6 — Hardening audit** | §13 architecture tests added and green; injection fixture set (excerpts containing instruction-shaped text, fake "add domain" requests, invented citations, hostile image-result metadata) run through the full fake pipeline; log/export/reset greps; key-redaction check across LLM *and* search adapter error paths. | All §13 items green; findings fixed or recorded here |
| **7 — Docs & floors** | Update `file_structure.md` (research homes), `screen_flow.md` (entry point), `project_plan.md` + `feature_inventory.md` if they enumerate client features, `FEATURE_LANDSCAPE.md` §5/§4.1 boundary note, `testing.md` floors if new scopes were added, privacy/help text if Phase 0 said so, recorded §8.4 corpus outcomes and §8.3 search pricing/free allowances as measured. Status line of this document updated to implemented with phase notes, as the sync plan does. | `bun run docs:audit` green; no doc claims a capability the code lacks |

---

## 15. Risks

| Risk | Mitigation |
| --- | --- |
| No search backend passes §8.3 (snippets + domain restriction + BYOK + CORS). | Phase 0 exists to discover this before any product code. Fallbacks in order: backend with weak restriction but high result volume (app-side filter still enforces, strict may often be empty — then strict mode must say so honestly); user-configured SearXNG URL in settings; provider-native search as a *new decision* reopening §5/§8.2. Shipping strict mode that secretly falls back to open web is not an option. |
| A provider blocks browser/Electron origins (conflicting reports for Grok;  [removido] needs its opt-in header). | Measured per platform in Phase 0. Android native fetch is the floor platform; web/desktop support is promised per-provider only where measured. A fixed-host Electron forwarder (§12) is the escape hatch, never a general proxy. |
| Users must obtain a second key (search) and bounce off the feature. | Criteria §8.3.4 weighs this up front; settings treats search config with the same disclosure/vault discipline as model keys. Free monthly allowances (§8.3) are part of the Phase 0 choice, not an afterthought. |
| Search spend surprises (empty searches billed, fallback/image requests stacking, a free allowance silently exhausted). | §9 caps requests per turn before any call is made, basic tier only, no automatic retries; search-quota failures map to their own error kind and never fall through to an LLM call (§13). | List prices move and free allowances reset monthly; Phase 0 records the chosen backend's current terms and Phase 7 docs repeat them as measured, not as promises. |
| Snippets too shallow for a class of questions (visual, procedural, normative — §8.4 #2/#6/#7). | Corpus-driven decision in Phase 0: richer provider excerpts or a second deterministic search are tried before any reconsideration of page fetching; answers stay at honest orientation level with source links (§7.3). | Some questions will remain "start here, open the source" results. That is a stated limit of v1, not a defect to hide. |
| No candidate backend passes the image criterion (§8.3.7). | Ship text-only v1 with source cards linking out (§8.5 tier 3 rejected); image support becomes a later, separate decision against a proven backend. | Visual questions answer in words only until then. |
| Whitelist seed/presets are wrong for someone (too narrow → empty strict answers; too broad → false trust; a promoted domain later changes hands). | Seed and presets are editable user configuration shown as checklists before adding (§6.3), strict-empty is an explainable answer with a per-question expansion escape (§6.2/§7.1), and promotion is always a deliberate tap naming the domain. Nothing is remote-managed. |
| `HEAD` checks mislead (403 bot walls read as "dead"; CORS reads as "unverified" on some platforms). | Three-state advisory badge (§7.2): `blocked` and `unverified` are first-class, never displayed as failure of the source. |
| Provider APIs/pricing/model ids churn (all three named providers changed surfaces recently). | Thin adapters isolate churn to one file each; model id is user input, not an enum; error-kind mapping absorbs renames. |
| Key leaks via a future "export everything" or backup feature. | Local-only tables + vault-only keys (§10) make the safe shape the default; §13 export test guards it. Any future backup feature must re-argue §4's key row. |
| Scope creep toward a general assistant (story Q&A is the obvious next ask). | §2 non-goals + §5 architecture tests: story data entering a prompt would require imports the tests forbid, so the change would be visible as a deliberate decision, not a drift. |
| Feature lands while sync extraction shims still move client services. | The header gate. Phase 0 (probes/docs) is the only pre-gate work. |

---

## 16. Open questions (settled by Phase 0, before Phase 1)

1. Which search backend (§8.3), and does it need a user key? What are result volume, snippet
   quality and image yield on the §8.4 corpus inside a strict whitelist, and what exactly is
   billed for empty/failed requests, for >10 results and for image requests?
2. Per provider × per platform (Android, hosted web, Electron): does a direct call succeed from
   the app's real origin, with which headers? Specifically:  [removido]'s browser-access header
   requirement off-browser, Gemini key-in-header acceptance on current endpoints, Grok CORS
   (published reports conflict).
3. `HEAD` from web/Electron renderers: allowed by target CORS or not? If not, is `unverified`
   acceptable for v1 on those platforms, or is a fixed-host Electron `HEAD` helper (§12) worth it?
4. Plain-web key storage: memory-only per session (§10.3 proposal) — acceptable, or is the
   feature desktop/Android-only in v1 with web showing an explanation instead of a key field?
5. Exact §9 numbers (snippet caps, window sizes, search/expansion caps, timeouts) after spike
   measurements on the §8.4 corpus: real snippet lengths, latencies, strict yields per question,
   LLM-vs-search cost per answered question, and whether the §6.2 gate thresholds (3 valid
   excerpts / key-term overlap) separate the corpus's sufficient from its partial cases.
6. Seed whitelist and thematic preset contents and size (cap entries at a number the strict
   search can actually use; if the §8.3 winner caps domain restrictions, the cap bites here).
   Which topics do the seed domains demonstrably fail on the corpus, and is that accepted?
7. Navigation entry point: story-selection/settings area only, or also a MainSystem drawer leaf
   (opening the same global, non-story-scoped chats)? Lead with the former; the latter is a
   Phase 5 UI decision.
8. Does the privacy policy/terms text need a BYOK paragraph (provider + search backend receive
   question text; keys on-device), and does the hosted web build's legal surface need it too?
9. Streaming: confirm non-streaming v1 (§3.11) after seeing real latencies in the spike; if a
   provider call routinely exceeds comfortable wait, revisit with a partial-display design rather
   than silently streaming unfiltered citations.
10. Deep profile (§9): settings preference only (current proposal), or does the corpus show a
    per-question need that justifies revisiting? Confirm the balanced/deep numbers against
    measured cost per answered question for one cheap and one frontier model.
11. Strict per-question expansion (§6.2): exact copy and pending-turn behaviour (what the user
    sees on leaving/returning with an unexpanded, unanswered strict question), and whether the
    `strict-expanded` snapshot wording stays honest in history.
12. Images (§8.5): does any candidate backend pass criterion 7 on corpus questions #2/#6 —
    relevant thumbnails whose **pages** pass the whitelist at an acceptable rate in strict mode?
    If not, text-only v1 is the recorded consequence, not a scraping fallback.

---

## 17. Definition of done

- The sync-extraction gate (header) passed before Phase 1; Phase 0's answers are recorded in
  §8/§9/§16.
- A user can, on Android and on desktop (and web, if §16.4 says so): add LLM and search keys,
  choose provider/model/mode/profile, edit the whitelist in settings, ask a research question, and
  receive an answer whose every link is a stored citation from that turn — in strict mode, only
  from whitelisted HTTPS domains; in hybrid mode, only after the §6.2 cascade gate fires, with
  external sources numbered after trusted ones and badged as outside the whitelist.
- The §9 call caps hold in tests with counting fake ports: 0 LLM calls when no valid source
  exists, exactly 1 otherwise; text searches within the profile cap, basic tier only; image
  search only bundled-thumbnails or on-demand (§8.5), with the LLM receiving no image data.
- The §8.4 corpus outcomes are recorded from Phase 0: the sufficient questions answer at
  orientation level with accepted citations, the partial/visual/context-dependent ones degrade
  honestly (orientation + sources, images or explicit limits), and none silently fabricates
  provenance.
- No research module can reach the filesystem, a story table, the sync engine or the Keres API —
  proven by architecture tests, not by inspection (§5, §13).
- No LLM or search API key exists in SQLite, `AsyncStorage`, logs, errors, exports or sync
  payloads; app reset removes both kinds (§10.3, §13).
- No page fetching/parsing (text or image scraping included), no provider tools, no auxiliary or
  repair LLM calls, no auto-retried paid POSTs/searches; budgets of §9 enforced in code and tested.
- No token-estimate UI, in-chat provider switching/fallback chains or edit/regenerate affordances
  were added (§2) — the §9 caps, not chat chrome, are the spend control.
- Conversations survive restart, delete completely on request, and never sync or export (§11).
- Every user-visible string exists in English and Portuguese; help explains BYOK, modes, local-only
  storage and key caveats; `bun run locales:audit` and `bun run docs:audit` pass.
- `bun run check`, `typecheck`, `lint`, `knip`, `test:report` pass with floors raised, not lowered.
- Docs updated per Phase 7; the status line of this document amended to implemented.

---

## 18. References

- House rules this plan inherits: [`file_structure.md`](../structure/file_structure.md),
  [`testing.md`](../structure/testing.md), [`screen_flow.md`](../structure/screen_flow.md),
  [`FEATURE_LANDSCAPE.md`](../product/FEATURE_LANDSCAPE.md) (§7 decision gates answered in §1/§11),
  and `CONTRIBUTING.md` (English docs/code, `(APP)`/`(DESKTOP)` commit prefixes).
- Sync boundary relied on: [`sync_engine_extraction_plan.md`](sync_engine_extraction_plan.md)
  §1.1 (kinds of tables), §11 (behaviour that must not regress), §12 (phases 6–8 gate).
- Provider surfaces to re-verify in Phase 0 (checked at planning time; APIs move):
   [removido] web-search/domain-filter docs (<https://platform. [removido].com/docs/en/agents-and-tools/tool-use/web-search-tool>),
  Gemini grounding docs (<https://aistudio.google.com/docs/google-search> — note domain
  *exclusion* only, §8.2), Grok API docs (<https://docs.grok.com>).
- Search pricing/metering checked at planning time for §8.3 (re-verify in Phase 0):
  Brave Search API pricing (<https://api-dashboard.search.brave.com/documentation/pricing> — web,
  images and LLM-context results under one per-request plan),
  Tavily credits (<https://docs.tavily.com/documentation/api-credits> — basic vs. advanced search),
  Exa pricing (<https://exa.ai/docs/admin/pricing> — Lite/Auto/Deep tiers, per-result charges
  above the included count).
- Precedents in tree: `apps/client/src/services/auth/TokenVault.ts` (vault + Electron bridge
  pattern), `apps/client/src/db/schemas/editorDrafts.ts` (local-only table shape),
  `apps/client/src/db/schemas/clientSettings.ts` fields `seenTutorials` (versioned JSON in text),
  `apps/client/src/services/account/LocalDataReset.ts` (forgetting outside-database state),
  `apps/desktop/src/main.ts` (`safeStorage` auth vault, trusted-renderer IPC, fixed-purpose
  bridges), `apps/desktop/src/security.ts` (URL/sender validation style), and `expo-image` in
  `apps/client/package.json` (the client's existing lazy remote-image component with cache, used
  for §8.5 thumbnails instead of a new image pipeline).
