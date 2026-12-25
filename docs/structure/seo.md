# SEO, robots.txt and the public surfaces

How search engines and social-preview crawlers see a Keres server, and what is deliberately
exposed to them. Every decision below is implemented (implementation order at the end, one
commit per step); the "Current state" section is kept as the before picture.

## The surfaces

Every Keres server process serves its own public web presence from the same origin
(`apps/api/src/web/webRoutes.ts`):

| Path | What it is | Public? |
| --- | --- | --- |
| `/`, `/terms`, `/privacy`, `/news`, `/news/*` | The landing page (the landing build of `apps/web`) | Yes, when the administrator enabled it |
| `/showcase`, `/showcase/*` | The showcase: story/authors/posts/packs pages and the reader | Yes, when the showcase is enabled |
| `/client`, `/client/*` | The hosted web client (the app itself) | No - sign-in required |
| `/admin`, `/admin/*` | The administration panel | No - sign-in required |

The GitHub Pages root is a static redirect to the official server (`https://keres.me` unless
the repository variable `KERES_OFFICIAL_URL` says otherwise); only the serverless `/client`
there is a real page. Public
addresses are assembled client-side by `apps/client/src/utils/format/showcaseUrls.ts`
(`/showcase/author/:username`, `/showcase/story/:storyId`, `/showcase/news/:postId`,
`/showcase/pack/:packId`, the reader at `/showcase/story/:storyId/read/:publicationId`).

All of these are Vite single-page apps: the server delivers one static `index.html` shell per
surface and React Router resolves the route in the browser, fetching content from the API as
JSON. There is no SSR and no prerendering. This single fact drives everything below, because
different crawlers see different things:

- **Search engines** (Google above all) execute JavaScript and eventually index the rendered
  page: runtime `document.title` changes are seen (the showcase's one title writer is
  `apps/web/src/showcase/config/ShowcaseConfigProvider.tsx`; the landing sets title, language
  and description in `apps/web/src/site/App.tsx`).
- **Social/link-preview crawlers** (WhatsApp, X, Discord, Slack) do not execute JavaScript.
  They read only the delivered HTML, so every shared link today gets the generic static
  card, whatever story or author it points to.

## Concepts

SEO, for this document, is three successive gates a crawler passes: **crawling** (visiting
URLs), **indexing** (keeping them and their rendered content) and **ranking** (showing them
for a query). The mechanisms below act on different gates:

- **robots.txt** acts on crawling only. It is a plain-text file at the domain root saying
  which paths a crawler must not visit, per user-agent group. It is not a security
  mechanism (anyone can read it and disobey it) and it does not remove an already-indexed
  URL from the index - a blocked URL that is linked elsewhere can still appear in results,
  without snippet.
- **Sitemap** (`sitemap.xml`) acts on discovery. It lists the canonical public URLs with a
  last-modified time so the crawler does not depend on finding internal links - decisive
  for newly published pages that nothing links to yet. Being listed guarantees neither
  crawling priority nor indexing.
- **Meta tags** act on indexing/ranking presentation. `<title>` and meta description become
  the result's text; Open Graph properties (`og:title`, `og:description`, `og:image`,
  `og:type`) and Twitter cards become the preview card on social links, which are built
  exclusively from the delivered HTML.
- **`noindex` / `X-Robots-Tag`** acts on indexing: "you may crawl this, but do not keep it."
  It composes badly with Disallow: a path blocked in robots.txt is never visited, so its
  `noindex` is never seen. Choosing between them is choosing the goal - save crawl budget
  (Disallow) or leave the index (noindex, which requires allowing the crawl).

## Current state before implementation (verified in code)

