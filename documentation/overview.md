# Project overview

How billsincongress.com is put together: where the data comes from, how it is stored, how
the AI answers are grounded, and how the whole thing is built and shipped.

For what the site *is* and what a visitor sees — the features, the data, the AI, what is
collected and the known limits — read the [reader guide](reader-guide.md); the
[README](../README.md) is its one-screen summary. For analytics, read
[analytics.md](analytics.md). For the home-page dashboard and the precomputed-analytics
pattern, read [interactive-dashboard.md](interactive-dashboard.md). For the design language,
read [brand.md](brand.md). PostHog Self-driving is configured via `pnpm posthog:self-driving`
(see [posthog-setup-report.md](posthog-setup-report.md) and the
[Self-driving section](analytics.md#posthog-self-driving-inbox) in analytics.md).

Figures were verified against production on **29 August 2026** unless a section gives a later
date. The production copy in `.truth-cache/` (local, ignored) was last re-dumped on
**1 October 2026**: 56,561 measures across the three Congresses held, of which the 119th has
19,418 (12,567 House, 6,851 Senate; 119 became law). Production Convex was checked against
`main` the same day: the same functions, validators, 32 tables and indexes.

---

## Contents

- [Architecture at a glance](#architecture-at-a-glance)
- [Repository layout](#repository-layout)
- [Routes](#routes)
- [The data pipeline](#the-data-pipeline)
- [The database](#the-database)
- [Convex functions](#convex-functions)
- [The answer engine](#the-answer-engine)
- [Accounts and auth](#accounts-and-auth)
- [Email](#email)
- [Pro: billing and bill alerts](#pro-billing-and-bill-alerts)
- [Reader feedback](#reader-feedback)
- [Teacher sign-up test](#teacher-sign-up-test)
- [Sharing and the installed app](#sharing-and-the-installed-app)
- [Environment variables](#environment-variables)
- [Build, test and deploy](#build-test-and-deploy)
- [Hosting and Cloudflare constraints](#hosting-and-cloudflare-constraints)
- [Operations runbook](#operations-runbook)
- [Conventions](#conventions)
- [Dead code and known gaps](#dead-code-and-known-gaps)

---

## Architecture at a glance

```
Congress.gov API v3  (Library of Congress)
      │
      │  ten sync jobs + one alert-email job + a profile-photo cleanup + a feedback-picture purge + the answer-prompt refresh — convex/crons.ts
      ▼
convex/congressApi.ts   sync, reconcile, repair, backfill
      │
      ▼
convex/mutations.ts  ──▶  Convex database (convex/schema.ts)
      │                        │
      │                        ├─▶ precomputed rollups (congressStats, …)
      │                        └─▶ aggregate components (billsByChamber, billsByStage)
      ▼
convex/bills.ts (queries)          convex/answer.ts + convex/catalog/ (grounded answers)
      │                                     │
      │                                     ▼
      │                            Convex HTTP action  POST /answer/stream  (SSE)
      │                                     │
      ▼                                     ▼
Next.js App Router (app/)  ◀──────  app/api/answer/route.ts (cookie-attaching proxy)
      │
      ▼
Cloudflare Worker (OpenNext)  →  billsincongress.com
```

Pro billing and bill alerts sit beside this: Stripe calls the Convex HTTP action
`POST /stripe/webhook` (convex/billing.ts), which is the only writer of `users.plan`, and a
daily cron (convex/alerts.ts) emails followed-bill digests through PostHog Workflows. See
[Pro: billing and bill alerts](#pro-billing-and-bill-alerts).

Reader feedback sits beside it too, and mostly outside Convex: the Feedback box and the
"Did you find what you were looking for?" prompt send their answers to PostHog as survey
responses. Only a picture attached to feedback touches Convex, through the public HTTP action
`POST /feedback/picture` (convex/feedback.ts). See [Reader feedback](#reader-feedback).

Two halves, deployed by the same workflow:

- **Frontend** — Next.js 16 built by OpenNext into a single Cloudflare Worker. Deploys
  automatically on every push to `main`.
- **Backend** — Convex (database, queries, mutations, actions, crons, HTTP actions).
  Also deploys automatically on every push to `main`, just before the frontend, from the same
  `deploy.yml` run (see [Deploying Convex](#deploying-convex)).

They can still skew: a manual `pnpm exec convex deploy` from a branch, or a site step that fails after the backend step succeeded (the backend ahead of the frontend). `app/api/answer/route.ts` has a user-visible error string for exactly that
case: *"The answer service is not deployed yet. Run `pnpm exec convex deploy`."*

---

## Repository layout

```
app/                       Next.js App Router — 25 page.tsx files
  page.tsx                 Home dashboard (server) → components/dashboard/dashboard-client.tsx
  bills/                   Browser, bill detail, and the 42 hub pages
    [id]/page.tsx          One bill
    [id]/share-image/      Its share card, drawn on request (next/og)
    [id]/get-bill.ts       The bill lookup the page and the card share
    _hub/                  Hub view and view-tracker (route-private)
    topic/[slug]/          33 policy-area hubs
    house|senate|enacted|to-president|passed-both-chambers|in-committee|passed-one-chamber|introduced|vetoed/
  learn/                   How Congress works, in pictures (server-rendered)
    components/            Route-private: the SVG pictures (built on components/brand/pictures.tsx), the hemicycle maths, the state picker,
                           and word-target.tsx (marks the "Words you'll see" row a <Term> popover linked to)
  about/ privacy/ terms/   Content and legal
  teachers/                The teacher sign-up test: what class tools would do, and the form (server-rendered; the form is the only client code)
  pro/                     The Pro plan page: plan cards first, then pictures (server-rendered; the subscribe panel is the only client code)
  account/                 The only signed-in page. page.tsx reads Convex; account-view.tsx draws it
  sign-in/ sign-up/ forgot-password/
  alerts/unsubscribe/      The page an alert email's unsubscribe link opens (a button, never an action on load)
  api/                     answer/, auth/[...path] (Google sign-in), bill-chat/usage, alerts/unsubscribe, bills/query
  share-image/             Share cards: home/route.tsx (the home page) and [...path]/route.tsx (the hubs)
  robots.ts sitemap-files/[id]/ sitemap_index.xml/ llms.txt/ manifest.ts
  layout.tsx template.tsx not-found.tsx shared-metadata.ts globals.css
  fonts/                   The three faces (index.ts, shared with global-error.tsx); Newsreader re-centred
                           on its capitals (scripts/generate-serif-font.ts), with its OFL licence
  error.tsx global-error.tsx   Client error boundaries (recover from a stale-asset chunk failure)

middleware.ts              www redirect, the /account guard and Cache-Control (see Routes)
instrumentation-client.ts  The one posthog.init() (documentation/analytics.md)

components/                Shared React components
  answers/                 The ask panel: provider, panel, thread, sources, work log, history;
                           hero-ask.tsx + use-bill-suggestions.ts (home box and its bill suggestions)
  brand/                   The design language in code (documentation/brand.md): logo and
                           chamber mark, stage pill and track, party tag, section header,
                           the picture primitives (pictures.tsx), the Pro mark (pro-mark.tsx) and
                           the length-limit count and message every limited text box uses (length-limit.tsx),
                           <Term>, a civics word's plain meaning in a popover (term.tsx, words in lib/glossary.ts),
                           and the plain-text word rows Learn and a bill's "Words to know" share (word-list.tsx);
                           icon-alignment-check.tsx warns in dev about icons off their label
  pro/                     Subscribe panel, the Pro pictures, and the Welcome to Pro celebration
                           (welcome-to-pro.tsx + confetti.tsx, lazy-loaded by the account page)
  account/                 The profile photo: avatar-button.tsx (the account page's avatar, its
                           menu and the file picker) and avatar-editor.tsx (the crop dialog);
                           change-password-button.tsx ("Change password")
  feedback/                The Feedback box and the "Did you find what you were looking for?" prompt
  teachers/                The /teachers form and the "Teaching with this?" line for visits from school sites
  bills/                   Card, details, journey, peers, save, alert and share buttons
    filters/               The /bills filter band: bar, pills, pickers, all-filters panel
  dashboard/               dashboard-client.tsx (DashboardClient: data, Congress switching, drill-down)
    home/                  The home page hero (the chamber) and its chart sections
  ui/                      shadcn/ui components, themed via CSS variables (documentation/brand.md)
  pwa/                     Installed app: service-worker registration, "Install the app"
  auth/                    Sign-in, sign-up and reset forms, the header's account slot, the
                           new-account welcome (welcome-new-user.tsx)
  analytics/ legal/ seo/ theme/
  navigation.tsx footer.tsx podcast-promo.tsx
  convex-client-provider.tsx theme-provider.tsx

hooks/                     use-surface-mode.ts — pointer device, not viewport width
                           use-drag-dismiss.ts — drag a sheet or panel closed, finger or mouse

lib/                       Pure client/shared modules — 51 modules + 48 test files at the top level, then the folders below
  analytics.ts             Typed PostHog helpers — the only place the browser's
                           posthog.capture() is called. Server-side exceptions go through
                           lib/posthog-server.ts. Convention only; no guard enforces it.
  seo.ts hubs.ts pagination.ts cacheable-routes.ts sitemap-ids.ts
  answer-entities.ts answer-bill-links.ts answer-format.ts answer-scope.ts search-query-guard.ts
  answer-reveal.ts         The ask panel's word-by-word reveal of a finished answer
  transcript-cap.ts starter-questions.ts bill-query.ts error-filter.ts
  sponsor-match.ts         A member's name typed into the /bills title search, for the empty state
  text-limit.ts            Text boxes with a length limit: the cut, the count, the message, the 2,000 question cap
  bill-suggest.ts          Home ask-box bill suggestions: match kind, highlight rules
  chunk-error.ts use-chunk-error-recovery.ts   Recovery from stale-asset chunk failures (boundaries + window listener)
  pwa.ts                   Installed-app state: display mode, iOS detection, the held install prompt
  icon-alignment.ts        Measures the page for icons that do not line up with their label (dev only)
  avatar-image.ts          Profile photos in the browser: decode, crop geometry, WebP encode
  og/                      The share cards: card-parts.tsx (frame, headline, track), bill-share-card.tsx,
                           hub-share-card.tsx + hub-share-data.ts (page cards and their figures),
                           home-share-card.tsx + home-share-data.ts, generic-share-card.tsx, all
                           tested; fonts.ts (embedded fonts, generated)
  bills/                   filter-registry.ts (every /bills filter, and the analytics filter_kind
                           vocabulary) and filter-url.ts
  feedback/                surveys.ts (the PostHog survey ids), picture.ts (shrinks a picture in the
                           browser), visit.ts (when the found-it prompt may appear)
  services/bills-service.ts  constants/  types/  utils/

convex/                    Backend — 56 top-level modules + catalog/ + 43 test and spec files (14 more in catalog/)
  schema.ts                28 application tables (+ 6 from the auth library)
  bills.ts                 Public read surface
  mutations.ts             All sync writes and rollup writers
  congressApi.ts           Congress.gov sync, reconcile, repair, backfill
  answer.ts catalog/       The grounded answer engine
  aiTrace.ts posthogLogs.ts                 Each answer recorded as a PostHog AI trace and one log line
  chats.ts savedBills.ts users.ts auth.ts   Accounts
  emailCodes.ts codeEmail.ts                Sign-up and password-reset codes, and the email that carries them
  avatars.ts               Profile photos in Convex file storage
  billing.ts alerts.ts email.ts             Pro: Stripe webhook + checkout, bill alerts, alert delivery
  posthogEmail.ts billingEmail.ts emailStyle.ts   The hand-off to PostHog Workflows, the plan-change
                           emails, and the shared letterhead
  feedback.ts feedbackPicture.ts            Feedback pictures: the upload endpoint and the 180-day purge
  teacherSignups.ts teacherSignupFields.ts  The teacher sign-up test: the form's write and the owner's read
  memberAccounts.ts memberAccountsParse.ts memberAccountsVerify.ts memberAccountOverrides.ts
                           Members' official accounts: suggest, correct, confirm on their own site
  billCards.ts memberShownAccounts.ts       Slim copies a bill page reads, kept by triggers
  members.ts cosponsors.ts The member page's query; a bill's cosponsors (parse, order, fingerprint)
  crons.ts rateLimits.ts indexNow.ts aggregates.ts functions.ts http.ts hubOrder.ts
  billStage.ts billJourney.ts chamber.ts baseRates.ts searchQuery.ts syncStatus.ts
  plan.ts alertDigest.ts indexNowStatus.ts  Pure, unit-tested

scripts/                   run-tests.ts, five guards, three AI probes, the touch-target
                           check, icon/share-image/font generators,
                           posthog-self-driving-setup.ts, posthog-logs-smoke.ts,
                           and truth/ (the answer-accuracy harness)
public/                    Icons, images, _headers, the IndexNow key file, sw.js + offline.html
```

---

## Routes

| URL | What it is |
| --- | --- |
| `/` | Congress dashboard, one Congress at a time (`?congress=` switches) |
| `/bills` | Filterable browser — 10 per page, max page 51, in the date order the Sort menu picks (see "/bills sort" below). Every URL filter is cut to what `bills.list` accepts first (see below). The numbered page links are server-rendered for the filters in the request URL, so a crawler can walk them; once the reader changes a filter in the browser, `BillsClient` replaces them with links built from its current filters and count (`billsPageHref` in `lib/bills/filter-url.ts`). A page link is a router navigation, and `page.tsx` keys `BillsClient` on the applied filters and the page (`billsListKey` in `app/bills/filter-signature.ts`), so the list mounts fresh on the page the server rendered; without the key the URL moved to page 2 while page 1 stayed on screen. `BillsClient` follows the address bar, so the header search, used on this page, only writes the URL with the History API and the list loads the results itself; a router navigation there kept the old list up for the 1–4 s the server took to render the page (`lib/header-search.ts`). `BillsClient` also keeps the list's query string in sessionStorage (`bic_bills_last_list`, `lib/bills/last-list.ts`); a bill page's "All bills" link goes there, so a reader returns to the same filters. The list never reads it back itself, and the header's Bills tab stays plain `/bills` |
| `/search?q=` | GET — never a page: a 308 to `/bills?title=…`, carrying the words under `q`, `query` or `title` (`lib/search-redirect.ts`). Readers try it from browser search shortcuts; it matches the `SearchAction` in the site's JSON-LD |
| `/bills/<billId>` | One bill. `billId` is `{number}{type}{congress}`, e.g. `261hr119` |
| `/members/<bioguideId>` | One member: seat, party, confirmed official accounts, ten newest sponsored bills and ten newest cosponsorships in the current Congress (`members.getPage`). Only members in `memberAccounts` have a page; one out of office is `noindex` and shows no accounts. Every in-office member's page is in `/sitemap-0.xml` (`members.listInOfficeForSitemap`; on the deploy that first fills `memberAccounts` the file is built before the sync runs and is cached for a day, so the members join it the next day); readers reach it from the sponsor's and cosponsors' names on bill pages. Cached at the edge for signed-out readers, like `/bills` (`lib/cacheable-routes.ts`) |
| `/bills/house`, `/bills/senate` | 2 chamber hubs |
| `/bills/introduced`, `/in-committee`, `/passed-one-chamber`, `/passed-both-chambers`, `/to-president`, `/enacted`, `/vetoed` | 7 stage hubs: one per stage a bill can stop at except 20 and 95 (signed, not yet numbered as a law: a day or two), plus `/bills/introduced` (below). 80 and 90 were left out until 2026-10-14 on a measurement that they were empty; the 119th then held 52 and 3. The /bills Outcome picker offers every stage, and a stage that is empty in the chosen Congress shows an empty list (`lib/constants/filters.ts`). **`/bills/introduced` and the picker's "Just introduced" (`status=20`) are not stage 20** since 2026-10-16: they are the bills introduced in the last 30 days, at any stage (`lib/bills/just-introduced.ts`); for a Congress that was not sitting in those 30 days, "Just introduced" keeps the stage-20 meaning, since a date window there is always empty. Bills are referred to committee the day they are introduced, so stage 20 held only 11 numbers in the whole 119th, all reserved for party leaders on 2025-01-03, and "Just introduced" plus any topic said "No bills found" |
| `/bills/topic/<slug>` | 33 policy-area hubs, one per CRS policy area |
| `/learn`, `/about`, `/privacy`, `/terms` | Content and legal |
| `/teachers` | The teacher sign-up test: class tools that are coming, and a form that saves a teacher's answers in Convex. `?from=banner`, `footer` or `email` records how they came. See [Teacher sign-up test](#teacher-sign-up-test) |
| `/pro` | The Pro plan: Free and Pro compared side by side with the subscribe buttons (Stripe Checkout), all on the first screen; then what Pro adds and the questions as picture cards |
| `/sign-in`, `/sign-up`, `/forgot-password`, `/account` | Accounts (`/account` is the only protected route). `/account` also offers "Change password" (password accounts only), and shows the plan, today's questions, "Manage billing" (Stripe portal), followed and saved bills |
| `/alerts/unsubscribe?token=` | The unsubscribe link in every alert email. A button, never an action on page load — mail scanners open every link |
| `/api/alerts/unsubscribe` | POST — stops all alert emails for the token's reader. Called by that page and by mail clients' one-click unsubscribe (RFC 8058). No GET, deliberately |
| `/api/auth/signin/<provider>`, `/api/auth/callback/<provider>` | GET (and POST, for form-post providers) — Google sign-in's start and return pages, passed through to Convex so Google shows billsincongress.com (see "Accounts and auth"). `/api/auth` itself is the auth library's sign-in and sign-out proxy, inside the middleware |
| `/api/answer` | POST — proxies to Convex `/answer/stream`, attaching auth and anonymous cookies, injecting a keep-alive while the stream is silent, and capping a stream that never finishes |
| `/api/bills/query` | POST — runs one of five public bills queries (`list`, `listCount`, `listAllSponsors`, `getSyncStatus`, `getCosponsors`) on the server, for browsers that cannot reach Convex. See below |
| `/api/bill-chat/usage` | GET — daily quota, read by the account page |
| `/bills/<billId>/share-image?v=` | GET — the bill's share card, a 1200×630 PNG. Named as every bill page's `og:image` and `twitter:image`; see [Sharing](#sharing-and-the-installed-app) |
| `/share-image/home?v=` | GET — the home page's share card. A static segment, so it wins over the hub catch-all beside it |
| `/share-image/<hub path>?v=` | GET — a status, chamber or topic page's share card, e.g. `/share-image/bills/topic/health` for `/bills/topic/health`. 404 for a path that is not a hub |
| `/robots.txt`, `/sitemap_index.xml`, `/sitemap-<n>.xml` (`<n>` is 0 or Congress × 10 + quarter), `/llms.txt`, `/manifest.webmanifest` | Machine-readable |
| `/sw.js`, `/offline.html` | The service worker and the one page it serves (static files) |

**Browsers that cannot reach Convex.** The `/bills` list, its count, the sponsor picker and
the sync-status line are fetched from the browser with `ConvexHttpClient`, straight to
`*.convex.cloud`. Some school and workplace networks block that host while letting the site
through: from 11 to 25 Sep 2026, 35 recorded sessions (almost all Edge on Windows) had every
one of those requests fail with `TypeError: Failed to fetch`. The server-rendered first page
looked fine, and every filter change after it said "No bills found", because
`billsService.fetchBills` returned a failure as an empty page. Now `queryBills` in
`lib/services/bills-service.ts` retries a connection failure through `/api/bills/query` on the
site's own origin (the Worker can always reach Convex, as server rendering shows), and keeps
using the relay for the rest of the page load. The relay is an allowlist in
`lib/bills-relay.ts` of queries that are already public at the Convex URL, so it exposes
nothing new. A Convex error is never relayed, and when both paths fail `fetchBills` throws and
the list says the bills did not load, never that none matched. `bills_query_relayed` counts the
readers this reaches. The home dashboard, the ask panel's live history and account widgets use
Convex's WebSocket client and are not covered.

**Filter URLs are clamped.** Every `/bills` URL filter is cut to what `bills.list` accepts
before it is used — 120 characters per value and at most 10 sponsors (`clampFilterText` /
`clampFilterList` in `lib/bill-query.ts`, mirroring `convex/bills.ts`) — so a pasted or
hand-edited URL can no longer make the page show "Server Error". `billsService` applies the same
cut for every other caller.

**Sitemaps** are `/sitemap_index.xml` (a route handler) listing `/sitemap-0.xml` (the home
page, `/bills`, the hubs, `/learn`, `/about`, `/pro`, `/privacy`, `/terms` and every in-office
member's page, about 540) plus eight files
per Congress from `app/sitemap-files/[id]/route.ts`, one for each quarter of its two years (`/sitemap-1191.xml` is
the 119th's first quarter), about 56,000 URLs in all. They were one file per Congress (17,828 to
19,649 URLs, 1.7 to 1.9 MB) until 15 Oct 2026: Google read the small files within seconds but
recorded "Sitemap could not be read" for every large one, while its live test and Bing read
them. A quarter holds at most ~4,300 bills (~430 KB), and its set is an indexed range on
`introducedDate` (`bills.listForSitemap`), which never changes. Every quarter's file is built,
including ones not yet begun, and the index lists a quarter once it starts, so a new quarter
needs no deploy. Neither does a new Congress: the files are a route handler,
`app/sitemap-files/[id]/route.ts`, not Next's `sitemap.ts` + `generateSitemaps`, which built only
the ids known at deploy and answered 404 for the rest. Known files are prerendered at build; a
quarter of a Congress that gains a `congressStats` row later is built on its first request
(`servedSitemapChunk`). Only plausible ids get that far: the rewrite accepts `0` or a Congress
1–999 plus a quarter 1–8 (`SITEMAP_FILE_ID_PATTERN`), the handler refuses a Congress that has not
begun by today before any database call (`plausibleSitemapChunk`), and `middleware.ts` answers
404 for the handler's own path, so made-up ids cost neither a Convex call nor a cache entry. A file requested before its Congress has bills answers 404, and that
404 is cached like any response, for up to a day, then rebuilt (checked with a 60-second
revalidate on a local OpenNext preview, 15 Oct 2026). The old one-per-Congress addresses
(`/sitemap-119.xml`) answer 404. The index names every file at the site root, `/sitemap-<n>.xml`,
which `next.config.mjs` rewrites onto `/sitemap-files/<n>`, because the sitemap protocol scopes a
file to its own folder and `/sitemap/119.xml` sat outside `/bills/`. Each bill's `<lastmod>` is the day of its
latest action (or its introduction), from `billLastModified` in `lib/sitemap-ids.ts`. The index
entries carry no `<lastmod>`: a file's true date would mean reading every bill to build the
index. `sitemap-0.xml` carries no dates, and no file carries `changefreq` or `priority`, which Google and
Bing both ignore. Both take their
list from `lib/sitemap-ids.ts`, and both are prerendered at build and revalidated daily. **A
sitemap never answers OK with less than the whole site.** A failed or empty Congress lookup
throws: at build it fails the deploy, keeping the previous one live, and at runtime it is a 5xx
that Google retries while the cache keeps the last good copy. It used to fall back to the
static file alone, and Google read the index exactly once (23 Jun 2026), recorded "Success, 0
discovered pages", and knew 6 of the site's pages for the next three months. A build with no
`NEXT_PUBLIC_CONVEX_URL` at all (a fork's pull request, and every pull request's CI build, which
is given no Convex URL on purpose) still produces the static file only.

**Hubs** are defined in `lib/hubs.ts`: 2 chamber + 5 status + 33 topic = **40**. Stage hubs
for 80 / 90 / 95 deliberately do not exist. The comment there records the reason as measured on
29 Aug 2026: 90 and 95 held no bills in any Congress and 80 held two (both in the 117th),
because the pipeline records those transitions as "Became Law" — so the pages would be empty or
near-empty. That count is out of date for 80: since the 30 Sep 2026 calculator fix
(#154) a concurrent resolution agreed to by both chambers is stored at 80, so it holds more
now. Re-measure before relying on it, and note those rows are resolutions, which a "Passed Both
Chambers" bill hub would misdescribe.

Every hub carries a hand-written plain-language explainer; the rule recorded in
`lib/hubs.ts` is that a hub must be a document, not a filtered list with a new heading. A hub
with zero bills still renders but is marked `noindex`.

**Hub order.** Every hub is sorted by a date, newest first by default, with "Oldest first" one
link away (`?sort=oldest`, which is `noindex, follow` so the same set is not indexed twice; page
links keep the order). Until 30 Sep 2026 hubs read `bills.list`, which walks insertion order:
/bills/enacted showed the 119th's laws Senate batch then House batch, with the five laws signed
on 25 Sep 2026 at rows 13, 64, 68, 98 and 107, under unlabelled introduction dates that made the
list look sorted. Hubs now read `bills.listSorted`, which takes only the four shapes an index
can serve whole and says which date it sorted by (`sortedBy`):

| Hub | Ordered by | Index |
| --- | --- | --- |
| Stage | `stageDate` — the day the bill reached that stage | `by_congress_stage_and_stage_date` |
| Topic | `latestActionDate` | `by_congress_policy_area_and_latest_action` |
| Chamber | `latestActionDate`, the chamber's four bill types merged in order (`convex/hubOrder.ts`) | `by_congress_type_and_latest_action` |
| Introduced (`/bills/introduced`) | `introducedDate`, one range from 30 days ago | `by_congress_and_introduced` |

Each index enforces the hub's whole filter, so there is no scan cap and page 10 is as correct as
page 1. Bills with no date sort last in both directions. Each row shows the date the list is
ordered by, labelled ("Became law", "Vetoed", "Passed a chamber", "Sent to committee",
"Introduced", "Latest action"). If `listSorted` fails — for instance while the site is deployed
ahead of Convex — the hub falls back to `list` and shows no order switch and no labelled dates,
rather than an empty page. `scripts/truth/hub-order.test.ts` runs the real ordering against the
production copy.

**/bills sort.** `/bills` is in a real date order too, newest first, chosen from a Sort menu
(`lib/bills/sort.ts`; `?sort=` in the URL only when it is not the filter set's default). The
default is latest action; with an Outcome filter it is the day bills reached that stage, so
"Became law" opens with the newest laws; "Just introduced" goes by introduction; a title search
by best match. `bills.list` takes `sort` (absent: the stored order, as before) and promises an
order two ways (`sortedMatches` in `convex/bills.ts`): an index range already in that order
(`by_congress_stage_and_stage_date`, `by_congress_stage_and_action`,
`by_congress_policy_area_and_latest_action`, `by_congress_type_and_latest_action`, merged per
chamber, `by_congress_and_latest_action`, `by_congress_and_introduced`), filtered as it streams,
so the first matches are the newest even if the scan cap stops it; or, when no ordered index
enforces the narrowest filter (a sponsor's state; "date introduced" under an Outcome), that
filter's set read whole and sorted in memory, if it fits under the scan cap. The precomputed
counts (`congressStats`, `congressPolicyAreas`, `congressChamberBreakdowns`) skip that read for a
set they already put over the cap, such as California or Health, so one request does not read
1,201 rows only to fall back to the ordered index. A search, a bill
number or a sponsor reads its set whole already and is sorted in memory; a title search that hit
its 1,024 ceiling reports `truncated`, since newer matches may be past it. Rows show the sort's
date, labelled. Until 2 Nov 2026 `/bills` had no order but insertion order: page 1 of "Became
law" opened with a law signed in June while five were signed on 20 Oct.
`scripts/truth/list-sort.test.ts` runs it against the production copy.

**Middleware** (`middleware.ts`, not `proxy.ts` — see [Hosting](#hosting-and-cloudflare-constraints)):
301-redirects `www` to the apex, sends signed-out visitors from `/account` to `/sign-in`,
sends signed-in visitors away from `/sign-in` and `/sign-up`, and sets `Cache-Control` from
the allowlist in `lib/cacheable-routes.ts`. Through `@convex-dev/auth`'s wrapper it also swaps
the `?code=` a finished sign-in returns with for session cookies, on every page except the
`/api/auth/` ones (see "Accounts and auth").

Caching is an **allowlist, not a denylist**, on purpose: a missing public route is merely
uncached, whereas a personalised route slipping through a denylist gap would put one
visitor's page in a shared cache. Signed-out responses on `/`, `/about`, `/learn`,
`/privacy`, `/pro`, `/terms` and anything under `/bills` get
`CDN-Cache-Control: public, max-age=300` (`max-age=3600` on a bill page), which the Worker
uses to keep them in the edge cache (see [Hosting](#hosting-and-cloudflare-constraints)), and
`Cache-Control: no-cache` for the browser, which must ask again on every load. A copy kept in
the browser names the script files of the deploy that built it, so after a deploy it loads
files that are gone; `stale-while-revalidate=86400` let browsers keep one for a day until
October 2026. Any request carrying an auth cookie gets `private, no-store`. The auth cookie names are `AUTH_COOKIE_NAMES` in `lib/edge-cache.ts`,
shared by the middleware and the Worker. **New public routes must be added to that file.**
A route that writes its own `Cache-Control` is listed in `setsOwnCacheControl` in the same
file, and the middleware leaves it alone — its header would otherwise replace the route's.
The share card is the one such route today.

**Error boundaries.** `app/error.tsx` catches render failures for a route segment, on the
client and from the server (a bill page whose Convex read failed throws to it rather than
claiming the bill does not exist). Its "Try again" calls `retry()`, which fetches the segment
again; `reset()` only redraws the failed render, so after a Convex blip it could never succeed.
`app/global-error.tsx` catches failures in the root layout and renders its own
`<html>`/`<body>` with inline styles, since it replaces the layout. Both recognise a
stale-asset `ChunkLoadError` — a tab opened before a deploy asking for a content-hashed chunk
the new deploy no longer serves — through `lib/chunk-error.ts`, and do one guarded
`location.reload()` to load fresh assets. The guard (a timestamped sessionStorage key) blocks
a second reload inside a short window, so a genuinely broken deploy shows a retry control
instead of looping. Both report the error through `analytics.captureException`, because a
boundary catches the error before PostHog's window-level capture would see it.
A part of the page the reader can do without never sends its failure to a boundary. Convex's
`useQuery` throws when its query fails, so the Save and Alert buttons, the header's account
menu, the sign-in sync and welcome dialog, and the home page's live chart read through
`useOptionalQuery` (`lib/use-optional-query.ts`) instead: a failed query reads as `undefined`,
the same as still loading, and is reported to error tracking once by each widget that reads it
(one failed `users.currentUser` can send up to four, one per widget). On 11 Dec 2026, when Convex
refused every request for 40 minutes, six readers who already had a bill open lost the whole
page to the error screen because the Save button could not ask whether the bill was saved.
Plain `useQuery` stays where the page has nothing to show without the answer (the account
page, a resumed chat).
A chunk fetched outside render — a `next/dynamic` feature preloaded in an effect or a click
handler, a prefetch — never reaches a boundary: it rejects as an unhandled promise rejection
and the feature silently does nothing (8 such failures in 30 days to Oct 2026, all Safari, on
bill pages and `/`). So `instrumentation-client.ts` also registers window `unhandledrejection`
and `error` listeners (`installChunkErrorRecovery`) that run the same guarded reload for a
chunk failure. They share the boundaries' sessionStorage guard, so a listener and a boundary
firing for one failure still reload once, and they do not `preventDefault()`, so PostHog still
records the `$exception`. They do nothing while the browser reports itself offline: Safari and
Firefox word a dynamic import that failed for lack of network like a stale chunk, and reloading
a page that still reads fine would replace it with the service worker's offline page. Old HTML
naming old chunks came mostly from the browser keeping a copy for a day under
`stale-while-revalidate=86400`, which Safari honours on page loads; since November 2026 the
browser gets `no-cache` (the anonymous-page cache above). A copy shown by the Back button or a
restored tab can still be from an older deploy, and this listener recovers that case.
`next.config.mjs` sets a per-deploy `deploymentId` (the git commit) so Next.js skew protection
can force a full reload on navigation when a tab is out of date, avoiding the failure up front.

---

## The data pipeline

### Source

Every bill record comes from the **official Congress.gov API v3** (`https://api.congress.gov/v3`).
No scraping, no second provider. (Members' social media accounts are the one other input, with
their own pipeline: see "Members' official accounts" below.) The key is sent in an `X-Api-Key` header, never as a query
string, so it cannot leak into logs or upstream caches.

Eight bill types are pulled: `hr`, `s`, `hjres`, `sjres`, `hconres`, `sconres`, `hres`,
`sres`. Five endpoints per bill, tracked as a bitmask in `bills.syncedEndpoints`:

| Bit | Endpoint | Paginated? |
| ---: | --- | --- |
| 1 | detail | n/a — the only **critical** fetch; the rest are best-effort |
| 2 | actions | Yes in the sync — 250 per page, max 8 pages (2,000 actions; `fetchBillActions` in `convex/congressApi.ts`). It was a single unpaginated page until August 2026, which silently truncated long histories — and stage derivation reads that history. The weekly repair job (`repairIncompleteBills`) still fetches **one page of 250** when it fills in a bill's missing actions, so a long history repaired that way stays truncated until the bill's next sync |
| 4 | subjects | Yes — 250 per page, max 20 pages |
| 8 | summaries | n/a |
| 16 | text versions | n/a |

`31` means fully synced. The weekly repair job range-scans the `by_syncedEndpoints` index for
values below 31, so a healthy table reads **zero** rows for that job regardless of size.

### The covered window

`currentCongress = floor((year - 1789) / 2) + 1` — computed, never hardcoded. The daily,
weekly and monthly syncs touch **only the current Congress**. Only the Monday reconciliation
reaches back two Congresses, and it only *inserts* bills that are entirely missing. Nothing
re-fetches an already-complete bill in a previous Congress, so an upstream correction to a
117th- or 118th-Congress bill will not be picked up.

### The cron jobs

Nine keep the data in step with Congress; a tenth sends bill alerts, an eleventh cleans up
profile-photo uploads, a twelfth deletes old feedback pictures, a thirteenth copies the
answer prompt from PostHog, and two keep members' official accounts current (the last six rows).

| Job | Schedule (UTC) | Scope | Purpose |
| --- | --- | --- | --- |
| `daily-incremental-sync` | 01:00 daily | Current Congress | Bills changed in the last 26 hours (24h interval + 2h safety) |
| `indexnow-submit-morning` | 01:30 daily | — | Drain the IndexNow queue, 30 min after the sync |
| `weekly-full-sync` | Sun 02:00 | Current Congress | Everything changed in 7 days, as a safety net |
| `weekly-repair-incomplete` | Wed 03:00 | All | Re-fetch only the endpoints a half-synced bill is missing |
| `daily-recompute-stats` | 04:00 daily | Current Congress | Rebuild `congressStats` and `congressChamberBreakdowns`; a safety net, since the sync already recounted every rollup when it ended |
| `weekly-recompute-all-stats` | Thu 04:00 | Finished Congresses | The same for every earlier Congress, the day after the repair pass |
| `weekly-committee-base-rates` | Fri 04:30 | Finished Congresses | Recompute committee base rates |
| `monthly-current-congress-repull` | 05:00 on the 1st | Current Congress | Full re-fetch with no date filter |
| `weekly-reconcile-recent-congresses` | Mon 06:00 | Current + 2 | Diff the full live list against ours — **the only path that finds never-synced bills in a previous Congress** (the monthly re-pull covers the current one) |
| `indexnow-submit-evening` | 13:30 daily | — | Second queue drain |
| `daily-bill-alert-digests` | 11:00 daily | Followed bills | Email each Pro reader whose followed bills moved (`alerts.runDigests`). Ten hours after the sync |
| `daily-avatar-orphan-sweep` | 08:00 daily | File storage | Delete profile-photo uploads no account points at and over an hour old (`avatars.sweepOrphans`) |
| `daily-feedback-picture-purge` | 09:15 daily | `feedbackPictures` | Delete each feedback picture, file and row, 180 days after it arrived (`feedback.purgeOldPictures`), 100 per run, rescheduling itself while more remain. The privacy policy promises the 180 days |
| `daily-member-accounts-sync` | 07:40 daily | `memberAccounts` | Copy the suggested social media accounts from congress-legislators, apply `memberAccountOverrides.ts`, write the rows that changed (`memberAccounts.sync`). See "Members' official accounts" |
| `daily-member-sites-check` | 08:10 daily | `memberAccounts` | Fetch each member's own .gov home page and confirm only the accounts it links (`memberAccounts.checkSites`), about ten minutes; the sites that blocked it are retried at +20 minutes, twice at most |
| `resume-background-jobs` | Hourly at :23 | `backgroundJobs` | Runs `afterDeploy:run`, which restarts a one-off job whose chain died (heartbeat two hours old), starts the first members' accounts sync if that table is empty, fills the sponsor name lookup if a Congress lacks it, and starts the one-time fills of `billCards` and `memberShownAccounts` until each is done. A handful of indexed reads when there is nothing to do. See "After-deploy jobs" |
| `refresh-answer-prompt` | Every 5 minutes | `answerPrompts` | Copy the `answer-system` prompt version labelled `production` in PostHog prompt management (`answerPrompts.refresh`). A no-op until `POSTHOG_PERSONAL_API_KEY` is set. See "Answer prompt" |

### Throttling

Tuned against the Congress.gov budget of 20,000 requests/hour: 750 ms between calls, batches
of 50 bills, up to 3 retries with exponential backoff starting at 10 s on a 429, a circuit
breaker after 5 consecutive failures with a 5-minute cooldown, and a live floor that pauses
the batch when the API's remaining-quota header drops below 2,000. The one-off backfills
(`backfillBillEnrichment`, `backfillSponsorIdentity`) pause for 15 minutes at a floor of 3,000.
The remaining quota is remembered between calls, and a backfill checks it before its first call,
so each run starts by forgetting it: a run scheduled after a pause would otherwise
read the low number that caused the pause and pause again, forever
(`convex/enrichmentBackfill.spec.ts`).

### Sync runs and "Updated X ago"

Each sync (`congressApi.syncCongress`) writes one `syncSnapshots` row, `running`, and starts
one chain of `syncBillBatch` calls per bill type. Every batch adds its counts to the row's
`totalProcessed` / `totalSuccess` / `totalFailed` (`mutations.recordSyncBatch`, or with the
finish below), so the totals are summed over all eight types. Every path on which a batch
returns calls `mutations.finishSyncType` when it ends its chain: the list ran out, the list was empty, or the list fetch
failed (rate limit exhausted, an HTTP error, a body that is not JSON). A failed fetch records
the type in `typesFailed` and a line in `errorDetails`. A circuit-breaker pause only adds a note,
and a batch that runs out of time counts the bills it did; either way the chain resumes and has not ended. A batch that crashes before returning (an action
timeout, a thrown mutation) never gets there, so that night's row stays `running` and "Updated"
keeps showing the previous completed night, which is still true.

The **last** type to end closes the row, with `completedAt`: `completed` if every type ran to
the end of its list, `failed` if any did not. The "Updated *n* ago" on `/bills` and the hub
pages (`components/bills/sync-status.tsx`) reads `bills.getSyncStatus`, the newest
**completed** row, so it is the last time every bill type was checked. A failed night leaves
the previous time in place rather than claim a check that did not happen. Until October 2026
the row was closed per type, by the first type to finish a batch that had bills in it, with only
that type's counts. A night on which every list came back empty (the Monday incremental, right
after the Sunday full sync) was never closed, and readers were shown the day before. Rows from
before the fix can still read `running`. Tests: `convex/syncSnapshot.spec.ts`.

### Progress stage — derived here, not supplied

`convex/billStage.ts` is a **pure module** (no Convex imports) so it can be unit-tested
without a database. It scans a bill's action text, type and Library-of-Congress action codes
into flags, then resolves precedence *after* the whole scan:

```
becameLaw → vetoed → signed → toPresident → passedBoth → passedOne → outOfCommittee → inCommittee → Introduced
```

| Stage | Label |
| ---: | --- |
| 20 | Introduced |
| 40 | In Committee |
| 50 | Out of Committee |
| 60 | Passed One Chamber |
| 80 | Passed Both Chambers |
| 85 | Vetoed |
| 90 | To President |
| 95 | Signed by President |
| 100 | Became Law |

**Out of committee (50)** was added on 2026-10-06. Before it, 2,145 measures across the three
Congresses that a committee had reported or that sat on a floor calendar read "In committee"
(or "Introduced", for Rule XIV bills), counted in "haven't made it out of committee" and were
shown the odds for bills stuck there. `leftCommittee()` decides it from the **floor calendar**,
not the report, matched anywhere in the action's text: placed on the Union, House or Private
Calendar (codes H12410, H12420); placed on the Senate calendar under General Orders, which the
Senate often writes mid-sentence ("Read the second time. Placed on…") and which also covers
Rule XIV bills that skip committee; placed on the Senate's executive calendar, or on its
legislative calendar "over, under the rule" (a resolution held a day with no committee, such
as S.Res. 520 in the 119th); or reported in the Senate (code 14000, because the Senate
calendars a reported measure the same day). A House report marked
"Part 1" leaves the bill with its other committees, "Ordered to be reported" is a committee
vote before the report, and a subcommittee being discharged returns the bill to its full
committee; none of them count. It fills the track's Committee step like 40, in its own colour
and with its own label. A stage date is never earlier than the bill's introduction: hearings
held "on the subject prior to introduction" had dated 26 bills into committee before they
existed. After the deploy, `backfillBillFieldsFromActions` re-derives every stored stage from
stored actions (no API calls) and recounts; it advances the watermark of every alert whose
bill moves from below 50 to 50, and the digest's `isRelabelOnly` drops such a move unless a new
action is what took the bill out of committee, so no digest reports a months-old calendar
placement as news.

**Resolutions are stored on the same scale but drawn on their own road.** A simple resolution
(H.Res., S.Res.) agreed to by its chamber is stored at 60, a concurrent resolution (H.Con.Res.,
S.Con.Res.) agreed to by both at 80, because the calculator reads the same "Passed/agreed to"
record for every measure. Neither ever goes to the President, so no surface draws them on the
seven-step road to law: `stagePath()` in
`lib/utils/bill-stages.ts` (from `convex/catalog/measureType.ts`) gives a simple resolution
three steps and a concurrent one four, both ending at "Agreed to", and `measureStageLabel()`
names the stage "Agreed to by the House", "…by one chamber" or "…by both chambers". The stored
value and every chart that counts it are unchanged. See `documentation/brand.md`, "The road a
measure travels".

Every surface that draws a stage passes the measure's type and so takes the same road: the bill
page, its title and share card, the bill rows in every list (`components/bills/bill-card.tsx`,
from `bill_type`), the compact in-answer card (`compactStageLabel()`, with the type read off
the card's printed number by `billTypeOfLabel()`, since the answer's display projection carries
no `bill_type`), the search suggestions on the home page, the account page's saved and followed
rows (from the printed `billTypeLabel`, which `measureClass()` reads as well as a type code),
and the alert email (`stageTrack()` and `stageColours()` in `convex/emailStyle.ts`, labels from
`measureStageLabel()` in `convex/alertDigest.ts`). The email imports
`lib/utils/bill-stages.ts` by relative path, so it cannot draw a different road from the site;
that file imports `measureType.ts` relatively for the same reason (the Convex bundler does not
know the `@/` alias).

**How a chamber's passage is recognised** (`passedChamber`, shared with the committee
base-rate job so both mean the same thing). First the Library of Congress's own passage record:
action code `8000` or text beginning "Passed/agreed to in House", and code `17000` or text
beginning "Passed/agreed to in Senate". Then the older signals: "passed House" / "passed
Senate" in the text, the `PassedHouse` / `PassedSenate` action types, and codes `H32500` /
`S32500`. **A rule never counts:** "Rule H. Res. 864 passed House." is the House adopting the
terms of debate for another bill, so text beginning "Rule " is not a passage. Before
30 Sep 2026 only the phrase was matched; the House's floor log never says "passed House" about a
bill, so 3,766 bills that had passed a chamber read "In Committee" or "Introduced" (see
[Deploying Convex](#deploying-convex) for the backfill).

> **The E30000 trap.** The Library of Congress attaches action code `E30000` to **both**
> "Signed by President" and "Vetoed by President". An earlier implementation returned early
> on that code and reported real vetoes as bills signed into law. There is now **no code
> branch on `E30000` at all** — a signing is recognised only by the unambiguous text
> `"signed by president"`, vetoed deliberately outranks signed, and the no-early-return
> structure is what makes that resolution possible. Tests pin both directions.

### Writes are suppressed when nothing changed

`upsertBill` compares every field and returns early if nothing differs. This is not a
micro-optimisation: any real write fires the aggregate triggers and restamps `updatedAt`.
`updatedAt` was the `<lastmod>` the sitemap gave search engines until 14 Oct 2026, when it
was found to be mostly backfill dates (14,547 of the 119th's 19,649 bills shared 2026-08-01);
the sitemap now dates a bill by its latest action instead. The monthly re-pull resends every
bill unchanged, so blind patching would still fire ~18,000 needless writes a month.

A second, narrower guard decides IndexNow pings: only a change to `progressStage`,
`progressDescription` or `title` counts as reader-visible.

### IndexNow

Bills whose pages changed are announced to Bing, Yandex, Seznam and Naver (Google does not
participate) twice a day, up to 2,000 URLs per run. `queueForIndexNow` is a **plain function,
not a mutation**, so it joins the caller's transaction rather than racing it, and it dedupes
per bill — one sync produces one announcement.

| `reason` | Queued when |
| --- | --- |
| `new` | Bill row created |
| `status` | `progressStage`, `progressDescription` or `title` changed |
| `action` | `latestActionDate` changed |
| `topic` | `policyAreaName` changed |
| `summary` | A summary's text changed, or a new summary arrived |
| `seed` | The one-time backlog walk, at lower priority |

Two priority lanes exist so a real change is never stuck behind the ~55,000-page backlog
seed, which would otherwise delay announcements by about two weeks. A promotion restamps
`queuedAt` so a seed's original timestamp cannot sort ahead of this morning's changes.

The key file published at the domain root is **not a credential** — the protocol requires it
to be publicly retrievable. `lib/indexnow.test.ts` reads the constant in `convex/indexNow.ts` and the served file and
fails if they disagree.

### Members' official accounts

The bill page's sponsor box lists the member's official X, Facebook, Instagram and YouTube
accounts and website. No government source lists members' social media (Congress.gov's member
endpoint, the House Clerk's `MemberData.xml` and the Senate's `senators_cfm.xml` carry none), so
the rule is: **an account is shown only while the member's own .house.gov or .senate.gov home
page links that exact account.** Two daily jobs and one reviewed file implement it.

| Piece | File | What it does |
| --- | --- | --- |
| Suggest | `convex/memberAccounts.ts` (`sync`), `convex/memberAccountsParse.ts` | Downloads `legislators-current.yaml` and `legislators-social-media.yaml` from the [congress-legislators](https://github.com/unitedstates/congress-legislators) project's `main` branch (CC0, volunteer-kept; its policy is official accounts only), not its GitHub Pages copy, whose rebuild stopped on 2026-09-24 (below), joins them on the bioguide id, drops any value that is not that platform's handle, and writes one `memberAccounts` row per member, only where something changed |
| Correct | `convex/memberAccountOverrides.ts` | Reviewed fixes, each citing the member's own page, the date a person checked it and the file's value it replaced: members the file has nothing for, and accounts where the member's site links a different one (renamed, typo, or in Rep. Pou's case the House's own office accounts listed as hers). Each is offered back to the project ("Sending corrections upstream", below) and deleted here once the project's file carries it; the sync reports which those are |
| Confirm | `convex/memberAccounts.ts` (`checkSites`), `convex/memberAccountsVerify.ts` | First lapses every confirmation not renewed by a successful check in 30 days, or of a member with no website (`lapseStale`). Then fetches each in-office member's home page, House before Senate, 40 per run with the next run scheduled after the writes (2 at a time, each fetcher waiting a second between sites, 20 s timeout, an honest `BillsInCongress/1.0` user agent), reads the links to accounts (never to posts, tweets or photos, and nothing inside an embedded tweet or post, which can quote anyone), and stamps `confirmedAt` plus `shown` (the account's address, for YouTube the exact form the page linked, and its label) on each account it links. A page that redirects off house.gov/senate.gov counts as failed. A blocked (401/403/429 or a firewall page) or failed fetch changes nothing. A page that links no account at all, for a member we hold accounts for, counts as failed rather than as the member's word (earlier confirmations stand until they lapse): on the first live run Rep. Stansbury's page came back without its links and hid both her accounts. Spaces just inside a link's quotes are ignored, as browsers ignore them (`href="https://twitter.com/RepJoshG "` hid every account of Reps. Gottheimer, Joyce and Lucas until 2 Nov 2026). The sites that blocked the check, and those empty pages, are asked again 20 minutes after the pass ends, at most twice: on the first live run (2 Nov 2026), at 8 at a time, house.gov turned the check away after about 400 sites, every House member from Takano to Zinke, though each answered normally one at a time |
| Show | `officialAccounts` in `convex/memberAccounts.ts`, read by `bills.getPage`, `bills.getCosponsors` and `members.getPage` | One indexed read of `memberShownAccounts`, the slim copy a trigger writes with each `memberAccounts` row (the full row only for a member it has not been written for yet); returns only accounts confirmed by the member's latest successful site check (`confirmedAt === siteCheck.lastOkAt`), with the `shown` address, plus the website. Nothing for a member out of office or a bill without a sponsor id |

YouTube has four kinds of address (@handle, `/user/`, `/c/`, a bare custom name) in separate
namespaces, and the file can carry a channel id and a name. `confirmOnPage` confirms the account
by whichever the member's site links and sends the reader to that exact form; it prints the name
only when the site linked that name, so a stale channel id never rides on a confirmed name.

Safety: a download with fewer than 480 or more than 560 members, or one that would drop more
than 40 accounts from members who stay in office, is not written (`safetyProblem`), and the run
logs `member accounts sync refused`. A new Congress replacing many members at once passes,
because leaving members are not counted. When a person has looked and the change is real:

```bash
pnpm exec convex run --prod memberAccounts:sync '{"force":true}'
```

What the site check did not confirm, with what each site links instead, and the overrides the
file has caught up with or moved past ("Sending corrections upstream", step 3), for a person to
review into the overrides file:

```bash
pnpm exec convex run --prod memberAccounts:reviewList '{}'
```

**Sending corrections upstream.** The site reads the congress-legislators project's own data
files as merged on its `main` branch (`raw.githubusercontent.com/unitedstates/congress-legislators/main`),
never a copy, so it gets every merge the next morning. It used to read the project's published
copy (`unitedstates.github.io/congress-legislators`, its `gh-pages` branch), which a CircleCI job
rebuilds after each merge; that job stopped on 2026-09-24 and had still not run on 2026-11-23,
13 merges later, our #1069 among them, so the site saw none of them. `main` is the same
maintainers' reviewed data. If they announce that `main` is no longer safe to read directly,
switch `SOURCE_BASE` in `convex/memberAccounts.ts` back. Our corrections are offered back to the project
as public pull requests from the fork `shreyashguptas/congress-legislators`, which exists for
nothing else and which nothing reads:

1. **Bring the fork up to date first.** On the fork's GitHub page, "Sync fork" → "Update
   branch"; or in a clone of it, `git fetch upstream && git push origin upstream/main:main`
   (with `upstream` = `https://github.com/unitedstates/congress-legislators`). Between batches
   the fork may fall behind without harm; it is synced before each new branch so a pull request
   carries only our change.
2. **Branch from that `main` and change only `legislators-social-media.yaml`.** Send only fixes
   the daily check confirms on the member's own site that day, cite each member's official page
   in the pull request, and open it against `unitedstates/congress-legislators:main`. For
   YouTube, set `youtube_id` to the channel the member's site links (read from that channel's
   own page), drop a `youtube` name that belongs to a different channel, and set `youtube` to the
   name the site links (as the first batch did). The daily report (step 3) knows our YouTube
   overrides by that name, so a fix carrying only a channel id reads "stale" there once merged.
3. **When the project merges, delete our copy.** Once the next sync carries a fix, its override
   says the same as the file: remove it from `memberAccountOverrides.ts`. Until then it keeps the
   site right, but it also replaces whatever the project lists for that member and platform
   (`applyOverrides`). If the member's account changes again, a leftover override hides it, so do
   not leave one in place after the project's file is right. **The daily sync says which to
   delete.** Each override records the value it replaced (`replaces`), and every run reports the
   overrides the file now matches (**redundant**: delete them) and those where the file carries a
   third account, neither ours nor the one ours replaced (**stale**: the account changed again,
   and our override is hiding it; check the member's site before deleting or updating it). Both
   are on the `member accounts synced` PostHog log line as counts and bioguide ids
   (`overrides_redundant`, `overrides_redundant_ids`, `overrides_stale`, `overrides_stale_ids`;
   a log attribute holds about 62 ids, so a longer list stops at the last whole id and its
   `_truncated` attribute is true), and in full in `memberAccounts:reviewList` under each member's
   `overrides`, with the file's account and what the member's site links. The report changes nothing a reader sees: every override still
   applies until it is deleted. A YouTube override matches the file by channel id or by name
   (`overrideStatus` in `convex/memberAccountsParse.ts`), as the site check does. Checked
   against the real files on 7 Nov 2026: today's file gives 0 redundant and 0 stale, and the file
   as the first batch would leave it gives 136 of 137 redundant (all but Rep. Schweikert's hidden
   YouTube, which that batch does not touch) and 0 stale.

First batch: 82 House members, prepared 7 Nov 2026 (15 members the file did not have, renamed
and mistyped accounts, and YouTube channel ids), every fix confirmed by that day's site check.
The maintainers merged it as #1069 on 2026-11-12, after two changes they asked for: renamed X
accounts keep their `twitter_id` (the id stays with the account), and leadership office
accounts (Whip, Speaker) stay out of their file, which lists each member's own account. On
2026-11-23 the 130 overrides `main` now carries were deleted here. Seven stay: the office
accounts this site shows for Reps. Clark, Emmer and Johnson (their own .gov sites link them),
and the hidden dead YouTube link for Rep. Schweikert.

At launch (1 Nov 2026), measured against every House member's home page: 1,347 of 1,423
suggested House accounts confirmed, 433 of 439 House members with at least one. **senate.gov
refused automated visits** from the networks tried ("Senate.gov - Unauthorized"), so senators
show only their website until `checkSites` succeeds for them from Convex. If it is refused there
too, they keep showing only their website: an account no official page could be read for is
never shown. The check reads home pages only, so an
account linked only from a deeper page stays hidden.

The first deploy runs both by itself, rather than waiting for the morning: `afterDeploy:run`
(see "After-deploy jobs" under "Deploying Convex") finds the table empty and starts the sync,
which starts the site check when it has written. By hand, the same is:

```bash
pnpm exec convex run --prod memberAccounts:sync '{}'
pnpm exec convex run --prod memberAccounts:checkSites '{}'
```

### Committee base rates

*"Among bills from finished Congresses that were also still in committee this long, what
share ever advanced past committee?"* — a fact about a group of past bills, **never a
prediction about a single bill**, and the bill page says so in those words. "Advanced" means
left committee: out of committee (50) or any stage beyond, timed from the first floor calendar,
Senate report or chamber passage. Until 2026-10-06 only a chamber passage counted, which
understated the share. Only a bill at 40 shows the figure; one out of committee no longer
does, and neither does one whose Congress has ended (it expired; the server counts its
days to today, so the figure described a bill that was no longer waiting).

Computed only from Congresses strictly earlier than the current one, bucketed by days already
spent in committee (`[0,90)`, `[90,180)`, `[180,365)`, `[365+)`), and a bucket is hidden
entirely unless backed by at least 100 past bills.

### The bill journey and its peers

The bill page draws the bill's journey in its own section under the summary (the
status card beside the title shows only the stage, the days, the road and a "What happens
next" line, a rule of the process from `lib/bill-next-step.ts` with the days left in the
Congress), and further down
sits the "Among its peers" dot field. The page makes **one** Convex call, `bills.getPage`, which
returns the bill (exactly what `bills.getById` returns, for the share card) together with
its journey and peers, reading the bill row once. It also returns `related` (up to five
same-topic bills of the Congress, most recently acted on, for "Keep reading") and `sponsorBills`
(the sponsor's three newest other bills of the Congress, for the "What next" experiment), both
short index range reads of `billCards`, the slim copy of each bill (see "Slim copies a bill page
reads" under [Database cost](#database-cost)). They used to be two calls, `getById` and
`getJourney`, each reading the bill, and the second read every topic row of the Congress to
use one; see [Database cost](#database-cost). Only a bill Convex says does not exist is a
404. Any other failure (Convex down, a server error, the network) is rethrown by
`getBillPage` in `app/bills/[id]/get-bill.ts`, so the reader gets the error page with its
"Try again" and the response is a 500, which tells a crawler to come back rather than to
drop a real bill. Until October 2026 every failure was a 404: on 11 Oct a three-hour Convex
outage told every reader and crawler that the bills they opened did not exist. Each part is
null when it cannot be drawn honestly, and the page then draws the plain seven-step track and
no dot field.

- **The journey** is `buildJourney` in `convex/billJourney.ts`, a pure module. It runs
  `calculateBillStage` over every prefix of the bill's actions in date order and records the
  day each stage changed, so there is no second definition of "passed a chamber" to drift from
  the stored stage. An action dated before the bill was introduced counts as on the day it was.
  94 bills in the 117th–119th Congresses have one: 53 a sponsor's introductory remarks, about
  34 committee hearings or mark-ups held "prior to introduction" (as the Senate records for an
  original appropriations or defense bill), and 7 other actions. Taken at their dates they drew
  time "in committee" before the bill existed (S. 2431: 71 days from May 14, introduced
  July 24). It also picks out the moments a reader cares about (the referral, a
  committee's recorded vote, each chamber's passage with its tally or "by unanimous
  consent", presentation, the veto and any vote on overriding it ("Failed of passage in
  House over veto", with its tally), signature, the public law number) from the action
  text. A vetoed bill's override votes come after the veto that ends its road, and are
  kept under its last chapter; a failed one is also what the status card's "What happens
  next" states, in place of the override rule. A bill
  with more than 1,000 stored actions gets no journey rather than one read from part of the
  record. The page draws the journey only when its last stage equals the bill's stored
  stage; a difference means the two disagree and the page does not pick a side.
- **The chapters, the axis and the Congress clock** are computed in the browser by
  `lib/bill-journey.ts` from the server's date in Washington (`today`, passed down from
  `app/bills/[id]/page.tsx`). A bill is finished once signed (the public law number follows
  later) or vetoed; a simple resolution once its own chamber adopts it, a concurrent
  resolution once both have. A resolution's passage reads "Agreed to in the House". A bill still pending when its Congress ends
  (Jan 3 of the year after its second) is shown as expired, except one left on the
  President's desk, which says just that: the record shows no signature or veto.
- **The peer counts** are `congressPolicyAreas.stageCounts`: the nightly
  `recomputeCongressPolicyAreas` counts every bill of the Congress by topic and by stage in
  the same pass, so the parts always sum to the topic's `count`. `getPage` reads the one row
for the bill's topic through the `by_congress_and_policy_area` index, and returns them
  only when they do. `countedAt` is taken before the scan starts; the page rings "this
  bill" only when the bill's `updatedAt` is no later than that, so a bill that moved since
  the count is never ringed in a group it may have left. A bill with no topic yet (Congress
  assigns them some weeks after introduction) has no dot field.

### Query limits, and how truncation is surfaced

| Constant | Value | Effect |
| --- | ---: | --- |
| `MAX_LIST_LIMIT` | 50 | Page size ceiling |
| `MAX_LIST_OFFSET` | 500 | `/bills` stops at page 51; hubs at page 10 (hubs read index ranges through `listSorted`, never the capped scan below) |
| `MAX_LIST_SCAN` | 1,200 | The browse loop gives up after scanning 1,200 index rows |
| `SEARCH_LIMIT` | 1,024 | Full-text search caps at 1,024 matching documents |

The browse loop stops at `MAX_LIST_SCAN`, so a filter whose matches are sparse in the
iterated index can run out before the page is filled. Two things keep that honest:

- **Pick the narrowest index available.** `narrowestIndexFor` chooses between the policy-area,
  progress-stage and sponsor-state indexes before iterating. State was the missing one:
  `/bills?state=WY&congress=119` used to walk the whole Congress newest-first and return 2
  rows for a filter the count query correctly reported as 161.
- **Read a sponsor's bills by surname.** A sponsor filter reads
  `by_congress_and_sponsor_last` for every candidate surname and spelling of each name (the
  same rule as the answer engine, see `convex/catalog/sponsorName.ts`), then matches the full
  name in memory. It used to walk the whole Congress, so a drilldown to Rick Scott showed 6 of
  his 185 bills. The index is case-sensitive, so the stored spelling of each name is looked up
  in `congressSponsors` first ("michael mccaul" in a hand-typed URL still reaches "McCaul"), and
  names are compared without case or accents, so "Nydia Velázquez" also reaches the 118th's
  "NYDIA VELAZQUEZ" rows.
  These reads share the `MAX_LIST_SCAN` budget and run newest first, so only surnames that
  together hold more than 1,200 bills in one Congress can still truncate, and a truncated list
  shows the newest of them.
- **Say so when the scan still gives up.** `list` returns `truncated: true` in that case and
  the page prints "partial list — narrow the filters or search by title to reach the rest".
  A short list is a fine answer; a short list presented as the whole set is not.

Filters with no index of their own (bill type, date ranges) can still
truncate — they now say so rather than implying completeness.

Search matches **titles only** (the only search index is `search_title`), plus a separate
exact bill-number lookup path. A query longer than the index allows is trimmed to fit
(degrading into a looser search) rather than throwing. When a search hits the 1,024 ceiling
the count is returned as a floor so the UI can say "at least N" instead of a confident wrong
total.

Because titles never name their sponsors, a member's name typed into the title search always
comes back empty. When a title search is empty, `/bills` checks the text against the sponsor
list (`lib/sponsor-match.ts`: the full name, first and last name, or a last name only one
member has) and the empty state offers "Show bills sponsored by …", which moves the text from
the title search to the sponsor filter. The match runs in the browser against the same
`listAllSponsors` list as the sponsor picker; the server search is unchanged.

A question typed into the title search fails the same way. When an empty title search reads as
a question (`readsAsQuestion`, `lib/bill-suggest.ts`), the empty state offers "Ask this
question" instead, which asks the assistant with the list's other filters as the scope but not
the title search (`ask(…, { scope })`; a `null` scope means none, where leaving it out would
pick up the page's published scope, title included, and answer about an empty set).

**One member, several spellings.** Congress.gov spells the same member differently from bill
to bill: in capitals on whole Congresses ("ROSA DELAURO", 59 members in the 117th), without
accents ("Nydia Velazquez"), or by another first name ("Jacky" and "Jacklyn" Rosen, "Bernie" and
"Bernard" Sanders, "C." and "Scott" Franklin). Names alone cannot sort those from two people
(Carolyn and Sean Patrick Maloney were both New York Democrats in the House), so since 2026-10-06
every bill stores the sponsor's Congress.gov member id, `sponsorBioguideId`, and the sponsor's
name re-cased from Congress.gov's mixed-case full name (`convex/sponsorIdentity.ts`; it never
guesses a last name's casing the full name does not contain, since "MCCARTHY" is not "Mccarthy").
A first name in capitals that the full name spells another way ("WILLIAM" on bills, "Pascrell,
Bill, Jr." in the full name; "MIKE" Doyle, "JAMES" Cooper) is put in plain title case. Bills from before that are filled in once by
`backfillSponsorIdentity` (below).

`congressSponsors` holds one row per **member** of a Congress (`buildSponsorRows` in
`convex/catalog/sponsorName.ts`), with the member's id and every spelling their bills carry
(`spellings`). A bill without an id joins the member its name and state belong to when exactly
one member with an id has them, or, when two do (the Menendezes, both of New Jersey), the one who
sponsors from the bill's chamber; so the nightly recount part-way through the backfill never
splits a member. The name shown is mixed case, then accented, then the spelling on
the most bills, then the newer one. Two members who would show one name get their chamber: the
118th's Senator Robert Menendez and his son, Representative Rob Menendez, are "Robert Menendez
(Senate)" (75 bills) and "Robert Menendez (House)" (14), where they were one "Robert Menendez"
with 89. Party and state are those on the member's latest bill.

Every reader still goes through `mergeSponsorRows`, which now joins rows by member id (and by
name and state for rows counted before ids): the sponsor picker, the sponsor count on `/bills`,
the home page's leading sponsors and the answer engine's `sponsors` dataset. A sponsor filter is
resolved against the member rows (`resolveSponsorRequest`): any spelling reaches the member, so
"Jacky Rosen" finds all 80 of her 119th-Congress bills where it found the 73 spelled "Jacky", and a
bill that carries an id is matched by it. The picker keeps one entry per shown name, across
every Congress, so a name one Congress never uses (Jacky Rosen's 117th-Congress bills all say
"Jacklyn") is found there through the member's id in the other Congresses.

**Reading only the members a filter names.** `/bills` resolves a sponsor filter through
`convex/sponsorLookup.ts`, not by reading the member rows whole. `congressSponsorNames` holds one
row per name a member row answers to (the `nameKey` of its shown name and of each spelling),
written with the rows in the same transaction by `writeCongressSponsors`. The filter reads the
lookup rows for the names it was given (`by_name_key`), then just the member rows they point at
(`congressSponsors` by `by_congress_and_name`, and by `by_congress_and_bioguide` for a member
found in another Congress), and hands those to `resolveSponsorRequest`, which only ever keeps
rows like that, so the answer is the same. It used to read every member of the Congress
(~550 rows, 144 KB) for both `list` and `listCount`, and every member of every Congress
(~2,200 rows, 489 KB) for a name the Congress never uses: a sponsor page cost 342 KB of reads for
a current member and 978 KB for a former one showing no bills, measured on production on
11 Dec 2026, on ~3,100 sponsor-page requests a day. Until every Congress with member rows has its
names written, the filter reads the old way (`legacySponsorRequest`), so it never answers from a
half-built lookup; the deploy that added the table fills it (`sponsorLookup.writeMissingNames`, see
"After-deploy jobs"). `scripts/truth/sponsor-lookup.test.ts` asks both ways for every name every
member answers to, in every Congress of the production copy, and requires the same rows and
spellings in the same order.

**The backfill.** After the deploy, run once:

```bash
pnpm exec convex run --prod congressApi:backfillSponsorIdentity '{}'
```
**Cosponsors.** The deploy that added them starts this by itself (`afterDeploy:run`, see
"After-deploy jobs" under "Deploying Convex"); by hand, the same is:

```bash
pnpm exec convex run --prod afterDeploy:run '{}'
```

(`afterDeploy:run` refuses while a chain is alive; calling `congressApi:backfillCosponsors`
directly would start a second chain walking the same bills.)

One call per stored bill (about 56,500) to `/bill/{congress}/{type}/{number}/cosponsors`, at
the same pace and with the same budget pause as the sponsor backfill (it stops at 3,000 calls
left in the hour, so the daily sync always has room), which makes it about a day and a half. It
goes newest Congress first, so the bills readers open are reached first, then repeats
whole-table passes until one stores nothing. A pass that stores nothing while calls failed (an
outage, a spent budget) is retried an hour later, up to six times, before the job is called done,
so an outage cannot end it with bills missing. Each run writes the job's heartbeat to
`backgroundJobs`; a chain silent for two hours is taken for dead and restarted by the hourly
`resume-background-jobs` cron or the next deploy, whichever comes first. A bill whose page of cosponsors fails is left unmarked
rather than stored short. Until a bill is reached, its page says nothing about cosponsors, and a
member page's "Newest bills they cosponsored" covers only the bills reached so far.


It makes one Congress.gov detail call per bill that has neither an id nor bit 4 of
`extraSyncedBits` (`EXTRA_SPONSOR_IDENTITY`), about 57,000, at the enrichment backfill's pace. It
calls about once every half second, well inside Congress.gov's 20,000 an hour, and pauses 15
minutes if fewer than 3,000 calls remain this hour (each run reads the budget afresh, so a pause cannot repeat forever),
so it takes several hours and continues itself. A bill whose call fails is retried on a further
pass; a pass that stores nothing ends it, and then it recounts `congressSponsors`. If it is ever
cut off, the same command picks up where it stopped. Until then the counts are as before (each
nightly recount moves members onto their ids as their bills are done), and four cases in
`scripts/truth/handlers.test.ts` (Jacky Rosen's 80, the two Menendezes, the picker's name across
Congresses, no member in capitals) stay red; they pass on a simulated copy with the ids filled in.

---

## The database

28 application tables plus 6 installed by `@convex-dev/auth` (34 in production).

### Bill data

| Table | Purpose |
| --- | --- |
| `bills` | One row per (congress, type, number). Identity, title, primary sponsor, introduced date, derived stage, latest action date, denormalised policy area, sync bitmask |
| `billActions` | Legislative actions, up to 2,000 per bill (see the endpoint table above). Indexed by bill, and by bill + date for bill alerts |
| `billSubjects` | The single official policy area |
| `billSummaries` | CRS summary versions, keyed by update date |
| `billText` | Links to official PDF and text versions |
| `billLegislativeSubjects` | The long per-bill subject list (HR1/119 has ~239). Stored but not surfaced |
| `billTitles` | **Unused, and empty** — never written; the only reference is a delete loop in `mutations.ts`. Removing it is left to the owner |
| `syncSnapshots` | Audit trail of every sync run; the newest `completed` row is the site's "Updated *n* ago" (see "Sync runs") |
| `billCosponsors` | One row per (bill, cosponsor): member id, re-cased name, party, state, district, `sponsorshipDate`, `isOriginal`, `withdrawnDate`, and `sortKey` (page order: current before withdrawn, original first, then by date and name). Indexes `by_billId_and_sortKey` (a bill page reads exactly the ten it shows; "Show all" reads the rest in the same order) and `by_bioguideId_and_congress_and_sponsorshipDate` (a member's newest cosponsorships). `bills.cosponsorsFingerprint` is a short hash, not a copy of the list: every read of a bill row pays for it |
| `memberAccounts` | One row per member (index `by_bioguideId`): name, chamber, state, `inOffice`, official website, and up to four suggested accounts, each with `confirmedAt` once the member's own site links it; plus the last site check, and `overrideFindings` (overrides the file has caught up with or moved past, for `reviewList`). See "Members' official accounts" |
| `billCards` | A slim copy of each bill for a bill page's two short lists: `billId`, type, label, number, title, stage, latest action and introduced dates, topic, sponsor id, and `billCreationTime` (the bill's own `_creationTime`, the tie-break that keeps a list in the same order as one read from `bills`). Indexes `by_billId`, `by_congress_policy_area_and_latest_action`, `by_sponsor_congress_and_introduced`. Written by a trigger on `bills` (`convex/functions.ts`, `convex/billCards.ts`). See "Slim copies a bill page reads" |
| `memberShownAccounts` | What a page shows of each `memberAccounts` row (`shown`: the confirmed accounts and website, or null out of office), index `by_bioguideId`. Written by a trigger on `memberAccounts` (`convex/memberShownAccounts.ts`). See "Slim copies a bill page reads" |

Two design decisions worth knowing:

- **`bills.policyAreaName` is a denormalised copy** of `billSubjects.policyAreaName`. The
  cross-table intersection it replaced *silently returned 0 of 2,070 real "Health" matches*
  for a Congress, because it matched the oldest 2,000 subject rows against the newest 1,200
  bills. `upsertBillSubject` writes both, or they drift.
- **`bills.stageDate` is the day a bill reached its current stage** — became law, was
  vetoed, passed its first chamber, was sent to committee — or, for a bill still at
  "Introduced", its introduction date. A later stage with no dated action stays undated
  rather than borrowing the introduction date. It is
  derived by the same `calculateBillStage` call as `progressStage` and written with it (by the
  sync's `upsertBill` and by `rederiveBillFieldsFromActions`), so the two never disagree. It is
  not `latestActionDate`: committees act on bills after they are signed, and 5 of 758 laws in
  the production copy had a later latest action (H.R. 1043, 119th: signed 29 Dec 2025, report
  filed 11 Feb 2026). It orders the stage hubs.
- **Cosponsors are stored for pages, not for the answer engine.** `billCosponsors` holds each
  bill's cosponsors as Congress.gov lists them (withdrawn ones with `withdrawnDate`), replaced
  as a set by `replaceBillCosponsors` only when the set changes, with `bills.cosponsorCount`
  (current ones) and bit 8 of `extraSyncedBits` (`EXTRA_COSPONSORS`, "fetched"). The sync
  fetches them after a bill's other endpoints, skipping the call when the detail says there are
  none; bills stored before that are filled by `backfillCosponsors` (below). No dataset exposes
  them to the answer engine, which is told it cannot look them up and to point readers to the
  bill page.

Not held at all: vote tallies and roll calls, committee hearing schedules, member
biographies or contact details (beyond `memberAccounts`: the official website and the social
accounts it links), floor speeches, and the full text of bills (only a link).

### Precomputed analytics

`congressStats`, `congressPolicyAreas`, `congressSponsors` (and its name lookup,
`congressSponsorNames`), `congressChamberBreakdowns`, `committeeBaseRates`. See [interactive-dashboard.md](interactive-dashboard.md) for the full
strategy, the rules for adding one, and the two incidents that produced them.

### Accounts and AI

| Table | Purpose |
| --- | --- |
| `users` | Name, email, image (the Google picture, rewritten by the auth library at every Google sign-in), verification time, the profile photo (`avatarStorageId`, a Convex storage id, and `avatarHidden`, "show initials even if Google gives a picture"; see "Profile photos"), plan, and the Stripe mirror: `stripeCustomerId`, `stripeSubscriptionId`, `stripeSubscriptionStatus`, `stripePriceId`, `stripeCurrentPeriodEnd`, `cancelAtPeriodEnd`. `plan` is written **only** by the Stripe webhook (`billing.applySubscription`) and gates the Pro question allowance and bill alerts |
| `savedBills` | One row per (user, bill) bookmark. Free, silent |
| `billAlerts` | One row per (user, bill) a Pro reader follows by email, with the watermark the digest advances: `lastSeenActionDate`, `lastSeenActionFingerprints` (actions on that date), `lastSeenStage`, `lastEmailedAt` |
| `stripeEvents` | Webhook idempotency: one row per Stripe event id, `received` → `processed` / `failed` |
| `chats` / `chatMessages` | Saved answer conversations, frozen with their citations, entities and work log |
| `billChats` / `billChatMessages` | The old per-bill chat. **Orphaned:** nothing reads or writes them since its route and `convex/llm.ts` were deleted on 1 Oct 2026, but they still hold readers' old conversations. Whether to delete that data is the owner's decision |
| `billChatAnalyticsSessions` / `billChatAnalyticsTurns` | Signed-in per-bill chat analytics. Orphaned the same way since `convex/chatAnalytics.ts` was deleted |
| `indexNowQueue` | Bills whose pages changed and search engines have not been told |
| `teacherSignups` | One row per send of the `/teachers` form, never changed afterwards, so nobody who types a teacher's address can erase that teacher's answers (index `by_email` on email and `sentAt`, to group a teacher's sends; `by_sentAt` for the owner's check): email, school, the four multiple-choice answers, how they came, which school site the visit started from, `sentAt`. The only place the email and school are kept. See [Teacher sign-up test](#teacher-sign-up-test) |
| `feedbackPictures` | One row per picture attached to feedback: `storageId`, `contentType`, `size`. Nothing about who sent it or why; the message lives in PostHog. Exists so the daily purge can find pictures older than 180 days, and (index `by_storageId`) so `avatars.sweepOrphans` does not take them for orphaned photos |
| `backgroundJobs` | One row per long one-off job that `afterDeploy:run` starts (`name`, `state` running or done, `startedAt`, `heartbeatAt`, `finishedAt`; index `by_name`). Today `cosponsors-backfill`, `bill-cards-fill` (bill pages read `billCards` only once it is `done`) and `member-shown-accounts-fill`. A running job whose heartbeat is two hours old is restarted by the next deploy. See "After-deploy jobs" |
| `answerPrompts` | Copies of the `answer-system` prompt from PostHog prompt management: `name`, `version`, `template`, `isProduction`, `fetchedAt` (index `by_name_version`). Written only by `answerPrompts.store`, read once per answer. At most one row is production, and ten other versions are kept. Empty = the in-code default |
| `usageEvents` | **Unused, and empty** — zero references outside `schema.ts`. Removing it is left to the owner |

> **`chats.userId` is required, not optional, and that is the point.** An anonymous
> conversation cannot be represented in the schema at all, so it cannot be persisted by
> accident. Do not relax this to make some future feature easier.
>
> Be precise about what that does and does not mean: an anonymous transcript lives only in
> the browser's session storage and is **never written to the database** — but it is still
> POSTed as conversation context with every question, so it does reach Convex and the model
> provider in flight. "Never stored", not "never sent".

### Aggregate components

`convex/convex.config.ts` installs two `@convex-dev/aggregate` indexes — `billsByChamber`
(keyed by bill type) and `billsByStage` (keyed by progress stage), both namespaced per
Congress — plus `@convex-dev/rate-limiter`. They exist so exact chamber and stage counts are
O(log n) instead of a table scan.

They are kept in sync by **triggers**: `convex/mutations.ts` imports `internalMutation` from
`./functions` (the trigger-wrapped constructor), not from `./_generated/server`. Using the
wrong import is how an aggregate silently drifts from the table.

### Database cost

Convex bills the team (Starter Plus, pay as you go, with a **$15 spending cap that disables
the deployment** when reached) mostly for two things: database I/O, $0.22 a GB past the first
1 GB, and function calls, $2.20 a million past the first million. Storage is cents. The
usage is in the Convex dashboard under Settings → Usage, broken down by function.

In the billing period ending 15 Oct 2026, reads ran at ~1.75 GB and ~96,000 calls a day, on
course for ~$15.70 a month. Where it went, and what was done about it:

| Source | Reads a day | Why | Now |
| --- | --- | --- | --- |
| Bill pages | ~0.6 GB, ~77,000 calls | ~36,000 bill pages a day are rendered and PostHog records ~200 bill page views by readers: the rest are crawlers. Each render made two calls, and the second read all ~31 topic rows of the Congress (~13 KB) to use one | One call, `bills.getPage`; one topic row by index |
| Accuracy check copy | ~0.5 GB | `accuracy.yml` exported all of production every night | Weekly |
| Sitemaps | ~0.2 GB on busy days | Every pull request's CI build prerendered all four sitemaps from production, ~18 MB a build (35 builds on 5 Oct) | CI builds get no Convex URL; only the deploy build prerenders them |
| Rollup recounts | ~0.2 GB | Each of the eight bill types' sync chains recounted the whole current Congress as it finished, and the 04:00 cron recounted the finished Congresses too | Once, by the last type to finish, only if it synced a bill; finished Congresses weekly |

What was left alone, and why:

- **Caching bill pages at the edge.** With ~56,500 bills and ~36,000 renders a day, a
  crawler comes back to the same bill about every day and a half, so a cache that lives
  hours would rarely be hit, and OpenNext's cache is Workers KV, billed by the GB stored.
  Making each render cheap was the larger and surer saving.
- **The answer engine.** `catalog/fetch.fetchDataset` is ~1% of reads. Answers are not
  what costs money.
- **Lists, hubs and the home page** (`list`, `listSorted`, `listCount`,
  `getCongressDashboard`): ~0.2 GB a day between them, each read sized to the page it
  serves.

**December 2026.** On 11 Dec the $15 cap was reached and Convex switched production off: from
22:39 to 23:19 UTC every page that reads Convex failed ("You have exceeded the free plan limits,
so your deployments have been disabled"). In the period from 16 Nov, reads ran at ~2.2 GB a day,
flat (not a regression), 99.5% reads, on ~1.9 million calls; readers' page views were flat at
~3,000–4,500 a week, so the growth since October was crawlers. By function, over 16 Nov–11 Dec:

| Function | Reads | What drives it | Now |
| --- | --- | --- | --- |
| `bills.list` + `bills.listCount` | 27 GB (47%) | `/bills?sponsor=…` pages, ~3,100 requests a day from crawlers following member and bill-page links. Each resolved the filter by reading every member row of the Congress, twice, and every Congress for a former member: 342–978 KB a page | The members the filter names, by index ("Reading only the members a filter names") |
| `bills.getPage` | 17.4 GB (30%) | ~32,000 bill-page renders a day for ~58,000 distinct bills, ~18 KB each. Convex's own cache already answers a repeat of the same bill at no read cost (tested: 15 of 16 repeats were cached), so the reads are crawlers each fetching different bills | Slim copies of the rows its short lists and accounts read: ~42% fewer bytes per call ("Slim copies a bill page reads") |
| `bills.listSorted`, hubs' counts | 3.3 GB | Hub pages | Unchanged |
| `_system_job/snapshot_export` | 1.8 GB | The weekly accuracy-check copy of production (`accuracy.yml`) | Unchanged |
| `bills.listForSitemap` | 1.7 GB | Reads whole bill documents to emit three fields; includes a full rebuild after the outage | Unchanged |
| Everything scheduled | ~2 GB | Nightly sync and rollup recounts | Unchanged |

A headless scraper (Chrome 148–150 with `Accept-Language: zh-CN,zh;q=0.9`, a new address per page
from US, UK and Canadian hosts) made ~10,000 requests a day, most of them in-site navigations,
which skip the edge cache. The Cloudflare custom rule "Check the zh-CN headless scraper"
(Security → Security rules) gives requests whose first language is `zh-CN` a managed challenge,
exempting verified bots and `/_next/` files; PostHog counted 78 page views by readers with that
language in the 30 days before, against ~26,000 by the scraper, and a person passes the check.

**Slim copies a bill page reads.** Measured over every bill in the production copy (Dec 2026,
57,734 bills, JSON size of each row read, which tracks what Convex bills), a bill page read
22.3 KB in ~32 rows. 73% of it was two things it shows a sliver of:

| Read | Before | After |
| --- | ---: | ---: |
| Members' accounts: sponsor and shown cosponsors, ~4.5 rows | 7.9 KB (`memberAccounts`, ~1.8 KB a row: fingerprint, site check, every suggested account) | 2.5 KB (`memberShownAccounts`) |
| "Keep reading": six same-topic bills | 5.0 KB (`bills`, ~0.85 KB a row) | 2.5 KB (`billCards`, ~0.4 KB) |
| "What next": four of the sponsor's bills | 3.4 KB (`bills`) | 1.7 KB (`billCards`) |
| Everything else (the bill, actions, cosponsors, summaries, base rates, text, topic row, subject) | 6.0 KB | 6.0 KB, plus the fill's job row (0.2 KB) |
| **Per call** | **22.3 KB** | **12.9 KB** |

Each copy is written by a trigger (`convex/functions.ts`) in the same transaction as the row it
copies, through the wrapped `internalMutation` every writer of `bills` and `memberAccounts` uses
(including `policyAreaBackfill.ts`, moved onto it here). A bill write that touches no field a card
holds (most sync writes: `lastSyncAttempt`, `syncedEndpoints`) does not read or write the card,
and the card ranges change less often than the bill rows did, so Convex's cache keeps more of
them. Until `billCards.fill` has run the page reads `bills` as before; a member with no
`memberShownAccounts` row is read from `memberAccounts`. Either way the page is the same, and
`scripts/truth/bill-page.test.ts` proves it: it renders every bill page, every member page and
every "Show all" list both ways and requires identical output. Rows already written do not follow
a later change to `billCardOf` or `shownAccountsOf`; after one, run `billCards:fill` and
`memberShownAccounts:fill` again by hand (each rewrites only the rows that differ). The cards fill
writes its job row, which every bill page reads, only when it finishes and as a heartbeat every
ten minutes, so it does not keep emptying Convex's cache of bill pages while it runs.

Not done, for a later pass: the committee base-rate buckets (0.8 KB, every bucket of the chamber
read to use one, for bills in committee) and the summaries (0.8 KB, every version read to pick
the latest).

Before adding anything that runs on a schedule or on every page render, multiply its reads
by how often it runs. The four leaks above each looked small per call, and so did the sponsor
filter's member read.

---

## Convex functions

135 hand-written functions in this tree (1 Oct 2026) — 21 public queries, 9 public mutations,
3 public actions, 4 HTTP actions, 98 internal (24 queries, 41 mutations, 33 actions) — plus four
more generated by `convexAuth()` in `auth.ts`: `signIn` and `signOut` (public actions),
`isAuthenticated` (public query) and `store` (internal mutation). Counted as every
`export const … = query|mutation|action|internal…|httpAction(` in `convex/*.ts` and
`convex/catalog/*.ts`. Production still holds the fifteen deleted on 1 Oct 2026 (the old chat's
`llm.ts` and `chatAnalytics.ts`, four unused public `bills` queries, `bills.getBillActions`,
`congressApi.dailySync` and `initialHistoricalPull`) until the next Convex deploy.

| File | Role |
| --- | --- |
| `bills.ts` | The public read surface (15 functions: 12 public queries plus 3 internal diagnostics and checks) |
| `billCards.ts`, `memberShownAccounts.ts` | The slim copies a bill page reads, the helpers the triggers in `functions.ts` write them with, and each one's one-time `fill` (internal mutations, started by `afterDeploy:run`) |
| `mutations.ts` | Every sync write and rollup writer (30: 19 internal mutations, all trigger-wrapped, plus 6 internal queries and 5 internal actions) |
| `congressApi.ts` | Sync, reconcile, repair, backfill (19) — **every one an `internalAction`** |
| `answer.ts`, `catalog/` | The grounded answer engine: `stream` (the HTTP action) and `ask` (internal, the CLI path); `catalog/fetch.ts` holds the one internal query, `fetchDataset` |
| `aiTrace.ts` | Collects each answer's PostHog AI trace events during the turn and posts them in one batch (a helper module, no registered functions) |
| `posthogLogs.ts` | `emit`, the internal action that sends one PostHog Logs line, scheduled by `scheduleLog` and never awaited |
| `hubOrder.ts` | Merges a chamber's four bill types in date order for `bills.listSorted` |
| `chats.ts`, `savedBills.ts`, `users.ts`, `auth.ts` | Accounts |
| `emailCodes.ts`, `codeEmail.ts` | The two emailed-code providers (`EmailVerificationCode`, `PasswordResetCode`) and the email they send |
| `avatars.ts` | Profile photos: `generateUploadUrl`, `removeAvatar`, `restoreGooglePicture` (public mutations), `setAvatar` (public action: checks the file's bytes), and the internal `uploadSize`, `attach`, `discardUpload` and daily `sweepOrphans` |
| `billing.ts` | Pro: `startCheckout` and `openBillingPortal` (public actions), `status` (public query), the Stripe webhook HTTP action and the internal mutations it calls |
| `alerts.ts`, `email.ts` | Bill alerts: follow/unfollow, the account list, token unsubscribe, the daily digest run; `email.deliver` hands each digest and plan-change email to PostHog |
| `posthogEmail.ts`, `billingEmail.ts`, `emailStyle.ts` | The POST to a PostHog Workflows webhook, the plan-change emails, and the letterhead every email shares |
| `indexNow.ts` | Search-engine notification (10, all internal) |
| `teacherSignups.ts` | The teacher sign-up test: `submit` (public mutation: checks the email and school, 50 new emails a day site-wide via `teacherSignupsPerDay`; a resend of a known email adds a row too and is limited to 10 a day per email by `teacherSignupResendsPerDay`; returns null either way, so its reply never says whether an address is on the list. Someone who first uses up the day's 50 could still tell from which limit stops them; accepted for a four-week test, since it costs them 50 junk rows and shows as `RATE_LIMITED` failures) and `listSince` (internal query: what was sent since a time, newest first, at most 500 with a `complete` flag, each row with `earlierSends` for that email). `teacherSignupFields.ts` holds the shared validators |
| `feedback.ts` | Feedback pictures: `uploadPicture` and `pictureOptions` (the two HTTP actions behind `/feedback/picture`), `pictureStoreFull` (internal query: the 500-picture bound), `recordPicture` and `purgeOldPictures` (internal mutations) |
| `rateLimits.ts` | The limiter config, `getChatUsage` (the public query behind the account page's quota meter) and `limitChatQuestion`, the one helper that picks the anonymous, free or Pro bucket |
| `sync.ts`, `aggregateBackfill.ts`, `policyAreaBackfill.ts` | Operational backfills and diagnostics, all internal |
| `crons.ts`, `http.ts`, `convex.config.ts`, `functions.ts` | Schedule, HTTP router, installed components, trigger-wrapped constructors |
| `billStage.ts`, `billJourney.ts`, `chamber.ts`, `baseRates.ts`, `searchQuery.ts`, `syncStatus.ts`, `plan.ts`, `alertDigest.ts`, `feedbackPicture.ts`, `indexNowStatus.ts` | Pure modules, no Convex imports, unit-tested (as are the email renderers `codeEmail.ts` and `billingEmail.ts`) |

### The visibility rule

Almost anything expensive, destructive, or diagnostic is an **internal** function. `pnpm exec convex
run` invokes internal functions as admin, so CLI use is unaffected. Reasons recorded in the
code:

- `answer.ask` — *"this path has no rate limiter … a public export would be an unmetered door
  to our Anthropic key and OpenRouter for anyone holding the deployment URL."*
- `congressApi.triggerRecomputeStats` — *"the cascade paginates every bill in every congress
  and would let any visitor amplify Convex function-quota cost on demand."*
- `congressApi.deleteCongress` — *"destructive and irreversible (the next incremental sync
  only re-pulls the last 26 hours of activity, so historical congresses do NOT
  auto-recover)."*
- `policyAreaBackfill.status` — *"reads several thousand documents per call, which as a public
  query would be unauthenticated read burn."*

`aggregateBackfill.countsByType` and `aggregateBackfill.status` were public until August
2026 — `status` does three `.take(1000)` scans per call, exactly the unauthenticated read
burn cited above. Both are `internalQuery` now; the CLI commands in the runbook are
unaffected because `pnpm exec convex run` calls internal functions as admin.

Five automated guards run on every `pnpm test`, two of them enforcing related rules — see
[Build, test and deploy](#build-test-and-deploy).

---

## The answer engine

Replaces the per-bill chat panel, which was removed on 26 August 2026.

### Request flow

```
components/answers/answer-provider.tsx      one provider, mounted in app/layout.tsx
  └─ fetch POST /api/answer            body carries `context` — route enum, congress, billId;
       │                                 headers carry the PostHog session + distinct id
       └─ app/api/answer/route.ts           attaches the httpOnly auth cookie and the
            │                                anonymous session cookie, forwards the two PostHog
            │                                ids in the body, and injects an SSE
            │                                keep-alive comment while the loop runs silent
            │                                so an idle timeout cannot reap a long answer
            └─ POST {CONVEX_SITE_URL}/answer/stream     (convex/http.ts → answer.stream)
                 ├─ rate-limit check  ← the token is consumed BEFORE the model is called
                 ├─ primed, costing no round: describe_dataset for bills + topics, and
                 │    (off bill pages) the topics list for the Congress on screen
                 ├─ tool loop, max 4 rounds (the 5th call goes out WITHOUT tools);
                 │    each round on Claude Sonnet 5.5 (Claude API, our key, US inference);
                 │    once a model fails, the rest of the turn moves down the chain:
                 │    Claude Haiku 5.5, then gpt-oss-120b on OpenRouter (`answerRound`);
                 │    straight to gpt-oss when the Claude API itself is down
                 │    ├─ describe_dataset
                 │    ├─ fetch_dataset   → convex/catalog/fetch.ts
                 │    ├─ search_web      → Claude Sonnet 5.5 + Anthropic's web search and web fetch tools;
                 │    │                      on failure, OpenRouter web plugin, engine "exa", on gpt-oss-120b
                 │    ├─ ask_reader      → ends the turn with a question, not an answer
                 │    └─ no answer, no call → one nudge, then the no-tools round early;
                 │                           still empty → `error` frame (empty_model_output).
                 │                           A reply that is only narration, or that writes a
                 │                           lookup out as text (`fetch_dataset(…)`, `query:` +
                 │                           `reason:` lines, `{"name":…}` JSON), counts as none
                 ├─ deliberation stripped → convex/catalog/answerSanitize.ts: look-alike hyphens,
                 │                          spaces and 【cite:…】 brackets (gpt-oss's habit) made
                 │                          plain, <thinking>…</thinking> blocks and
                 │                          <response>/<answer> wrappers (Nova Lite's), leading
                 │                          narration, leaked field names, thinking mid-answer
                 │                          (a draft + "Actually… Let me state it." + the answer
                 │                          again keeps only the last; stray "Let me…" sentences
                 │                          and "Let me know if…" closers go one by one), and a
                 │                          first line that only repeats the end of the question
                 ├─ citation resolution → convex/catalog/cite.ts
                 ├─ SSE frames back: work · delta · done · rate_limited · error
                 │    (the proxy adds `: keep-alive` comments between them)
                 └─ one log line to PostHog Logs, scheduled, never awaited
                      (convex/posthogLogs.ts — "answer served" or "answer failed")
```

The log line is how a failed or degraded answer is found and watched: it carries the
reader's PostHog session id, so PostHog opens their session replay at that second, and the
answer's `trace_id`, which opens its AI trace (see **Record** below). It never carries the
question; the trace does. Every attribute on it is listed under "PostHog Logs" in
`documentation/analytics.md`. We send it from our own code because Convex's built-in log
streaming needs its Professional plan, and we are on pay-as-you-go.

The panel is mounted in the root layout as a **sibling** of the page content, never inside
it, so a conversation survives client-side navigation. Prose is emitted only *after* citations
are resolved, in 60-character chunks — never token by token, because a fabricated citation
must not be visible even briefly.

So the answer reaches the browser all at once, and the panel paces it back out: the thread
reveals it word by word (`lib/answer-reveal.ts`, `components/answers/use-answer-reveal.ts`),
at 40 words a second or faster so no answer takes more than five seconds. This is presentation
only — every word shown is a prefix of the final, already-checked text, and the reveal never
stops inside an entity directive, a link or a list marker, where a half-written form would
render as something else. The source list appears once the last word is on screen. A resumed
conversation, or a reader with `prefers-reduced-motion`, gets the whole answer at once.

### The panel

Three shapes, chosen by media query in `app/globals.css` and described by `lib/ask-panel.ts`:

| Viewport | Shape | Behaviour |
| --- | --- | --- |
| `< 1024px` | bottom sheet | Starts below the live header, so the navigation stays usable, square and flush with the header's bottom rule. Drag the grab bar or title row down, or flick, to close it. Body scroll is locked while open — in CSS, so there is no listener to leak and rotation self-corrects. The on-screen keyboard lifts it (`bottom: var(--ask-kb)`); `--ask-kb` counts only while a text field has focus and the page is not pinch-zoomed, because a zoomed page also has a smaller visual viewport. |
| `1024–1343px` | floating rail | Sits beside the page without pushing it. Squeezing here would starve the layout; see below. Its title row drags it off to the right. |
| `>= 1344px` | docked rail | Pushes `.ask-shell` (the wrapper around header, main and footer) with `padding-right`, and is drag-resizable between 320 and 640px (mouse, finger or keyboard; on a touch screen the edge carries a grip and a wider target). A window that shrinks and grows again returns to the reader's saved width, not the narrowest one it passed through. Its title bar is `--header-h` tall from `lg` up, so its bottom rule continues the site header's across the window. |

**1344 is derived, not chosen.** `container-editorial` at a 1024px viewport gives its `lg:`
layouts 960px of inner width, so the pushed shell must never fall below 1024px — and the
narrowest useful panel is 320px. Tailwind's media queries see the **viewport**, not a content
box shrinking underneath them, so a starved `lg:` grid cannot notice and adapt. That invariant
is the reason `lib/ask-panel.test.ts` sweeps every docked viewport against every requested
width rather than spot-checking a few.

**The header is the one place that does measure itself.** It is a CSS container
(`site-header`), and its sm / md / lg / xl are `header-sm:` / `header-md:` / `header-lg:` / `header-xl:`
(`@custom-variant` in `app/globals.css`), container queries at the same widths as the screens. A floor of 1024px
protects `lg:` but not `xl:`: on a 1440px window with the panel docked the header was 1024px
wide while `xl:` still drew the 288px search field, and "Sign up" ended up under the panel.
Measured on the header, a docked 1440px window gets the same header as a 1024px one. With the
panel closed the header is the window's width, so nothing changes.
They are in em, so a larger browser font reaches the compact layouts sooner, and the header row
uses no window breakpoint for a width (`lib/ask-css-contract.test.ts` checks): at a 20px font a
640px window's `sm:` showed "Sign in" and the 21px wordmark in what is a 512px header at the
default size, and ran the logo under Ask. Below `header-sm` the phone row steps down through
`header-wordmark-lg`, `header-wordmark`, `header-ask-glyph`, `header-mark` and `header-search`
(brand.md, "Header").

**The mode is never computed during render.** The panel lives in the root layout, so reading
the viewport while rendering would be a hydration mismatch on every page of the site. CSS owns
the decision. Where JavaScript needs the width it calls `viewportWidth()`, which returns
`documentElement.clientWidth` — *not* `window.innerWidth`, which includes the classic
scrollbar while a `width` media feature does not. The ~15px difference is enough, at a window
sized near the dock threshold, to have JavaScript believing the panel is docked while CSS is
still drawing it over the page.

`app/globals.css` cannot import those constants, so `lib/ask-css-contract.test.ts` reads the
stylesheet as text and asserts the breakpoints, the two `--header-h` values (57/65px — one
header row, `h-14` / `sm:h-16`, plus its border) and the panel's z-index match `lib/ask-panel.ts` and
`components/navigation.tsx`, that the panel's title bar is sized from `--header-h`, and that the
header uses its own breakpoints rather than the window's. That drift is guaranteed otherwise, not merely possible.

**The panel is never unmounted** — only translated off-screen and marked `inert`. The phase
machine is `lib/ask-panel-state.ts`: `closed`, `open`, `minimized`. Keeping it mounted is what
makes the next part cheap. Below the rail breakpoint (1024px) the open panel is a sheet over
everything under the header, so while it is open `<main>` and the footer are `inert`: Tab stays
in the panel and the header, never on a page link hidden behind it (WCAG 2.4.11). The rail and
the dock leave the page in view and leave it live.

**Stepping aside.** A bill card inside an answer was always a working link, but on a phone the
sheet covered the page it opened, so the tap read as doing nothing. `answer-panel.tsx` captures
the click at the panel boundary and minimises *on the tap*, before the route commits — which
also catches tapping the bill the reader is already on, where no route change ever fires. The
router does nothing for a link to the current page, so the panel scrolls the page itself
(`inPageTarget` in `lib/ask-panel-state.ts`): to the section after the link's `#`, or to the top.
It also puts that `#` in the address bar and sends a `hashchange`, so the journey's steps unfold
for `#bill-journey` as they do when the status card's "How it got here" link is followed.
On a bill's page its own timeline and summary citations point at `#bill-journey` ("How it got
here"; a bill with no journey drawn scrolls to the top, where "Where it stands" is) and
`#bill-summary` (`sourceHref` in `lib/answer-format.ts`); citations of other bills keep the plain
bill link. A `usePathname` effect backstops navigations that never pass through the panel. Because nothing
unmounts, the thread's scroll position and the composer's draft survive. Focus moves to
`<main>`, so a keyboard or screen-reader user lands on the page they just opened.

`components/answers/ask-launcher.tsx` is the way back, and the way in: present on every page in
every phase but `open`, and **not** gated on a conversation already existing — topic hubs and
`/learn` previously had no ask affordance at all. A corner pill from 1024px wide and 500px
tall, where the page reserves its height (`--ask-reserve`, which pads the footer and sets
`scroll-padding-bottom`); a full-width bottom bar on a phone when a conversation has been set
aside. Below 1024px, and in any window under 500px tall, the way in is
`components/answers/header-ask.tsx` instead, "Ask" in the header beside the search, and the
pill is not drawn: pinned over the page, it sat on the numbers and titles a phone reader was
reading. Which of the two shows is media queries in `app/globals.css` ("Where Ask lives"),
never JavaScript, so the server render is the same at every width. Under 500px tall the header
is not sticky and the sheet takes the full height, over it. Closing the panel returns focus to
whichever of the two is drawn. In the closed phase the corner pill tucks below the screen's edge
while the reader scrolls down and returns on a scroll up, near the top or the end of the page, or
on keyboard focus (`lib/ask-launcher-tuck.ts`, unit-tested; `data-tucked` read by CSS); it
never tucks on scroll under `prefers-reduced-motion`, nor in the minimized phase, where it is the
way back. A bill page keeps Ask in the header at every width and renders no closed pill
(`askInHeaderOnly` in `lib/ask-panel-state.ts`, read by `navigation.tsx` and `answer-panel.tsx`
from the path, so the server render already has it): its status card fills the pill's corner on
a laptop before any scroll, and a pill that stepped aside there left the first screen with no way
to ask. From 1024px to 1279px that header shows the search as its icon (`HeaderSearch compact`),
because the field, Feedback, Ask and the account buttons do not fit beside the four sections.
The minimized pill still shows there: it is the way back to a conversation set aside.

**Press / to ask.** `components/answers/ask-shortcut.tsx`, mounted once in the root layout
after the panel, listens for one key on the window: `/`, the key GitHub, YouTube and Gmail use
for search. It moves focus to the open panel's composer, else the home page's ask box if it is
on screen (scrolling it to the middle of the screen when it is below the fold), else it opens
(or restores) the panel, empty, and focuses its composer once the open phase commits — even at
phone width, where the panel otherwise focuses itself (it retries for a few frames, because
under reduced motion the panel's visibility still runs a 1ms transition and the first frame's
focus() would land on a hidden field). The `/` is never typed, and claiming it stops Firefox's
quick find. It is left alone with any modifier but Shift — Cmd, Ctrl, Alt and AltGr, which
Windows reports as Ctrl+Alt — on a held key's repeats, and whenever focus is on a form control
or a widget with keys of its own: any `<input>` (a ticked filter checkbox included), textarea,
select, editable region, combobox (the shadcn Select), listbox, menu, tree, grid, slider (the
panel's resize handle), spin button, or anything in a dialog; also while a modal is open. A
focused link, button or `<summary>` does not use the key, so `/` works from there, as on GitHub.
The rules and their tests are in `lib/ask-shortcut.ts`. No other key is ever taken. It replaced
"type anywhere to ask" (2026-10-23 to 2026-11-04), which sent every printable key there — a
letter pressed on a focused link included — and could not be turned off (WCAG 2.1.4). A
single-key shortcut still needs an off switch under 2.1.4, and there are two, sharing one
setting (`bic_ask_shortcut` in localStorage, absent means on, read through `useAskShortcut`
and kept in step across tabs by the `storage` event): the line under the panel's composer, and
an On/Off control in the footer beside the theme control (`AskShortcutSwitch`), for a reader
who never opens Ask. The footer's is drawn on every screen: a touch screen fails the `fine:`
pointer query yet can have a keyboard (a tablet, a phone with a Bluetooth keyboard), and the key
works there, so its off switch must too. The composer's line is drawn with a mouse or trackpad,
and on a touch screen from the first `/` pressed there. While it
is on, the launcher pill and the home page's box (when not focused) show a `/` keycap
(`components/brand/kbd.tsx`), and the launcher, Ask in the header and the ask fields carry
`aria-keyshortcuts="/"`. The analytics event keeps its first name, `ask_typed_anywhere`, now
with `key: "slash"`, and the panel's open trigger stays `typing` (analytics.md).
The composer is never `disabled` while
an answer is written (a disabled field drops focus), and nor is its send button (a form with a
disabled submit button ignores Enter): Enter then queues the follow-up, which is sent the moment
the answer is done. The home page's `HeroAsk` focuses itself on arrival on a mouse-or-trackpad
device only, and only if the reader has not already put focus somewhere; until the reader
chooses the box (clicks or types in it), Space, Page Up/Down and the arrow keys hand focus back
to `<main>` so they still scroll the page. Its first key
scrolls it to the middle of the screen, since it sits below the fold on most laptops.

### Page context

Each route publishes what it has open via `components/answers/ask-page-context.tsx`, a
null-rendering component. `lib/page-context.ts` turns that plus the path into the payload;
`convex/catalog/context.ts` validates it again on arrival and composes the prompt block.

The wire carries **identifiers and enums only** — a route name from a closed set of six, an
integer Congress bounded 1–200, and a bill id matched against a pattern. It never carries
prose, and the one client string that does reach the model (the scope label, which is partly
reader-typed via the title filter) is newline-stripped and clamped to 120 characters first.
`/answer/stream` is an httpAction on `*.convex.site` and is publicly addressable, so
`app/api/answer/route.ts` is defence in depth and `convex/catalog/context.ts` is the boundary.

Context says **where to look**, never what is true. Prose injected into a prompt carries no
`_cite` handle, so `cite.ts` deletes any citation hung on it and the reader is left with an
unsupported sentence. The bill on screen is therefore **seeded as a tool result**, carrying its
handle, exactly as a pre-applied scope is — specific answers that still cite a real record.

> `surfaceFor` used to treat any single segment under `/bills/` as a bill id, so the seven hub
> routes reported `surface: "bill"` on every answer event and the prompt asserted *"the reader
> is looking at bill enacted"*. It now lives in `lib/page-context.ts` with tests.

### Grounding

The model never writes a query. It names one of **six datasets** — `bills`, `bill_actions`,
`bill_summaries`, `topics`, `sponsors`, `stats` — and passes filters to whitelisted
server-side handlers that choose the index, ordering and caps. A unit test asserts the list
is exactly those six.

| Limit | Value |
| --- | ---: |
| Tool rounds | 4. The fifth call goes out with the tool schema **withheld**, so the model has to write prose; the answer is flagged `partial`. `bills` and `topics` are described before the question (`PRIMED_DATASETS` in `convex/catalog/tools.ts`), and off bill pages the topics list is fetched too, because traces of real questions showed those two exchanges using the first two of the four rounds |
| Rows per fetch | 20 default, 50 max. `limit: 0` is count-only — no rows, a deeper scan, an exact total |
| Scan window | 1,000 rows (5,000, `COUNT_SCAN_LIMIT` in `convex/catalog/fetch.ts`, for a count-only or grouped read). When it fills, the result is `complete: false` and carries **no total at all** |
| Question length | 2,000 characters |
| History sent back to the model | 10 turns / 8,000 characters, oldest dropped first. On a follow-up, a system note just before the question repeats the model's last answer (first 400 characters) and quotes it as data and, only when the reader doubts or re-asks that question, tells it to open by saying that answer was wrong if the name or number no longer holds, and to say it stands otherwise; a new question is answered without mentioning the earlier reply (`followUpNote`, `convex/answer.ts`). Added 2026-10-05 after a reader got the wrong "latest law", asked "are you sure?", and was given the right one with no word that the first had been wrong |
| Filters put beside `filters` | Moved into it (`filtersFromCall`, `convex/catalog/filters.ts`) when they are filters of that dataset. gpt-oss sent `"sort"` next to `filters` on 2026-10-05; it was ignored, the result came back unsorted, and the model named an arbitrary law as the newest |
| `limit` put inside `filters` | Moved out to the call's `limit` (`limitFromCall`, same file); a `limit` beside `filters` wins. Two of the `bills` worked examples wrote `"limit": 0` inside the filter object, Claude copied them, and 9 of its first 55 lookups (2026-10-13) were rejected as "'limit' is not a filter", each costing the reader a round. The examples now show `limit` beside `filters`, and `describe_dataset` heads them "EXAMPLE FILTERS" |
| No Congress named | The newest Congress we hold any bill for (`newestCongress`, `convex/catalog/fetch.ts`: one indexed read). A lookup by `billId` is not narrowed, because the id names its own Congress. This was the constant 119 until 2026-10-14; from 3 January 2027 it would have answered "this Congress" with the 119th's final totals. The answer reads the same value once (`getNewestCongress`), and it names the newest Congress in the prompt's calendar note and fills the worked examples, which say `"congress": $CONGRESS` and `"actionAfter": "$MONTH_START"` in `convex/catalog/datasets.ts` (`describeDataset`). When a newer Congress has convened that we hold no bills for, the calendar note says so (`calendarBlock`, `convex/catalog/tools.ts`) |
| Numbers in the catalog | None about the data. The notes in `datasets.ts` once said "64 House-originated laws", "~96% still in committee" and "She has 35"; by 2026-10-14 all three were wrong (73, about 91%, 36), and the model reads them as facts. `datasets.test.ts` fails on any number in a dataset's notes other than stage codes and a few fixed values |
| Answer tokens | 2,048 for the answer plus 2,048 for private reasoning (4,096 sent as `max_tokens`, which covers both, on Claude and gpt-oss alike), reasoning effort `medium` (`OPENROUTER_REASONING`; on gpt-oss `off` asks for 2,048 and no reasoning, which gpt-oss refuses, so the retry uses its default; on Claude `off` and `minimal` mean effort `low`). Temperature 0.3 on gpt-oss; none sent to Claude |
| Summary text per row | 6,000 characters (`SUMMARY_MAX_CHARS`). 86 of 41,681 CRS summaries are longer; those rows carry `textIsOpeningOnly` and `fullTextLength`, and the model says it read the opening. Uncut, H.R. 1's summaries were bigger than the model's context window and the answer came back blank |

**Provenance handles.** Every row handed to the model carries a `_cite` handle such as
`bills:1234hr119`. The model is told to cite handles and forbidden from ever writing a URL.
After the answer is written, every cited handle is checked against the exact set of rows it
was given *that turn*; anything else is deleted from the text. Invented bill cards likewise
do not render. A card written as a row handle (`[[sponsors:119:Name]]`, `[[topics:119:Health]]`)
is rewritten to the card syntax (`[[sponsor:Name]]`, `[[topic:Health]]`) on the server, and any
other `[[word:…]]` the page cannot render is removed rather than shown as raw text
(`lib/answer-entities.ts`). The count of deletions is the `dropped` metric — the grounding-health number.

**Bills where the answer names them.** The page then makes each bill the answer was given
clickable where the prose names it (`lib/answer-bill-links.ts`, drawn by
`components/answers/bill-mentions.tsx`). A bill is named when the prose cites one of its rows
(`[n]` pointing at its `bills:`, `bill_actions:` or `bill_summaries:` handle) or prints its number
or title (however the number is punctuated, and never "H.R. 1" inside "H.R. 10"). A title or
number two of the answer's bills share — House and Senate companions, or H.R. 1 of two
Congresses — names neither; only a citation can say which is meant.

A list becomes cards only as a whole (`cardLists`): every item names exactly one bill, no two
items the same bill, every bill has its card data, and no item says more than the card would
(`onlyIdentifies`): beyond the bill's number and title words, only its sponsor and their state,
dates, a policy area (any whole CRS name, however the answer cases it or joins its words:
"science, technology and communications"; the display projection carries no policy area, so it
is not checked against the bill's own), stage words and sentence glue. Dates, the
sponsor's state and a policy area are not on the card, so a
list that gives them loses them — the owner chose the plain card over one carrying the answer's
sentence. Any other number (a vote, a dollar figure), any other content word, or a citation of a
different source keeps the list as text, with its bills linked: the safe way to be wrong. Outside
card lists, a name links the first time per paragraph and a citation every time.

Lists are found with `remark-parse`, react-markdown's own parser, so they end exactly where the
page ends them. The decision is made on the full answer, block by block, so a list never changes
shape while the answer is revealed; the page's n-th list takes the n-th decision only if every
revealed item is the start of the item it is meant to be and names its bill (the last item may
name nothing yet). Until the `done` event brings the answer's sources, no list can be judged, so
the reveal pauses at the start of the first list (`firstListStart`, passed to `useAnswerReveal`
as `holdAt`) rather than showing it as bullets that turn into cards. Its clock is pinned there
while held (`revealElapsedFor`), so once the sources arrive it carries on from that word at the
usual pace instead of dropping the list and everything after it into one frame; a held reveal is
never `complete`, so the thread keeps following it and the sources wait. The renderers are built once per answer, so the sources
arriving does not rebuild what is already on screen. The `[[bills:…]]` cards after the prose drop
a bill already shown as a card. Only bills in `allowed` match, so this cannot link a bill the model
invented. It is a rehype pass that runs before the word-by-word reveal and keeps the text's
offsets. Every in-answer card prints the sponsor's surname as stored: bill rows from the
`bills` fetch carry `sponsorLastName`, the display projection passes it on, and
`sponsorSurname()` falls back to the full name's last word only for answers saved before
2026-10-26 (that guess printed "Drew" for Van Drew). The cases, including the questions whose lists must stay text, are in
`lib/answer-bill-links.test.ts`, which also runs twelve real answers captured from the engine
(`lib/answer-bill-links.real-answers.json`): the model words the same list differently every
time, so new phrasings it misses belong there.

This filters **citations and entity directives, not prose**. The sentences around them are
never verified. A rising `dropped` means the catalog's `gotchas` need strengthening; that is
the fix, not a prompt patch elsewhere.

### The truth harness — how we know

`scripts/truth/` is the standing check that the answer engine is telling the truth. It exists
because 41 confirmed defects shipped without anyone noticing, and every one of them produced a
confident, cited, wrong sentence.

| File | Role |
| --- | --- |
| `dump.ts` | Copies the raw legislative tables out of production into `.truth-cache/` (gitignored): bills and what Congress did to them, the precomputed rollups, and what a bill page reads besides (text links, cosponsors, base rates, members' official accounts). Read-only; keeps only public tables and deletes the rest of the export immediately |
| `fakedb.ts` | A stand-in for `ctx.db` over that copy. Parses the index definitions straight out of `convex/schema.ts`, so it cannot drift, and throws on an index that does not exist |
| `handlers.test.ts` | Runs the **real** fetch handlers against the **real** data, locally, with no deployment. This is where the accuracy fixes are actually proven |
| `bill-page.test.ts` | Renders every bill page, member page and "Show all" cosponsor list from the full rows and again from the slim copies (`billCards`, `memberShownAccounts`), requires the two to be identical, and prints the bytes a bill page reads each way. Fails if the slim page reads 60% or more of the full one |
| `questions.ts` / `check-answers.ts` | Ask production a fixed set of factual questions and score each answer against truth computed from raw rows. An answer that shows the model's working-out ("Let me…", "the reader means…") scores WRONG even when its number is right |
| `extract.ts` | Pulls a checkable claim out of an answer's prose. Deliberately strict — it refuses rather than guesses, because a lenient extractor scores a wrong answer as a pass. Since 2026-10-23 it also accepts the shapes that cannot contradict the claim, each found in a correct answer it had refused: a breakdown that sums to the total ("83: 64 bills and 19 joint resolutions"), a part the answer says it includes, a denominator ("8 of 11"), "at least one", an opening Yes or No qualified by a later clause, and the bill card when the bill is named by title. A breakdown that does not sum ("104: 56 and 8") is still refused |

Two rules make this worth having. **The oracle shares no code with the system under test** — a
harness built on `fetchDataset` would agree with every bug in `fetchDataset`. And
`fakedb.test.ts` asserts that the stand-in reproduces production's *known wrong answers* before
it is trusted to prove any fix; if that file goes red, nothing depending on it can be believed.
Where an expected value is a count or a bill that changes as Congress acts, both files compute it
from the raw rows by a hand-written loop (the index order Convex would return, the law
with the latest action date), so a fresh copy of production is checked against itself, not against
the numbers of the day the test was written.

`handlers.test.ts` and `fakedb.test.ts` run in `pnpm test` when `.truth-cache/` exists and are
reported as **SKIPPED** when it does not — separately from the pass count, with a list of what
did not run. That distinction matters: the accuracy assertions skipped silently in CI for a
while, and `pnpm test` printed "0 failed", so a green check read as proof of the one thing it had
not checked. `REQUIRE_TRUTH_CACHE=1 pnpm test` turns those skips into failures and is the gate to
run before merging anything under `convex/catalog/`.

**They run every week in CI** (Mondays), in `accuracy.yml`: a fresh `dump.ts` copy of production, then
`REQUIRE_TRUTH_CACHE=1 pnpm test`, on `main` only. GitHub emails the failure. They still do
**not** run on pull requests, by design. Copying production needs `CONVEX_DEPLOY_KEY`, which can
also deploy, and a pull request job runs its branch's own code (bots' branches included). So the
local gate is still the one to run before merging anything under `convex/catalog/` or
`convex/answer.ts`. The weekly run catches what slips past it, and answers that drift as the
data changes under code nobody touched. It was nightly until October 2026; the copy is a full
export that reads the whole database, ~0.5 GB of reads a run, and nightly that was about a
fifth of the Convex bill. "Run workflow" on `main` runs it on demand.

On the runner, the full snapshot (readers' accounts and chats included) exists only while
`dump.ts` pulls the twelve public tables out of it, and is deleted before the script exits, even
on failure. The runner is discarded after the job, and the job uploads nothing. Never add an `upload-artifact` step to it.

`check-answers.ts` costs real model calls against production and is run deliberately, never in CI.

**When a wrong answer turns up in the wild, add it to `questions.ts` first, watch it go red, then
fix it.** That file is the institutional memory of every way this system has stated something
untrue.

### Recording and the wrong-answer loop

The loop this exists for: **record every answer → flag the bad ones → save them → turn each into
a truth case → fix → re-run.**

**Record.** `convex/aiTrace.ts` records each question as a PostHog AI Observability trace:
one `$ai_generation` per model call (the full messages sent, system prompt and tool results
included, the reply, tokens, cost, latency, the model and provider that actually served it;
Claude's own thinking blocks are not recorded, only the summary of them on the reply's `reasoning`), one `$ai_span`
per lookup (arguments and result), and one `$ai_trace` with the question and the answer as
shown. The events are gathered in memory and posted in one request to PostHog's batch API
after the `done` frame and before the stream closes, because the action ends with the stream.
The flush has a 3-second timeout and never throws, so PostHog being down cannot cost a reader
an answer. The browser's PostHog ids travel `answer-provider.tsx` → `app/api/answer/route.ts`
(headers) → Convex (body, re-validated) so a trace joins the reader's person and replay; the
trace id comes back on `done` and `error`, and `answer_received`, `answer_failed` and
`answer_rated` carry it as `$ai_trace_id`. Registry: "AI traces" in `analytics.md`.

It needs `POSTHOG_KEY` in the Convex environment; without it, it records nothing. The key is
set in production, and the first traces arrived on 30 Sep 2026. Cost: about 7 events a question (up to five model calls plus lookups plus the trace),
so roughly 10,000 a month at current volume, inside PostHog's 100,000 free AI events; the AI
Observability billing cap is $0, so overflow is dropped, not billed. PostHog drops the text of
every trace after 30 days and keeps the metadata.

Tested end to end in `convex/aiTrace.spec.ts`, which drives the real `/answer/stream`
httpAction with a scripted model and asserts the exact request PostHog would receive.

**Flag.** Two ways, and the one to watch is where they disagree:

- The reader's **"No"**, below.
- **Evaluations** (PostHog → AI evals → Evaluations), created 2026-10-05, each from a failure a
  reader actually got, each scoring the whole trace a minute after it goes quiet. Three are
  free Hog code checks on the model's final raw reply, before `answerSanitize.ts`, so they
  measure the prompt and model rather than the cleanup: **Answer uses internal jargon**
  ("dataset", `bill_actions`, `billId`, "the result is complete"; since 2026-11-02 it skips
  citation handles such as `[[cite:bill_actions:…]]`, which the page turns into numbered links:
  all 21 of its fails from 2026-10-23 to 11-01 were one), **Answer shows raw tags**
  (`[[sponsors:…]]`, `【`, `<thinking>`) and **Answer shows its thinking** ("Let me check…",
  "Actually, let…"). A fourth, **Answer states only what the lookups support**, is an LLM
  judge that fails an answer stating a number, bill, date, status, person or what a bill does
  that the trace's tool results do not support. It is on, and its judge is Claude Sonnet 5.5
  since 2026-10-22, the same model that writes most answers since 2026-10-23. Before
  that it ran `openai/gpt-5.6-luna` through OpenRouter on a key of its own (PostHog's
  "Openrouter key for Bills In Congress Posthog Evals feature"). Its rubric was revised on 2026-10-19: about 40% of its
  failures had been general civics it treated as unsupported ("Blackburn is a senator", "the
  next step is committee action", "the Congress is in session" from the calendar note), so the
  rubric now lists what needs no lookup and keeps failing claims about a whole set made from a
  page, a title expanded into a description, and web details no excerpt contains. A reader's
  "No" on an answer the evaluations passed is the most valuable signal there is.
- **Clusters** (PostHog → AI Observability → Clusters): PostHog's default trace, generation
  and evaluation clustering jobs are on. They group questions by topic and need more traffic
  than the site has yet (about 140 traces a week), so expect the first runs as volume grows.

**Save.** From a bad trace, "Add to dataset" (datasets are in beta; they cannot run
experiments yet). Export to JSONL.

**Test and fix.** Each saved answer becomes a case in `scripts/truth/questions.ts` (or
`scripts/check-grounding.ts`), red first, then fixed — the rule above.

### Answer prompt (PostHog prompt management)

The answer model's instructions are the `answer-system` prompt in PostHog prompt management,
since 2026-10-05. Until then this section said prompt management was not used on purpose,
because an edit in PostHog's UI would skip code review and the truth tests. The owner chose
to use it so wording can be versioned and A/B tested without a deploy. These are the guards
against that risk:

- **The template is wording only.** What must stay correct is computed in code and filled
  into named slots: `{{datasets}}` (the dataset index, from `convex/catalog/datasets.ts`),
  `{{calendar}}` (today, which Congresses have ended, and whether a Congress has convened that
  we hold no bills for yet) and `{{context}}` (what the reader has on screen; since 2026-11-01 the live answer leaves it empty and sends the reader's page after the question instead, so every reader shares one cached prompt — see "Prompt caching" under Model configuration). A version that does not use all three slots, or uses any other, is never
  copied (`validTemplate`, `convex/catalog/promptTemplate.ts`), and the answer uses the
  in-code `DEFAULT_TEMPLATE` instead. A bad edit costs wording, never an outage, and never
  the date or the reader's page.
- **No wait on PostHog.** `refresh-answer-prompt` copies the `production` version into the
  `answerPrompts` table every 5 minutes (`convex/answerPrompts.ts`); an answer reads that row.
  With no `POSTHOG_PERSONAL_API_KEY`, PostHog unreachable, or nothing copied, the in-code
  default is used. Releasing a version means moving its `production` label; it reaches
  readers within 5 minutes, and moving the label back is the rollback.
- **Every answer names its version.** Each `$ai_generation`, `$ai_span` and `$ai_trace`
  carries `$ai_prompt_name` and `$ai_prompt_version` (absent when the in-code default
  served) and `answer_prompt_source` (`posthog` or `code`), so any answer can be traced to
  the exact wording that produced it, and PostHog compares versions on cost, latency,
  evaluation pass rate and readers' ratings.
- **Code that makes the published wording wrong also sets a minimum version.** The template in
  PostHog is a copy, so a rule changed in `DEFAULT_TEMPLATE` reaches no reader while the
  `production` label points at an older version. `MIN_PROMPT_VERSION`
  (`convex/catalog/promptTemplate.ts`) is the oldest version whose rules match the code: a
  version below it is never served, and while the label points below it, `refresh` copies the
  minimum version as production instead. So publish the matching version in PostHog first
  (unlabelled), then raise the minimum in the same pull request as the code: the merge releases
  the wording, and nobody has to remember to move the label. The cost is that moving the label
  back past the minimum is no longer a rollback; that takes a code change. First used on
  2026-11-02: version 8 said "We do not hold co-sponsors" when bill pages began listing them, so
  version 9 (identical to `DEFAULT_TEMPLATE`) was published unlabelled and the minimum set to 9.
  Move the `production` label to 9 whenever convenient; nothing depends on it.
- **Test before release.** Export the candidate version's text and run the gates against it:
  `ANSWER_PROMPT_FILE=candidate.txt pnpm check:grounding`. A file that fails `validTemplate`
  stops the gate rather than quietly testing the default.

**A/B tests.** Create an experiment from the prompt's Experiments tab in PostHog. Its flag
gives each variant a payload `{ prompt_name, prompt_version }`. The browser finds the flag by
that payload, not by its key (`analytics.answerPromptAssignment()` in `lib/analytics.ts`),
reads it through `getFeatureFlagResult` so PostHog records the exposure, and sends
`{ name, version }` with the question. Convex accepts only `answer-system` and a whole
version number (`readPromptVersion`). A version not copied yet is fetched in the background
(`answerPrompts.fetchVersion`), and that one answer gets production. A version is tried at
most once an hour, at most three fetches start a minute, and a version more than 20 above
production is refused (`claimFetch`), so a broken arm or a made-up version number cannot turn
questions into PostHog API calls. Failed attempts never count toward the ten copies kept. Choosing the version in
the browser, where PostHog's flags are already loaded, adds no wait to the answer.

Versions: **1** is the prompt live through 2026-10-05; **2** is the 2026-10-05 rewrite (same
rules, grouped, 30% fewer instruction tokens); **3** adds the two rules version 2 was found
to need: "summarize" means the official summary (version 2 described the bill's row instead,
3 runs of 3), and cards only for fetched ids; **4** lets a vote tally written in an action's own text be quoted, as
`datasets.ts` allows. Measured on the production data copy: version 1 got 20 of 21 in 3 runs;
version 3 got 21, 20 and 21; version 4 got 20 and 20, its one miss the Senate question every
version misses; the grounding gate passed 16 of 16 in every run of versions 3 and 4. **6** and
**7** (2026-10-19; 7 is identical to `DEFAULT_TEMPLATE` and adds "when a row has `finalStatus`,
say that instead" to 6) answers the fact-check judge's real failures
on Claude Haiku: a claim about a whole set ("all", "none of them", "the exception",
"exactly three") needs every row or its own count; a bare title search matches any word, so a
phrase goes in double quotes; a bill's place is said with its `stage` words; and what a bill
does comes only from its official summary or a web excerpt, never from its title. On the
production data copy it got 43 of 46 scorable answers (Claude Haiku 5.5, low effort), including
the new "student visa" question version 5 could not answer. Version 7 was labelled `production` until
2026-11-01.

On 2026-11-01 `DEFAULT_TEMPLATE` moved ahead of version 7, to be published as **8**. It fixes
three contradictions (the prompt counted bills with two `billType` counts where the docs said
measure `'bill'`; the bills notes said both "use groupBy" and "one limit-0 fetch per category";
the web tool and the prompt allowed a lookup on different conditions) and answers the fact-check
judge's 50 failures out of 273 answers on Claude Sonnet 5.5 (2026-10-23 to 11-01): "no official
summary yet" or "its only action" said without the lookup that shows it, the model's own
commentary ("supporters would likely say"), rankings counted off an unsorted list, and quotes put
in a speaker's mouth that the excerpt never named. Measured on the production data copy against
version 7: the grounding gate 20/20 in all three runs (version 7: 20/20 in two); the truth
questions 25 and 26 of 27, the one difference a "can't say" whose wording the scorer reads
either way on both versions (1 and 2 of 3 on a rerun); 31 lookups against 36. Version 8 was
labelled `production` on 2026-11-01 at 22:35 UTC. **9** (2026-11-02) changes only the two
co-sponsor lines, for bill pages that list cosponsors, and is served from the merge of #233 by
`MIN_PROMPT_VERSION` (above).

Setup: a PostHog **personal** API key with `llm_prompt:read`, set as
`POSTHOG_PERSONAL_API_KEY` in the Convex production environment. Optional
`POSTHOG_APP_HOST` (default `https://us.posthog.com`) and `POSTHOG_PROJECT_ID` (default
`451900`).

**Readers report them too.** Under every finished answer the panel asks "Was this answer
right?" (`components/answers/answer-check.tsx`). A tap sends `answer_rated` to PostHog; a "No"
carries the question, the question before it when the answer was a follow-up, the answer text
as the reader saw it (up to 8,000 characters) and its cited handles, which is enough to write
the `questions.ts` case without having to reproduce the conversation. A "Yes" carries none of
that. What each tap sends is built and tested in `lib/answer-rating.ts`. Nothing is written to
Convex, so it works for signed-out readers too and needs no deploy. To review them, filter
`answer_rated` on `verdict = wrong` in PostHog; a signed-in reader's report also carries
`chat_id`, the saved thread.

### The completeness contract

This is the load-bearing idea of the whole answer engine, and it exists because of what happened
without it. Every result from `fetch_dataset` now declares three things, built by
`convex/catalog/completeness.ts`:

| Field | Meaning |
| --- | --- |
| `set` | Plain-English description of the set the rows were drawn from, e.g. *"every measure in the 119th Congress with policy area 'Health', terminal stage 100"* |
| `complete` | Whether every row matching the filters was examined |
| `total` | The size of that set. **Present only when `complete` is true** |
| `order` | `arbitrary` unless an index or a complete in-memory set guarantees a sort |
| `exact_subsets` | A partition of the whole set that the server counted. **Present only when `complete` is true.** A set made up entirely of reserved bill numbers ("Reserved for the Speaker.") is split by whom they were held for, with each part's members. Any other set that mixes kinds of measure is split by kind — bills, joint resolutions, simple resolutions, concurrent resolutions, and reserved numbers as placeholders — with counts only. Added 2026-10-05 after "How many Senate bills have passed the Senate?" was answered 706: the chamber filter counted every Senate measure, and 470 were Senate resolutions. The bills were 213 |
| `count_only` | On a complete result with a total but no rows (a `limit: 0` lookup): it leads with the number ("There are exactly 13.") and says the empty row list is not "none", then how to fetch the rows to **name** one. The number was added after "Have any Texas bills become law?" was answered "No" from a count of 13. Added 2026-10-05 after the model counted California's 54 members with the right sort and then said the one with the fewest bills "cannot be determined" |
| `tied_with_row_1` | On a complete, sorted `sponsors` result where more than one member shares row 1's count: how many share it, at what count, and their names (up to 20; a count alone past that), counted over the whole set rather than the page. **Present only when `complete` is true**, and left off a count-only (`limit: 0`) lookup, which has no row 1 and is already told to fetch again to name anyone. It says "tied for the fewest" or "tied for the most" to match the sort, and tells the model to name every one of them, never row 1 alone. Added 2026-10-19: Adam Gray and James Gallagher had 8 bills each, the fewest in California, and which of them came first on the page was chance. That day seven states and the country as a whole had a tie for the fewest. Since 2026-10-27 also on a date-sorted `bills` result ("newest action first" and the other three sorts): how many measures share row 1's date, on a complete read or one an ordering index put in order, and only when the read reached past that date, so the count is exact. Production had named H.R. 10894 "the measure with the most recent action" when 62 measures were last acted on that day |
| `sort_not_applied` | On a `bills` listing that asked for a sort and came back `arbitrary`: why that sort cannot be had for those filters (a title search returns matches by relevance; "reached a stage" spans several stages), what to use instead, and that fetching again with the same filters will not help. Which sorts an ordering index can serve is decided once, by `sortBlockedBy` in `convex/catalog/billsIndex.ts`, which the grounding gate's fixture also asks. Added 2026-10-27: told only "the sort did not apply, so fetch again", the model retried the same title search and then named a row of the unsorted page "the latest" |
| `congress_is_over` | On a `bills` result from an adjourned Congress: that nothing in it is still in committee or pending. On the result, not only on rows, because a count has no rows; a bare count of the 118th's stage-40 bills was answered "yes, still in committee" |

The model is told, in the system prompt, that a **set-level claim** — a count, a total, "most",
"fewest", "newest", "the only", "none", an average, any ranking — may be made ONLY from a result
with `complete: true`. Everything else is a sample.

**Why the absence of `total` matters more than any warning beside it.** The previous shape was
`{ truncated, count, countIsLowerBound }`, where `count` was whatever survived an in-memory
filter over a capped window. A capped scan that matched nothing returned `total_matching: 0`
with `total_is_at_least: true`, and "at least 0" beside an empty row list read as *"none exist"*.
That single shape produced, in production:

- *"104 House bills became law"* — that is both chambers; the House figure is 64. The model
  printed the party split in the next sentence, which sums to 64, without noticing.
- *"Tom McClintock has introduced the fewest bills in California"* — 25 of California's 54
  members were invisible; the real answer is James Gallagher with 5. The model justified itself
  with *"truncated: false … meaning all matching rows were returned"*.
- *"We don't have data on Texas bills that became law"* — eleven had, including H.R. 1.

So a result that cannot defend a number now carries **no number**. There is nothing to reach for.

**Ordering is never implied.** `order: "arbitrary"` means index order, which after an `eq()`
prefix is insertion order. Asked for the most recent law, the model previously read the maximum
date off an arbitrary page and named S. 1003 (26 June); the real answer, S. 629 (12 July), was
not on the page at all. A sort is honoured when an index provides it or when the whole set was
read; over an incomplete set the sort is refused and the order stays `arbitrary`.

**Breakdowns are one fetch, not thirty.** `groupBy` on `bills` returns one row per category with
its own count — `{congress, progressStage: 100, groupBy: "policyArea"}` answers "how many of the
laws passed were in each category" in a single call. Before it existed that question needed one
fetch per policy area, ran out of tool rounds, and shipped the model's own working-out to the
reader as the answer. The counts exist only when the read was complete: a grouped read that
fills the 5,000-row window returns the groups it saw with **no counts**, in `arbitrary` order,
and its note says where the exact split lives (`exactGroupSource` in `convex/catalog/fetch.ts`:
`stats` or `topics` for a whole Congress, otherwise "narrow the filters"). On 2026-10-13 a
partial `{congress: 119, groupBy: "chamber"}` handed the model House 3,348 and Senate 1,652,
which add up to exactly 5,000, labelled largest first, and the reader was given those numbers.

**Terminal stage vs milestone.** `progressStage` is where a measure STOPPED — the buckets are
mutually exclusive, so the "passed one chamber" bucket excludes everything that later became law.
Use `reachedStage` for "got at least this far". Counting the terminal bucket answered *"how many
bills has the Senate passed"* with a number that omitted all 104 laws.

**Measures, not bills.** Totals count every measure, including ~2,500 simple and concurrent
resolutions a Congress, which are not bills and can never become law. Bill rows carry
`measureType` and `canBecomeLaw` so an answer can use the right word. The `measure` filter narrows a
`bills` fetch to `bill` (H.R. and S. only) or `law_capable` (bills plus joint resolutions):
"Senate bills" is `chamber: "senate"` with `measure: "bill"`, because the chamber filter alone
takes every type and answered 706 for the 119th's 213 Senate bills that passed the Senate. A
result that still mixes kinds says how much of it is bills in `exact_subsets`.

**Title words vs a title phrase.** `titleFilter` is a full-text search that matches titles
containing ANY of its words, and its set label now says so ("whose title has any of the words
'student', 'visa'"). On 2026-10-17 the label read "with 'F-1 student visa' in the title" over
205 any-word matches, and the answer counted the phrase in the 20 rows it was shown: three,
against a true four. A filter in double quotes (`'"student visa"'`) is a phrase: the search
reads every title with any of its words and keeps only those containing the phrase as whole
words (a plural ending allowed, so `"ice"` is not "icebreaker" but "student visa" finds "Student
Visas"), counted in memory, so a filled search window still makes the result incomplete. Bill rows also carry
`stage` in words ("in committee") beside `progressStage`, after an answer called stage-40 bills
"introduced". In an ended Congress the words are past tense ("got as far as \"in committee\"
before the 117th Congress ended"), beside `finalStatus`, and a simple or concurrent resolution
there gets none, since its stored stage does not show adoption.

**Time.** The system prompt now carries today's date and, for a Congress that has adjourned, an
instruction to use the past tense. Two of the three Congresses we hold are over — about 37,000 of
~56,500 rows — and without this the model described them as still in progress. The prompt alone
was not enough: the model still said the 117th's reserved numbers "will almost certainly never
become law". So `answer.ts` passes the same date to every fetch, and a `bills` row from an ended
Congress that stopped before stage 90 carries `finalStatus` — died unfinished on the adjournment
date, can never become law, though its text may have been enacted inside another bill. A vetoed
bill says it was vetoed instead, since most died when the override failed. A bill that passed both
chambers is not told it died: it can be signed after adjournment, ended Congresses are never
re-pulled, and its stored actions stop where its stage does, so nothing we hold rules that out. Its
note says only that our record shows no signing. Simple and concurrent
resolutions get none: an adopted one is finished, not dead (since the 30 Sep 2026 calculator fix
its stage shows adoption as 60 or 80, which the bill page draws as "Agreed to").
Stages 90 and 95 get none, because the stored stage can lag an enactment. `stats` carries
`dataLastSynced` so "how current is this?" has a real answer instead of an invented one.

**Party.** The home page seats every measure by its sponsor's party, including a "party not
recorded" block, so the answer engine can read the same split. `bills` takes a `sponsorParty`
filter (`D`, `R`, `I`, or `none`), read through `by_congress_and_sponsor_party`, and the
whole-Congress `stats` row carries `partyCounts` and `partyLawCounts` summed from both chamber
breakdowns, as the page does. `U` in those objects is "no party recorded". The filter reads
every stored spelling the split counts under the same letter (`ID`/`IND` are Independents, an
empty string is unrecorded), so a filtered total always equals its `partyCounts` entry; a truth
case fails if production ever holds a party value the filter cannot reach. Before this, a reader
asking what the 117th's eleven unrecorded seats were was told the figure could not be verified:
there was no party filter, and a grouped count stopped at 5,000 of 17,828 rows. The eleven are
H.R. 2, 9 and 10 (reserved for the Speaker) and H.R. 11–17 and 20 (reserved for the Minority
Leader). Congress.gov lists them with no sponsor. Handed all eleven, the model still split them
wrongly — "seven for the Minority Leader (H.R. 11–17), four for the Speaker" — by reading the
numbers instead of the titles, and said they had no title. So each row now carries `reservedFor`,
the result carries the split as `exact_subsets` (counted by the server, only from a complete read),
and the gotcha says each has a title and an introduction. `scripts/truth/handlers.test.ts` checks
all three against the data.

**States.** Every `stats` row also carries `sponsorStateCounts`: measures introduced by members
from each state (D.C. and the territories included), largest first and each with its `rank` (tied
counts share one), read from the same chamber
breakdowns the home page's state map uses (both chambers summed on the whole-Congress row, one on a
chamber row). It counts every measure, resolutions included. A whole-Congress `groupBy:
"sponsorState"` cannot finish (18,000 measures against a 5,000-row window), and its note now points
here. Before this, asked which states' members sponsor the most bills (2026-10-28), the model
counted eight states one fetch at a time, said it could not rank the rest, and listed Illinois
below Pennsylvania "in order". The rank is the server's because, handed the list alone and asked
for the tenth state, the model named the ninth in 2 of 3 runs. A truth case checks every state's
count and rank against the raw bills. Since 2026-11-01 every `topics` row carries its `rank` the
same way: asked live for the fourth policy area, the model counted the 31 sorted rows by eye and
named Taxation (fifth) in 5 of 7 runs, on prompt versions 7 and 8 alike.

**Asking instead of guessing.** A fourth tool, `ask_reader`, ends the turn with one question when
the reader's question has two readings that give materially different numbers. "How many bills has
the Senate passed" is the canonical case, and it silently changes the answer by a factor of two.

**Bad filters return a descriptive error, never an empty result** — because an empty result
reads as "none exist" and would turn a typo into a confident falsehood.

### Web search

Permitted only after a fetch returned nothing, or when the question is about something a
dataset's `NOT IN THIS DATASET` list names. The model must supply a one-sentence `reason`
naming the gap; an empty reason is rejected and the search does not run. That sentence is
shown to the reader verbatim, and sources render in two blocks — *From our database* and
*Not from our database* (external links carry `rel="nofollow"`).

**Where the search runs** (`searchWeb`, `convex/answer.ts`). A separate request from the answer
loop, so `reason` can stay a required argument of our own `search_web` tool. First Claude
Sonnet 5.5 (`ANTHROPIC_WEB_MODEL`) on our Anthropic key, US inference, with Anthropic's
server-side web search tool (the basic `web_search_20250305`: the newer `_20260209` returned no
citations when tried live on 2026-10-23; at most 2 searches, `user_location` country
US) and Anthropic's web fetch tool (`web_fetch_20250910`: one page, up to 3,000 tokens of it,
citations on, `congress.gov` blocked because it refuses the fetcher, so a bill's text comes from
govinfo.gov); it is sent only the search phrase, never the reader's question or the conversation
(`searchWebClaude`, `convex/claude.ts`). Up to 5 sources (`WEB_MAX_RESULTS`) are built from
Claude's citations, in the order cited: the URL, the title, and an excerpt that is always the
page's own words, never Claude's summary of them, up to 1,200 characters. Where Claude read the
page, each quote is found in the page's text (cleaned of Markdown links, tags and entity
escapes by `readable`) and widened to its whole sentence, stopping at a line break and not at an
abbreviation such as "H.R." (`sentencesAround`). Otherwise the search engine's own quote is used,
which Anthropic cuts at about 150 characters, often mid-word: the half word is dropped and the
cut written as `[cut off]` (`markCutOff`), and the model is told, with the results, never to
finish a sentence a cut stops (`CUT_OFF_NOTE`). Exa excerpts are cut on a word and marked the
same way. This came from the fact-check judge: from 2026-10-23 to 26, 6 of 17 answers that used
the web failed it against 1 of 15 that did not, 5 of them because the answer finished a quote the
search engine had cut off ("an entity owned by, contr…"). The marker was not enough: from
2026-10-23 to 11-01 at least 9 of the 50 answers the judge failed still finished a cut sentence
("allocated to immigration [cut off]" became "immigration enforcement"). So since 2026-11-01 a cut
tail is dropped outright wherever a whole sentence comes before it, for both engines' excerpts
(`dropCutTails`, applied in `convex/answer.ts`); only a quote with no whole sentence keeps its
marked fragment. A page Claude found but never quoted is
left out: its title alone would let the answer cite it for a claim it never showed. An API error,
a refusal, a search that errored, no search, or no quoted source moves the lookup to Claude Haiku
5.5 (`ANTHROPIC_WEB_BACKUP_MODEL`, the same tool), then to gpt-oss-120b with OpenRouter's web
plugin, engine `exa` (`searchWebExa`), which returns `url_citation` annotations. When the Claude
API itself is down (`claudeServiceDown`), Haiku is skipped. The reader sees the same either way.
The work log gets a progress step ("Searching the web") before the lookup and another
("Searching the web again") before each backup, none counted as a lookup, and each call is
capped at 30 s, so none can outlast the panel's 45-second stall watchdog. Blank
`ANTHROPIC_WEB_MODEL` and `ANTHROPIC_WEB_BACKUP_MODEL` (or no `ANTHROPIC_API_KEY`) use the Exa
path alone.

`lib/search-query-guard.ts` rejects any search string containing first-person words, or that
repeats the reader's question verbatim or at more than 80% of its length. A rejection is
recoverable: the model rephrases and retries.

**Results about another bill are dropped before the model sees them**
(`convex/catalog/webResults.ts`). The search engine matches on a bill's short title as much as
its number, and short titles repeat — this Congress has two "GAP Act"s, and on 2026-10-08 the
page for H.R. 10725 described H.R. 9707. Each result's URL and title are read for bill
references (`house-bill/9707`, `BILLS-119hr9707ih`, `hr-9707`, `/hr/9707`, `H.R. 9707`, and
this site's own `/bills/9707hr119`), with the Congress where one is written. A result that names
only other bills is removed; one that names no bill, or names a bill in scope, is kept. In
scope: every bill the model's query names, the bill the reader has open, and any bill id in the
model's `reason` — a union, so a companion looked up by number and a rule whose title names the
bill it governs both survive. With none, nothing is filtered. A query that names a Congress
other than the open bill's ("… 116th Congress") is a search for an earlier version, whose number
the model does not know: it drops only results that name only *other* bills of the open bill's
own Congress, which cannot be an earlier version of it (and include the same-titled bill). A
reference without a Congress takes one from the same bill named elsewhere in the result
(congress.gov's URL carries it, its title does not). A Congress read from a bare number next
to a reference (`/93/hr10717`) must be at least 80, so a date path (`/2026/10/08/hr-10725`) is not
taken for one. `scripts/truth/handlers.test.ts` runs every pair of same-titled 119th-Congress
measures, and every 119th bill that re-uses a 118th title, through it. When results are
removed, the model is told how many, which bill(s) the filter kept to, that this is not evidence
the web has nothing, and to put a bill's number in the query to search for a different one. The
trace's `search_web` span records what the model was given (the `web_search` generation still
holds the raw response), and the surviving results are renumbered `web:1…`.
When nothing survives, the model has only our own data to answer from.

> Nothing limits the model to **one** web search — `search_web` is available in every tool
> round. Two searches in one turn collide: handles are re-minted `web:1…web:5` and `webReason`
> is overwritten by the last call, so the sentence shown may not match the sources listed.

### Persistence

| Signed out | Signed in |
| --- | --- |
| Nothing is written server-side. The transcript lives in `sessionStorage` under `bic_answer_transcript`, capped at 10 turns / 8,000 characters, and dies with the tab. | Saved to `chats` / `chatMessages` with citations, allowed handles, entities, web reason, web sources and the work log, so reopening re-renders exactly as given even after the bill's status changes. |

Separately from both, **every answer is recorded in PostHog** as an AI trace — see
"Recording and the wrong-answer loop" above. That is PostHog's copy, not ours: signed out,
nothing is still written to Convex.

Signing in mid-conversation offers **once** to keep the transcript (capped at the last 20
turns). It is never applied silently. Saved conversations are readable only by their owner;
"not yours" and "does not exist" both return `null` so ids cannot be enumerated into a map of
who uses the product. Nothing expires them — no cron touches the chat tables.

### Model configuration

| Setting | Default | Override |
| --- | --- | --- |
| Instructions | The `answer-system` prompt in PostHog prompt management, version labelled `production`, copied every 5 minutes; the in-code `DEFAULT_TEMPLATE` when there is no usable copy. See "Answer prompt" | Move the `production` label in PostHog |
| Answer model | `claude-sonnet-5-5` since 2026-10-23, at effort `medium` (see Reasoning below) (the owner's call: the most accurate answer for the price), on the Claude API itself (`https://api.anthropic.com`), called with Anthropic's TypeScript SDK on the site's **own Anthropic API key** (`ANTHROPIC_API_KEY`). Measured live on 2026-10-23: a four-round answer took about 13 s and cost about 12 cents, most of it the cache writes of large lookup results. Before that the answer model was `claude-haiku-5-5`, chosen on 2026-10-13 (measured through OpenRouter then) on the 20 scored questions in `scripts/truth/questions.ts`, twice each, every flagged answer read by hand: 38 of 40 right against gpt-oss-120b's 37, a median of 3.7 s, about 0.3 cents an answer | `ANTHROPIC_ANSWER_MODEL`; set it **blank** to skip it |
| Backup model | `claude-haiku-5-5`, tried when the answer model fails. It cannot read Claude Sonnet 5.5's thinking blocks; they are sent back unchanged anyway and the API drops them (unbilled), so the transcript stays append-only and Haiku carries on from the visible tool calls and results | `ANTHROPIC_BACKUP_MODEL`; set it **blank** to skip it. Both blank answers on gpt-oss alone: the instant rollback, a Convex env change rather than a deploy |
| Claude requests | Every request sends `inference_geo: "us"`: US-only inference, at 1.1x the price, and not configurable. The geography Anthropic reports back is recorded on the trace (`anthropic_inference_geo`) and logged as `US-ONLY RULE BROKEN` if it is ever not `us`. Adaptive thinking; on the answer rounds with `display: "summarized"`, so the trace records why Claude did what it did (same tokens and, measured on 2026-10-27, no slower), with `output_config.effort` from `OPENROUTER_REASONING` (below); no temperature. Our own instructions in the loop (the last round's "no lookups left" and the two nudges) go as `role: "system"` messages, so Claude never reads them as the reader's words; the API takes one only after a user message or tool results, so after Claude's own words a nudge stays user text (`toClaudeRequest`). Strict tool use (`strict: true`) was tried on 2026-10-27 and does not fit: Anthropic refuses `fetch_dataset` as "Schema is too complex" above about 8 of its 19 optional filters. `tool_choice: auto`; on the last round the tools stay in the request with `tool_choice: none` instead of being withheld. That is because Claude 5.5 binds each thinking block to the exact conversation before it: within a turn the system prompt and tool list never change, and Claude's own reply goes back verbatim (`convex/claude.ts`, rule 2). No SDK retries, 40 s per try: the chain is the retry, and it writes a work-log step before each backup so the reader's 45 s stall watchdog restarts. A 400 is logged as `CLAUDE REQUEST REJECTED (400)` and Sonnet is still tried | — |
| Prompt caching | **The opening every first question shares** (the tool list, the system prompt, and the primed `describe_dataset` exchange: about 9,800 tokens, the same for every reader on a given day) is cached for **one hour** (`SHARED_PREFIX_CACHE` in `convex/claude.ts`); on a follow-up only the tools and the system prompt carry the hour-long marker, because its history sits before the primed exchange and nobody else shares that prefix, and automatic caching covers the growing transcript, so each round of a turn reads what the round before it sent. What differs per reader goes **after** the question as a system message: the page they have open (`renderContextBlock`) and, on a follow-up, the note quoting their last answer. Until 2026-11-01 both sat inside the system prompt, so each page variant cached a prompt of its own and a reader on another page read only the tools from cache; measured that day, a second reader on a different page now reads 9,813 tokens from cache, and that first round cost $0.002 instead of $0.044. One hour because questions come in clusters: of 272 from 2026-10-23 to 11-01, 157 arrived within five minutes of the one before and 73 more within the hour. A one-hour write costs 2x input (5-minute: 1.25x), priced from `usage.cache_creation` (`cacheWrite1h`). **The web lookup** caches its own server-side rounds (each search or fetch re-reads everything before it): one lookup of 32,578 input tokens became about 16,000 written and 16,500 read, about a third cheaper. Without it the web lookup was the one Claude call with no cache reads at all, and on 2026-10-28 it was 2.2 million of the day's 5.2 million input tokens, which is what pulled the account's cache-read ratio down in the Claude Console | — |
| Failover | Per round: Claude Sonnet 5.5, then Claude Haiku 5.5, then gpt-oss-120b on OpenRouter as the last resort (`answerRound` in `convex/answer.ts`). When the Claude API itself looks down (no connection, or a 502, 503 or 504; `claudeServiceDown` in `convex/claude.ts`), the turn skips Haiku and goes straight to gpt-oss, logged as `CLAUDE API UNREACHABLE`; a timeout, a one-off 500, a 529 overload, a 429 or a refusal is treated as one model's or one request's trouble and goes to Haiku. Once a model fails (an error, a timeout, a refusal with `stop_reason: "refusal"`, or a model with no price on file), **the rest of the turn** stays on the next one, and the reader's work log shows "trying a backup model" so the panel's 45-second stall watchdog restarts. A 400 from the Claude API is logged as `CLAUDE REQUEST REJECTED (400)` and still goes to Haiku, since a 400 can be about one model only; so a broken route costs a reader one or two extra requests, not one a round, and never the answer. A Claude reply cut off at `max_tokens` is treated like OpenRouter's `length`: its text is kept and its tool calls are dropped. gpt-oss gets the transcript as plain content and tool calls, without Claude's blocks | — |
| Claude price table | `CLAUDE_PRICES` in `convex/claude.ts`, USD per million input / output tokens: Claude Haiku 5.5 $0.10 / $0.50 for prompts up to 100K tokens, $0.50 / $2.50 above; Claude Sonnet 5.5 $2 / $10, cache reads $0.10; every token price ×1.1 for US inference; web search $10 per 1,000 searches. `CLAUDE_PRICES_JSON` adds or overrides prices from the Convex environment (`claudePrices`), read strictly: bad JSON drops the whole setting, and an entry that is not a `claude-…` id, lacks `input` or `output`, or has a price below 0 or over $100 per million tokens (a typo guard) is dropped; each is logged, and none fails an answer. `cacheWrite` defaults to 1.25x input, `cacheWrite1h` (one-hour writes) to 2x and `cacheRead` to 0.1x. A Claude model priced nowhere is refused before any request is sent (`No price on file for …`) and the turn moves to the next model, so a careless `ANTHROPIC_*_MODEL` change to a pricier model fails loudly instead of multiplying the bill. The same prices compute each Claude generation's `$ai_total_cost_usd` | `CLAUDE_PRICES_JSON`, no deploy, after re-reading Anthropic's pricing page; or `CLAUDE_PRICES` in code (a deploy) to make it the default |
| Last-resort model | `openai/gpt-oss-120b` on OpenRouter credits (`OPENROUTER_API_KEY`), the answer model until 2026-10-13. Readers get it only when both Claude models have failed this turn, or when `ANTHROPIC_API_KEY` is unset. It is also the model behind the Exa web lookup, the web search's fallback. Chosen on 2026-10-05 by running the real answer loop over the production data copy (`.truth-cache`) against the 21 scored questions in `scripts/truth/questions.ts` plus 6 open ones, twice per setup: 18–19 of 21 right on Cerebras, median about 1 s, nothing over 4 s. The previous default (DeepSeek V4 Flash on DeepInfra) scored 5–6 of 21 in the same run, because DeepInfra rate-limited it and its failover, Nova Lite, served 24 of 27 answers; readers waited a median of 8–10 s for it. Also tried: Gemini 2.5 Flash (14–15, ~1.5 s), Gemini 3.1 Flash Lite (18–19, tail to 40 s), Gemini 2.5 Flash Lite (11), gpt-oss-20b (6–7), Nemotron 3.5 Lightning (5–6) | `OPENROUTER_MODEL` |
| gpt-oss providers | `cerebras,groq,amazon-bedrock`, sent as `provider.only` **and** `provider.order`, so they are tried fastest first. Without `order` OpenRouter routes by price, and the cheapest host for this model is among the slowest. The failover is the same model on the next host, not a weaker model. DeepInfra is left out: up to 42 s in the same test | `OPENROUTER_PROVIDERS` (blank falls back to the default; the order you write is the order tried) |
| Fallbacks | none: the failover is the next host above. Applies to gpt-oss calls only, never to Claude | `OPENROUTER_FALLBACK_MODELS` — a comma list of other models to try after every gpt-oss host has failed; each must pass `pnpm check:retention` first |
| Reasoning | `medium` effort, one setting for every model, since 2026-10-23 (`low` before). Measured that day on production with the 25 scored questions in `scripts/truth/questions.ts`, three times each: Claude Sonnet 5.5 got 75 of 75 right at `medium` against 72 of 75 at `low`, for $1.15 against $1.13 per 75 answers and no slower (3.9 s against 4.1 s); Claude Opus 5.5 also got 75 of 75 at both efforts, for about twice the price and about 5.5 s. **Claude:** adaptive thinking at `output_config.effort` `low`, `medium` or `high`; `off` and `minimal` both mean `low`, because Sonnet 5.5 refuses thinking switched off and Haiku 5.5 would otherwise run at `medium`. Its thinking blocks go back to Claude unchanged on later rounds; the AI trace records only the summary of them, on the reply's `reasoning` (since 2026-10-27). **gpt-oss:** reasons in a separate `reasoning` field that is recorded in the AI trace and never shown. gpt-oss always reasons; at `low` a round thinks for 10–80 tokens, a few hundredths of a second on Cerebras (`medium` was not timed separately; it is the last resort). Its reasoning is **not** handed back on later rounds: the model answers without it, and Amazon Bedrock refused a request carrying another model's reasoning. A gpt-oss request refused while carrying a reasoning setting is retried once with the setting **left out** (the model's default), and the rest of that answer leaves it out: `{ enabled: false }` is itself refused by gpt-oss ("Reasoning is mandatory"). A Claude 400 goes to the next model like any other Claude failure. A value of `OPENROUTER_REASONING` that is not `off` or an effort falls back to `medium` with a log line. On the previous host the same setting doubled the wait (about 8 s to 18 s), so watch the host's speed, not the setting | `OPENROUTER_REASONING` — `off`, `minimal`, `low`, `medium`, `high`; no deploy needed (`convex/reasoning.ts`) |
| Retention | Claude: called directly on our own key, under Anthropic's standard API data policy, without zero data retention. Anthropic deletes API inputs and outputs within 30 days (privacy.claude.com, "How long do you store my organization's data") and its commercial terms do not train on API data. gpt-oss: `data_collection: "deny"` and `zdr: true`, so only zero-retention hosts serve it. The reader guide says so | — |
| Price ceiling | `$0.50 / $1.00` per million prompt/completion tokens (`MAX_PRICE`), sent on every OpenRouter request (gpt-oss answers and the Exa web lookup). Cerebras charges $0.35 / $0.75 for gpt-oss-120b, the most of the three hosts; a typical gpt-oss answer costs about half a cent. Claude's equivalent guard is the price table above | — |
| Cost | Claude is billed by Anthropic directly to our key; OpenRouter is not involved. On Claude Sonnet 5.5 an answer costs about 12 cents (measured 2026-10-23), so roughly $70 a month at about 20 answers a day, about twenty times what Claude Haiku 5.5 cost. Direct calls add 10% for US inference, and each Claude web lookup is a Claude Sonnet 5.5 call plus $0.01 a search: about 9¢ a lookup since it reads a page (measured on 2026-10-26: 8.6 to 9.5¢ and 6 to 10 s, one at 22 s, against 4.7¢ and 5.6 s before; about 32k input tokens, because the search results are read again after the page is fetched), so roughly $40 a month at about 15 lookups a day. gpt-oss (the last resort) and the Exa web lookup are billed to OpenRouter credits. A Claude generation's `$ai_total_cost_usd` in PostHog is computed from `CLAUDE_PRICES`; a gpt-oss one is OpenRouter's own `usage.cost` | — |

> **The 404 trap.** Two allowlists must overlap: the per-request `provider.only` above, and
> the allowed-providers setting on the **OpenRouter account itself**. If they do not overlap,
> OpenRouter returns 404 for every request rather than falling back to anything. A previously
> shipped default (`coreweave,gmicloud`, neither permitted on the account) took production
> chat down until it was corrected, when gpt-oss was the only model. Check this first if
> gpt-oss answers or Exa web lookups 404 after a deploy.
>
> Claude does not go through OpenRouter, so neither allowlist applies to it. A Claude failure
> does not take chat down either: the turn moves down the chain, so it shows up as errored
> `$ai_generation` events on the Claude model, answers served by `claude-sonnet-5-5` or
> `openai/gpt-oss-120b`, and `<model> failed; answering the rest of this turn on <next>` in
> the Convex logs.
>
> Note also that the provider pin names **companies, not regions** — a base slug matches all
> that provider's endpoints including regional variants. It is an allowlist chosen for US
> processing, not a hard geographic guarantee; OpenRouter's true region-locking is
> enterprise-only. The Claude route is not on that allowlist: it goes to Anthropic directly,
> and every request asks for US inference (`inference_geo: "us"`), which Anthropic reports
> back on each response.

### Switching Claude models

No pull request and no deploy: the models and their prices are Convex environment variables,
read on every question. This checkout is not linked to a Convex project, so name the
production deployment.

- **A model the code already prices** (Claude Haiku 5.5, Claude Sonnet 5.5): one command.

  ```bash
  npx convex env set ANTHROPIC_ANSWER_MODEL claude-sonnet-5-5 --deployment industrious-llama-331
  ```

- **A newly released model**: read its prices off
  [Anthropic's pricing page](https://platform.claude.com/docs/en/about-claude/pricing) (USD per
  million tokens, before the 1.1x for US inference), add them, then switch. Give `cacheRead`
  too when the page's cache-hit price is not 0.1x input. Setting `CLAUDE_PRICES_JSON` replaces
  its whole value, so list every extra model in it each time; the built-in prices always stay.

  ```bash
  npx convex env set CLAUDE_PRICES_JSON '{"claude-haiku-6":{"input":0.1,"output":0.5}}' --deployment industrious-llama-331
  npx convex env set ANTHROPIC_ANSWER_MODEL claude-haiku-6 --deployment industrious-llama-331
  ```

Then ask the site one question and check the `$ai_generation` event in PostHog: `$ai_model`
should be the new id and `$ai_is_error` false. A mistyped price shows up as a
`CLAUDE_PRICES_JSON … is ignored` line in the Convex logs, and the model is then refused
(`No price on file`), so the answer moves to the backup instead of costing more than
expected. Run `pnpm check:retention` with `ANTHROPIC_API_KEY` set to confirm a new model
answers on US servers. Put a model that becomes the long-term default into `CLAUDE_PRICES` and
the `DEFAULT_*_MODEL` constants in `convex/claude.ts` at the next code change, so the setting
can be cleared.

### Rate limits

5 questions/day signed out, 100/day signed in, 500/day on Pro (constants in `convex/plan.ts`;
the UI imports the same ones). Pro is a separate bucket, `chatProPerDay`, not a bigger rate
on the free one, so upgrading mid-day starts a fresh Pro allowance. Which bucket applies is
decided only in `limitChatQuestion` (`convex/rateLimits.ts`), from the stored `users.plan`.
Fixed windows (all tokens granted at window start, no carry-over) aligned to midnight US
Eastern. The signed-out limit is keyed to an
httpOnly, SameSite=Lax cookie `bic_bill_chat_session` holding a random UUID, 60-day lifetime.
OTP emails are separately limited to 5 per hour per address.

**The daily token is consumed before the model is called** — a mid-flight failure costs the
user that question. The rate limiter is the only spend cap on this path.

### Guardrails

| Script | Runs | Enforces |
| --- | --- | --- |
| `scripts/check-no-userid-args.ts` | `pnpm test` | No **public** Convex function accepts a `userId` argument — identity must come from `getAuthUserId(ctx)` |
| `scripts/check-metered-model-calls.ts` | `pnpm test` | In any module reading `OPENROUTER_API_KEY` or `ANTHROPIC_API_KEY`, every public `action`/`httpAction` calls `rateLimiter.limit` or `limitChatQuestion` |
| `scripts/check-no-committed-screenshots.ts` | `pnpm test` | No image or video outside `public/`, and nothing named like a screenshot anywhere. PR screenshots go in the pull request on github.com, never in a commit (AGENTS.md). Manifest screenshots, when built, go in `public/manifest-screenshots/` and pass only while `app/manifest.ts` references them |
| `scripts/check-type-floor.ts` | `pnpm test` | No text size under 13px (`text-[0.7rem]`, `fontSize: 10`) and no font size or line height in px (`text-[13px]`, `leading-[28px]`) in `app/`, `components/` or `lib/`, so every size follows the reader's browser font setting. The share images in `lib/og/` may use px but not go under the floor. The one sanctioned exception is `.label-eyebrow`'s 0.75rem (12px) capitals, defined once in `app/globals.css` (brand.md, "Type floor") |
| `scripts/check-compiled-css.ts` | `pnpm test` | The compiled stylesheet is valid: no arbitrary media variant (`[@media(...)]:`) stacked under another variant such as `touchable:` (Tailwind 3 wrote it in a shape the dev compiler could not parse, which dropped every style on the site; kept under Tailwind 4 as a guard), no unknown at-rule, no `undefined` |
| `pnpm check:touch [url] [/paths] [--width=820] [--shots=dir]` | Manual, needs a running site and Playwright | Every tap target at 390px with touch on is at least 44px either way, measured by hit-testing outwards from its centre (`.touch-hit` counts; a neighbour's target covering it does not), and no target's centre lands on a different target (that fails even when exempt, and names the one on top). Exempt from the size: links and dotted Terms in running text, and charts marked `data-touch-exempt`. `--shots` saves each page with every target outlined. `components/brand/touch-targets.test.ts`, in `pnpm test`, keeps the pieces it relies on in place (`.touch-hit`'s 24px under a mouse and 44px on touch, and the shared links and toggles that carry it). See "Input, not width" in `documentation/brand.md` |
| `pnpm check:retention` | Manual, needs a key | Whether the retention flags still leave any provider able to serve, for gpt-oss-120b **and every fallback** in `OPENROUTER_FALLBACK_MODELS`. Not the Claude route, which is called directly under Anthropic's standard retention (see Retention above) |
| `pnpm check:web-citations` | Manual, needs a key | Whether the web lookup still returns the citations the code parses |
| `pnpm check:grounding` | Manual, needs a key | End-to-end: drives the real prompt, tools, production's opening (bills and topics described, the topic list fetched) and resolver against the live model with fixtures, and fails if the model invents a co-sponsor count, cites nothing real, leaks a raw marker, reaches for the web when our own data answers, names a row of an unsorted result as the newest, or names one newest measure without saying others share its date. Its fixture serves a sort the way production does (`sortBlockedBy`), so a whole-Congress "most recent" comes back in order. Its "today" is pinned to the day the fixture was read from production (`TODAY` in the script), because a snapshot read against the real date ages: a week on, "has anything moved this week?" had a true answer of no in the gate alone. It grades Claude (the production answer model, on `ANTHROPIC_API_KEY`, through the same request code in `convex/claude.ts`) and does **not** fall back: a Claude failure is a finding, not a pass on gpt-oss's behalf |

Re-run the three manual probes whenever the model or provider pin changes. Their defaults
cannot drift from production: the Claude models and request come from `convex/claude.ts`
itself, `scripts/check-grounding.ts` exports `DEFAULT_MODEL`, `DEFAULT_PROVIDERS`
(`cerebras,groq,amazon-bedrock`), `DEFAULT_FALLBACK_MODELS` and `MAX_PRICE` copied from
`convex/answer.ts` and sends the full production provider settings, and
`scripts/check-grounding.test.ts` (part of `pnpm test`) fails if those, or the defaults in
`check-web-citations.ts` and `check-provider-retention.ts`, differ from `convex/answer.ts`.

---

## Accounts and auth

`@convex-dev/auth` with two providers: **Google OAuth**, and **email + password** with a
6-digit code emailed through PostHog Workflows (see "Email" below) that expires in 15 minutes. Passwords must be ≥10 characters
with upper case, lower case and a digit, enforced server-side; they are stored only as a
scrypt hash by the library.

**An emailed code signs in only the account it was sent to.** The library looks a code up by
its value alone, across every account, and signs in as its owner; it never compares that owner
with the email typed beside the code unless the provider has an `authorize` check. Both of our
code providers (`codeProvider` in `convex/emailCodes.ts`) have one, comparing the typed email
with the account's, trimmed and lower-cased. Without it, a reader could redeem someone else's
pending sign-up code under their own email and land in that account (found 27 Oct 2026; the
password-reset flow had its own check in the library, sign-up verification did not). Since
library 0.0.97 (GHSA-hmvv-g278-4x95) the library also refuses a code whose typed email is not
exactly the account's, before `authorize` runs, so the forms' trimming and lower-casing is
required, not optional. `convex/emailCodes.spec.ts` runs the library's real redemption against two pending accounts.

**Google sign-in runs through billsincongress.com.** Google's account picker names the site
it will send the reader back to, and the library serves that return page, and the page that
starts the sign-in, on the Convex HTTP address. Readers saw "to continue to
industrious-llama-331.convex.site". With `CUSTOM_AUTH_SITE_URL=https://billsincongress.com`
in the Convex environment, the library puts our domain in both links instead, and
`app/api/auth/[...path]/route.ts` passes `/api/auth/signin/<provider>` and
`/api/auth/callback/<provider>` through to Convex unchanged: the redirect, its `Set-Cookie`s,
and on the way in only that provider's own sign-in cookies (`lib/auth-proxy.ts`). The
middleware must not touch the `code` on those two pages (`shouldHandleCode` in
`middleware.ts`): it swaps any `?code=` for a session, and Google's reply carries Google's
code, so taking it ends every Google sign-in with no session. Google Cloud's OAuth client must
list `https://billsincongress.com/api/auth/callback/google` as an authorized redirect URI;
the old `https://industrious-llama-331.convex.site/api/auth/callback/google` stays listed so
removing the variable is an instant rollback. Tested in `lib/auth-proxy.test.ts`.

Sessions last **60 days** (both total and inactive), and the cookie `maxAge` in
`middleware.ts` must stay ≥ that value.

The header's account slot (`components/auth/user-menu.tsx`) is the avatar menu when signed
in. Signed out, it guesses from this browser alone: once the slot has seen a signed-in reader
it sets `localStorage.bic_known_account = "1"` and keeps it after sign-out, and a device with
the flag is offered only **Sign in**. Any other device gets **Sign in** and **Sign up** (Sign
up alone on phones), and on `/sign-in`, `/sign-up` or `/forgot-password` the slot offers only
the other form. Each link carries `?redirect=` back to the current page (none from `/`, so the
forms' default, `/account`, applies); the logic and its tests are `lib/auth-cta.ts`. There is
no server lookup: the server cannot tell a signed-out visitor has an account without
identifying them, and the flag holds no email or id.

**The welcome.** A brand-new account sees one "Thank you for joining" dialog
(`components/auth/welcome-new-user.tsx`, mounted in `app/layout.tsx`). The sign-up form and the
Google button set `sessionStorage.bic_signup_celebration_pending` before the account exists;
once signed in, the dialog opens only if that flag is present, the account is under ten minutes
old, and `localStorage` has no `bic_joined_celebration_seen:<user id>` for it, which it then
sets. So it shows once per account per browser, never to a returning reader. It sends
`welcome_modal_shown`.

A free account gets you three things: bookmarking bills (the account page lists the most
recent 200), saved conversation history, and the higher daily question allowance. Pro, the
one paid plan, adds bill alerts and a higher allowance still — see the next section.

### Profile photos

A reader's avatar (header, account page, Welcome to Pro) shows, in order: the photo they
uploaded, else their Google picture, else their initials. `users.currentUser` resolves it into
`avatarUrl` and `avatarSource` (`convex/avatars.ts`, `avatarFor`).

- **Where they live:** Convex file storage, on the same deployment as everything else. No
  separate bucket. A photo is about 20–60 KB, so storage cost is negligible.
- **Made small in the browser** (`lib/avatar-image.ts`): the picked file is decoded once (EXIF
  orientation honoured), shrunk to a working copy no longer than 2,048px, framed in the crop
  dialog (`components/account/avatar-editor.tsx`: drag, pinch, wheel, slider, arrow keys), then
  cut to a 512px square and encoded as WebP at quality 0.82 (JPEG on browsers that cannot
  encode WebP). The original never leaves the device. Files over 50 MB are refused unread.
- **Upload:** `generateUploadUrl` (signed in, 20 an hour per reader, `avatarUploadPerUser`)
  returns a one-time URL; the browser POSTs the file there, then calls `setAvatar`, an action
  that refuses anything over 512 KB from the storage metadata (`uploadSize`, before reading a
  byte: an upload URL takes a file of any size), then reads the first bytes and refuses anything
  that is not really a WebP, JPEG or PNG — the upload's Content-Type is whatever the client claimed, so it is not trusted.
  A refused file is deleted. `attach` then swaps it in and deletes the previous upload, and
  refuses a storage id another account already uses.
- **Who can see a photo:** the URL is only ever returned to its owner. It is an unguessable
  capability link — anyone holding the exact URL can load the image, as with a Google or Slack
  avatar URL, but nothing lists or indexes them.
- **Remove / Use Google photo:** Remove deletes the upload and sets `avatarHidden`, which is
  what keeps a removed Google picture from coming back: the auth library rewrites `image` at
  every Google sign-in, so the choice has to live in a field it does not touch.
- **Orphans:** an upload that is never attached (tab closed mid-save) is deleted by the daily
  `daily-avatar-orphan-sweep` once it is an hour old. The sweep deletes **any** stored file
  that neither a `users.avatarStorageId` nor a `feedbackPictures` row points at — photos and
  feedback pictures (see [Reader feedback](#reader-feedback)) are the only things in storage
  today. A feature that stores other files must teach `sweepOrphans` about them first.
- Tested in `convex/avatars.spec.ts` (ownership, replacement, removal surviving a Google
  sign-in, byte check, an oversized upload refused unread, rate limit, sweep, a feedback
  picture surviving the sweep) and `lib/avatar-image.test.ts` (crop geometry).

Deliberate hardening worth preserving:

- Sign-in failures are vague — wrong email and wrong password produce the identical message,
  so the form cannot enumerate registered addresses. Sign-up phrases its confirmation as
  "If this email can be used…" and advances to the verify step even on some errors, for the
  same reason.
- Post-sign-in redirects are restricted to an allowlist (`billsincongress.com`, `www`,
  same-origin paths, plus `localhost:3000` / `127.0.0.1:3000` for local development).
- No public function takes a `userId` — enforced by a guard on every test run.

**Password reset** is self-serve on `/forgot-password` (`components/auth/reset-password-form.tsx`).
The reader enters an email; the page runs the Password provider's `reset` flow, which emails a
6-digit code (`PasswordResetCode` in `convex/emailCodes.ts`, on the same `otpRequestPerEmail`
bucket as sign-up codes: five an hour per address). The reader then enters the code and a new
password (`reset-verification`); the library checks the code, stores the new hash, signs the
reader in and signs out every other session on the account, then sends them to `?redirect=`
(carried over from `/sign-in`) or `/account`.

A signed-in reader changes their password from **"Change password"** on `/account`
(`components/account/change-password-button.tsx`): the same form in a dialog, fixed to their own
address, so the emailed code stands in for the old password and a reader who has forgotten it
can still change it. The button shows only when `api.users.currentUser` reports `hasPassword`
(an `authAccounts` row with provider `password`); a Google-only account has no password to
change. Unlike `/forgot-password`, the dialog says when a code could not be sent (the
five-an-hour limit, or a failed request): the address is the reader's own, so there is nothing
to hide. Like sign-up, the request step
advances even when the server refuses — an address with no password account (a Google-only
account included) throws and one with an account does not — and every failed code gets the
same message. The "Forgot password?" link no longer carries the typed email in its URL, so
the address does not reach analytics through `$current_url`.

**Not built:** self-serve account deletion does not exist; deletion is
handled by emailing `hi@billsincongress.com`. The Privacy Policy says so plainly. Deleting
an account by hand must also delete its profile photo (`ctx.storage.delete` on
`avatarStorageId`), or the daily sweep will once the user row is gone.

---

## Email

Every email goes out through **PostHog Workflows** from `no-reply@mail.billsincongress.com`.
Three workflows, one per kind of email, all sharing that sender and one webhook secret: **sign-in
codes** (sign-up and password-reset codes), **bill alerts** (Pro digests; see "How alerts
work") and **billing** (Pro plan changes; see "What the reader sees, state by state"). The
bullets below describe the sign-in codes; alerts and billing work the same way except where
those sections say otherwise.

- **The site writes the email; PostHog only delivers it.** `convex/codeEmail.ts` renders the
  subject, plain text and HTML (letterhead in `convex/emailStyle.ts`), and
  `convex/posthogEmail.ts` POSTs them to the workflow's webhook. The workflow is one email
  step that places those fields with Liquid's `| raw` filter (without it PostHog
  HTML-escapes them). To change the wording, edit the code, not the workflow.
- **The webhook needs a password.** Its trigger requires `Authorization: Bearer
  <POSTHOG_EMAIL_WEBHOOK_SECRET>` and rejects anything else with a 401, so the URL alone
  cannot be used to send mail as the site.
- **Sent inline, not queued.** The code is posted from the sign-in request itself, so a
  failure reaches the reader as "Could not send verification email." at once.
- **Transactional, untracked.** The step's message category is transactional (sent even to
  someone who opted out of other mail, no unsubscribe header) and open/click tracking is
  off: no pixel, no rewritten links.
- **Works with remote content blocked.** No images, web fonts or remote CSS; the code is
  text. `convex/codeEmail.test.ts` checks this.
- **Sending allowance.** PostHog caps each project's daily sends while it builds a sending
  reputation (a new project starts at 100 a day). Above the cap, emails wait rather than
  fail, which for a sign-up code means a late code. See
  [Sending reputation](https://posthog.com/docs/workflows/sending-reputation).
- **DNS** (Cloudflare, added by PostHog's one-click Domain Connect): DKIM and the
  `_amazonses` verification record on `mail.billsincongress.com`, and the bounce domain
  `feedback.mail.billsincongress.com` (MX + SPF). PostHog sends through Amazon SES.
- **What PostHog keeps.** The request is not ingested as an analytics event (the workflow has
  no "Capture event" step), but each run's trigger payload is stored in the workflow's
  Invocations tab: recipient, subject, text and HTML, so **the code itself**. Anyone with
  access to the PostHog project, including AI agents working through `posthog-cli` or the
  PostHog MCP, can read a code there while it is valid (15 minutes, single use, 5 requests an
  hour per address). This was already true of Resend, whose dashboard keeps every sent email's
  body; it is a property of handing the email to any sending service. Keep PostHog project
  membership as tight as Convex's.
- **Bounces and delivery** are recorded only in the workflow's Metrics tab; per-send step
  traces are in its Logs tab, and each send's full payload in its Invocations tab (above). No
  `$workflows_email_*` events reach the event stream, because the PostHog project setting
  "Capture email engagement events" (Settings → Workflows → Engagement events;
  `workflows_config.capture_workflows_engagement_events`) is off. In the 30 days to 1 Oct 2026
  the metrics show sign-in codes 7 sent and 7 delivered (one soft bounce on 30 Sep), billing 2
  sent and 2 delivered; the alerts workflow has never sent one. See
  [analytics.md](analytics.md).

---

## Pro: billing and bill alerts

### How a reader becomes Pro

1. A subscribe button → `billing.startCheckout({interval})`. The buttons are on `/pro` and in the
   Pro dialog a bill page opens (both from `components/pro/plan-compare.tsx`). The action creates (once) a Stripe customer tagged `metadata.app = "billsincongress"`,
   links it on `users.stripeCustomerId`, and returns a hosted Checkout URL. The subscription is
   tagged with the same `app` and the reader's `userId`. Checkout accepts Stripe promotion codes
   (`allow_promotion_codes: true`), so a coupon made in the Stripe dashboard can be given out as
   a code with no change here.
   **No double billing:** Stripe Checkout will sell a customer the same subscription twice,
   and `users.plan` lags payment by the seconds the webhook takes. So before creating a
   session the action asks Stripe (not our row): a live subscription tagged for this site
   refuses the request (`ALREADY_PRO`; `SUBSCRIPTION_NEEDS_ATTENTION` when it is unpaid or
   paused, which the billing portal fixes; `PAYMENT_PENDING` while a first payment is
   incomplete). After creating the new Checkout page it closes every OLDER open one for this
   site, so however many tabs race, exactly the newest stays payable (three simultaneous calls
   against the sandbox: one open, two expired). If two payments still land, the webhook logs
   `DUPLICATE_SUBSCRIPTION …`; cancel and refund one in Stripe.
   The customer is created without an idempotency key of our own (a key made Stripe replay a
   customer deleted minutes earlier); racing calls each create one, the first link wins, and the
   loser deletes its empty customer.
2. Stripe calls `POST https://<deployment>.convex.site/stripe/webhook`.
   `billing.handleStripeWebhook` verifies the signature, records the event id in
   `stripeEvents` (a redelivery is acknowledged and skipped), then **re-reads the subscription
   from Stripe** rather than trusting the event body, because events arrive out of order.
3. `billing.applySubscription` writes the plan: `active`, `trialing` and `past_due` are Pro
   (`past_due` keeps Pro while Stripe retries the card); everything else is free. An old
   subscription ending cannot downgrade a reader who is on a newer one.
4. The success URL only waits for that write; the page updates live when it lands. Visiting it
   by hand grants nothing. It is `/account?checkout=success`, or `/bills/<id>?checkout=success`
   when the checkout started from that bill's Pro dialog (`startCheckout` takes an optional
   `billId`; `checkoutReturnUrls` in `convex/billing.ts` accepts only letters and digits and
   otherwise falls back to the account page). The cancel URL is `/pro?checkout=canceled`, or
   the bill with `?checkout=canceled`.

"Manage billing" on `/account` opens the Stripe customer portal (`billing.openBillingPortal`)
for card changes, switching monthly/yearly, cancelling, undoing a cancellation, and invoice
history. `startCheckout` and `openBillingPortal` share a rate limit of 20 an hour per reader
(`billingActionPerUser`): each makes several Stripe calls, and Stripe's API rate limit is shared
with the webhook's re-reads.

### What the reader sees, state by state

`planCardView` (`lib/pro.ts`, tested in `lib/pro.test.ts`) decides the plan card on `/account`
for every subscription state, and `billingNotice` (`convex/plan.ts`) decides which email a change
sends. The emails are rendered in `convex/billingEmail.ts` and go out through the "Bills.Congress:
billing" PostHog workflow (transactional, untracked), queued by `applySubscription` in the same
transaction that records the new plan, so a redelivered or out-of-order webhook that changes
nothing sends nothing.

| State (Stripe status) | Plan | Account page says | Buttons | Our email on entering it |
| --- | --- | --- | --- | --- |
| Never subscribed | Free | The pitch | See Pro | — |
| Back from Checkout, webhook not in yet | Free | "Payment received — confirming…"; after a minute, a plain warning with the support address | none | — |
| `active` | Pro | "Renews <date>." | Manage billing | Welcome (or "Welcome back" after an earlier subscription) |
| `active`, cancel at period end | Pro | "Cancelled. You keep Pro until <date>…; renew under Manage billing" | Manage billing | "Your Pro plan ends on <date>" |
| cancellation undone | Pro | "Renews <date>." | Manage billing | "Your Pro plan will keep renewing" |
| `past_due` (renewal failed, Stripe retrying) | Pro | Warning: update your card | Manage billing | "Your Pro payment didn't go through" (once, not per retry) |
| `canceled` | Free | "Your Pro plan has ended. The bills you follow are still saved…" | Manage billing (invoices), Subscribe again | "Your Pro plan has ended" (or "…: payment didn't go through" when it followed `past_due`) |
| `unpaid` | Free | Warning: update your card to restore Pro | Manage billing | "…has ended: payment didn't go through" |
| `paused` | Free | "Pro is paused. Resume it under Manage billing." | Manage billing | "Your Pro plan is paused" |
| `incomplete` (first payment processing) | Free | "Still being confirmed…" | Manage billing | — |
| `incomplete_expired` | Free | "Your last checkout didn't finish… you weren't charged" | Subscribe again | — (it failed in front of the reader) |

`/account?checkout=success` (Stripe's return link) is read once and then removed from the address
bar, so the card says "confirming" until the webhook lands — also for a returning subscriber whose
old subscription had ended — and a reload or bookmark cannot repeat it. The page updates live when
the plan is recorded.

**The welcome.** The moment the page sees the plan turn Pro after that return (the moment
`pro_activated` fires) it celebrates once: three seconds of confetti in the six topic colours
(one canvas, no dependency, nothing under reduced motion) and a "Welcome to Pro" dialog with the
reader's avatar in the Pro ring and two next steps, follow a bill or ask a question. Both files
(`components/pro/welcome-to-pro.tsx`, `confetti.tsx`) are loaded only then. The success URL alone
never celebrates, and because the parameter is gone from the address a reload does not either.
From then on the Pro mark (brand.md, "Pro") shows the plan: the spectrum ring around the avatar in
the header and on `/account`, and a Pro pill in the account menu.

On a bill page the follow button reads **"Email me updates"**, **"Emailing you updates"** (Pro,
following) or **"Updates paused"** (following, but Pro has ended; a click unfollows). A reader
not on Pro who presses it gets the Pro dialog (`components/pro/pro-dialog.tsx`) over the bill:
Free and Pro side by side and the two subscribe buttons. The reader comes back to that bill
from every branch, read from `window.location` so the page stays static, and dropped from the
address once read. The two `checkout` returns count only when this tab started a checkout for
this bill: the dialog writes `{ billId, at }` to session storage (`bic-checkout-bill`) before
going to Stripe, and the bill page reads and clears it (`takeCheckoutBill` in
`components/pro/plan-compare.tsx`), ignoring a marker more than an hour old, so a checkout
abandoned in this tab does not match a `?checkout=` link opened hours later. A link someone shares with `?checkout=success`
on it does nothing, so it cannot follow a bill for a Pro reader or replay the welcome.

- `?upgrade=1`: back from signing in (a signed-out reader who pressed Subscribe). The dialog
  opens again, unless the account turns out to be Pro already.
- `?checkout=canceled`: the dialog opens again with "Checkout was canceled. You have not been
  charged."
- `?checkout=success`: a line under the button says the payment is being confirmed. When the
  webhook makes the plan Pro, the page follows the bill (the thing the reader pressed the
  button for) and shows the same Welcome to Pro celebration as `/account`, its first step
  reading "You're following this bill". After a minute without the webhook the line says so
  and gives the support address, as the account page does.

`/pro?bill=<id>` (the older route) still works and sends Stripe back to that bill.

**Stripe sends the money emails, we send the plan emails.** In the Stripe dashboard (live, and
the sandbox for testing) turn on, under Settings → Business → Customer emails, **Successful
payments** and **Refunds**, and under Settings → Billing → Subscriptions and emails, **Send
emails about expiring cards**. Leave **Send emails when card payments fail** off: our
"payment didn't go through" email covers it, and both would mean two emails for one failure.
Stripe does not email a cancellation or a start of service, which is why those are ours.

**Operating notes** (each checked against the sandbox):

- **A refund does not end Pro.** Refunding a payment leaves the subscription active in Stripe, so
  the reader keeps Pro. To take Pro away, cancel the subscription too.
- **To give someone Pro for free**, create the subscription in Stripe with metadata
  `app = billsincongress` and `userId = <their users _id>` (a 100%-off coupon makes it free).
  A subscription without that tag is ignored, by design.
- **Don't use "pause payment collection"** on a subscription: it keeps the status `active`, so
  the reader keeps Pro while paying nothing. Cancel instead.
- **A subscription whose `userId` matches no account** (the account was deleted) changes nothing
  and logs `Stripe subscription … matches no user`; cancel it in Stripe.

**A customer deleted in the Stripe dashboard** (for example on an account-deletion request)
arrives as `customer.deleted`; the webhook drops the link (`_forgetCustomer`) so "Manage
billing" does not open a portal for a customer that no longer exists and a later Subscribe
creates a new one. Stripe does not promise order: an ending subscription processed after
`customer.deleted` does not re-link the customer (only a Pro-granting subscription links one).
If the webhook is missed entirely, `startCheckout` and `openBillingPortal` both check the
customer still exists and drop a dead link themselves. To delete a reader's account: cancel their subscription in Stripe (or delete
the Stripe customer), then delete the account rows.

**Stripe account: OffGrid LLC** (`acct_1UJKPkCylyXxQEhV`, in the BillsInCongress Stripe
organization). Live objects created 24 Sep 2026; prices changed to $5 / $50 on 25 Sep 2026:

| Object | Id |
| --- | --- |
| Product "Bills.Congress Pro" (statement descriptor `BILLS.CONGRESS PRO`) | `prod_VJzZRmXYFrvxUJ` |
| $5 / month, lookup key `bic_pro_monthly` (the product's default price) | `price_1UJeoOCylyXxQEhVxLE9kENu` |
| $50 / year, lookup key `bic_pro_yearly` | `price_1UJeoQCylyXxQEhVer6WDFbF` |
| Retired: $9 / month, $90 / year (archived; no subscriber was left on them) | `price_1UJLafCylyXxQEhVnVLQfDAr`, `price_1UJLaiCylyXxQEhVKHM2qBOx` |
| Customer portal (default configuration; cancel at period end, switch between the two prices above, card and invoice history) | `bpc_1UJLayCylyXxQEhVgXocv8a9` |

OffGrid may sell other products from the same account, so everything this site creates is
tagged `app: billsincongress` and the webhook ignores any subscription without that tag. Do not
look customers up by email: a customer of another product with the same address is not the
same billing relationship.

**Sandbox: "BillsInCongress sandbox"** (`acct_1UJKPqEGs4LR10Cz`), a mirror for testing with
test cards:

| Object | Id |
| --- | --- |
| Product "Bills.Congress Pro" | `prod_VJzeUBTaHapQOm` |
| $5 / month, `bic_pro_monthly` | `price_1UJemuEGs4LR10CzLrEgipya` |
| $50 / year, `bic_pro_yearly` | `price_1UJemwEGs4LR10Czu49TyvOS` |
| Retired: $9 / month, $90 / year (archived) | `price_1UJLfPEGs4LR10CzBQpz8c0b`, `price_1UJLfREGs4LR10CzYflxinhl` |
| Customer portal (default) | `bpc_1UJLfaEGs4LR10CzowgZUaBD` |

**Changing the price.** A Stripe price cannot be edited, so a new price means, on both accounts:
create the new price with the same lookup key (`transfer_lookup_key`), make it the product's
default, put the new pair in the portal configuration's `subscription_update.products`, set the
`STRIPE_PRICE_PRO_*` env vars, change `PRO_PRICE_USD` in `lib/pro.ts` (the /pro page reads it) and
the prices in `README.md` and `documentation/reader-guide.md` (typed by hand), and only then archive the old prices — Checkout refuses an archived price, so
archiving first breaks Subscribe. Anyone still on an old price keeps paying it until they
switch in the portal; `billing.status` reads any price that is not the yearly env var as
monthly, so a reader left on an old *yearly* price would show as monthly.

Checked against the sandbox on 24 Sep 2026, end to end through a local backend (the site, the
webhook handler re-reading real sandbox subscriptions, and the emails): Checkout opens with the
reader's email and the right price; a paid subscription records Pro; the portal's cancel (which
sets `cancel_at`, not `cancel_at_period_end`) and its undo both land with the right email; a
monthly → yearly switch records the new interval and sends nothing; an immediate cancel ends Pro
once, and a redelivered event sends nothing more; a second `startCheckout` expires the first
open Checkout page; a forged signature is a 400.

What that run changed:

- **Portal plan switches restart the billing date** (`subscription_update.billing_cycle_anchor:
  "now"`, both accounts). With `"unchanged"`, switching monthly → yearly under Stripe's
  flexible billing mode quoted **$171 due today** instead of $81 ($90 less the unused month, at the prices of the time).
- **A stored customer that no longer exists is replaced** (`customerExists` in `billing.ts`):
  a reader whose Stripe customer was deleted with the webhook missed, or created on the other
  Stripe account, got "No such customer" on Subscribe instead of a checkout page.
- **Billing dates show in US Eastern time** on the account page and in the emails. Stripe's
  own pages use the Stripe account's timezone, so set **Settings → Business → Account details →
  Time zone** to Eastern on both accounts; otherwise Stripe says a renewal is the 25th while we
  say the 24th (a renewal at 00:58 UTC is 8:58 PM Eastern the day before).

Also worth knowing: Checkout offers Stripe's dynamic payment methods (card, Link, Klarna, Cash
App Pay, Amazon Pay here). A slower method can leave a subscription `incomplete` for a while;
the account page and `refuseSecondSubscription` handle that. The portal lets a reader change the
email Stripe bills to; receipts follow that address, our emails follow the account's.

### How alerts work

`Email me updates` on a bill page (`components/bills/bill-alert-button.tsx`) calls
`alerts.toggle`. Following needs Pro and an email address, and is capped at 100 bills;
unfollowing always works, even after Pro lapses. A new alert's watermark starts at the bill's
current state, so the first email reports only what happens next.

Every day at 11:00 UTC `alerts.runDigests` pages through `billAlerts` and schedules one
`alerts.sendDigestForUser` per reader. That mutation:

- skips readers no longer on Pro. Their list and watermarks are kept as they were, so on
  resubscribing the first digest catches them up on everything that moved while Pro was off
  (still at most 8 actions per bill, with "and N earlier new actions on the bill page"), and
  later digests go back to one day's news;
- reads a followed bill's actions only when `bills.latestActionDate` is on or after the
  watermark, or its stage changed;
- decides what is new with `newActionsSince` (`convex/alertDigest.ts`): later-dated actions,
  plus same-day actions whose fingerprint the watermark has not seen. Actions are re-inserted
  on every sync (`upsertBillActions` deletes and rewrites them), so `_creationTime` is useless
  here; the fingerprint is `date + whitespace-collapsed text`, which also collapses the
  duplicate House/LoC listing of one floor action;
- schedules at most one email (`email.deliver`) and advances the watermarks **in the same
  transaction**: a scheduled function exists only if its transaction commits, so a bill is
  never reported twice and never marked reported without an email queued. `deliver`
  renders nothing; it POSTs the finished digest to the "Bills.Congress: bill alerts" workflow
  (see [Email](#email)) and retries twice, 1 and 10 minutes later, only when PostHog is
  unreachable or answers 429/5xx. A timeout after PostHog accepted could in principle send one
  digest twice; that is preferred over dropping it.

**A stage move reads in the measure's own words.** An adopted House resolution is emailed as
"H.Res. 77 agreed to by the House", with a three-step track filled to the end; a concurrent
resolution "agreed to by both chambers" on four steps. A stage off the measure's road, or an
unrecognised code, reads "Status updated" with neutral ink and an empty track.

**A heavy day stays one readable email.** Bills are listed status changes first, then by number
of new actions. Up to 12 are shown in full (up to 8 actions each); every other changed bill gets
one line (title shortened to 110 characters) with its link under "Also moved". If the HTML would pass 80 KB, fewer are shown in full.
Gmail clips a message over ~102 KB (hiding the unsubscribe link) and PostHog refuses a request over
500 KB; 100 bills with 10 actions each measured 432 KB before this cap and 79 KB after.

Two ways to stop alerts, and they are not the same:

- **The footer link** ("Stop all bill alert emails") goes to `/alerts/unsubscribe?token=…`, a
  page with a button that posts to `/api/alerts/unsubscribe`. The token is
  `<userId>.<HMAC-SHA256>` under `ALERTS_UNSUBSCRIBE_SECRET` — no table, unforgeable, and
  rotating the secret voids every link. It deletes all of the reader's `billAlerts` rows.
- **The mail client's own unsubscribe button.** PostHog cannot set custom headers, so the
  `List-Unsubscribe` header is PostHog's: the alerts workflow sends as a *marketing* message,
  and a one-click unsubscribe puts the address on PostHog's opt-out list. PostHog then skips
  every later alert to it. Our `billAlerts` rows are **not** touched, so the account page still
  lists the bills; the reader simply stops getting mail. Re-following does not lift a PostHog
  opt-out — remove it under Workflows → Opt-outs.

Digests and sign-in codes share one PostHog sending allowance (a new project starts at 50 an
hour and 100 a day; see [Email](#email)). Emails over the cap wait, so a large digest run can
delay a sign-up code. Ask PostHog support for a higher tier before the list of Pro readers
grows past a few dozen.

### Setting it up (per deployment)

1. Stripe: the Pro product and its two prices exist on OffGrid LLC (table above). Set their
   ids as `STRIPE_PRICE_PRO_MONTHLY` / `STRIPE_PRICE_PRO_YEARLY`.
2. Stripe: add a webhook endpoint `https://<deployment>.convex.site/stripe/webhook` for
   `checkout.session.completed`, `customer.subscription.created`, `.updated`, `.deleted`,
   `.paused`, `.resumed` and `customer.deleted`; set its signing secret as
   `STRIPE_WEBHOOK_SECRET`. Turn on the customer emails listed above.
3. Stripe: the customer portal is configured (table above) and is the account default, so
   `STRIPE_PORTAL_CONFIGURATION` can stay unset.
4. PostHog: the "Bills.Congress: bill alerts" workflow exists (same sender and webhook secret as
   the sign-in codes; see [Email](#email)). Enable it and set its webhook URL as
   `POSTHOG_EMAIL_ALERTS_WEBHOOK_URL`. Generate `ALERTS_UNSUBSCRIBE_SECRET` (any long random
   string).
5. PostHog: enable the "Bills.Congress: billing" workflow and set its webhook URL as
   `POSTHOG_EMAIL_BILLING_WEBHOOK_URL`. Plan-change emails are not gated by the next step: they
   fire only on a real Stripe event for that deployment's own Stripe account.
6. Set `ALERT_EMAILS_LIVE=true` **only on production**. Without it `email.deliver` logs and
   skips every alert send, so a dev deployment holding copies of real users can never mail them.

### Operations

```bash
pnpm exec convex run --prod alerts:runDigests '{}'                   # run today's digests now (idempotent per day)
pnpm exec convex run --prod alerts:sendDigestForUser '{"userId":"…"}'
pnpm exec convex run --prod billing:applySubscription '{…}'          # repair one plan by hand
```

Delivery status (sent, bounced, spam complaint) is recorded only in the alerts workflow's
Metrics tab (engagement-event capture is off; see [Email](#email)); failed hand-offs to PostHog are in the Convex logs for
`email:deliver`. Webhook history is in `stripeEvents`; a `failed` row is retried by
Stripe automatically.

---

## Reader feedback

Three ways for a reader to tell us something, all drawn by the site and all sent to PostHog.
The third, **"Was this answer right?"** under every finished answer, is an event
(`answer_rated`), not a survey; it is described under
[Recording and the wrong-answer loop](#recording-and-the-wrong-answer-loop). The other two are
answered into PostHog's **Surveys** tab. Each is a PostHog survey of type `api`: PostHog stores the questions
and the answers, the site draws the form. The ids live in `lib/feedback/surveys.ts`; the events
are PostHog's own `survey shown` / `survey dismissed` / `survey sent`, sent through
`lib/analytics.ts` (see analytics.md, "Feedback and surveys").

**The Feedback box** (`components/feedback/`). "Feedback" in the header from `lg` up opens a
popover under the button; below `lg` the header has no room, so phones open it from the menu
sheet ("Send feedback") and every width below `lg` from the footer's link row, both as a dialog.
Inside: Issue or Idea, then the message, an optional picture (button, or paste a screenshot
into the box), Send, and "Thanks — we read every one.", which closes itself after 2.5 seconds.
The answer is one `survey sent` for the "Feedback" survey: the kind, the message, and the
picture's link. PostHog adds the page URL and ties it to the session replay, which usually
shows the problem better than the words do. If PostHog is not loaded (no key, or the SDK
blocked) the box says so and offers the email address instead of pretending to send.

**Pictures** are the one part that needs Convex. `lib/feedback/picture.ts` redraws the picture
on a canvas in the browser, at most 1,600px on the long side, as WebP (JPEG where WebP cannot
be encoded), stepping down the quality and then the size until it is under 900 KB. That
shrinks it and drops everything that is not pixels, a photo's location included. It is then POSTed straight from the browser to `POST /feedback/picture` on the
deployment's `.convex.site` (`convex/feedback.ts`), which:

- accepts only this site's origins, plus `localhost` / `127.0.0.1` on any port (CORS, with an
  `OPTIONS` preflight route);
- refuses anything over 1 MB, and anything whose first bytes are not JPEG, PNG, GIF or WebP,
  storing the type it read rather than the type claimed, so the link can never serve a page
  or a script;
- refuses new pictures (503) while 500 are already kept (`MAX_STORED_PICTURES` in
  `convex/feedbackPicture.ts`). This is the real bound on storage, at most 500 MB: the
  origin check stops other websites' pages, not a script;
- shares one site-wide cap of 20 pictures a day (`feedbackPicturesPerDay` in
  `rateLimits.ts`): the endpoint is anonymous, so there is no reader to key it by. A script
  can spend it and block real pictures until the next day; the message still sends;
- stores the file, writes a `feedbackPictures` row, and returns `ctx.storage.getUrl()`.

That URL is unguessable but public, which is what lets PostHog show it. The daily
`daily-feedback-picture-purge` cron deletes each picture 180 days after it arrived. The row
matters beyond the purge: `avatars.sweepOrphans` deletes every stored file no user and no
`feedbackPictures` row points at, so a picture stored without its row would vanish within a
day. Until
`convex/` is deployed, pictures fail with "The picture didn't upload" and the message can
still be sent without one.

**"Did you find what you were looking for?"** (`components/feedback/found-it-prompt.tsx`,
mounted once in `app/layout.tsx`). A card in the bottom-right corner, stacked above the Ask
pill where there is one (`.found-it-prompt` in `app/globals.css`), on the reader's **third page of a visit**.
Yes sends and thanks; No asks "What was missing?" (optional) and sends. It stays away on
sign-in, sign-up, forgot-password, account, Pro and alert pages, while the ask panel is open, and for anyone who
opened the Feedback box this visit (`lib/feedback/visit.ts`). It shows once per browser
(`localStorage.bic_found_it_seen`, set when it appears) and only while PostHog has the survey
open; the survey's response limit of **1,000** ends it, which is the cap on free-plan usage.

> The prompt reads the survey with `posthog.getSurveys`, not `getActiveMatchingSurveys`. The
> latter also requires each survey's internal targeting flag, and this project's flags response
> does not carry survey flags (surveys are off in its remote config, since no PostHog-drawn
> survey exists), so it reports nothing as active. Checked on 29 Sep 2026.

Free-plan budget: PostHog's free tier is 1,500 survey responses a month across all surveys.
The site had about 5,000 visitors a month in September 2026, so the prompt should draw a few
hundred answers and the Feedback box a few dozen.

## Teacher sign-up test

Runs for four weeks from its merge (pull request #252). Students reach the site from Google Classroom, Canvas,
Teams and Schoology, sent by their teachers (about 250 in October 2026; they asked a fifth of
all questions). The test asks those teachers whether they want class tools, and whether they
would pay $50 a year for them, before any are built. Nothing on `/teachers` is for sale.

- **Ways in.** A visit whose first referrer is one of those platforms (`schoolSiteFor` in
  `lib/teachers.ts`, matched on the host only) sees a "Teaching with this?" line under the
  header on every page except `/teachers`, sign-in, account, billing and alert pages
  (`components/teachers/teacher-banner.tsx`, mounted in `app/layout.tsx`). It renders only in
  the browser, so the cached page every signed-out reader shares never carries it. The footer
  links to `/teachers?from=footer`, and the owner's emails to teachers link to
  `/teachers?from=email`.
- **Where answers go.** `teacherSignups.submit` adds one row to `teacherSignups` each time the
  form is sent, and never replaces one: anyone can type a teacher's address, so the owner's
  report groups rows by email and shows every version (`earlierSends`) rather than trusting the
  newest.
  The email and school are stored there and nowhere else: the analytics event carries only the
  multiple-choice answers, replay masks typed input, nothing is emailed, nothing is logged.
- **Limits.** 50 new emails a day for the whole site, since the form is public and anonymous; a
  resend of the same email has its own 10 a day and does not count. One person with a script
  can still use up a day's 50: watch `teacher_signup_failed` with reason `RATE_LIMITED`, which
  a real day of the test should never show.
- **No notification email.** The owner's scheduled check reads the table every two days and
  reports what is new, so no email carrying a teacher's address passes through PostHog
  Workflows (which keeps each send's payload). The read, from a checkout with the deploy key:

  ```bash
  pnpm exec convex run --prod teacherSignups:listSince '{"since": <ms since epoch>}'
  ```

- **The result.** At four weeks: 10 sign-ups, 3 who would pay, and 3 who take a 15-minute call
  mean build the class tools; fewer means drop them. The funnel is in analytics.md, "Teacher
  sign-up test". When the test ends, remove the line, the page and the events in one change
  (move the events to "Retired events"), and delete or keep the rows as the owner decides.

## Sharing and the installed app

### The Share button

Every bill page has a **Share** button opposite "All bills"
(`components/bills/share-bill-button.tsx`). On a touch-first device with a system share sheet
it opens that sheet (`navigator.share`: Messages, WhatsApp, Mail, AirDrop, Copy); everywhere
else it copies the link and the button reads "Link copied" for a moment, announced to screen
readers too. Desktop Safari and Chrome also implement `navigator.share`, but a desktop reader
pressing Share expects a link on the clipboard, so the sheet is kept for `(pointer: coarse)`.
Where the Clipboard API is missing or refuses, a hidden textarea and `execCommand('copy')` are
tried before the button says "Copy failed".

The link is always `billShareUrl()` in `lib/seo.ts` — the canonical
`https://billsincongress.com/bills/<billId>` — never `location.href`, so a reader who arrived
with a query string or a hash does not pass it on. In the installed app there is no address
bar, so this button is the only way to get a bill's link out. Every press is recorded as
`bill_share_clicked` with the method and whether the link went out; the share sheet does not
tell a page which app was chosen, so nothing records where it went.

### Link previews: the share cards

A link pasted into iMessage, WhatsApp, Slack, Discord, LinkedIn, X or an email client unfurls
into a **share card** drawn for that page. The home page, bill pages and the 42 hub pages
(status, chamber, topic) each have one; every other page (About, Learn, Pro) uses the generic
card from `app/layout.tsx` (`DEFAULT_OG_IMAGE`, `public/images/og-default.png`), which
`scripts/generate-og-image.ts` builds from `lib/og/generic-share-card.tsx` with the same frame
and embedded fonts — run it by hand after changing that card, commit the PNG, and bump the
`?v=` on `DEFAULT_OG_IMAGE.url` (`lib/seo.ts`), since the file keeps its name and platforms cache
by URL. It is also
what any card route sends when it cannot read its figures. Cards are drawn on request with
`next/og` (satori and resvg) from the record as it stands at that moment. The design rules,
including why a card never repeats the title or number the app already prints under it, are in
`documentation/brand.md`, "Share card".

| Page | Card | Route | Drawn from |
|---|---|---|---|
| A bill | The stage: glyph, name, "Stage n of 7", the seven-step track (for a resolution, "Agreed to…", "Stage n of 3" or "of 4", and its shorter track; for a proposed constitutional amendment, "Stage n of 5" on a track ending at "To the states") | `app/bills/[id]/share-image/route.tsx` | `lib/og/bill-share-card.tsx` |
| A status hub | "113 became law", out of all introduced, the track filled to that stage | `app/share-image/[...path]/route.tsx` | `lib/og/hub-share-card.tsx` |
| A chamber hub | The chamber's count, how many became law, its share against the other chamber | same | same |
| A topic hub | The topic's count and rank, beside the six largest topics as bars | same | same |
| The home page | The Congress's total and how many became law, beside one bar per stage that holds bills | `app/share-image/home/route.tsx` | `lib/og/home-share-card.tsx` |

- **Tags.** `generateMetadata` in `app/page.tsx` and `app/bills/[id]/page.tsx`, and `hubMetadata`
  in `app/bills/_hub/hub-view.tsx`, name the card for both `openGraph.images` and
  `twitter.images`, with width, height, type and alt text. Until the hub cards existed, a hub's
  page-level `openGraph` replaced the root one wholesale and hub links had no picture at all.
  Messaging apps read these tags from the `<head>`, which is why neither page may gain a
  Suspense boundary that streams metadata into the body.
- **Figures are complete or absent** (AGENTS.md, "Answer accuracy"). `lib/og/hub-share-data.ts`
  reads the current Congress (the one the hub page counts) and uses a `listCount` answer only
  when it is `exact`. The headline figure is required: without it the route sends the generic
  card. A chamber's "became law" is summed from its monthly rollup
  (`getChamberDeepBreakdown`) and used only when that rollup accounts for exactly the bills the
  page counts. A topic's rank is computed from all 33 topic counts, each exact, sorted here —
  not taken from `congressPolicyAreas`' stored order, which daily updates patch in place — and
  dropped, rather than guessed, if any count is a floor. That is 33 small Convex reads per topic
  render, once a day per topic thanks to caching. The home card calls `homeCongress`
  (`lib/congress.ts`), as `app/page.tsx` does: the newest Congress that holds any measure, read
  from the per-Congress totals. It was the constant 119 until 2026-10-14; the page and its
  card now move to a new Congress together once its first bills are synced.
- **Freshness.** A card states a status or a count, and both go stale. Each URL carries a design
  version and the figure it shows: `?v=<SHARE_CARD_VERSION>.<stage>` for a bill
  (`billShareImagePath`) and `?v=<SHARE_CARD_VERSION>.<count>` for a hub (`hubShareImagePath`) and
  `?v=<SHARE_CARD_VERSION>.<UTC date>` for the home page (`homeShareImagePath`: the home page
  does not fetch its figures for metadata, and they move once a day with the sync),
  both in `lib/seo.ts`. When the figure moves, the page names a new image URL, so no platform
  keeps an old one it cached by URL. The query only busts caches: the routes ignore it. Bump
  `SHARE_CARD_VERSION` whenever a card's design changes (2 was the stage-only redesign and the
  hub cards; 3 drew resolutions on their own road, ending at "Agreed to", from #156; 4, today's,
  draws a proposed constitutional amendment on its own road, ending at "To the states").
- **Caching.** All three routes (bill, hub and home) send `public, max-age=86400,
  s-maxage=86400, stale-while-revalidate=604800`, replacing `next/og`'s default of a year and
  `immutable`. The middleware leaves the bill route alone (`setsOwnCacheControl`); the hub and
  home routes sit under `/share-image`, outside `/bills`, where the middleware sets no cache
  policy at all.
- **Failures.** An unknown bill or hub is a 404. A failed lookup is a `307` to the generic card,
  sent `no-store`: a 404 there would be cached by crawlers as "this link has no picture" for as
  long as they like. `lookupBill` in `app/bills/[id]/get-bill.ts` keeps "no such bill" and "could
  not ask" apart; the bill page keeps them apart too (a 404 and the error page).
- **Fonts.** A Worker has no filesystem to read a `.ttf` from, and fetching one from Google on
  every render would put a third party in the path of every preview, so Newsreader (500, 600),
  Geist 500 and Geist Mono 500 are embedded in `lib/og/fonts.ts` as base64 TTF, subset to
  Latin-1 and common punctuation (~130 KB). `scripts/generate-og-fonts.ts` rebuilds that file
  (manual, needs `pip install fonttools`). A character outside the subset falls back to
  `next/og`'s bundled Geist Regular.
- **Satori is not a browser.** Every `<div>` with more than one child needs `display: flex`,
  text pieces must be one string, and a fragment's children are laid out in a row — so each
  card body is a real column. The size tests below cannot see layout: look at a rendered card
  after any change.
- **Cost.** About 100 ms of CPU and 60–90 KB of PNG per render. `next/og` added ~0.86 MB
  gzipped to the Worker (1.78 → 2.64 MB, measured with `wrangler deploy --dry-run` on
  2026-09-25), mostly resvg's WebAssembly. OpenNext's build swaps in `next/og`'s edge
  build for Workers (`patchVercelOgLibrary`); the routes were checked in local `wrangler dev`
  as well as `next start`.
- **Tests.** `lib/og/bill-share-card.test.ts` checks the stage wording and sizing and the
  versioned URL, and renders a PNG for every awkward bill (vetoed, an unknown stage, no sponsor).
  `lib/og/hub-share-card.test.ts` checks ordinals, ranking (by count; tied topics share a
  rank, never split by name into an order the data does not support; a topic outside the six), the share line, renders every card variant including the partial ones, and
  runs the loader against a stubbed service to prove a floor never reaches a card.
  `lib/og/home-share-card.test.ts` checks the stage rows (path order, empty stages dropped),
  refuses a breakdown that does not add up to the total, pins the card to the page's Congress,
  checks the dated URL, and renders the
  home card with and without its breakdown and the generic card.

A preview that has already been sent is a picture in someone's conversation: it does not
change when the bill moves. Only new shares, and platforms that re-read the page, see the new
stage.

### The installed app (PWA)

The site installs to a phone's Home Screen or a computer's dock and opens full screen.

- **Manifest** (`app/manifest.ts`): a fixed `id` so a later `start_url` change is not a new
  app, `scope`, standalone display, paper and ink colours, the 192 and 512 icons listed once
  as `any` and once as `maskable` (the app icon already keeps the chamber inside the maskable
  safe zone), and three shortcuts on a long press: All bills, Bills that became law, Your
  saved bills. iOS reads the name, the `apple-touch-icon` and `appleWebApp` from
  `app/layout.tsx`.
- **Service worker** (`public/sw.js`), registered in production only by
  `components/pwa/pwa-setup.tsx`. It has one job: when a page is opened with no connection,
  serve `public/offline.html` instead of the browser's error screen. It caches nothing else —
  every page, chunk and API call goes to the network as if it were not there — so it cannot
  hide a deploy behind a stale copy or fight skew protection. Navigation preload is on, so it
  costs a navigation no time. `public/_headers` serves both files `no-cache`.
  Cloudflare serves static HTML without its extension (`/offline.html` answers 307 →
  `/offline`), and a browser rejects a *redirected* response as the answer to a page load,
  so the worker stores a fresh copy of the page rather than the fetched response. Version 1
  cached the redirected copy and its offline page never showed in production; test offline
  behaviour under `wrangler dev`, not only `next start`, which does not redirect. If it ever
  grows a page or asset cache, deploy skew (`deploymentId` in `next.config.mjs`) has to be
  handled first. Bump `OFFLINE_CACHE` in it when `offline.html` changes.
- **"Install the app"** in the footer (`components/pwa/install-app-button.tsx`) appears only
  where it can act: on Chrome, Edge and Android once the browser has offered its install
  prompt (held in `lib/pwa.ts`, without `preventDefault`, so the browser's own install UI is
  unchanged), and on iPhone and iPad, where it opens a three-step "Add to Home Screen" dialog
  because iOS has no prompt to call. It is hidden once the site runs as the app.
- **Analytics.** Every event carries a `display_mode` super property (`browser` or
  `standalone`), and installs are recorded as `app_install_clicked` and `app_installed`
  (Chromium only; Safari sends no install signal).

Not done: push notifications (bill alerts stay email), offline reading of bills, and store
screenshots in the manifest. When they are added, they go in `public/manifest-screenshots/` (the one place the
screenshot guard allows them, and only while `app/manifest.ts` references each file).

## Environment variables

### Frontend / build-time

Inlined by Next at **build** time, so they must be present wherever `pnpm cf:build` builds
something that will be deployed. CI's pull request build leaves out the two Convex ones on
purpose (see [Database cost](#database-cost)).
`.env.example` ships the first five.

| Variable | If unset |
| --- | --- |
| `NEXT_PUBLIC_CONVEX_URL` | Convex client is `null`, `useConvexEnabled()` is false, the dashboard shows "Backend not connected", `/api/answer` returns 503 |
| `NEXT_PUBLIC_CONVEX_SITE_URL` | Falls back to `convexUrl.replace('.convex.cloud', '.convex.site')` |
| `NEXT_PUBLIC_POSTHOG_KEY` | `posthog.init()` is never called; every analytics helper silently no-ops |
| `NEXT_PUBLIC_POSTHOG_HOST` | Falls back to `https://us.i.posthog.com`. Production uses `https://t.billsincongress.com` |
| `CONVEX_DEPLOYMENT` | Convex CLI only — no `process.env` reference in app code |
| `DEPLOYMENT_ID`, then `WORKERS_CI_COMMIT_SHA` | Read by `next.config.mjs` for `deploymentId` (skew protection). Neither is set by our workflows, so the build uses `git rev-parse --short HEAD`; with no git either, skew protection is off |

All four `NEXT_PUBLIC_*` are also GitHub repo secrets, injected by `ci.yml` and `deploy.yml`.
`CLOUDFLARE_ACCOUNT_ID` is a literal in `deploy.yml`, not a secret. `CONVEX_DEPLOY_KEY` (the
production deploy key, created with `pnpm exec convex deployment token create`) is **not** a repo
secret: it is a secret of the GitHub **`Production` environment**, whose deployment-branch rule
admits `main` only. Two jobs name that environment: `deploy` in `deploy.yml` (to deploy the
backend) and `truth` in `accuracy.yml` (to copy the public tables). A job on any other branch,
including a pull request that edits a workflow to ask for the secret, gets nothing, because the
rule lives in repository settings, not in a file a branch can change. Within those jobs the key
is set only on the steps that need it (in `deploy.yml`, the backend deploy and the after-deploy
jobs), never on an install step. A repo-level secret would not
hold this line: a same-repo pull request runs its own edited workflow and can read any repo
secret.

### Convex deployment side

Set with `pnpm exec convex env set --prod`. Checked 5 Oct 2026, production has eighteen set:
`ALERTS_UNSUBSCRIBE_SECRET`, `ALERT_EMAILS_LIVE`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`,
`CONGRESS_API_KEY`, `JWKS`, `JWT_PRIVATE_KEY`, `OPENROUTER_API_KEY`, the
three `POSTHOG_EMAIL_*_WEBHOOK_URL`s, `POSTHOG_EMAIL_WEBHOOK_SECRET`, `POSTHOG_KEY`, `SITE_URL`,
both `STRIPE_PRICE_PRO_*`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. That check predates
the direct Claude API (October 2026), which adds `ANTHROPIC_API_KEY`: without it every answer
runs on gpt-oss. `OPENROUTER_CLAUDE_MODEL` is no longer read; delete it if it is set. The optional
`ANTHROPIC_ANSWER_MODEL`, `ANTHROPIC_BACKUP_MODEL`, `ANTHROPIC_WEB_MODEL`, `OPENROUTER_MODEL`, `OPENROUTER_PROVIDERS`, `OPENROUTER_FALLBACK_MODELS`, `OPENROUTER_REASONING`,
`POSTHOG_HOST`, `POSTHOG_PERSONAL_API_KEY` (until the owner sets it; see "Answer prompt"),
`POSTHOG_APP_HOST`, `POSTHOG_PROJECT_ID` and `STRIPE_PORTAL_CONFIGURATION` are unset, so their defaults apply.
`OPENROUTER_PROVIDERS` held `deepinfra,amazon-bedrock` until 5 Oct 2026; left in place it would
have overridden the new default and kept answers on the slow host. An `ANTHROPIC_*` or
`OPENROUTER_*` variable set in production silently wins over the code, so check this list after any model change. `CONVEX_SITE_URL` is provided by
Convex itself (`convex/auth.config.ts` reads it) and is never set by hand.
`CUSTOM_AUTH_SITE_URL` (November 2026) moves Google sign-in onto billsincongress.com.

| Variable | Purpose | Default if unset |
| --- | --- | --- |
| `CONGRESS_API_KEY` | Congress.gov v3 | Throws `"CONGRESS_API_KEY not configured"` |
| `ANTHROPIC_API_KEY` | The site's own Claude API key: Claude Sonnet 5.5, Claude Haiku 5.5 and the Claude web lookup, called directly on `api.anthropic.com` | Every answer runs on gpt-oss, with an error logged on every question; with `OPENROUTER_API_KEY` also unset, AI returns "not configured" |
| `ANTHROPIC_ANSWER_MODEL` | The answer model, tried first. Set it to an empty string to skip it | `claude-sonnet-5-5` |
| `ANTHROPIC_BACKUP_MODEL` | Tried when the answer model fails. Set it to an empty string to skip it; both this and `ANTHROPIC_ANSWER_MODEL` empty answers on gpt-oss alone, the instant rollback (a Convex env change rather than a deploy). A model with no price (in `CLAUDE_PRICES` or `CLAUDE_PRICES_JSON`) is refused | `claude-haiku-5-5` |
| `ANTHROPIC_WEB_MODEL` | The model behind the web lookup, with Anthropic's web search tool. Set it and `ANTHROPIC_WEB_BACKUP_MODEL` to empty strings to search through OpenRouter's Exa plugin alone | `claude-sonnet-5-5` |
| `ANTHROPIC_WEB_BACKUP_MODEL` | Tried for the web lookup when the web model fails, before Exa; skipped when the Claude API itself is down. Set it to an empty string to go straight to Exa | `claude-haiku-5-5` |
| `CLAUDE_PRICES_JSON` | Prices for Claude models the code does not know yet, or corrections to the ones it does: `{"<model id>":{"input":…,"output":…}}`, USD per million tokens before the US 1.1x; optional `cacheWrite`, `cacheRead` and `long` (see "Claude price table"). With it, moving to a newly released model is two env changes and no deploy (see "Switching Claude models") | Only the prices in `CLAUDE_PRICES` |
| `OPENROUTER_API_KEY` | OpenRouter bearer token, for the last-resort model and the Exa web lookup (OpenRouter credits) | Claude still answers, with no gpt-oss or Exa fallback; with `ANTHROPIC_API_KEY` also unset, AI returns "not configured" |
| `OPENROUTER_MODEL` | The last-resort model, and the model behind the Exa web lookup | `openai/gpt-oss-120b` |
| `OPENROUTER_PROVIDERS` | Provider pin for OpenRouter requests, tried in the order written | `cerebras,groq,amazon-bedrock` |
| `OPENROUTER_FALLBACK_MODELS` | Other models to try after every gpt-oss host has failed | None |
| `OPENROUTER_REASONING` | Private reasoning for every model: `off`, or an effort. Also sets Claude's `output_config.effort` (`off` and `minimal` mean `low` there) | `medium` |
| `POSTHOG_EMAIL_CODES_WEBHOOK_URL` | Webhook URL of the "Bills.Congress: sign-in codes" workflow | none — sign-up shows "Could not send verification email." |
| `POSTHOG_EMAIL_WEBHOOK_SECRET` | The `Bearer` value that workflow's trigger requires | none — same |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | Google OAuth | none |
| `CUSTOM_AUTH_SITE_URL` | Where Google sign-in's start and return pages live: `https://billsincongress.com`, passed through to Convex by `app/api/auth/[...path]` (see "Accounts and auth"). Google's OAuth client must list `<this>/api/auth/callback/google` | The Convex HTTP address, which Google then shows readers |
| `JWT_PRIVATE_KEY` / `JWKS` | Convex Auth token signing | none |
| `SITE_URL` | Auth redirect base; also the base of Stripe return URLs and alert-email links | library default; billing and alerts fall back to `https://billsincongress.com` |
| `STRIPE_SECRET_KEY` | Stripe API key (Checkout, portal, webhook re-reads) | Checkout returns `BILLING_NOT_CONFIGURED` |
| `STRIPE_WEBHOOK_SECRET` | Verifies `POST /stripe/webhook` | Webhook answers 500; Stripe retries |
| `STRIPE_PRICE_PRO_MONTHLY` / `STRIPE_PRICE_PRO_YEARLY` | The two Pro price ids | Checkout returns `BILLING_NOT_CONFIGURED` |
| `STRIPE_PORTAL_CONFIGURATION` | A specific customer-portal configuration id | Stripe's default portal configuration |
| `POSTHOG_EMAIL_ALERTS_WEBHOOK_URL` | Webhook URL of the "Bills.Congress: bill alerts" workflow | Alert sends fail and are logged; the bills stay marked as reported |
| `POSTHOG_EMAIL_BILLING_WEBHOOK_URL` | Webhook URL of the "Bills.Congress: billing" workflow | Plan-change emails fail and are logged; the plan itself is still recorded |
| `ALERTS_UNSUBSCRIBE_SECRET` | Signs unsubscribe tokens | Digest sends fail rather than mail without a working unsubscribe link |
| `ALERT_EMAILS_LIVE` | `true` lets alert email reach real addresses | Every alert send is logged and skipped |
| `POSTHOG_KEY` | The PostHog **project** token (`phc_…`, the same public value as `NEXT_PUBLIC_POSTHOG_KEY`), used to record each answer as an AI trace (`convex/aiTrace.ts`) and as one PostHog Logs line (`convex/posthogLogs.ts`) | Nothing is recorded; answers are unaffected |
| `POSTHOG_HOST` | PostHog ingestion host, `https://` only | `https://us.i.posthog.com` |
| `POSTHOG_PERSONAL_API_KEY` | A PostHog **personal** API key with `llm_prompt:read`, used only by `answerPrompts.refresh` and `fetchVersion` to copy the answer prompt | No prompt is copied; answers use the in-code `DEFAULT_TEMPLATE` |
| `POSTHOG_APP_HOST` | PostHog's app API host (not the ingestion host) | `https://us.posthog.com` |
| `POSTHOG_PROJECT_ID` | The PostHog project the prompt lives in | `451900` |

> `CONGRESS_API_KEY` and the `ANTHROPIC_*` and `OPENROUTER_*` variables are read by **Convex server code**.
> Putting them in `.env.local` does nothing — this project never runs `convex dev`.
>
> Note the name collision: `SITE_URL` is also a hardcoded TypeScript constant
> (`'https://billsincongress.com'`) in `lib/seo.ts` and `convex/answer.ts`.
> Those are unrelated to the Convex environment variable.

---

## Build, test and deploy

The package manager is **pnpm**, pinned by `packageManager` in `package.json` (12.9.1). That
field is the only place the version is written: every workflow's `pnpm/action-setup` step reads
it, and any pnpm 11 or later on a laptop hands off to it automatically (install one with
`brew install pnpm`; there is no corepack in Node 25+). Never use npm or `npx` here: `pnpm exec`
runs a dependency's binary and `pnpm dlx` a one-off package. Node's version lives in
`.node-version` (26, which becomes LTS on 28 Oct 2026), which every workflow reads through
`node-version-file` and local version managers (fnm, nvm, mise) pick up too. There is no
`engines` field.

Things pnpm 12 does that bite if you do not know them:

- **Install scripts are opt-in.** `allowBuilds` in `pnpm-workspace.yaml` lists every dependency
  allowed to run one (`true`) or deliberately skipped (`false`). A new dependency with an install
  script that is not listed **fails the install** (`strictDepBuilds`, the default since pnpm 11).
- **Packages younger than 3 days do not resolve** (`minimumReleaseAge: 4320` in
  `pnpm-workspace.yaml`). `pnpm add`/`pnpm update` with no version take the newest release that is
  old enough. Naming a too-new version fails (`minimumReleaseAgeStrict`) instead of pnpm quietly
  adding an exception. For an urgent security fix, add that exact version under
  `minimumReleaseAgeExclude` with a reason, and delete it after 3 days.
- **Security floors for deep dependencies live in `overrides`** in `pnpm-workspace.yaml` (pnpm 12
  ignores the old `pnpm.overrides` in `package.json`). Each entry selects only the vulnerable
  versions, such as `'glob@>=10.0.0 <10.5.0'`, so it stops doing anything once the parent package
  moves past them; delete it then. There are none today: that glob floor was deleted in November
  2026, once `@opennextjs/aws` 4.2.0 stopped pulling in glob 10. A plain `pnpm update <name>` is enough when the parent's range
  already allows the fixed version, and needs no override.
- **Next.js and `@opennextjs/cloudflare` move together.** Each adapter release names the Next
  versions it supports in its `next` peer range, and a Next the adapter does not know can build
  cleanly yet fail every request in the Worker: Next 16.4 with adapter 1.20.8 answered 500
  (`Unexpected loadManifest(/.next/server/preview-props.json) call!`). After any Next bump, run
  `pnpm preview` and load a few pages; `next build` and `next start` do not catch this.
- **The lockfile opens with a small `---` document** recording the pnpm version. Changing
  `packageManager` without re-running `pnpm install` makes `--frozen-lockfile` fail in CI.
- `pnpm run` and `pnpm exec` install first when `node_modules` is out of date.

**TypeScript is 7** (the native compiler). It has no JavaScript compiler API: `next build` runs
the `tsc` binary instead (Next 16.3's default `useTypeScriptCli`), and the Convex CLI finds it on
its own. Next's editor plugin (`plugins: [{ "name": "next" }]` in `tsconfig.json`) does nothing
under TS 7, and editors need the native TypeScript 7 extension. The Convex code's
`convex/tsconfig.json` keeps `lib: ES2021`, so `Array.prototype.at()` does not type-check there;
`@types/node` 22 used to declare it, 26 does not.

| Script | What it does |
| --- | --- |
| `pnpm dev` | Local dev server |
| `pnpm test` | The whole test system (below) |
| `pnpm cf:build` | **The production build** — icons, then the OpenNext Cloudflare compiler |
| `pnpm preview` | Runs `cf:build`, then a local `workerd` preview of the result |
| `pnpm deploy` | Build and upload to Cloudflare. **Owned by `deploy.yml` — do not run by hand** |
| `pnpm build` | Icons, then a plain `next build`. Local convenience only; nothing deploys it |
| `pnpm start` | `next start` on that build (no icon step). Local only |
| `pnpm generate-icons` | Regenerates the favicons and app icons (`scripts/generate-icons.ts`); `build` and `cf:build` run it first |
| `pnpm check:retention` / `check:web-citations` / `check:grounding` | Manual AI probes |
| `pnpm posthog:self-driving` | Configures PostHog Self-driving through `posthog-cli` (see [analytics.md](analytics.md#posthog-self-driving-inbox)); runs the analytics contract test first |

**There is no linter or formatter in this repository** — no ESLint, Prettier or Biome
dependency and no config file. The static gates are TypeScript (`next build` type-checks and
fails on an error; `next.config.mjs` has no `typescript` block to turn that off), the explicit
`tsc --noEmit` in the review workflow, `tsc --noEmit -p convex` in `ci.yml` (the check `convex
deploy` runs, with `convex/`'s own ES2021 tsconfig, and the only gate on it before a merge), and
the five repository-invariant guards described below. Any claim that "the build includes lint" is
false.

### The test system

`scripts/run-tests.ts`. Each `*.test.ts` is a plain script executed with `tsx`, no framework.
Files are **discovered**, not listed:

```
git ls-files --cached --others --exclude-standard '*.test.ts'
```

Tracked and untracked-but-not-ignored files both match, so a newly saved test runs
immediately. If `git` fails, the script exits 1 rather than degrading to "found nothing".

`MIN_TEST_FILES = 25` is a floor, not a count (over a hundred match today): if discovery ever finds
fewer, the run fails, and deleting tests below it means lowering the constant in the same
commit, which is the point — a reviewer sees the intent. The rationale in the header is that
iterating an empty list *succeeds*, so a broken discovery would report green having verified
nothing, and "a green result that proved nothing is worse than a red one, because it is
trusted." The run ends by printing how many files and guards actually ran.

Then the five guards run (not counted toward the floor, but counted toward failure).
`check-metered-model-calls.ts` exists because of a real incident: `answer.ts`'s `ask` once
shipped as a public action with no auth and no limiter, beside a properly metered `stream`.
`check-no-userid-args.ts` enforces the identity rule statically — no public Convex function
may accept a `userId` argument. `check-no-committed-screenshots.ts` keeps review
screenshots out of the tree: #138 committed eight of them and #145 took them back out.
`check-type-floor.ts` holds the 13px type floor and keeps sizes in rem: an audit found nearly
half the text on the phone home page set at 9–12px, in px that ignored the browser's font setting.
`check-compiled-css.ts` runs `app/globals.css` through Tailwind and fails on CSS the dev
compiler cannot parse: a `touchable:[@media(min-width:18em)]:` class once compiled to
`@media\(…\)\undefined`, the dev server dropped the stylesheet, and every page fell back to
Times New Roman with every test green. A media query a variant cannot express goes in
`app/globals.css` as a named class.
`scripts/check-grounding.test.ts` is an ordinary discovered test, not a guard, but it does the
same job for the manual AI probes: it fails if their default model, providers, fallbacks or
price ceiling drift from `convex/answer.ts` (see [Guardrails](#guardrails)).

Last, `vitest run` executes the **Convex function specs**, `convex/**/*.spec.ts` (config in
`vitest.config.mts`). These run real queries, mutations and HTTP actions against an in-memory
database with `convex-test`, which needs vitest's `import.meta.glob` — that is the only reason
vitest is here. There are fourteen:

| Spec | Covers |
| --- | --- |
| `convex/aiTrace.spec.ts` | The real `/answer/stream` with a scripted model, asserting the exact AI-trace request PostHog would receive |
| `convex/answer.spec.ts` | The answer loop when the model returns neither an answer nor a lookup (the nudge, the no-tools round, `empty_model_output`) |
| `convex/answerClaude.spec.ts` | The Claude route: the Claude API with US inference, and a failed or refused Claude call moving the rest of the turn down the chain (Claude Sonnet 5.5, then gpt-oss-120b) instead of failing the answer |
| `convex/answerLogs.spec.ts` | The PostHog log line per answer, and that the question text is never on it |
| `convex/avatars.spec.ts` | Profile photos: ownership, replacement, removal, byte check, size limit, rate limit, the orphan sweep |
| `convex/billsList.spec.ts` | `bills.list` with a sponsor filter, read by surname rather than a capped scan |
| `convex/dashboardCounts.spec.ts` | The home page's "became law" and "passed one chamber" denominators, which leave out resolutions that can never become law |
| `convex/enrichmentBackfill.spec.ts` | The enrichment backfill's rate-limit pause, which once left a low budget behind and paused every later run forever |
| `convex/feedback.spec.ts` | The feedback-picture endpoint and its purge (below) |
| `convex/hubSort.spec.ts` | `bills.listSorted`, the hubs' "Newest first" / "Oldest first" |
| `convex/pro.spec.ts` | The Pro plan and bill alerts end to end (below) |
| `convex/sponsorIdentity.spec.ts` | The sponsor-id backfill's write and the recount after it, which counts each member once by Congress.gov id |
| `convex/stageDate.spec.ts` | Both writers of `bills.stageDate` clear a date that is no longer true |
| `convex/users.spec.ts` | `currentUser.hasPassword`, which decides whether "Change password" shows |
 `convex/pro.spec.ts` covers the Pro plan end to end: plan changes from
subscription events, question allowances, checkout refusing a second subscription (paid but
not yet confirmed, unpaid, two open tabs), the digest (new, late same-day, status change,
stage-only move on a long bill, lapsed reader and their catch-up email on return, no double
send, PostHog retries), the unsubscribe token, and the Stripe webhook with a signed payload
(`fetch` is stubbed with a real sandbox subscription reply; a forged signature is rejected).
Nothing in it reaches Stripe, PostHog or any deployment. `convex/feedback.spec.ts` covers the
feedback-picture endpoint: a real picture stored, the sniffed type kept rather than the claimed
one, an HTML page or an oversized file refused, another site's page refused (and its preflight),
the site-wide 20-a-day cap, the 500-picture storage bound, and the 180-day purge. `convex deploy` skips these files, like every
file name with more than one dot.

### CI

Two required status checks on every pull request, one workflow that only runs when somebody
asks it to, and a weekly accuracy check on `main`:

| Workflow | Job | Trigger | Steps |
| --- | --- | --- | --- |
| `ci.yml` | `build` | every PR push | install (frozen lockfile) → `pnpm test` → `tsc --noEmit -p convex` (the check `convex deploy` runs, with `convex/`'s own older-lib tsconfig; added after #170 passed CI and failed at deploy) → `pnpm cf:build`, with no Convex URL, so the build never reads production (see [Database cost](#database-cost)) |
| `claude-code-review.yml` | `review` | every PR push | install → capture `pnpm test` and `tsc --noEmit` output → automated code review |
| `claude.yml` | `claude` | an `@claude` comment | install → answer the comment in the thread |
| `accuracy.yml` | `truth` | Mondays at 10:17 UTC, or by hand on `main` | install → `scripts/truth/dump.ts` → `REQUIRE_TRUTH_CACHE=1 pnpm test` |

`ci.yml`, `deploy.yml` and `accuracy.yml` declare `permissions: contents: read` and a
`timeout-minutes`, so none of them can hold write access they do not use, or hold a runner for
GitHub's six-hour default when something hangs.

`main` is protected by a **repository ruleset** (`main`, id 21753630), not classic branch
protection — the classic settings page will look empty. It requires a pull request (0
approvals), requires both `build` and `review`, blocks deletion and non-fast-forward pushes,
and has no bypass actors.

`ci.yml` deliberately has **no `branches:` filter**. It used to be `branches: [main]`, which
silently skipped the build on PRs based on another branch; one PR could not merge once
`build` became required and had to be reopened.

All third-party actions are pinned to **commit SHAs**, not tags — a tag is mutable, and
whoever controls it controls what runs in the repository, which matters most in `deploy.yml`,
the file holding the Cloudflare credential.

The reviewer's tool allowlist is deliberately read-only with two exceptions (`pnpm test` and
`tsc --noEmit`). `Bash(pnpm:*)` is refused because it would permit `pnpm dlx <anything>`;
`tsc` is pinned to `--noEmit` because bare `tsc` accepts `--outFile` and is therefore a file
writer.

### Asking Claude a question on a PR

`claude.yml` is the on-demand companion to the automatic reviewer. Mentioning `@claude` in a
PR comment, a review comment or a review body starts a run that reads the repository, can run
`pnpm test` and `tsc --noEmit` to check itself, and **replies in the thread**.

**It answers; it does not commit.** Its permissions stop at `contents: read` and its allowlist
contains no `Edit`, `Write` or `git push`, so a mention cannot rewrite a branch. Fixes come
back as a diff in the comment for a person (or another tool) to apply.

Three things that make it look broken when it is not:

- **It only works from `main`.** `issue_comment` always runs the workflow as it exists on the
  default branch, never the copy on the PR branch — so adding or editing this file in a branch
  and commenting there does nothing.
- **Comments posted before it merged never fire.** There is no backfill; post a fresh one.
- **A 👀 reaction and then silence** is the signature of the missing workflow, not a hung run.
  The `claude[bot]` App acknowledges the mention; without a workflow there is nothing to run
  the work in.

Only users with write access can trigger it — the action enforces that itself. It does not
cancel in-progress runs (`cancel-in-progress: false`): a mention is something a person typed
on purpose, so a second one queues rather than silently dropping the first. The `if:` guard
also requires `github.event.sender.type != 'Bot'`, because `track_progress` makes the job post
its own comments and `issue_comment` does not care who wrote them — without the guard it
retriggers itself in a loop.

### Deploy

Any push to `main` (or a manual dispatch from `main`) triggers `deploy.yml`, which deploys the
Convex backend, then runs `pnpm run deploy` for the site, then starts the after-deploy jobs
(`afterDeploy:run`, see "After-deploy jobs" under "Deploying Convex"). If the backend step fails,
the site step does not run; if the after-deploy step fails, the site is already out and the run
goes red.

- **The deploy workflow runs no tests.** Tests gate pull requests only.
- **It runs from `main` only.** The job has `if: github.ref == 'refs/heads/main'`, because the
  "Run workflow" button lets you pick any branch, and a backend deploy from a stale branch
  reverts everything merged since that branch was cut.
- Deploys are **serialized, never cancelled** (`group: deploy-production`,
  `cancel-in-progress: false`) because merging four PRs inside a minute once started four
  racing deploys. A burst now collapses to "finish the current deploy, then deploy the newest
  commit."

### Deploying Convex

**Merging deploys it.** The "Deploy the Convex backend" step in `deploy.yml` runs
`convex deploy` against production on every push to `main`, using the `CONVEX_DEPLOY_KEY`
secret of the `Production` environment, before the site is built. It runs whether or not
`convex/` changed: deploying an unchanged folder is harmless, and it corrects any drift on the
next merge. The step refuses to run without the secret, with a key that does not start with `prod:`
(a preview key would deploy to a preview copy and still report success), or with one that
starts or ends with a space, line break or quote mark (a sign it was pasted with extra
characters). None of its error messages print the key.

**Setting up or replacing the key** (once, or whenever it is rotated):

1. The `Production` environment (Settings → Environments) must allow deployments from the
   `main` branch only. That rule is what keeps the key away from every other branch.
2. Create a new production key and store it in one command, so it is never pasted by hand
   or shown on screen (`<name>` is any new label, such as `github-actions-ci`):

   ```bash
   key=$(pnpm exec convex deployment token create <name> --deployment industrious-llama-331 | grep -o 'prod:[^[:space:]]*') && [ -n "$key" ] && printf %s "$key" | gh secret set CONVEX_DEPLOY_KEY --env Production --repo shreyashguptas/billsincongress || echo "No key was stored; the secret is unchanged."; unset key
   ```

   The key goes only to stdout, so the CLI's own status and errors still show without exposing
   it. If creating the key fails (not logged in, a name already taken), nothing is stored and
   the last line says so. **Carry on only if `gh` printed "✓ Set Actions secret
   CONVEX_DEPLOY_KEY"**; otherwise the old key is still the one in use, and step 4 would revoke
   it.

3. Re-run the latest Deploy run from the Actions tab, and check that the "Deploy the Convex
   backend" step passes. Pasting the key into `gh secret set` by hand is what broke the first
   live run: the stored value did not begin with `prod:`.
4. Revoke the old key with
   `pnpm exec convex deployment token delete <old-name> --deployment industrious-llama-331`
   (the label the old key was created with, **not** the new one from step 2), once nothing
   still uses it (a local `.env` for the accuracy gate, say). If a repo-level
   `CONVEX_DEPLOY_KEY` exists, delete it too: `gh secret delete CONVEX_DEPLOY_KEY`.

Never store it as a repo-level secret (see the environment-variable notes above).

This replaced a manual step. Production once ran three days behind `main` on the answer engine,
and for the whole of that time readers on a bill page were told about a different bill,
confidently and with working citations, because the fix had been merged and never shipped.

**After-deploy jobs.** The workflow's last step, "Start after-deploy jobs", runs
`convex run afterDeploy:run` with the same key (`convex/afterDeploy.ts`). It starts what a new
feature needs once, so a merge ships whole instead of waiting on a command someone has to
remember: the first members' accounts sync and site check when `memberAccounts` is empty, the
cosponsors backfill until it has finished, the one-time fill of `congressSponsorNames` from the
member rows already stored, while any Congress with member rows has no names, and the one-time
fills of `billCards` (`billCards.fill`, ~150 mutations of 400 bills, a few minutes) and
`memberShownAccounts` (`memberShownAccounts.fill`, one mutation) until each is done. Every step does nothing when its work is done or
already running, so it runs on every deploy, and two quick merges never start a job twice. The
hourly `resume-background-jobs` cron runs the same function, so a job whose chain died between
merges is restarted within the hour. It
comes after the site so a failure here never holds the site back; the run goes red and the next
merge retries. Its result (`started`, `running` or `done` for each job) is printed in the step's
log. A feature that needs a one-time job adds it there, in the same pull request, rather than to
a list of commands to run after the merge.

**To redeploy without a merge**, re-run the latest Deploy run, or use "Run workflow" on
`main`, from the Actions tab.

**By hand**, only when CI cannot (the secret is broken, say):

```bash
pnpm exec convex deploy
```

In a checkout with no `CONVEX_DEPLOYMENT` (a fresh clone or a worktree), name production
explicitly, and dry-run it first:

```bash
CONVEX_DEPLOYMENT=prod:industrious-llama-331 pnpm exec convex deploy --dry-run   # preview
CONVEX_DEPLOYMENT=prod:industrious-llama-331 pnpm exec convex deploy             # the real deploy
```

**Shared.** Every worktree, branch and local dev server talks to the same production Convex
deployment, so a manual deploy from a branch changes what every reader gets.

> **`convex deploy` pushes the local `convex/` directory wholesale.** Deploying from a branch
> that has not merged `origin/main` **reverts** every Convex-side feature merged since that
> branch diverged. This has happened — it once clobbered the saved-bills functions.
> **Always merge `origin/main` before running `pnpm exec convex deploy`.** The next merge to `main`
> redeploys from `main` and undoes a branch deploy, which is the right outcome but means a
> branch deploy only lasts until then.

**Changes that need a recompute, not just a deploy.** Some Convex changes add a field to a
precomputed table, and the deploy alone leaves that field empty on every existing row. The
handlers are written to treat a missing value as "we do not hold this" rather than falling back
to a wider figure, so an un-recomputed field degrades honestly — but it does not answer the
question until the job runs. After deploying such a change:

```bash
pnpm exec convex run congressApi:triggerRecomputeStats
```

This is required for the per-chamber `stageCounts` on `congressChamberBreakdowns` and the
per-type `typeCounts` on `congressStats`; until it runs, a chamber-scoped stats row reports that
it holds no stage ladder instead of quoting the whole-Congress one, and the whole-Congress row
says it cannot split measures into bills and resolutions rather than letting the measure total be
read as a bill count.

**Changes that need a backfill.** A new field on `bills` is empty on existing rows until the
backfill writes it. `bills.stageDate` (30 Sep 2026) is one: after deploying, run

```bash
pnpm exec convex run congressApi:backfillBillFieldsFromActions '{"congress":119}'
pnpm exec convex run congressApi:backfillBillFieldsFromActions '{}'
```

The first fills the current Congress (the one the hub pages show) in minutes; the second the
rest. Until it finishes, stage hubs still list every bill, but only the bills the sync has
re-dated since the deploy are in date order, at the top of "Newest first"; the rest follow in
the order their rows were stored, with no date shown. Deploy Convex before the site: a site that asks for `bills.listSorted` before
it exists falls back to the unsorted list.

**Changes to `convex/billStage.ts` need the same backfill.** The sync re-derives a bill's stage
only when it re-fetches that bill, so a calculator fix reaches old bills only through
`backfillBillFieldsFromActions` (both commands above; it re-dates as well as re-stages, then
refreshes the stats rows). The 30 Sep 2026 fix — the calculator now reads the Library of
Congress's "Passed/agreed to in House/Senate" record (codes 8000 / 17000) and no longer counts a
rule passing the House as the bill passing — moved 3,776 stored stages in the production copy:
3,766 up, and 10 down (11 bills had only a rule pass the House; the eleventh had passed the
Senate, so it stays at Passed One Chamber).
Afterwards run `pnpm exec convex run mutations:recomputeCommitteeBaseRates '{}'` rather than wait for
Friday's cron: the bill-page base rates count which past bills advanced. A reader following a
re-staged bill gets the corrected stage in their next alert digest as a status change.
`scripts/truth/handlers.test.ts` ("no stored stage sits below a chamber passage on record")
stays red until a re-dump shows the backfill finished.

---

## Hosting and Cloudflare constraints

One Cloudflare Worker named `billsincongress`. Its entry point is `cloudflare-worker.ts`, which
wraps OpenNext's generated `.open-next/worker.js` (see *Edge cache* below); static assets are
bound as `ASSETS`. Smart placement is on so the Worker sits near the single-region
Convex backend; `cpu_ms` is capped at 10,000 as a cost guardrail.

The Worker answers only on `billsincongress.com` and `www` (Custom Domains, set in the
dashboard). `workers_dev: false` and `preview_urls: false` in `wrangler.jsonc` keep it off
`*.workers.dev`: until November 2026 the whole site was also public there, outside every zone
rule below (`/.env` was 403 on the real domain, 404 from the app on workers.dev). Observability
is written out in full in `wrangler.jsonc` (logs, Issues, traces sampled at 10%) because each
deploy applies exactly what the file says and turns off any switch flipped only in the dashboard.
Deploys come only from `deploy.yml`; Cloudflare's own GitHub integration (Workers Builds) is
deliberately not connected, because it would ship the site without the Convex deploy that must
go first, or ship it twice.

Page caching uses two KV namespaces — `NEXT_INC_CACHE_KV` (rendered output) and
`NEXT_TAG_CACHE_KV` (cache-tag mappings) — and OpenNext's memory queue, which revalidates
through the Worker's own `WORKER_SELF_REFERENCE` service binding. Until October 2026 the queue
was `"direct"`, which OpenNext documents as debugging-only: it fetches the site's own hostname,
which a Worker on a Custom Domain cannot do, so the daily sitemap refresh most likely never ran
and the cached copy lasted until the next deploy. The Durable Object queue is OpenNext's fully
recommended option; it needs a Durable Object binding and migration, and with two routes that
revalidate once a day the memory queue is enough.

**Edge cache for signed-out pages.** A Worker on a Custom Domain runs in front of
Cloudflare's cache, so nothing it returns is cached unless it stores it, and until October 2026
nothing did: the middleware's shared-cache headers were ignored, every page view was
rendered from scratch with a Convex read, and Cloudflare reported 13% of requests cached (nearly
all static files) while crawlers made ~100,000 page requests a week. `cloudflare-worker.ts` now
stores signed-out pages with the Cache API (`caches.default`, per data centre) and answers
repeats from it; `x-edge-cache: HIT | MISS` says which happened. The rules live in
`lib/edge-cache.ts` and fail closed: a request is cached only if it is a GET of an allowlisted
public route (`lib/cacheable-routes.ts`), carries no auth cookie, and is a document request
rather than an in-app navigation or prefetch (no `rsc`/`next-router-*` headers, no `_rsc`
parameter); a response is stored only if it is a 200 HTML page the app marked
`CDN-Cache-Control: public, max-age=…` that sets no cookie. Because "200" is the only test of a good page, a page
whose data read failed must not render as a normal page: bill pages, hub pages, `/bills` and the
home page throw instead, so the reader gets the error page with a 500 that is never stored
(`getBillPage`, `lib/hub-bills.ts`, `app/bills/page.tsx`, `app/page.tsx`). Only reads whose
absence the page states honestly may fail quietly, such as a count, which then shows no total. The cache key is the URL plus the deploy's version id
(`CF_VERSION_METADATA`), so each deploy starts empty and never serves a page that names the
previous deploy's script files. Lifetimes come from the middleware's `CDN-Cache-Control`: an hour for a
bill page (its data changes with the nightly sync, and it is what crawlers fetch), five minutes
for everything else. A bill page can therefore be up to an hour behind a change, and its "days
so far" count up to an hour behind midnight. Measured on a local OpenNext preview against
production data: a repeat request took 2–3 ms against 60–180 ms to render.

> **The KV cache backends are mandatory, not an optimisation.** The app revalidates on a
> schedule. Without real backends, OpenNext falls back to a "Dummy" cache that **throws** —
> the cause of intermittent Worker `1101` exceptions that broke pages at random.

> **Cache Components, `'use cache'` and PPR must stay disabled.** They crash on Workers.
> `next.config.mjs` has no `experimental` block at all, and `app/page.tsx` records the
> history: the home page prefers plain dynamic rendering over the previous Cache Components
> streaming, "which did not render reliably on the Cloudflare Workers runtime." Separately,
> an earlier version of the comment in `open-next.config.ts` stated the app *uses* Cache
> Components — wrong in a dangerous direction, because it read as a reason to turn them back
> on.

**`keep_names: false`** in `wrangler.jsonc`: esbuild's keep-names (on by default in Wrangler)
injects a `__name` helper into stringified inline scripts — such as next-themes' pre-paint
theme script — producing `ReferenceError: __name is not defined` in the browser.

**`next/og` works on Workers** because OpenNext's build replaces its Node build with the edge
build and bundles the WebAssembly (`patchVercelOgLibrary` in `@opennextjs/cloudflare`). Fonts
cannot be read from disk at request time, which is why the share cards embed their own
(see [Link previews](#link-previews-the-share-cards)).

**`middleware.ts`, not `proxy.ts`.** Next 16's `proxy.ts` convention is locked to the Node.js
runtime. `@opennextjs/cloudflare` has run it since 1.20.3, but only experimentally, and its build
warns that the support is "not officially maintained". `middleware.ts` runs on the Edge runtime,
OpenNext's maintained path, and is still supported in Next 16, so it stays, and every build
prints Next's deprecation notice for it. The move is a rename once OpenNext's support is
stable.

### Security headers

Set in `next.config.mjs` for all Worker-rendered paths: `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy` denying camera/microphone/geolocation/interest-cohort, and HSTS for one
year with `includeSubDomains`. **`preload` is deliberately omitted** — it ships the domain
inside browsers and is slow to undo.

**There is deliberately no Content-Security-Policy.** A real one would need to allowlist the
Convex deployment, Google OAuth endpoints and the analytics origin, and would break things if
rolled in unattended. It is a separate exercise.

`public/_headers` sets caching only (fingerprinted chunks for a year, `sw.js` and
`offline.html` `no-cache`), and reaches **only** Cloudflare's static-asset layer —
anything site-wide must be set in both that file and `next.config.mjs`.

### Zone settings (dashboard only)

These live in the Cloudflare dashboard, not in the repository. Audited and set on 3 Nov 2026,
AI crawler settings and the second custom rule changed on 7 Nov 2026 (Free zone plan, Workers
Paid account):

- **Bots.** Bot Fight Mode is on: automated traffic Cloudflare cannot verify, including
  scrapers posing as Chrome, gets a challenge. It cannot be skipped per path, so anything that
  needs to reach the site from a script (curl, a monitor) is challenged too; verified search
  engines and link-preview bots pass. It went on because of a scraper on Alibaba and Tencent
  Cloud (`47.82.x`, `43.119.x`) making 10,000–17,000 requests an hour, a few hundred per IP.
  AI Crawler access policies: Search, Agents (assistants fetching a page for a person) **and
  Training are all "Allow"**; training crawlers are blocked one by one instead, in AI Crawl
  Control → Security (GPTBot, ClaudeBot, CCBot, Bytespider, Amazonbot, FacebookBot,
  Meta-ExternalAgent, Google-CloudVertexBot, PetalBot, Timpibot, TikTok Spider, ProRataInc,
  Novellum, Anchor Browser, Cloudflare Crawler). That list overlaps `app/robots.ts` but is not
  the same: the switch list only holds crawlers Cloudflare can identify, so `robots.ts` alone
  covers anthropic-ai, Claude-Web, Google-Extended, Applebot-Extended, cohere-ai, Diffbot,
  Omgilibot, ImagesiftBot and Webzio-Extended, while Google-CloudVertexBot, TikTok Spider,
  ProRataInc, Novellum, Anchor Browser and Cloudflare Crawler are blocked only at Cloudflare.
  These were exactly the crawlers the old Training setting blocked, minus the four below.
  **Never set Training to "Block":** Cloudflare files Googlebot, BingBot, Applebot and Claude-User as
  training crawlers too, so that setting blocks search engines. It did from 3 to 7 Nov 2026,
  turning away about 36,000 Bing crawls in one week before it was found.
- **Rate limit** (the Free plan's single rule): more than 100 requests in 10 s from one IP, outside
  `/_next/` and `/cdn-cgi/` and from anything but a verified bot, is blocked for 10 s. The slot
  previously held a leaked-password rule that could never match (the site has no passwords and
  the check was off).
- **Custom rules:** scanner paths (`.php`, `.env`, `.git`, `/wp-` …) are blocked. A second rule
  gives a Managed Challenge to `/bills/*` requests with no referrer from outside the US, unless
  Cloudflare verifies the bot (`not cf.client.bot`). It went on 7 Nov 2026 after a scraper posing
  as desktop Chrome, from about 4,600 IPs mostly in China, Singapore and Hong Kong, read about
  8,300 bill pages once each (30 Oct – 5 Nov). Because it runs JavaScript, it counted as about
  9,000 "users" in PostHog.
- **SSL/TLS:** Full (strict), always HTTPS, TLS 1.2 minimum, TLS 1.3 with 0-RTT, HTTP/3, ECH,
  DNSSEC on. HSTS is sent by the app (above), not the zone.
- **Email:** Email Routing forwards `hi@` (the address on the privacy and terms pages). DMARC
  is `p=quarantine`, and its aggregate reports go to Cloudflare DMARC Management (Email →
  DMARC Management); the old `dmarc-reports@` address had no route, so reports bounced. PostHog
  sends from `mail.billsincongress.com`, which has its own SPF, DKIM and DMARC.
- **Off on purpose:** Cloudflare Web Analytics (PostHog is the only analytics; the beacon never
  injected into Worker responses anyway), the Worker "Cache" setting (the Worker caches pages
  itself; turning it on would cache them twice), Workers Builds.
- **Alerts:** billing over $1 and over $10, and HTTP DDoS attacks, by email to the account owner.
- **Early Hints** is on. Cloudflare's own Early Hints fetcher (user agent `nginx-ssl early
  hints`) logs about 5,000 504s an hour against the Worker; readers get 200s. Expect them in the
  zone's error counts.

---

## Operations runbook

All commands take `--prod` to hit production. `pnpm exec convex run` invokes internal functions as
admin.

**Sync and repair**

```bash
pnpm exec convex run --prod congressApi:syncOneBill '{"congress":118,"billType":"hr","billNumber":"5193"}'
pnpm exec convex run --prod congressApi:reconcileMissingBills '{"congress":118}'
pnpm exec convex run --prod congressApi:repairIncompleteBills '{}'
pnpm exec convex run --prod sync:getSyncCompleteness '{}'
```

**Rollups**

```bash
pnpm exec convex run --prod congressApi:triggerRecomputeStats '{}'
pnpm exec convex run --prod mutations:recomputeCommitteeBaseRates
```

**Diagnostics**

```bash
pnpm exec convex run --prod bills:debugBillStage '{"billId":"4199s118"}'
pnpm exec convex run --prod bills:debugBillEnrichment '{"billId":"1hr119"}'
pnpm exec convex run --prod indexNow:queueDepth '{}'
pnpm exec convex run --prod users:_inspectAuthState '{"email":"..."}'
```

**Destructive — read the warning first**

```bash
pnpm exec convex run --prod congressApi:deleteCongress '{"congress": 108}'
```

Irreversible: the next incremental sync only re-pulls the last 26 hours of the *current*
Congress, so a deleted historical Congress does not come back on its own.

### Common problems

| Symptom | Likely cause |
| --- | --- |
| A query times out | A full table scan. Use a precomputed table or an index; `.collect()` on `bills` exceeds Convex's 16,384-document transaction limit |
| The assistant says it has no count | The filter combination could not be read completely, so it was given no number rather than a wrong one. Adding an index for that pair in `convex/schema.ts` — and a branch in `convex/catalog/billsIndex.ts` — makes it exact |
| The assistant refuses to name "the most recent" | The result came back `order: "arbitrary"`. Either the question needs a `sort` filter, or the set is too big to read completely and the sort was honestly refused |
| A filtered list looks short | The 1,200-row scan cap — see [query limits](#query-limits-and-how-truncation-is-surfaced). If the page says "partial list" it is working as intended; if it does not, the filter has an index and the list is complete |
| gpt-oss answers or Exa web lookups 404 after a deploy (all of chat, if Claude is down or `ANTHROPIC_API_KEY` is unset) | The provider allowlist and the OpenRouter **account** setting no longer overlap |
| Answers come from `openai/gpt-oss-120b` instead of Claude, with `ANTHROPIC_API_KEY is not set` in the Convex log on every question | The key is missing from the Convex environment. Set it: `pnpm exec convex env set ANTHROPIC_API_KEY <key> --prod` |
| Answers come from `claude-haiku-5-5` or `openai/gpt-oss-120b` instead of Claude Sonnet | Claude calls are failing and the turn moves down the chain. `CLAUDE API UNREACHABLE` means the Claude API itself was down and the turn went straight to gpt-oss. Check the Convex log for `failed; answering the rest of this turn on` and the errored `$ai_generation` events (`$ai_http_status`, `$ai_error`): a 401 (bad key), a 429 or 529 (rate limit, overload), or a refusal. A `CLAUDE REQUEST REJECTED (400)` line means the request shape itself was refused and every answer is going to gpt-oss: fix the request in `convex/claude.ts`. Or `ANTHROPIC_ANSWER_MODEL` (and `ANTHROPIC_BACKUP_MODEL`) is set blank |
| `No price on file for <model>` errors | An `ANTHROPIC_*_MODEL` names a model with no price, so it is refused before any request. Add its price to `CLAUDE_PRICES_JSON` from Anthropic's pricing page (see "Switching Claude models"), or set the variable back. If you did set a price, look for a `CLAUDE_PRICES_JSON … is ignored` log line: it says what was wrong with the entry |
| `US-ONLY RULE BROKEN: … reports inference_geo=…` in the Convex log | Anthropic says a request ran outside the US although `inference_geo: "us"` was sent. The trace's `anthropic_inference_geo` shows which. Treat it as an incident: the owner's rule is US-only. Answers are not stopped automatically |
| "The answer service is not deployed yet" | The frontend is ahead of Convex. Check the "Deploy the Convex backend" step of the latest Deploy run; re-run it from the Actions tab (on `main`) once fixed |
| A Congress shows with 0 bills | The nightly 04:00 recompute will clean it up, or delete it manually |
| Intermittent Worker `1101` errors | The KV cache bindings are missing or misconfigured |
| Data looks stale | Check `bills:getSyncStatus`; the daily sync runs 01:00 UTC and stats rebuild at 04:00 UTC. If "Updated" is more than a day old, read the newest `syncSnapshots` rows: a `failed` one names the bill types and errors in `errorDetails` (see "Sync runs") |
| A reader paid but is still Free | The webhook did not land. Check `stripeEvents` for a `failed` row and the endpoint's delivery log in Stripe; `STRIPE_WEBHOOK_SECRET` must be that endpoint's own secret |
| No alert emails at all | `ALERT_EMAILS_LIVE` is not `true` (test mode), or `ALERTS_UNSUBSCRIBE_SECRET` is unset (every send throws) |

---

## Conventions

**Where components live.** A component used by exactly one route lives beside it
(`app/learn/components/`, `app/bills/_hub/`). Anything shared lives under `components/`.

**Pure modules are pure.** `convex/billStage.ts`, `chamber.ts`, `baseRates.ts`,
`searchQuery.ts`, `syncStatus.ts` and everything in `lib/` that has a `.test.ts` beside it
import nothing from Convex, so the arithmetic is testable without a database. Keep new
business logic in that shape — the alternative is logic that can only be tested by deploying.

**Analytics are part of the feature.** `documentation/analytics.md` is the registry and
`lib/analytics.ts` its typed counterpart. Adding a feature requires a registry row, a typed
helper and a call site in the same commit; removing one requires deleting the helper and
call sites and moving the rows to "Retired events" with a date. Never call
`posthog.capture()` with a raw string from a component, and never rename an existing event —
it breaks every saved insight built on it. This is the analytics section of
`AGENTS.md` (rules 1–6: rule 5 covers server-side events and the AI traces, rule 6 the PostHog
Logs) and the reviewer's priority 2.

**Documentation is part of the feature too.** Any feature built or deleted requires re-reading
the README and everything in `documentation/` (the reader guide included) and updating whatever no longer matches, in the
same change.

**Plans and specs are never committed.** `.gitignore` covers `/docs/` and `/*-plan.md`.

**`AGENTS.md` is the committed house-rules file.** `CLAUDE.md` is gitignored.

---

## Dead code and known gaps

Recorded so nobody rediscovers them as bugs.

### Dead

| Thing | Status |
| --- | --- |
| `billChats`, `billChatMessages`, `billChatAnalyticsSessions`, `billChatAnalyticsTurns` tables | Orphaned. The old per-bill chat that wrote them (`app/api/bill-chat/send`, `convex/llm.ts`, `convex/chatAnalytics.ts`, `billsService.sendChatMessage`) was replaced on 26 Aug 2026 and its code deleted on 1 Oct 2026. Nothing reads or writes the tables, but they still hold readers' old conversations; whether to delete them is the owner's decision |
| `app/api/bill-chat/usage`, `app/api/bill-chat/_shared.ts` | **Not** dead — the account page reads the quota meter from the first, and `/api/answer` uses the cookie helpers in the second |
| `usageEvents`, `billTitles` tables | Defined in the schema and empty, never read or written (`billTitles` is only ever deleted). Removing them is left to the owner |

Removed on 1 Oct 2026 (listed so a reader of an older version knows where they went): the old
chat code above, `getPostHogHeaders`, the `ChatResult` type, `captureServerEvent` in
`lib/posthog-server.ts` and the `BILL_CHAT_AUTH_DEBUG` flag; the public queries
`bills.getCongressInfo`, `billCountsByCongress`, `latestCongressStatus` and `getPolicyAreas`, the
internal query `bills.getBillActions`, and the internal actions `congressApi.dailySync` and
`initialHistoricalPull`; `components/ui/card.tsx`, `components/ui/progress.tsx` and
`@radix-ui/react-progress`; `scripts/optimize-images.ts` and the `optimize-images` and
`cf-typegen` scripts; the unused exports `BILL_TYPE_OPTIONS`, `BillStageOrder`,
`getStageDescription` (in `lib/`) and `lib/indexnow.ts` (its constant existed only for its test); `BillCard`'s never-used
`compact` variant (`CompactBillCard` stays); and `images.remotePatterns` and
`typescript.ignoreBuildErrors` in `next.config.mjs`. The Convex deletions reach production only
with the next Convex deploy.

### Gaps worth fixing

1. **React #418 (hydration mismatch) is page-editing software, not this code.** It is the top
   exception in Error Tracking (21 events from 18 people in the seven days to 1 Oct 2026; 16 on
   29 Sep). Every one since 25 Sep came from Chrome OS, almost all from one Georgia school's
   Chromebooks on a Google Classroom lesson (16 of about 47 sessions), and none from about 260
   New York Chromebook sessions on the same lesson, browser and screen size. One session is
   confirmed as Chrome's "Translate this page"; the rest are most likely an extension on that
   district's machines. A local matrix (eight pages × eight states: themes, widths, storage
   flags, time zones, locales) produced no mismatch. React re-renders and the reader sees the
   page normally, so it is left in Error Tracking rather than filtered: a cluster on one
   browser or region reads as "something edited the page".

Fixed on 22 Oct 2026: `answer_citation_unresolved` named Claude Haiku as the model whatever
model answered, and `answer_web_search_used` always said `exa`; both now carry what the server
reports on `done` (`model`, `webEngine`).

Fixed on 1 Oct 2026: readers who translated a page were shown the error screen by React's
`NotFoundError: Failed to execute 'removeChild' on 'Node'` (9 events, 3 visitors, 28–30 Sep),
because the shared `Select` rendered its value and placeholder as bare text that translation
replaces (see `brand.md`, "Select"); and a browser that blocks storage crashed every page,
because Convex Auth reads `window.localStorage` while rendering, above every component of ours
(`instrumentation-client.ts` now calls `shimBlockedStorage` from `lib/safe-storage.ts` before
React starts, swapping in a memory store).
