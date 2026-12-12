# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

nhdb is a personal multi-user web app that catalogs a doujin collection. It
scrapes title metadata from any gallery site (no per-site code — see "Title
sources"), stores it in Neon Postgres via Prisma, and serves a
filterable/sortable gallery plus reading stats. Next.js 16 App Router,
React 19, Tailwind v4, pnpm.

## Commands

```bash
pnpm dev            # next dev — drive it via http://localhost:3000 (see gotcha below)
pnpm build          # prisma migrate deploy && prisma generate && next build --webpack
pnpm lint           # eslint
pnpm typecheck      # tsc --noEmit
pnpm test           # vitest run (pnpm test:watch to iterate)
pnpm scraper        # standalone scraper HTTP server on :3333 + ngrok tunnel
pnpm rescrape       # bulk re-scrape via the running app's /api/scrape
```

- `pnpm rescrape` (no flags) re-scrapes only tag-less titles; `--all`,
  `--full-title` (rows with no full title yet), `--list`, `--limit=N` are also
  supported. The app must be running, and it needs
  `NHDB_SESSION_COOKIE` (a signed-in Cookie header) plus a registered scraper
  host in production. A 429 makes it wait for `Retry-After` and retry the same
  title (`scripts/lib/retry-after.ts`), so `--all` pauses at the hourly budget.
- To compile without deploying migrations: `pnpm exec next build --webpack`
  (never plain `pnpm build` against a database you don't mean to migrate).
- After any change to `prisma/schema.prisma`, run `pnpm prisma generate` — the
  client is generated to a **non-standard, gitignored** path (see below).
- Tests are **vitest** (`*.test.ts(x)` next to the code). Default environment is
  node (parsers, mappers, the /api/scrape route with mocked deps); component
  tests opt into jsdom per file via a `// @vitest-environment jsdom` docblock
  (see `components/ScrapeJobsProvider.test.tsx`, which covers the scrape pool).
  `.github/workflows/ci.yml` runs lint + typecheck + test on every PR; it needs
  no secrets, because `prisma generate` never connects.
- **DB-backed tests** (`prisma/migration.test.ts`) skip unless
  `NHDB_TEST_DATABASE_URL` is set. Point it at a Neon **schema-only** branch
  named `tests`, database `nhdb_test` (the test's guard accepts nothing else in
  the cloud); every test builds and drops its own `nhdb_test_*` schema. No
  Docker needed: `psql` comes from Homebrew's `libpq`, which is keg-only, so put
  `/opt/homebrew/opt/libpq/bin` on `PATH` (or pass it as `PG_BIN_DIR`). Read the connection string into a
  shell variable and never print it — and never `ps` with arguments while the
  test runs, since psql gets it on its command line. A branch inherits its
  parent's role passwords.
- **Testing the UI like a user**: sign up a dedicated account through the real
  sign-up form, and keep its credentials in a gitignored `.env.*` file, never in
  the repo. Drive it with Playwright (headless shell from `playwright install`).

## Non-obvious gotchas

- **Dev server: use `localhost`, not `127.0.0.1`.** Next 16's dev bundle blocks
  on `127.0.0.1` and renders a blank page.
- **This is Next.js 16 with breaking changes vs. training data** (per AGENTS.md).
  Read the relevant guide in `node_modules/next/dist/docs/` before writing Next
  code — the caching/`"use cache"` APIs in particular are new.
- **The auth SDK writes cookies from Server Components, which Next forbids.**
  Past the 60 s session cache, `auth.getSession()` gets refreshed cookies back
  from Neon Auth and the stock `createNeonAuth` context throws on storing them
  — the first page load after a minute idle crashed. `lib/auth/server.ts`
  builds the server methods on a context that skips that write mid-render, and
  `proxy.ts` forwards the cache cookie it re-issues into the rendered request.
  Don't swap `auth` back to plain `createNeonAuth(...)`.
- **The browser auth client throws; it does not return `{ error }`.** Its fetch
  hook rejects every failed request with an `AuthApiError` carrying a
  *normalized* code (`invalid_credentials`, `email_not_confirmed`, …; OTP
  errors keep only their text). Read failures through `lib/auth/errors.ts`
  in a `catch` — checking `result.error` alone reported a wrong password as
  "could not reach the sign-in service". Managed Auth cannot change a user's
  email address; name, password and the OTP password reset work.
- **Leaving a page does not unmount it.** With Cache Components, Next keeps up
  to 3 visited routes alive in React `<Activity>` (hidden, `display: none`):
  coming back shows the same state, and every effect runs again (verified in
  this app: a layout-effect cleanup fires on leave, effects re-run on return).
  So `NhdbApp` re-queries its first page whenever you return to the gallery
  (its filters effect re-runs), and anything that must start fresh per visit
  resets itself in a `useLayoutEffect` cleanup — see `components/Swipe.tsx`.
- **Prisma client lives at `lib/generated/prisma/`**, not `@prisma/client`.
  Import `PrismaClient` / `Prisma` from `./generated/prisma/client` (see
  `lib/db.ts`, `lib/titles.ts`). The directory is gitignored, so a fresh clone
  must run `prisma generate` before typechecking.

## Architecture

### Tenancy

Neon Auth identifies each verified user. Pages, Server Actions and the scrape
API gate access through `lib/session.ts`; the proxy only improves navigation.
All `lib/titles.ts` functions take `userId` first, including cached reads. Resolve
it from the session outside `"use cache"`, never from client input. Titles use
`(user_id, hashtag)` keys; entities and joins belong to the same user, enforced by
composite foreign keys. Statistics, affinity and ghost tags are per collection.
Cache tags come from `lib/cache-tags.ts` and include the owner. Browser scrape
queues use `nhdb.scrapeJobs.v3:<userId>` (keyed by `source:id`) and reset when
accounts change.

Migration 6 parks legacy rows under `nhdb:unclaimed`; `pnpm claim <auth-user-id>`
transfers them atomically into an empty account. Restarting the app clears the
in-memory reads only: `getDataset` is `"use cache: remote"`, so a deployment
that cached the empty account keeps it until `dataset:<userId>` is invalidated
(`vercel cache invalidate --tag …`, or any title save/delete made on that
deployment — a write from local dev busts only the local cache). See README.

Sign-up is open, so `/api/scrape` charges a per-user budget
(`lib/rate-limit.ts`, migration 7) before it spends real resources — the user's
scraper, and a serverless function held open for up to `maxDuration`.
It lives in Postgres **because** the app is serverless — an in-memory bucket is
per lambda instance, which multiplies the limit by the instance count. Charge it
only on paths that actually scrape: a commit of an already-scraped payload spends
no scrape budget, and a malformed request spends nothing. New titles instead
spend a separate **240/hour** commit budget inside `upsertScrapedTitle`, shared
by the route and Server Action; re-scrapes spend no commit budget. A **5000-title**
cap admits existing identities even when the collection is already over it.
The title write takes a per-user transaction advisory lock before the conditional
insert/count, then charges only a fresh insert (`RETURNING xmax = 0`), before
creating entities. Any denial or later failure rolls the whole transaction back.
`markRead` uses the same lock, dedupes a title within **10 minutes** and charges
only a new log against **500/day** (UTC). Payloads allow **64 entities/kind**;
the unchanged fixture corpus measured 24 tags and at most 3 of any other kind.

Before fetching, `/api/cover` charges **10,000 requests/user/UTC day** and
**500,000 requests/deployment/UTC month**, in one transaction (both or neither).
Failed fetches and byte-precheck denials still spend a request. A read-only
pre-check, run concurrently with that charge (a request denial still answers
first), rejects already-exhausted user/global byte counters without fetching;
the after-fetch byte charge remains authoritative under concurrency.
The route caps an image at **1 MiB**, then charges its actual returned bytes
against **3 GiB/user** and **4 GB/deployment** per UTC calendar month. Both
conditional upserts live in one transaction, so either denial increments neither
counter. Browser copies stay private and immutable for 30 days; failures fall
back to procedural art. Migration `9b_usage_budgets` adds `usage_budget`, whose
rows reset in place, leaving migration 7's key untouched. The builders are in
`lib/usage-budget.ts`; limits/errors are client-safe in `lib/usage-limits.ts`.
`markRead`'s SQL is shared with DB-backed tests through `lib/read-log.ts`.
Quota failures return HTTP 429 with Retry-After; `commitScrapedAction` and
`commitScrapedBatchAction` return `{error}` as data (per title, for the batch)
so Next's production error redaction cannot hide it from quick add, refresh or
batch jobs (failed jobs keep their payload for retry). Only an error named
exactly `"ValidationError"` (ours) is shown as such; anything else — Prisma's
`PrismaClientValidationError` included — becomes a generic message.

The single-statement conditional upsert is what keeps
four concurrent pool scrapes from losing updates; don't split it into a read and
a write.

### Per-user scraper hosts

The collection is shared infrastructure; the scraper is not. Each user registers
their own hosts on `/account` (`scraper_endpoints`, migration 8), tried in
`position` order — the per-user version of the old ngrok-then-Render pair. In
production the `SCRAPER_SERVICE_URL*` env vars are **ignored**; they survive only
as a dev convenience, because a shared fallback would put everyone's scraping
back on one person's box.

Three things here are load-bearing and easy to undo:

- **The URL is user input that the server fetches**, i.e. SSRF. `lib/net-guard.ts`
  requires https, rejects every non-public resolved address (IPv4-mapped and
  NAT64 IPv6 unwrapped so `::ffff:169.254.169.254` cannot sneak through),
  pins each connection to checked IPs via `lib/public-fetch.ts` (undici socket
  lookup, no second resolution; standard TLS hostname/SNI checks), and the fetch
  sets `redirect: "error"`. Removing any one of those re-opens it. Those Agents
  come from npm undici 8 but are handed to Node's global fetch, whose bundled
  undici (7.x on Node 24) speaks the v1 handler API, so they are wrapped in
  `Dispatcher1Wrapper`; unwrapped, every guarded fetch fails with "invalid
  onRequestStart method" (lib/public-fetch.test.ts catches it).
- **Secrets are AES-GCM encrypted** (`lib/secret-box.ts`, `SCRAPER_CRED_KEY`) and
  never reach the browser — the UI gets `hasSecret`, not the value. A host whose
  secret will not decrypt is dropped, never called unauthenticated.
- **The list is rewritten whole** on save; positions are contiguous from 0, and a
  kept secret is carried over by URL so a reorder preserves it while repointing a
  row at another machine does not.

### Title sources (migrations `9_title_sources`, `9a_any_site_titles`)

A title comes from **any gallery site**. There is no site list and no per-site
code — the user asked for exactly that, so do not add one back ("support site
X" means a better generic rule plus a fixture, never an `if (host === …)`).
**One owner-approved exception (2026-12): official APIs.** A site that
publishes a JSON API for one title and asks clients to use it is read through
it first (`OFFICIAL_APIS` in `lib/scraper.ts`; today only nhentai, whose
redesign serves an age gate instead of the gallery). An entry is addresses
only; the answer goes through the generic `readData`, never per-site parsing,
and any failure falls through to the page and the browser. Do not grow it
into a site list for sites without an official API. Following nhentai's API
docs, those requests send `API_USER_AGENT`, and after a 429 the API is skipped
for its `Retry-After` (`_apiBackoff`: 60 s default, 10 min cap). Media paths
are used exactly as given. **The key** is per user: it is saved on `/account`
(`api_keys`, migration `9c_api_keys`, `lib/api-keys.ts`, sealed like host
secrets, never sent to the browser). `/api/scrape` reads it only for an nhentai
ref and sends it in the host request body as `apiKey`. The host
(`scrapeTitle(ref, { apiKey })`) prefers it to its own `NHENTAI_API_KEY` and
sends it only to the gallery API (not `/api/v2/cdn`, not pages). Keys are
validated in client-safe `lib/api-key.ts` on save and again on the host,
because they end up in a header. A wrong key is harmless: the gallery API
answers anonymously.

**Identity** (`lib/sources.ts`, client-safe; the paste box, `?add=`,
`/add/<link>`, `/api/scrape` and the scraper host all parse through it) is
`(source, id)`: `source` is the site's host name without `www.`/`m.`
(`siteKey`), and `id` is what `galleryIdOf` finds in the address — a gallery
word followed by an id (`/g/177013`, `/gallery/42/`, `/view/…`,
`/galleries/1234567.html`, `/manga/<slug>/`), a hex token after a number joins
it (`899557/edd545586a`), an `?id=` query, a long number, a slug ending in one,
a lone slug. Listing words as the first segment (`/tag/`, `/search`,
`/artist/`…) mean "not a title". **A wrong id is a data-loss bug, not a cosmetic
one**: two titles sharing `(source, id)` overwrite each other on upsert. So a
slug's number tail is not an id when it is a year (`summer-story-2019`), an
underscore tail counts only after a gallery word (Luscious `_456789`, never
hentai2read's `sister_1234`), and WordPress `?p=` counts only with no path
(elsewhere it is a page number) — lib/sources.test.ts pins colliding pairs. The string form is `source:id` (`refKey`;
`parseRefKey` reverses it). A `TitleRef` also carries the page `url` — the
address is stored (`titles.url`, migration 9a) because nothing can rebuild it.

**Seven legacy keys.** Rows saved before 9a carry `nhentai`, `ehentai`,
`hitomi`, `hentaifox`, `imhentai`, `pururin`, `hentai2read`; `siteKey` maps
those sites' hosts back to them so a new scrape lands on the same row, and
`galleryIdOf` produces exactly their old ids (lib/sources.test.ts pins it).
`LEGACY` also holds their canonical page templates (a pasted reader page
becomes the title page; `legacyUrl`/`titleUrl` cover rows without `url`). It is
a naming table for old rows, not a gate.

**`hashtag` is still the key everywhere** (joins, read log, cache tags, swipe,
URLs) — only its meaning split: an nhentai title's hashtag IS its gallery id
(< 1e9, so every pre-existing row, link and bookmark is unchanged); any other
site's title gets a surrogate ≥ 1e9 from `titles_foreign_hashtag_seq` on its
first save. `(user_id, source, source_id)` is unique and is what the add flow
dedupes on (`getTitlesByRefs`, uncached like `getTitlesByHashtags`). A CHECK
ties the halves together. Consequences worth knowing:

- A scraped-but-unsaved title from another site has **no hashtag** (`Item.hashtag`
  is 0 in `scrapedToItem`). Client code that needs identity before a save uses
  `itemKey`/refs, never the hashtag; the key a title is filed under is the one
  `upsertScrapedTitle` returns, never anything in the payload.
- Jobs and quick add **scrape by `ref.url`** and key by `refKey(ref)`; a key
  cannot be turned back into an address for a non-legacy site.
- Show a title with `itemLabel` ("#177013" stays as it was; "hentaifox 42"),
  name its site with `siteName` (the host), link it with `itemUrl` (= `item.url`),
  seed procedural art with `coverSeed` (nhentai keeps its hashtag seed; others
  seed from the ref so preview and saved match).
- **Covers go through `/api/cover`**, never straight from a CDN: render
  `coverSrc(imageLink, item.url)` with `unoptimized`. Some CDNs (Hitomi's) serve
  only requests whose Referer is the gallery's site, which the browser cannot
  send and the image optimizer will not forward, so the route fetches with the
  title page's origin as Referer (`lib/cover-proxy.ts`). With covers on any CDN
  there is no host allow-list: the SSRF defence is public-address DNS checks on
  every hop, web addresses only (no IP literals, credentials, ports), byte
  sniffing and a size cap — SECURITY.md. It reads the session cookie, which is
  why the optimizer is off (`images.unoptimized`, no `remotePatterns`).
  `NhCover` falls back to procedural art when a load fails.

**Reading a page** is `lib/scrapers/extract.ts` `readPage` — heuristics only:
the `<h1>` the document's `<title>` names, the info block around it (noise
containers — sidebar, related, comments, menus, tag clouds — excluded), what a
link is from namespace > row label > path words, count badges, `a | b`
aliases, format words, the doujin title convention, labeled page/date rows,
reader links, marked/lazy/CSS covers. It answers `gallery`, `follow` (content
warning, age gate, reader → gallery) or `none` (listing, 404, login wall,
article). A page whose markup reads as `none` is then read from the JSON it
embeds (`readData`: SvelteKit `data-sveltekit-fetched`, `__NEXT_DATA__`) — only
an object whose id is the address's id, by field conventions (title spellings,
`num_pages`, unix/ISO dates, tags with a `type` mapped through the same
`WORDS`, cover paths completed from a server list such as `thumb_servers`). **Measure changes against the corpus** (`lib/scrapers/fixtures/`,
run by `lib/scrapers/corpus.test.ts`): a tweak that fixes one site and breaks
another is not a fix. The corpus includes reconstructed and trimmed live pages, with credentials
and tracking removed. A failing live page becomes a new sanitised fixture;
cleanup must preserve its complete `readPage` result.

**Only title-shaped records of real pages get stored** — three independent
gates, see SECURITY.md: the address must look like one title's; the page must
read as one (and every fetch — pasted or followed, at most two hops, same site
— resolves to public addresses only); and the write boundary
`lib/scrape-payload.ts` (`parseScrapePayload`) re-derives every payload — a
site key, the stored `url` on that site naming the payload's id, a web-address
cover, entity links on the site (others dropped to ""), bounded strings/counts.
`/api/scrape` runs it on a host's answer too and refuses an answer about a
different title. It also reads the older shapes hosts send: nhentai-only
(`hashtag`, no `source`) and seven-site (legacy key, no `url`).

Entities are **shared across sites by name**: the boundary folds names to
lowercase NFKC (nhentai's vocabulary already was), so "Big Breasts" from Pururin
and "female:big breasts" from E-Hentai are nhentai's "big breasts". Two
consequences in `batchUpsertEntities`: a stored link is whichever site wrote it
last (links are write-only — and since 9a not unique: two spellings of one name
may share a link), and `total_works` is upserted as
`COALESCE(NULLIF(new, 0), current)` because only some sites print counts — a 0
means "this site did not say" and must not clobber nhentai's real count.

**`original` is not a parody.** The sites that tag parodies file a work that
parodies nothing under `parody:original` (folded to lowercase like any name).
It stays an ordinary `parodies` row — filterable, `/?filter=parodies:original`
works — but it is shown as what it means: a pill "original work" in the details
instead of a chip under PARODIES, its own count in the analysis (out of the
top parodies and the parody count), "original · not a parody" in the filter
lists, and no peer group in ghost inference. One constant, `ORIGINAL_PARODY`
in client-safe `lib/data.ts` — a shared convention, not site code.

`uploaded_at` is **nullable**: several sites print no upload date, and dates are
never fabricated. `Item.uploadedAt` is `number | null`; the upload-date sort puts
nulls last.

**The display name is not the whole title.** The doujin convention puts credits
and release notes in brackets — `(C92) [Circle (Artist)] Title (COMIC ExE 53)
[English]` — and the reader shows `title_name` without them. The printed string
is kept in `titles.full_title` (migration `9e_full_title`; `""` when the site
prints nothing more than the name, and on rows saved before 9e until they are
re-scraped — `pnpm rescrape --full-title`), so a magazine issue, an event or a
language stays searchable even though it is not a credit. The payload field is
optional: hosts deployed before 9e never send it. Under a name it is shown as
what it adds, the name written as "…" (`fullTitleExtras`, `lib/full-title.ts`):
the details, the swipe card, the add list and quick add. Repeating the whole
string doubled long titles, and clamping it cut off the end, where the parody,
issue and language are. Under a custom name the whole string is shown.

The title row follows the same rule as `total_works` (`lib/title-upsert.ts`): a
re-scrape writes `pages`, `uploaded_at`, `image_link` and `full_title` as
`COALESCE(NULLIF(new, 0 / ''), current)` (the date: `COALESCE(new, current)`).
The reader stores 0 / null / "" when a page does not show a value, and the page
read now may show less than the one read before — Hitomi's gallery page has no
page count, which the old adapter read from the gallery script, so a plain
overwrite zeroed it. A first save still stores what it has.

### Caching contract (the part that's easy to break)

Read functions in `lib/titles.ts` are cached with `"use cache"` +
`cacheTag(...)` + `cacheLife("max")`. Tags are scoped by user via `lib/cache-tags.ts`: `titles-list:<userId>`,
`dataset:<userId>`, `stats:<userId>`, `title:<userId>:<hashtag>`,
`similar:<userId>:<hashtag>` and `similar:<userId>`. Any write must invalidate the
matching tags, and **which invalidation API you call depends on where you are**:

- **Server Actions** (`app/actions.ts`) → `updateTag(tag)` for read-your-writes
  semantics. `updateTag` is *only* allowed in Server Actions.
- **Route Handlers** (`app/api/scrape/route.ts`) → `revalidateTag(tag, "max")`
  (they can't call `updateTag`).

`updateTag` also re-renders the calling page and ships its RSC payload back,
and Server Actions from one client run one at a time. So "save all" goes through
`commitScrapedBatchAction`: up to `MAX_COMMIT_BATCH` (25) titles, ≤ 512 KB of
payload (`lib/commit-batch.ts`), written in order inside one action and
invalidated **once** — not one action, one re-render, per title. The shared
`invalidateTitles` in `app/actions.ts` is the one list of tags a title write
busts; use it rather than hand-listing tags in a new action.

`getDataset` is `"use cache: remote"` (Vercel Runtime Cache; the default
in-memory handler where none exists, e.g. `pnpm dev`). Every `/` render reads
it, and per-instance memory on serverless missed most of the time. Everything
else stays in-memory on purpose: Hobby's Runtime Cache counts 8 KB read/write
units per month across all projects and caps an item at 2 MB, and
`getGhostIndex` is both large and rewritten after every commit. Before moving
another read to remote, check its entry size and how often it is invalidated.

`getStats(userId, timeZone)` takes the **viewer's IANA zone** (the client passes
`Intl.DateTimeFormat().resolvedOptions().timeZone`; it is part of the cache
key, and an unknown zone falls back to UTC). It has to: `read_at`/`created_at`
are `timestamp` *without* zone holding UTC wall-clock, so hour-of-day and
day-of-week buckets reach local time via `read_at AT TIME ZONE 'UTC' AT TIME
ZONE <tz>` — two hops, and the first one is easy to forget. Comparisons against
`NOW()` go through `NOW() AT TIME ZONE 'UTC'` so nothing silently depends on
the DB session's `TimeZone`, and `read_at` is formatted to an ISO string *in
SQL* (the driver would otherwise parse a naive timestamp in the server
process's zone).

Deliberately **uncached**: `getTitlesByHashtags` and `getTitlesByRefs` — the add
flow uses them to decide whether to skip a re-scrape, so they must see live DB
state.

`getTagAffinity` deliberately reuses the **`dataset`** tag instead of getting
its own. Every write that can move a tag co-occurrence count (commit, delete)
already invalidates `dataset`, so there is no new call site to forget; the
writes that must *not* bust it (`markRead`, `updateAlterName`) correctly leave
it alone.

`sortField: "random"` is a deterministic seeded shuffle done in app code
(`hashMix`), not SQL `random()`, because `"use cache"` would freeze a SQL random
ordering. The client sends a fresh `seed` per new query and reuses it for "load
more" so pages don't overlap.

`sortField: "tag-count"` is ordered in app code too, from a `COUNT(*) …
WHERE user_id = … GROUP BY hashtag` over `titlestotags`. Prisma's
`orderBy: { tags: { _count } }` aggregates the join table for **every** user
(`WHERE 1=1 GROUP BY …`) and leaves pushing the owner filter into it to the
planner. Untagged titles count 0; ties break by hashtag desc (pinned in
`lib/titles.test.ts`).

Relation lists in `titleInclude` are ordered by entity id: without an
`ORDER BY`, Postgres returns a card's tags in whatever order the plan produces,
so a re-scrape or a different plan could reshuffle them.

### Tag suggestions ("related tags")

`getTagAffinity(userId, {tags, mode})` answers "which *other* tags characterise the
titles matching this selection?", and the tag filter can OR the top few onto the
query to widen it. Scoring lives in `lib/affinity.ts`, ranked by the **lower
bound of the Wilson interval on P(B|A), divided by the tag's own base rate**.

Both obvious alternatives were evaluated and fail in opposite directions,
so don't "simplify" back to either:

- **Raw co-occurrence** ranks by popularity. Two tags each covering about half
  a collection can share many titles even under independence; a large shared
  count alone says little about their association.
- **Raw lift** ranks by smallness — every tag appearing *only* with the seed
  hits the same ceiling `1/f`, so several poorly supported tags can tie first.

`MIN_LIFT = 1.5` was chosen by sweeping 1.1 → 2.5: focused seeds were stable,
while a low floor let broad seeds expand until the filter barely filtered.
Raising the floor further discarded useful associations for broad seeds.
A tag on fraction `f` of the collection cannot exceed lift `1/f`, so a tag on
half the collection has a ceiling of 2 and legitimately gets few suggestions.
The Wilson lower bound penalises weak evidence before division by the base rate.

**No `tag_pairs` table, and don't add one.** The query scans only the seed set,
not the whole matrix. Evaluation found network round-trip latency dominated
query computation; precomputing would save little on a cache miss and add a
trigger to the serialized write path. Revisit if a single seed's join scan
approaches ~500k rows; benchmark on the deployment being considered.

**The suggested tags are never persisted.** They are recomputed on demand, and
the expansion in effect lives only in React state (`filters.tagsExpanded`,
alongside `expandTags` and `expandedFor`) — nothing is written to the database,
and filters reset on reload like every other filter. `QueryParams.tagsExpanded`
is kept separate from `QueryParams.tags` so the two stay distinguishable: only
the expansion widens, and the UI has to show which values it added on the
user's behalf. `expandedFor` stores the seed signature the list was computed
for; `appliedExpansion` in `NhdbApp` ignores the expansion whenever that
signature no longer matches the selection, which is what lets the fetch be the
only writer of those fields — nothing has to clear them when tags change.

In `buildWhere`, the expansion's `OR` wraps the base tag clause **as a whole**
(`{OR: [{AND: [...base]}, {in: expanded}]}`). OR-ing it alongside the individual
base clauses would silently downgrade the tags category's "all" mode to "any" —
`lib/titles.test.ts` pins this.

### Ghost tags (inferred per-title tags)

A separate feature from the tag suggestions above, solving a different problem:
a title an uploader tagged with three tags is unfindable, however good the
filter is. `getGhostIndex` in `lib/titles.ts` infers the tags such a title
*probably* carries, from the other works sharing its artist / group / parody /
characters; scoring is `lib/ghost.ts`.

**The features are complementary.** Related tags help narrow seeds find
informative neighbours. Ghosts help broad tags find titles through artist
profiles, where the lift ceiling leaves affinity little room. Keeping separate
controls lets users choose the kind of expansion they want.

**Affinity ranks by lift, ghosts rank by share.** "Which tags characterise
this selection?" wants the informative tag; "which tag is this title missing?"
wants the *probable* one. A rare tag A supported by few peers can have higher
lift than a common tag B supported by most peers, while being a worse prediction.

What the two *do* share lives in `lib/tagstats.ts`: `wilsonLowerBound` and
`STRUCTURAL_TAGS`, neither of which belongs to either feature. (Ghost inference
used to import them from `lib/affinity.ts`, which read as though it were built
on top of suggestion; they are siblings over a common base.) The scoring cores
are deliberately *not* shared: the overlap is about ten lines of arithmetic, and
merging them would put the two metrics behind one flag — a one-word edit on the
axis that determines which question is answered. Revisit at a **third** consumer; "what
characterises this artist?" is the plausible one, and `getGhostIndex` already
builds the per-entity tallies it would need.

Evaluation hid tags from well-tagged titles, left three visible, and measured
recall@10. Artist peers outperformed both popularity and naive Bayes over the
title's own tags. Combining artist peers with parody and nearest neighbours
added little for the extra machinery. This is why `lib/ghost.ts` ignores the
title's own tags as prediction evidence and keeps peer scoring simple.

`MIN_SHARE = 0.5` was chosen by sweeping 0.4 → 0.6: higher shares improved
precision at the cost of recall. `MIN_PEER_WORKS = 3` rejects peer groups too
small to support a prediction; `GHOST_LIMIT = 8` keeps the uncertain tail short.
`MIN_LIFT_OVER_BASE = 1.2` rejects catch-all peer groups: if tag A is as common
among those peers as in the collection, the group adds no evidence. This gate
works without a ban-list of entity names. The `original` parody is skipped as
a peer group for a different reason: it is not a parody (see "Title sources"),
so its works share no franchise.

Ghost predictions remain uncertain. They are opt-in (`QueryParams.ghostTags`,
off by default), rendered as dashed outlines rather than filled chips, and
**never written to `titlestotags`** — they must not touch `tags.title_count`,
`avg_tag_value` or the stats.

In `buildWhere` the ghost `OR` goes *inside* each per-tag clause in "all" mode
(`{OR: [realHas(t), {hashtag: {in: ghostsOf(t)}}]}` per tag), never around the
group — wrapping the group would let one ghost satisfy the whole selection.
`lib/titles.test.ts` pins this. Ghosts also extend the search box, which is
where a missing title is looked for first.

Like the affinity query, this is computed and cached (under `dataset`), **not
materialised**: adding one work by an artist moves the ghosts of every other
work by that artist, so a stored table would need a recompute on the write path
that the serialized-write contract already constrains. The result is cached,
and `queryTitles` only pays the computation when `ghostTags` is set.

### Similar titles (`getSimilar`)

The details' "similar" row ranks other titles by the shared tags' **rarity**,
not their number: a tag on k of the collection's N titles weighs ln(N/k), and
a title is listed only when what it shares weighs at least ln(N/2), as much as
one tag carried by those two titles alone. `STRUCTURAL_TAGS` do not count.
Counting tags made every title "similar" to one tagged only "sole female,
sole male". The row names the rarest shared tags, so the reason is visible.
Every title write busts `similar:<userId>`, which the weights need: they move
with the collection's size and the tags' counts.

### Duplicates (migration `9f_title_pairs`)

One work saved under two ids — in the owner's collection always an original
and, months later, its translation. `lib/title-relation.ts` (client-safe, pure)
decides from the names alone, among titles sharing an artist or a group (titles
crediting nobody only with each other, at 0.9): one pair of name halves shares
≥ 80% of its words, and nothing says "another part" — numbers in any half, a
part word (zenpen/kouhen, jou/chuu/ge, after…), one word swapped for another
(volume names), or, in the full printed titles, a different bracketed part
("(1)", "(Zenpen)", "(Zero)") or event. Measured on 208 public galleries
against their Japanese titles: precision 0.93, recall 0.90. Tags and page
counts were tried and lost (an artist's series shares its tags; two scans of
one work differ by pages), so don't add them back as evidence.

**The full title is load-bearing.** The display name drops the trailing
brackets where chapters are numbered: before `pnpm rescrape --full-title`, six
chapters "(1)"…"(6)" of one series read as one work. `/duplicates` says so on a
group whose titles have no full title.

- `/api/scrape` answers a preview with `sameWorks` (`findSameWorks`: only titles
  crediting the new one's people are read; a failure is logged and gives `[]`,
  never a failed scrape). The add list and quick add warn; saving is still allowed.
- `/duplicates` (linked from `/account`, its own segment) lists the groups,
  uncached like the add flow's lookups. "Keep this one" runs
  `lib/title-merge.ts` under the user's lock: the others' reads, latest read,
  earliest added date and (when the kept one has none) oldest custom name move
  over, the read log is re-pointed, then ONE `DELETE`. It merges only titles
  the server itself still groups, so a stale page cannot fold two works together.
- "Different works" stores every pair in `title_pairs` (smaller hashtag first,
  composite FKs with `ON DELETE CASCADE`, so account deletion and title deletes
  need no extra step). `verdict` is CHECKed to `'distinct'`, `'series'`,
  `'not_series'`; a new kind of decision widens the CHECK in a later migration.
  The verdict is part of the key (a pair can be "not one work" and "one series"
  at once); the partial unique index `title_pairs_series_key` keeps ONE series
  answer per pair, and `pairVerdictSql` (`lib/title-pairs.ts`) upserts on it.

### Series (`lib/series.ts`, same migration)

Parts of one story saved as separate titles. `findSeries` in
`lib/title-relation.ts`: among titles sharing an artist or a group (a title
crediting nobody joins no series), the printed titles — without
[credits], {groups} and the leading (event) — are the same once part words are
set aside (numbers, roman numerals, zenpen/kouhen, month names, after…), on at
least 2 shared words. Measured on the owner's collection with full titles:
43 series of 112 titles, all real, 69 cards fewer. Looser likenesses (one name
holds the other; ≤ 2 words swapped with ≥ 3 shared) found 18 more series and
about three mistakes, so they are only **suggested** on `/duplicates`; the
answer is stored on the likenesses (`links`) that made the suggestion. One work
is never a series relation of itself (`sameWork` is asked first).

- **Computed, not stored**: `getSeriesIndex` is `"use cache"` under `dataset`
  (every title write) and `seriesTag` (the answers); 734 titles take ~35 ms.
  Answers are checked against an uncached build, like `/duplicates`.
- **Reading order** (`orderParts`): the part words each name carries beyond
  those every part shares (a particle "ni" is not a part number) — none = 1,
  zero 0, zenpen/jou 1 < chuu 2 < kouhen/ge 3, months in order, after/omake
  last — then upload date, then hashtag. Part numbers in the full title's
  round brackets count; magazine issues do not.
- **The gallery folds a series into one card** (`QueryParams.groupSeries`, the
  default; "series: one card / every part" in the status filters). Folding goes
  through the app-ordered path in `queryTitles`: every matching key in the
  query's order, `foldSeries` (`lib/series-fold.ts`), then one page of rows. The
  card sits where its best-placed matching part is and shows the first
  **unread** matching part in reading order (all read: the first). `total` then
  counts cards and `titles` the matching titles; `baseTotal` stays in titles.
  Every result carries `Item.series` (`{size, matching?}`) for the badge.
- The details show every part (`SeriesStrip`, read live through
  `getSeriesParts`) and "not part of this series", which stores `not_series`
  with each other part, drops the title's stored place, and re-reads the
  gallery's first page.
- **Hand-made series** need no new kind of answer. "add a title…" /
  "add to a series…" (`SeriesPicker`, a search over every part) runs
  `joinSeries`: one transaction stores `series` with every part of the target
  series (or with the one target title), `not_series` with the parts of the
  series the title leaves, and drops its stored place. A title is in at most
  one series because `findSeries` joins components, so leaving the old one has
  to be stored. A joined title need not share a credit or a word: an explicit
  `series` answer is a link on its own. `MAX_SERIES_PARTS` (200) caps a join.
- **Moved parts** (migration `9g_series_positions`): "earlier" / "later" in the
  strip swaps a part with its neighbour and stores the whole series' order in
  `series_positions(user_id, hashtag, position)` (`seriesPositionsSql`; FK to
  the title, `ON DELETE CASCADE`). `placeOrdered` applies it after
  `orderParts`: stored parts come by position, a part with no stored place
  (a new chapter, a title just joined) right after the stored part before it in
  the automatic order, or first when none is. "automatic order" deletes the
  series' rows; `getSeriesParts` says `customOrder` so the strip offers it. A
  place outlives the series it was given in only until it leaves or joins one,
  both of which drop it. The fold and the card's first unread part use this
  order too, because they read `findSeries`' groups.
- `/api/scrape` answers a preview with `seriesParts` (`countSeriesParts`): the
  saved parts of the series it continues, the title's own saved copy excluded;
  a failure gives 0. The add list and quick add say so; it is not a warning.
- Series answers, joins and moves bust `seriesTag` and `titlesListTag` only:
  no title changes.
  Stats, the read log and swipe ignore series.

### Search box (`lib/search.ts`)

The box forgives: a query is split into words, and a title matches when every
word occurs somewhere in its title, full printed title, custom name, artists,
groups, parodies,
characters, tags or site — across fields, in any order, with case, accents,
punctuation and spacing folded, and Meilisearch's typo rule (1 typo from 5
letters, 2 from 9, alphabetic scripts only). Typos are tried only for a word
with **no** exact hit anywhere in the collection, so a correct word never drags
in look-alikes. Ghost tag names, when ghosts are on, count as the title's text.

It is matched in app code over an index (`getSearchIndex`: one SQL query that
concatenates each title's text), not by a search engine or pg_trgm: a
collection is capped at 5000 titles, so its vocabulary fits in memory, and
neither alternative splits words across fields without more machinery (the
reasoning is the header of `lib/search.ts`). The index is cached under
`titles-list`, which every title write already busts. `buildWhere` gets the
matching hashtags as `{hashtag: {in}}`; a query that is a number or a gallery
link still goes to the exact id/link match (`exactSearch`) instead.

When related or ghost tags widen a query, `queryTitles` also counts the
unwidened query (`baseTotal`), so the UI can say how many results the widening
added and mark those cards.

 (migrations `5_split_aliases_and_normalize_links`, `9a`)

nhentai keeps every alias of one entity on a single tag page, separated by
`" | "` — `akane | crimson`, `pokemon | pocket monsters`. **All five
categories are split the same way**, for every site (`cleanName` in
`lib/scrapers/extract.ts`), so a title lists each name separately and a half
that also exists on its own stops being a duplicate row. (`" / "` is different:
it separates one name's English and Japanese spellings, and the first is kept.)

Know what the split costs before "fixing" it: the separator does **not** mean
the same thing everywhere. For artists and groups the halves really are separate
credits. For parodies it carries one work's Japanese and English titles, so
`pokemon | pocket monsters` deliberately becomes two parody rows for one
franchise. Uniform tables were chosen over nhentai's semantics on purpose — do
not "restore" per-category behaviour without asking.

Entity `*_link` columns are stored **absolute** (`absoluteUrl` resolves the
markup's relative hrefs) and may be `""` (a row with no link, a link that left
the site, or one longer than the column). Both halves of a split name keep the
combined page's link — since 9a links are not unique, so nothing needs to be
derived. `total_works` is carried over to both halves rather than zeroed — it
is write-only data, and a zero would clobber a real count on the next
re-scrape's upsert.

### Favorites (migration `9d_favorites`)

`/favorites` keeps the artists, groups, parodies, characters and tags a user
follows, with their pages on any site. Shapes, limits and the `/?filter=` link
live in client-safe `lib/favorite.ts`; storage and reads in `lib/favorites.ts`;
actions in `app/favorites/actions.ts`.

- **Keyed by name, not entity id**: `favorites(user_id, kind, name)`, where the
  name is folded by `normalizeEntityName` like the entity tables. There is no
  FK on purpose: the orphan triggers delete an entity once its last title goes,
  and a favourite must outlive that (and can name someone not collected yet).
- **Pages are `links TEXT[]`, one per site** (`siteKey`, ≤ 16). A new page for a
  site replaces that site's. A star snapshots the entity's stored `*_link`;
  `listFavorites` also adds the collection's current link for a site no saved
  page covers. Everything is rendered only through `parseWebUrl` (http/https).
- **A pasted link is read without site code**: `readEntityLink` in
  `lib/scrapers/extract.ts` applies the reader's own rules (`pathMeaning`,
  `WORDS`, namespaces such as `artist:`/`female:`, `cleanName`). In
  `saveFavoriteFromLink`, kind and name come from what was typed first, then from an
  entity whose stored link is that address (trailing slash tolerated), then
  from the address's words. A numeric slug gives the kind but no name. The
  reader imports cheerio, so `lib/favorites.ts` loads it with `await import`
  inside `saveFavoriteFromLink` only; a static import would put cheerio into
  every page that uses a favourites action, `/` included.
- Writes take the user's advisory lock (`userWriteLockSql`), so the
  **1000-per-user cap** and the link merge cannot race another tab.
- **Caching**: `getFavoriteKeys` (`"use cache"`, `favoritesTag(userId)`) feeds
  the stars in a title's details; `listFavorites` is uncached. The actions call
  `updateTag(favoritesTag)`; favourites never touch the title/dataset tags.
- **`/?filter=<kind>:<name>`** ("N titles in your collection") is applied and
  stripped by an effect in `NhdbApp`, like `?add=`. It is an effect, not a state
  initialiser, because the gallery stays mounted in `<Activity>`. `NhdbApp`
  follows a changed `favoriteKeys` prop (the dynamic page is refetched on
  `<Link>` navigation), so a removal on `/favorites` is reflected; stars still
  in flight keep what was clicked.
- `/favorites` is its own segment and imports nothing from `NhdbApp`'s tree; the
  header links to it use `prefetch={false}`. Account deletion removes the rows;
  the JSON export does not include them.

### Two-layer scraper, hosted off Vercel

`lib/scraper.ts` is the orchestrator: it fetches `ref.url`, hands the HTML to
the site-agnostic `readPage` (`lib/scrapers/extract.ts`), follows what the
reading points at (≤ 2 hops, same site), and checks every address with
`assertPublicHostname` (`lib/net-address.ts` — deliberately not `server-only`,
the scraper host is plain Node) before fetching it. Before the page, a site
with an official API is asked through it (layer 0 above; a key — the user's
from `/account`, else `NHENTAI_API_KEY` — raises nhentai's anonymous 20/min to
45). Two page layers:

1. **impit** — TLS/HTTP2-impersonating HTTP client that passes Cloudflare's
   fingerprint gate without a browser (~200 ms). Fast path. Its `proxyUrl`
   points at the same pinned loopback proxy implementation as Chromium;
   `http3: false` is load-bearing because HTTP/3 bypasses impit's proxy support.
   The client/proxy are shared, and closed by `closeScraper` or idle expiry.
2. **Playwright** (playwright-extra + stealth) — a warm singleton browser used
   when impit is challenged **or** the page it got did not read as a title
   (client-rendered sites like Hitomi have no title until their scripts run);
   it waits for network idle instead of a site-specific selector, and answers a
   date-of-birth age gate in the standard `autocomplete="bday-…"` fields (then
   `form.requestSubmit()`) before reading. The response reports
   `via: "impit" | "fallback"`; Playwright errors are cut to their first line
   (the install banner otherwise reached the add list).
   Its HTTP(S) traffic, including redirects, passes through a loopback-only
   HTTP/CONNECT proxy (`lib/scraper-proxy.ts`) which checks all DNS answers and
   connects to the checked IP. Keep the proxy lifetime tied to the warm browser
   and force loopback through it; Playwright routes alone cannot guard redirects.

Every reading is passed through `parseScrapePayload` before it leaves the
scraper (`checked`), so a misread fails at the scraper with its reason. Only
nhentai has run against a live site for long; the generic reader is measured
against the fixture corpus — see SCRAPER.md "Verification status".

Both are lazily imported so proxy-mode Vercel never loads their native binaries;
they're also listed in `serverExternalPackages` in `next.config.ts`. Lazy import
alone did not keep them out of the **deployed bundle**: the output-file tracer
followed `/api/scrape`'s dev-only in-process path and packed @sparticuz/chromium
and impit binaries (~78 of 85 MB). `outputFileTracingExcludes` drops
chromium/impit/playwright/puppeteer-extra from that route; in production the
in-process path is unreachable (no host → 409 before any scrape). If that ever
changes, the excludes must go with it.

The scraper can't run on Vercel (no Chromium), so `app/api/scrape/route.ts` is a
**proxy** to external scraper hosts, tried in order:
`SCRAPER_SERVICE_URL` (primary — local box via ngrok, residential IP where impit
passes fast) then `SCRAPER_SERVICE_URL_FALLBACK` (Render backup, always pays the
slow browser fallback). All hosts share one 50 s outbound deadline from route
entry, including DNS and body reads: each attempt gets min(12 s, remaining), or
min(45 s, remaining) for the last host. This leaves headroom under the 60 s
function duration for persistence (authentication/DB calls are not cancelled).
Host answers are capped at 2 MiB **after decompression** by `lib/read-capped.ts`
(also used by covers with their unchanged 1 MiB cap). A definitive 404/400 stops
fallback, but its body is rebuilt with only error (500 chars), code (64 chars)
and the recognized `reads` capability; successful titles still pass the payload
gate. Only an unreachable/broken host falls through.
`scripts/scraper-server.ts` is the standalone host (same `scrapeTitle`, ngrok +
Render lifecycle). Without `SCRAPER_SECRET` it binds only `127.0.0.1` and requires
`DISABLE_NGROK=1`; with a secret it keeps `0.0.0.0`. Full topology is in `SCRAPER.md`.

`app/design-preview/*` are dev harnesses. Their shared layout calls `notFound()`
in production; the proxy bypass exists only to make them usable in `pnpm dev`.

### Postgres-maintained invariants (migrations `3_avg_tag_value`, `4_orphan_cleanup_triggers`)

Two kinds of DB-maintained data, both kept correct by triggers instead of app code:

**Denormalized stats** — `tags.title_count` (how many titles carry a tag) and
`titles.avg_tag_value` (mean of a title's tags' `title_count`) are maintained by
**statement-level triggers on `titlestotags`** (migration 3); the `avg-tag-value`
sort reads the denormalized column directly. They fire on **any** statement that
mutates `titlestotags` — including the DELETE Postgres runs internally for an FK
`ON DELETE CASCADE` (verified on PG17/Neon: the cascaded delete populates the
trigger's `OLD TABLE` transition table and recomputes the counts).

**Orphan-entity cleanup** — entities (artists/groups/characters/parodies/tags)
left with zero titles are removed by **deferred constraint triggers** on the five
join tables (migration 4). They are `DEFERRABLE INITIALLY DEFERRED` (fire at
COMMIT) *on purpose*: a re-scrape removes a title's dropped links before its
transaction ends, and an *immediate* trigger would delete an entity the instant
its last link went, even if the same transaction links it again. Deferring to
commit lets a re-referenced entity survive (only genuine orphans go) and also
cleans up entities dropped on re-scrape, which the old app-side cleanup missed.

`upsertScrapedTitle` relinks by **diff**, not delete + recreate
(`relinkSql` in `lib/title-upsert.ts`): per join table, one `DELETE … AND id NOT
IN (new ids)` and one `INSERT … ON CONFLICT DO NOTHING`. The stat triggers
recompute every title sharing a touched tag, so delete + recreate made a
no-change re-scrape rewrite `avg_tag_value` across much of the collection. An
unchanged link now touches nothing: `DO NOTHING` rows are absent from the
`NEW TABLE` transition table. `prisma/migration.test.ts` pins counts, `xmin`
stability and the orphan sweep on a real Postgres.

The triggers are `AFTER DELETE` **on the join tables**, so they only ever fire
for an entity that *had* a link and lost it — rows already orphaned when
migration 4 ran were unreachable by them and simply remained.
Migration 5 carries the one-time backfill sweep that migration 4 forgot; adding
a rule to a trigger is not the same as applying it to existing data.

Because of both, `deleteTitle` in `lib/titles.ts` is just
`prisma.title.deleteMany({ where: { hashtag } })` — the cascade removes the join
rows, the stat triggers recompute, and the deferred triggers drop orphans; no
app-side id-collection or cleanup. (A prior comment claimed cascade would *not*
fire the stat trigger and forced an explicit `titleTag.deleteMany` — false,
removed.) Migration 4 is created but applies on deploy (`build` runs
`prisma migrate deploy`); locally run `pnpm db:deploy` after pulling it.

### Migrations

Migrations are hand-authored raw SQL under `prisma/migrations/` (triggers and
column drops can't be expressed in `schema.prisma`). `prisma.config.ts` runs
migrations against `DATABASE_URL_UNPOOLED` — advisory locks don't work through
Neon's PgBouncer pooler, so migrations need the direct connection.

**Naming trap**: prisma replays migrations in *lexicographic* directory order,
and the existing dirs are integer-prefixed (`0_`–`9_`). `10_` sorts before
`2_`, and a timestamp prefix (`2026…`) sorts before `3_` — either would replay
out of order on a fresh database. After `9_` the slots are `9a_`, `9b_`, …
(`'_' < 'a'`, so `9a_` sorts right after `9_`; prisma/migration.test.ts reads
`/^\d+[a-z]?_/`) — 26 more without renaming anything. Past `9z_`,
rename+re-baseline (renames desync `_prisma_migrations`, so that is a
deliberate maintenance task, not a drive-by fix).

**Expand-only, because previews may migrate production.** `build` runs
`prisma migrate deploy`, and a preview deployment may point at the production
database, so a migration can be live while the previous code still serves.
Write migrations that the previous code survives (widen, relax, add nullable
columns, backfill); do a destructive step in a later migration once nothing
reads the old shape. 9a is the model.

**Concurrency contract**: the stat triggers (migration 3) recompute
`tags.title_count` with `COUNT(*)` under READ COMMITTED — concurrent writing
transactions can overwrite each other's counts. The app therefore keeps writes
serialized: `commitReady` sends one batch at a time and the batch action writes
its titles one after another, and entity upserts run *inside* the
`upsertScrapedTitle` transaction. Don't parallelize either without
first making the triggers delta-based.

### Data flow & frontend

- `app/page.tsx` (server) fetches the first page + `getDataset()` and hands them
  to `NhdbApp` as initial props. Subsequent queries go through the
  `queryTitlesAction` server action.
- DB rows → client `Item` shape via `dbTitleToItem` (`lib/mappers.ts`), which
  converts dates to "days ago" integers (rendered by `daysAgoLabel` in
  `lib/utils.ts`).
- `NhdbApp` picks a mobile vs. `Desktop` layout at runtime via `matchMedia`,
  staying `null` until mounted so phones never download the desktop chunk and
  there's no hydration mismatch. `DetailModal`, `AddModal`, `Stats`, `Desktop`
  are all `dynamic(..., { ssr: false })`.
- `ScrapeJobsProvider` syncs its job list **across tabs** through the `storage`
  event. The merge is deliberately symmetric (higher `STATUS_RANK` wins, ties go
  to the remote) — a "mine wins" rule makes two tabs overwrite each other
  forever — and a job only one tab knows about survives while that tab drives
  it. Adopted `scraping` jobs land in the `foreign` set so the adopting tab
  displays but does not re-fetch them.
- `ScrapeJobsProvider` runs background scrape jobs (localStorage-persisted),
  including retry handling for Render cold starts that exceed Vercel's 60 s
  budget. Jobs go through a **pool capped at 4 concurrent scrapes** — a pasted
  phone tab dump queues dozens at once, and firing them together floods the single
  ngrok tunnel or spawns dozens of parallel Playwright launches on the free Render box.
- Two ways titles arrive from a phone, deliberately separate:
  - **`/add/<link>`** (`app/add/[...input]/page.tsx` → `components/QuickAdd.tsx`)
    is the share-sheet target: **one** title from any supported site (or a bare
    nhentai id), with its alt-name field, and nothing else. It is its own
    route segment so Next's code splitting keeps the gallery, dataset and job
    pool off it — verified by the client-reference manifest, whose chunks for
    this page are `QuickAdd.tsx`'s alone (it may import the small client-safe
    `lib/sources`, `lib/mappers`, `lib/data`). Nothing links here; the URL is
    the only way in. Keep it that way: importing anything from `NhdbApp`'s tree
    (or adding a prefetching `<Link>`) silently undoes the whole point.
  - **`/?add=177013,895243`** (`DeepLinkAdd` in `NhdbApp`) is the batch path for
    the bookmarklet and pasted tab dumps: opens the add modal, queues the titles
    (ids or encoded links from any supported site), strips the param so a
    reload can't re-queue them.
  `parseInputs` (`lib/sources.ts`) backs the batch path and the paste box — it
  takes whole "Copy Links" tab dumps, links from every supported site, ids and
  prose mixed, and keeps only title links.
- **`/swipe`** (`app/swipe/page.tsx` → `components/Swipe.tsx`, rules in
  `lib/swipe.ts`) goes through the titles that have **no alter name**, one
  full-screen cover at a time, reshuffled on every visit (the deck is fetched as
  hashtags, shuffled in the browser, and loaded a few cards ahead). Right keeps
  a title — only with a name typed in, saved through `updateAlterNameAction`,
  which is also what keeps it out of later decks. Left puts it on a deletion
  list; down brings it back `POSTPONE_GAP` cards later; up is not assigned yet.
  A tap opens the title on its own site **without** `markRead`: a pass over a
  few hundred unnamed titles would otherwise flood the reading stats. The deletion list is a list
  of intentions, so it lives in localStorage per account
  (`nhdb.swipe.trash.v1:<userId>`), not in the database; `deleteTitlesAction`
  empties it with ONE `DELETE` (the serialized-write contract). Like `/add/<id>`
  it is its own segment and imports nothing from `NhdbApp`'s tree; it mounts
  client-only (`components/SwipeEntry.tsx`) because it reads storage on setup.
- `SpeedInsights`/`Analytics` live in `app/page.tsx`, **not** the root layout,
  so `/add/<id>` ships neither script.
- The auth SDK (better-auth, `@neondatabase/auth`, zod, nanostores; ~96 KB gzip)
  is kept out of the gallery's initial JS: `AccountControls` (the band above the
  desktop gallery; hidden, not unmounted, below 900px, where the phone header
  carries the avatar instead) loads the cross-tab session watch (`components/SessionWatch.tsx`) with
  `dynamic(..., { ssr: false })`, and `SignOutButton` imports the client on
  click. A static `import { authClient }` in anything `/` renders brings it back.
- The phone sheets (title details, add) are plain markup, not base-ui
  `Dialog`s; `useSheetDialog` gives them what a dialog has — focus moves in,
  Tab is trapped, Esc closes, focus returns. An input whose Esc means "cancel
  this edit" calls `preventDefault()` so the sheet stays open.
- Every `GalleryCard` (a `memo`) receives `onCardTagClick`, `onArtistClick` and
  `activeTags`; in `NhdbApp` the handlers are `useCallback`s and `activeTags` a
  `useMemo` over `filters` — an inline function or a fresh Set re-renders the
  whole grid on each keystroke in the search box. A card shows the tags the
  query is about first, lit, and pressing a lit one takes it out; the
  analysis's `onTagClick` only adds.
- Rows of chips (a card's artist and tags, each chip group in the details) are
  one Tab stop each, moved through with the arrows (`useRovingFocus`);
  `useSheetDialog`'s trap skips `tabIndex=-1` so it agrees with Tab.
- **Failures are shown, not only logged.** The optimistic handlers in
  `NhdbApp` (`onRead`, `onAlterName`, `onFavorite`, `onRefresh`) roll back and
  then reject with a message written for the reader, which `DetailModal` shows
  in its status line, as it does what a refresh changed (`lib/item-diff.ts`).
  A failed delete (the sheet is gone by then) and a `?add=` link with no title
  go to the bottom `Notice`; a failed gallery query and a failed analysis
  load offer a retry. Messages are fixed strings: a Server Action's thrown
  error is redacted in production.
- `alterName` is a **user-managed** custom title; the scraper never writes it,
  on create or re-scrape.

## Stack notes

- **shadcn** with `style: "base-nova"` on **`@base-ui/react`** (not Radix).
  Aliases: `@/components`, `@/components/ui`, `@/lib`, `@/lib/utils`.
- **Prisma 7** via `@prisma/adapter-neon` (Neon WebSocket pool) — works
  serverless while still supporting interactive transactions. `lib/db.ts`
  singletons the client across dev hot reloads. A query extension
  (`lib/db-retry.ts`) retries a **read** once when its pooled WebSocket turned
  out dead (a bare `ErrorEvent`, seen in dev as "Error: ErrorEvent" from a
  cached read): model reads, and `$queryRaw` only for a SELECT/WITH with no
  write, row lock or sequence call. Writes are never retried. The extended
  client is typed as the plain `PrismaClient` (a query-only extension changes
  no type), so `Prisma.TransactionClient` parameters still accept it.
- Env vars (server-only, via `lib/env.ts`): `DATABASE_URL`,
  `DATABASE_URL_UNPOOLED`, `SCRAPER_SERVICE_URL`, `SCRAPER_SERVICE_URL_FALLBACK`,
  `SCRAPER_SECRET`.