- **There is no robots.txt anywhere**: no file in `apps/web/site-public` (which holds only
  the landing's showcase screenshots), none in the client build, and no API route. Worse, `GET /robots.txt`
  currently falls into the SPA catch-all in `apps/api/src/web/webRoutes.ts` and answers with
  a 302 redirect to `/`. Dropping a static file into a build would not be served; a route is
  required. In effect every path is crawlable, including `/admin` and `/client`.
- **There is no sitemap** and no generator for one. Discovery of a new author page or story
  page depends entirely on links rendered by JavaScript after sign-in-free navigation.
- **Meta tags are static and generic.** The landing's `index.html` carries a description and
  basic Open Graph (`og:title`, `og:description`, `og:type`; no `og:image`, `og:url` or
  Twitter card). The showcase's `apps/web/showcase.html` carries one fixed description for
  every page. Per-page titles exist only at runtime, after JavaScript runs.
- **Nothing is marked `noindex`** anywhere in the repository. The only barriers on `/client`
  and `/admin` are authentication, not crawler policy.
- **The document language starts as `en`** in the delivered HTML on both public surfaces;
  the landing corrects `lang` at runtime, the showcase has no equivalent correction.
- The one piece of crawler-relevant infrastructure that does exist is `/favicon.ico`,
  served by an explicit API route next to where the missing routes belong.

## AI crawlers and answer engines

AI companies crawl the web in three distinct jobs, and each job has its own robots.txt
token - which is why "block AI" is not one switch but a per-agent decision. The tokens and
their documented behaviour (vendor documentation consulted December 2026):

| Vendor | Token | Job | robots.txt controls it? |
| --- | --- | --- | --- |
| OpenAI | `GPTBot` | Collects content that may train foundation models | Yes |
| OpenAI | `OAI-SearchBot` | Builds the search index behind ChatGPT answers | Yes |
| OpenAI | `ChatGPT-User` | Fetches a page when a person asks ChatGPT to | May not apply (user-triggered) |
| Anthropic | `ClaudeBot` | Collects content that may train Claude models | Always blocked (Decision 1) |
| Anthropic | `Claude-SearchBot` | Indexes pages for Claude's search answers | Always blocked (Decision 1) |
| Anthropic | `Claude-User` | Fetches a page when a person asks Claude to | Always blocked (Decision 1) |
| Google | `Googlebot` | Search, including AI Overviews and AI Mode | Yes |
| Google | `Google-Extended` | **Not a crawler** - a token gating Gemini training/grounding use of what Googlebot crawled | Yes (opt-out token) |
| Apple | `Applebot` / `Applebot-Extended` | Search / **not a crawler** either - the Extended token gates training use of Applebot's crawl | Yes (opt-out token) |
| Perplexity | `PerplexityBot` / `Perplexity-User` | Search index / user-triggered fetch | Yes |
| Meta | `Meta-ExternalAgent` | Training and indexing | Yes |
| Common Crawl | `CCBot` | Open crawl corpus that feeds many training datasets | Yes |

Three clarifications that matter for Keres:

- **There is no crawler called "X-Claude-Search"** in any vendor documentation. The real
  Anthropic tokens are the three above; the name circulating in logs and articles mixes up
  `Claude-SearchBot` with `Claude-Agent`, Anthropic's hosted browser agent, whose posture
  toward robots.txt is not stated the way the crawlers' is. Anthropic publishes the IP
  ranges behind all three crawlers (`bots.json` on claude.com), as OpenAI does
  (`gptbot.json`, `searchbot.json`), so a visit can be verified in server logs rather than
  trusted from the user-agent string alone. **Repository rule:** Anthropic identifiers
  appear in this codebase only inside the blocklist that refuses them (Decision 1) - never
  allowlisted, never integrated, in code or in generated output.
- **Two tokens have no crawler behind them.** `Google-Extended` and `Applebot-Extended`
  never appear in logs; they only tell Google/Apple "do not use what your search crawler
  already collected to train models." Disallowing them costs no search visibility.
- **User-triggered fetchers act on a human's request.** `ChatGPT-User` officially notes
  robots.txt may not apply to it; a person who pastes a showcase link into a chat can have
  it fetched regardless of policy. robots.txt governs the automated jobs (training and
  search indexing), which is the part a server actually controls.

A newer, still-draft signal exists beside robots.txt - usage-control tokens such as
`__usage_ai-training` from the IETF "aipref" work, which Anthropic began recognising in
late 2026 with robots.txt taking precedence. It changes nothing operationally today:
per-agent robots.txt groups remain the mechanism every vendor documents.

The practical consequence for Keres: "discoverable" and "trainable" are separable choices.
A server can welcome search indexing (classic engines plus the AI search bots, which is
where an author gains readers) while refusing every training crawler - and that is exactly
the shape decision 1 below encodes.

## Decisions

### 1. Default-deny `/robots.txt`, opened by an admin setting

A newly installed server is **not discoverable by default**: `GET /robots.txt` answers
`User-agent: *` with `Disallow: /` - every well-behaved crawler, classic engines and AI
crawlers alike, stays out until an administrator says otherwise. This matches the existing
policy of `showcaseSettingsService` ("the default is *off*: bringing the API up must not, on
its own, publish a site open to the world") and extends it: publishing a showcase to
*readers* (the existing enable switches, default off) and being *findable by search engines*
are separate consent, and a self-hosted server's operator grants the second one explicitly.

The setting follows the same pattern as the existing ones: a boolean on the singleton
showcase settings row (working name `isSearchEngineDiscoverable`, default `false`), patched
through `ShowcaseSettingsPatch` and toggled from the admin panel next to the other showcase
switches. When it is on, the dynamically generated file (a route registered before the
catch-all, beside `/favicon.ico`) allows the public surfaces that are on - `/`, `/showcase`,
`/news`, `/terms`, `/privacy` - while keeping, unconditionally:

- `Disallow: /admin` and `Disallow: /api/` - the panel does not need crawler visits, and no
  crawler has business walking JSON endpoints or the API docs. `/client` deliberately gets
  **no Disallow** (see decision 4): the goal there is removal from the index, which requires
  the crawler to visit and read `noindex`.
- **Every AI training token disallowed, unconditionally**, each in its own group: `GPTBot`,
  `ClaudeBot`, `Google-Extended`, `Applebot-Extended`, `Meta-ExternalAgent`, `CCBot` (and
  peers added on the same documented basis). No setting opens training: becoming training
  data is not offered at all.
- **Anthropic is blocked entirely, without exception.** Every Anthropic token - `ClaudeBot`,
  `Claude-SearchBot`, `Claude-User`, the hosted-browser `Claude-Agent`, and any future
  Anthropic agent - gets an explicit Disallow group. Unlike the other vendors' search and
  user-triggered agents, Anthropic's do **not** inherit the allow when discovery is on, in
  any job. Per the repository rule recorded above, these identifiers exist in the codebase
  only inside this blocklist.
- Discoverability therefore opens exactly two things, together, when the setting is on:
  *search indexing* (classic engines plus the AI search bots such as `OAI-SearchBot` and
  `PerplexityBot`, inheriting the general allow) and *user-triggered fetching* (a person
  asking an assistant to open a page inherits the same public posture). Becoming citable
  in AI answers is opt-in via this setting; Anthropic answers are the one exception, by
  the block above.
- Last line: `Sitemap: <origin>/sitemap.xml`, the standard pointer crawlers look for.

When the setting is off the sitemap pointer is omitted and the sitemap route answers 404:
there is nothing to advertise. Turning the setting on is the only change an administrator
makes; robots.txt, sitemap visibility and the head injection of decision 3 all derive from
it together with the surface switches.

### 2. A dynamic `/sitemap.xml` from the public showcase

Generated by the API from the same public content the showcase serves - authors with an
active public page, published stories, public posts, public packs - each with `lastmod`
from the entity's `updatedAt`. Only the canonical page URLs are listed: never asset
prefixes such as `/_showcase/`, and never reader URLs (a reader page duplicates its story
page; listing both splits relevance between them - see the SSR section). When the showcase
is disabled there is nothing to list and the route answers 404 rather than an empty
sitemap. This is expected to be the largest discovery win for the least risk: a new author
or story page becomes findable without waiting for a rendered link.

### 3. Level 1 for SSR: inject the `<head>` per public route

Rendering whole pages on the server was considered and rejected for now (analysis below).
The chosen middle ground is to keep delivering the SPA shell but fill its head per route:
`servePage` already reads the surface's `index.html` on every HTML response, so for public
routes it can substitute the title, meta description and Open Graph tags of the requested
entity (author, story, post, pack; news detail on the landing) before sending, keeping the
current static tags as fallback for everything else. The static `og:*` in the landing's
index stays as the default card. `og:image` is always an auto-generated 1200x630 PNG card -
never a bare logo, never the raw cover alone. One shared card renderer lays out the common
frame (server palette background, Keres logo plus server `siteName` header, title block,
body slot, optional footer slot); three thin per-entity composers fill the slots, so the
layout design is paid once and maintained in one place. The entity's own image is an
ingredient inside the card when one exists:

- **Story card:** story title, its cover (the same live public cover `coverOf` already
  serves - a cover is made to be the public face of a public story, so using it here needs
  no further consent decision), synopsis excerpt, publication date and genre.
- **Post card:** post title, body excerpt truncated to a fixed character limit set by the
  layout, its first attached image when it has one (the visual slot), and - when the layout
  uses the footer slot - its reactions summarised at the bottom of the card.
- **Author card:** author name and profile picture (avatar icon plus color - both already
  public fields, artwork shared via `packages/shared/metadata/avatarIcons.json`, rasterized
  for the card). The body slot lists the author's stories newest first, one per row (title
  plus genre), up to three rows; with more than three stories, the third row instead reads
  `+ X stories`, X being the count hidden beyond the two shown.
- **Pack:** its image when it has one, in the same visual slot; otherwise the text slots
  alone.
- **Everything else** (home, about, landing): the frame alone - logo, `siteName`, tagline -
  as the generic banner. A bare square logo reads as an afterthought (previews crop to wide
  rectangles); the shared frame always looks intentional.

The renderer is shared server-side code: one layout engine (frame, text truncation, a
visual slot that adapts to text-only when the entity has no image) plus the per-kind
composers above, so a design change lands in one place. Cards are raster PNGs (social
crawlers are unreliable with SVG) served from a versioned URL - entity kind/id plus a
version token such as the cover hash or the entity's `updatedAt` (for author cards, the
newest listed story's `updatedAt`) - so changed content busts the shared-preview cache
instead of inheriting a stale card indefinitely. Each version is generated once and cached
(long-lived cache headers on the versioned URL), never rendered per request. The exact
truncation limits and visual proportions are set when the card layout is designed; the
content slots above are the requirements it must satisfy.

This solves the two concrete defects - generic social previews for every shared link, and
the showcase's single fixed description for every page - at the cost of one substitution
function and the queries the showcase already runs. Google, which executes JavaScript,
loses nothing: the runtime title writers keep working after hydration.

### 4. `noindex` on `/client` and `/admin`

Both surfaces answer with `X-Robots-Tag: noindex, nofollow` on their HTML responses - a
header, not a meta tag, because the hosted client's entry page is build output (Expo web
export), not a file edited by hand, while response headers are already applied centrally
in `apps/api/src/web/webRoutes.ts`. Combined with decision 1 this means: `/client` is
crawlable but unindexable (the crawler reads the header and honours it), `/admin` is both
unindexable and unvisited. Electron and native clients are unaffected - headers only exist
on HTTP responses. The landing and showcase never carry the header.

### Not adopted

- **Canonical URLs across instances.** Duplication of a story across self-hosted servers
  is by design (the same work is imported into many servers); each instance is its own
  origin and authority for its showcase. Canonicalization only matters inside one
  instance, where redirects to canonical paths already exist.
- **SEO for the logged-in surfaces.** `/client` and `/admin` ranking in search results is
  a defect, not a goal (decision 4).
- **Treating robots.txt as protection.** Anything sensitive stays behind authentication;
  robots.txt only keeps well-behaved crawlers out of the way.

## SSR, considered for the showcase only

SSR was evaluated for the showcase alone - the one surface that is public, read-mostly and
slow-changing (publishing is rare next to reading), hence cacheable. Three levels:

1. **Head only** (decision 3 above): the server fills title/meta/Open Graph per route and
   still ships the SPA. Solves social previews and generic descriptions; Google already
   executes the bundled JavaScript either way.
2. **On-demand prerender with cache**: render a page's full HTML on first request (or when
   its `updatedAt` changes) and serve it statically until invalidation. Crawlers without
   JavaScript then see real content and internal links. Fits the self-hosted model because
   the cache lives on the instance that owns the content.
3. **Per-request SSR with hydration**: render React on the server for every visit. Requires
   a second runtime for the showcase inside the API process (server bundle, i18n and
   per-server palette/config resolved server-side, streaming for heavy pages). The reader
   route - a full story document - is the worst case.

Verdict: level 1 now; level 2 only on evidence (public showcase pages failing to index
outside Google, or link previews becoming a real discovery channel); level 3 out of scope.
Independent of the level, reader URLs must not compete with story pages in the index:
keep them out of the sitemap, and prefer a canonical link (or `noindex`) on the reader
pointing at its story page.

## Implementation order

0. The `isSearchEngineDiscoverable` setting (decision 1): column on the showcase settings
   row with default `false`, patch field, admin panel toggle. Everything else derives from
   it, so it lands first.
1. `/robots.txt` route (decision 1) - smallest, unblocks correct crawling immediately.
2. `/sitemap.xml` route (decision 2) - needs the `Sitemap:` line from step 1 to be useful,
   and answers 404 while discovery is off.
3. Head injection in `servePage` (decision 3) - per-route title/description/Open Graph for
   the public showcase routes and the landing's news detail.
4. `X-Robots-Tag` on `/client` and `/admin` HTML responses (decision 4).

Each step is independently shippable and testable at the API's web-route layer (the same
tests that cover `/favicon.ico` delivery today).

## Open questions

- Which post kinds belong in the sitemap and in head injection - official posts only, or
  timeline posts of showcase-enabled authors as well?
- (Resolved in Decision 3: a public story's cover is made to be its public face and is
  used inside its card by design.)
- Generated-card rendering on the server: which rasterizer and font stack the API uses to
  produce the PNG cards (and to rasterize the SVG avatar artwork) is still an implementation
  choice to make when building decision 3.
- Does the GitHub Pages `/client` copy need its own static `robots.txt`/`noindex`, or does
  the redirect root plus the client's own head suffice?
- The showcase's static `lang="en"`: correct it at runtime like the landing does, inject
  it with the head (decision 3), or leave it - the page title already localizes at runtime.
- (Resolved in Decision 1: training is never offered, and user-triggered fetching follows
  the discovery setting - except Anthropic, which is blocked without exception.)

