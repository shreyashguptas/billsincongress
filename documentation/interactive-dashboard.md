# The home-page dashboard

How the Congress dashboard on `/` is built, why its numbers are precomputed rather than
queried, and how to add a new metric without recreating a bug we have already had.

Figures in this document were read from production on **29 August 2026**. Treat them as
illustrative of magnitude, not as live values.

---

## Where things actually live

| Concern | Path |
| --- | --- |
| Home-page route (server component) | `app/page.tsx` |
| Dashboard shell (client component): data loading, Congress switching, drill-down, the two older charts | `components/dashboard/dashboard-client.tsx` |
| Hero and chart sections | `components/dashboard/home/` — `hero.tsx` + `hemicycle.tsx`, `stat-strip.tsx`, `stage-zoom.tsx`, `topic-wheel.tsx`, `sponsors-chart.tsx`, `state-map.tsx`, shared props and ask pieces in `shared.tsx` |
| Dashboard queries | `convex/bills.ts` — `getAllCongressOverview`, `getCongressDashboard`, `getChamberDeepBreakdown` |
| Recompute jobs | `convex/mutations.ts`, orchestrated from `convex/congressApi.ts` |
| Precomputed tables | `convex/schema.ts` |
| Design language | [`brand.md`](brand.md); tokens and the Tailwind configuration in `app/globals.css`; fonts in `app/fonts/index.ts` |

**There is no charting library** — every chart is hand-built from `div`s or inline SVG with
computed sizes. Every section in `home/` takes the same `HomeProps` object, built once in
`DashboardClient`, so adding one is a single line there.

---

## The design system

The home page follows the site-wide design language in
[`brand.md`](brand.md): tokens, type, the Night stage, charts. This section only
records what is specific to the dashboard.

- **The hero is the Night stage.** Its section carries `stage dark`, so every token inside
  (party colours included) takes its Night value even in the Day theme. It is the only
  place on the site that does this.
- **Chart colours are read as CSS variables**, not Tailwind classes, because widths and
  colours are computed at runtime: `hsl(var(--status-*))`, `hsl(var(--party-*))`,
  `var(--topic-n)`, `hsl(var(--heat))`.
- **Stage colours** ramp cool to warm and end in the site's only green, so a bill visibly
  warms as it advances. `--status-vetoed` is a desaturated slate outside the ramp, because
  a veto is a dead end rather than a rung further up.
- **Topic colours** `--topic-1` … `--topic-6` colour the six biggest slices of the topic
  wheel. They are plain hex, one set per theme, taken from a published eight-colour
  categorical palette and checked with that palette's validator, an external script that is
  not part of this repo. It simulates protan, deutan and tritan colour vision and measures
  the difference between neighbouring slices in OKLab (ΔE × 100) against this site's own
  backgrounds. The worst neighbouring pair was 9.2 light / 9.4 dark; 8 is the usual target.
  To re-check without the script, any CVD simulator applied to adjacent slices will do.
  Blue, red and green are left out so a topic can never be read as a party or as "became
  law". Four of the light-mode colours are under 3:1 contrast, which is why the wheel always
  ships its legend.
- **`--heat`** is the single amber hue the state map shades in five opacity steps.

---

## What the page renders, in order

`app/page.tsx` is a server component. It reads the per-Congress totals
(`getAllCongressOverview`) first: without `?congress=`, the page shows the newest Congress
that holds any measure (`homeCongress` in `lib/congress.ts`). It then fetches the dashboard
and both chamber breakdowns for that Congress in one `Promise.all`, and hands everything to
`DashboardClient` as initial data. The default used to be the constant 119, set by hand; from
3 January 2027 it would have kept showing the 119th as the current Congress. In a new
Congress's first days the page therefore shows a few hundred bills, which is what that
Congress then holds. The home share card calls the same function, so they agree.

Before any data renders, `DashboardClient` checks `useConvexEnabled()` and shows a
"Backend not connected" panel if `NEXT_PUBLIC_CONVEX_URL` is unset — a missing backend
should look like a missing backend, not an empty dashboard.

| # | Section | What it shows | Drills through? |
| --- | --- | --- | --- |
| 1 | Hero — the chamber (`home/hero.tsx`), on the Night stage | Headline "Who's writing America's laws?", one source line, and a parliament-style half circle. Outer seats: every bill split by the sponsor's party, one seat per ~N bills (N = bills ÷ 435, stated under the chart). Inner seats, ringed in green: the bills that became law, one seat each (scaled only past 400). The hollow shows the law count and swaps to a party's own numbers on hover, or while a legend entry is pinned (click or tap; `aria-pressed`). One legend carries every party: a row across the chart from `sm` up, and on a phone one full-width row per party (name, then its counts), so the labels fit at any browser font size. Below, centred: the `HeroAsk` box (instant bill suggestions as you type; focused on arrival on a computer, so the reader can type at once) with its three starters as pills. A dropdown picks the Congress; "Browse bills" sits beside it. A source line closes it with the date the counts were last rebuilt (the stats row's `updatedAt`) | "Browse bills" link; suggested bills link to their pages; starters link to hubs or filtered `/bills` |
| 2 | Figures (`home/stat-strip.tsx`) — a row of four divided by hairlines, 2×2 on phones | Bills and resolutions · From the House · From the Senate · Became law, each with one line of context ("65% of the total", "about 1 in 140 that could"). Every count but the last includes resolutions, so the labels say so. The law odds divide by bills and joint resolutions (`lawCapableCount`, from `congressStats.typeCounts`), the only measures that can become law; until a stats row carries `typeCounts` the note gives the whole total instead | All four |
| 3 | Where bills stand (`home/stage-zoom.tsx`) | One plain line under the headline says what a committee is (the headline itself carries no dotted `Term`: brand.md keeps them out of headings). Two panels at two stated scales. Left: bills still introduced or in committee, small squares of 1–1,000 bills each. Right, zoomed in: every bill that moved, one bigger square per bill, one row per stage, led by "Out of committee" (stage 50: reported and on a floor calendar, 694 in the 119th; those counted as stuck in committee until 2026-10-06). "Passed one chamber" and "Passed both chambers" each carry a note counting the resolutions already finished there (`finishedResolutions`, from `congressStats.resolutionStageCounts`): an adopted House or Senate resolution needs only its own chamber, a concurrent one both. 633 of the 119th's 1,464 "passed one chamber" are such resolutions | Every row and square |
| 4 | What Congress is working on (`home/topic-wheel.tsx`) | Radial chart: the six biggest policy areas as coloured slices, every other topic plus bills with no policy area as one grey slice labelled "Other topics, or none tagged", one dot per ~N bills. Full names, shares and counts live in the legend beside it, never on the rim; on a screen under 18.5em (a 390px phone at a 24px browser font) the legend keeps names and counts and drops the shares, so the row still fits. The centre's total and its label are HTML laid over the SVG, so they keep their size on a phone and follow the reader's font size. Clicking a slice or row pins it and offers "See these bills" and "Ask what they're about" | Pinned topic |
| 5 | Leading sponsors (`home/sponsors-chart.tsx`) | Top 10 members as horizontal bars from zero, coloured by party, count at the bar end | Every bar |
| 6 | Where bills come from (`home/state-map.tsx`) | Tile map, one square per state (plus territories, in a row of their own on the same eleven-column grid, so a territory is the size of a state), shaded in five equal-count steps, keyed by one strip of the five shades with each range under its own shade. "Per member" divides by House seats + 2 senators (one delegate for DC and territories) using the 2020 apportionment, so it is offered only from the 118th Congress on. A readout line above a fixed top-five list shows a state's numbers: on mouse hover or keyboard focus, or on a touch screen after a first tap, which only selects (a second tap, or the readout's "See its bills →" link, opens the bills). The top five never swap out, so they stay clickable. A tile is about 29px on a phone: above WCAG's 24px, under the 44px the rest of the site keeps, because eleven must fit across; the top five and the state filter on `/bills` reach the same pages with full-size rows | Every tile, row and the readout link |
| 7 | Introductions month by month | Two-track chart — introductions up, laws down, **each track independently scaled** — closing with a generated sentence (`lib/monthly-cadence.ts`) naming the busiest month, the quietest full month, and the month whose bills produced the most laws. Laws are counted in the month their bill was **filed**, not signed: the sentence once said "the most signed in Jan ’25 (27)" when the 119th's laws were signed most in Dec ’25. The quietest month skips the month in progress and a Congress's final few days of January. One readout line above the chart gives a month's two counts: set by mouse hover, a tap or a finger drag across the columns, or the arrow / Home / End keys (one tab stop). Each bar's own count is printed only where it fits at the 13px type floor (brand.md, "Type floor"): introductions from `lg`, laws from `sm`; on a phone the readout carries both | No |
| 8 | Volume across recent Congresses | One bar per Congress, max height 140px | Switches Congress |
| 9 | Podcast promo | "The Federalist Papers: Explained" | External links |

Sections 2–8 live inside a cross-fade wrapper. Switching Congress does **not** blank the
page to a skeleton: the previous numbers stay on screen at 50% opacity and
`pointer-events-none` until the new data lands, so a drill-down can never fire against
numbers that no longer match the selection. The hero sits **above** that wrapper, because the
wrapper is re-keyed on the Congress and remounting the hero would throw away a half-typed
question in its ask box; its numbers still come from the same loaded view.

Two edge cases the chamber handles on purpose: a Congress with fewer than 435 bills gets one
seat per bill, and a Congress missing either chamber's party breakdown row (a new Congress's
first sync writes them last) shows a "not built yet" note instead of seats. All-zero counts
would otherwise seat the whole chamber as one party, and one chamber alone would show about
half the bills under a headline about all of them.

"Party not recorded" is a real bucket, not an error: it counts measures Congress.gov lists with no
sponsor. In the data we hold, that is the 117th Congress's eleven H.R. numbers held back for House
leadership: H.R. 2, 9 and 10 reserved for the Speaker, H.R. 11–17 and 20 for the Minority Leader. The assistant can list them with the `bills` filter
`sponsorParty: "none"`, and the whole-Congress `stats` row carries the same party split the
chamber draws.

Numbers in the monthly chart and the state map count bills by the month they were
**introduced** and the state of their **sponsor**; the "became law" figures anywhere on the
page are progress stage 100 only, the same definition `statusBreakdown.becameLaw` uses.

### "Ask about this"

Sections 3 through 8 each carry an "Ask about this" question that interpolates the
current Congress (for example *"Why do most bills never leave committee in the 119th
Congress?"*) and renders an `AskAbout` button (it takes a required `className` and `children`; the
topic wheel uses them for its inline "Ask what they're about"). The comment in `dashboard-client.tsx` states
the rule: this sits **alongside** the drill-down and never replaces it, because browsing and
asking are different intents.

`DashboardClient` also mounts `<AskPageContext congress={viewCongress} />` above the hero. A catalog
fetch with no Congress reads the newest one we hold, so before this the selector and the answer engine
disagreed silently: a reader studying the 117th here and then asking a question was answered
about a different Congress entirely, with nothing on screen to say so. The selector's value now
travels with the question. See [The answer engine → Page context](./overview.md#page-context).

### Bill suggestions in the ask box

Most of what readers type into `HeroAsk` is a search rather than a question: from 13 to 23 Sep
2026, 265 of 340 typed entries were four words or fewer and 66 were a bare bill reference, and
each waited 10–40 seconds for an AI answer. So while the reader types, up to five matching bills
appear under the field (`components/answers/use-bill-suggestions.ts`). They come from the same
`bills.list` query as the `/bills` search box, through `billsService.fetchBills`, so bill
references ("HR 979", "s.1426") become an exact number lookup and the curated acronyms
("KOSA", "NDAA") expand exactly as they do there. The search is scoped to the Congress on screen.
Nothing is searched once the text reads as a question (`readsAsQuestion` in
`lib/bill-suggest.ts`: it ends in "?", or opens with how/what/which/who/why/when/where and runs to
three words or more) or passes 120 characters (`MAX_SEARCH_TEXT_LENGTH` in `lib/bill-query.ts`,
the cap `bills.list` enforces). A question is not a title: from 4 Sep to 4 Oct 2026, suggestions
found a bill only for text of 20 characters or fewer, and the 596 searches past that, from about
55 people, found nothing and were never clicked. Before 2026-09-30, text over 120 characters also
failed on the server (206 console errors in 3 sessions on 29 Sep); the bills service now clamps
every text filter first. The ask box itself takes 2,000 characters and says so near the limit
(brand.md, "Length limits").

The rules live in `lib/bill-suggest.ts` and its tests. The key one is that **Enter still asks
the question** unless a row is highlighted, and the only row highlighted by default is a bill
reference that matched exactly one bill, so "HR 979" + Enter opens H.R. 979 while "climate
change" + Enter asks. "See all matching bills" opens `/bills` with the same text and Congress.
Measured against production on 2026-09-24, a bill-number lookup returns in about 40 ms. A common
topic word takes 0.3–1.4 s, because the title search reads up to 1,024 matches before returning a
page. Events: `bill_suggestions_shown`, `bill_suggestion_clicked`,
`bill_suggestions_see_all_clicked` (see `analytics.md`).

### The starters under the ask box

`lib/starter-questions.ts` builds three starters from the dashboard numbers: the top policy
area, the count that became law, and the share still in committee. Until 2026-09-24 they were
questions sent to the answer engine, and they were its worst: 96 clicks from 2 to 24 Sep, 27
readers gone before any answer, and 63 of the 69 answers stopped early after a median 24–30
seconds, because each asks about hundreds or thousands of bills and a lookup reads 50. They are
now links to the page that answers each one completely: `/bills/topic/<slug>`,
`/bills/enacted` and `/bills/in-committee` for the newest Congress, or the same filter on
`/bills` for an older one, because hub pages always show the newest Congress. The committee
starter is a statement, so it appears only when more than half the bills really are in
committee (early in a new Congress most can still be at "introduced"), leads with the
in-committee count its page shows, and says "Why" only when it links to the hub, whose
explainer answers it. Checked
against production on 2026-09-24: each destination shows the same count as its starter
(113, 2,181 and 18,208 of 19,007 for the 119th; 365, 2,276 and 16,721 of 17,828 for the 117th).
The cold-start fallbacks are still asked.

---

## The queries

Four calls, issued server-side in `loadDashboardData` and mirrored as live subscriptions on
the client through `useOptionalQuery` (`lib/use-optional-query.ts`). If a live query fails, the
historical chart keeps the server snapshot and a newly picked Congress stays in its loading
state; the home page is never replaced by the error screen.

| Query | Args | Reads | Returns |
| --- | --- | --- | --- |
| `bills.getAllCongressOverview` | none | `congressStats` collected | One row per Congress, ascending: totals, chamber split, `stageCounts`, `updatedAt` |
| `bills.getCongressDashboard` | `{ congress }` | 1 `congressStats` row, all `congressPolicyAreas` and `congressSponsors` for that Congress | `null` when there is no stats row, otherwise totals, `lawCapableCount`, `finishedResolutions`, `statusBreakdown`, top 10 sponsors, top 10 policy areas. The two named fields are absent until the stats row has been recomputed with `typeCounts` and `resolutionStageCounts` |
| `bills.getChamberDeepBreakdown` | `{ congress, chamber }` | 1 `congressChamberBreakdowns` row | Party counts, party law counts, state counts, monthly buckets — zero-filled when the row is missing |

`statusBreakdown` is an object keyed by stage **name** (`introduced`, `inCommittee`,
`passedOneChamber`, `passedBothChambers`, `vetoed`, `toPresident`, `signed`, `becameLaw`),
built by a switch over `stageCounts`. Absent stages stay `0`. `lib/starter-questions.ts`
depends on this exact shape and warns against "tidying" it.

`topPolicyAreas` and `topSponsors` are `.collect()` then `.slice(0, 10)` — they are "top N"
**only because the writers insert rows already sorted descending**. There is no `order()` on
the read. See [Known gaps](#known-gaps).

---

## Why the numbers are precomputed

### The four tables

| Table | Written by | Rows today |
| --- | --- | --- |
| `congressStats` | `writeCongressStats` (patch-or-insert) | 3. Besides the stage ladder, each carries `typeCounts` (measures per type) and `resolutionStageCounts` (simple and concurrent resolutions per stage) |
| `congressPolicyAreas` | `writeCongressPolicyAreas` (delete-all-then-insert in one transaction) | ≤ 33 per Congress (31 for the 119th). Each row also carries `stageCounts` (the same bills by stage, counted in the same pass, so they sum to `count`) and `countedAt`, which the bill page's "Among its peers" dot field reads through `bills.getPage` (one row, by the `by_congress_and_policy_area` index) |
| `congressSponsors` | `writeCongressSponsors` (delete-all-then-insert) | ~550 per Congress. One row per *member*, keyed by Congress.gov's member id once bills carry it (`buildSponsorRows`), with every spelling their bills use in `spellings`. Before the `backfillSponsorIdentity` run, rows without ids are one per name and state. See "One member, several spellings" in `overview.md` |
| `congressSponsorNames` | `writeCongressSponsors`, with the member rows, in the same transaction | One per name a member row answers to (`nameKey` of its shown name and each spelling), ~600 per Congress. The lookup a `/bills` sponsor filter starts from (`convex/sponsorLookup.ts`); see "Reading only the members a filter names" in `overview.md` |
| `congressChamberBreakdowns` | `writeCongressChamberBreakdown` (patch-or-insert) | 6 (3 Congresses × 2 chambers) |

`stateCounts` is stored as an **array rather than a record**, because Convex object keys must
be valid identifiers and an odd state code should not be able to break the schema. It is
converted back with `Object.fromEntries` on read.

### The argument, with real numbers

Live `congressStats`, 29 August 2026:

| Congress | Total | House | Senate | Introduced | In committee | Passed one | Passed both | Vetoed | Became law |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 117 | 17,828 | 11,472 | 6,356 | 564 | 16,721 | 176 | 2 | 0 | 365 |
| 118 | 19,315 | 12,556 | 6,759 | 575 | 18,229 | 224 | 0 | 13 | 274 |
| 119 | 18,472 | 12,005 | 6,467 | 479 | 17,693 | 194 | 0 | 2 | 104 |

These figures predate the 30 Sep 2026 stage-calculator fix. The calculator did not recognise
the Library of Congress's "Passed/agreed to in House/Senate" record, so roughly 1,200 measures
per Congress sat in "Introduced" or "In committee" after passing a chamber. Re-derived from the
30 Sep production copy, the 119th reads 52 introduced, 17,668 in committee, 1,452 passed one
chamber, 43 passed both — the live row matches once the backfill below has run. By the 1 Oct
2026 copy the 119th had grown to 19,418 (12,567 House, 6,851 Senate), 119 of them law. The 6 Oct 2026
stage fix adds stage 50, out of committee: re-derived from the 5 Oct copy, the 119th reads 11
introduced, 17,190 in committee, 694 out of committee, 1,464 passed one chamber.

Stages 90 and 95 were zero in all three Congresses when last measured (29 Aug 2026) — the
pipeline records those transitions as "Became Law", which is why no hub page exists for them
either. Stage 80 is no longer near-empty: since the 30 Sep 2026 fix a concurrent resolution
agreed to by both chambers is stored there, and the bill page draws it as "Agreed to" on the
resolution's own road (see [brand.md](brand.md#the-road-a-measure-travels)).

Documents read per home-page load:

| Query | Reads now | Would read by scanning `bills` |
| --- | ---: | ---: |
| `getAllCongressOverview` | 3 | 55,615 |
| `getCongressDashboard` (119) | ~582 (1 stats + 31 policy areas + 550 sponsors) | 18,472 |
| `getChamberDeepBreakdown` (house) | 1 | 12,005 |
| `getChamberDeepBreakdown` (senate) | 1 | 6,467 |
| **Total** | **~587** | **92,559** |

That is roughly a 160× reduction, but the number that matters is not the ratio — it is that
the precomputed cost is **bounded**. It grows with the number of sponsors (~550, fixed by
the size of Congress), not with the number of bills.

This is not hypothetical tuning. Convex caps a single query or mutation at **16 MiB of data
read, 32,000 documents scanned and 16,000 documents written**. A whole-Congress scan is
18,472 bill documents — comfortably over the byte cap and well within striking distance of
the scan cap, with no headroom for growth. Two incidents are recorded in the code:

- An earlier policy-area rollup used `.take(10000)` inside a transaction and **undercounted
  the 119th by roughly 10×**.
- A cross-table policy-area intersection matched the oldest 2,000 subject rows against the
  newest 1,200 bills and **silently returned 0 of 2,070 real "Health" matches**. That is why
  `bills.policyAreaName` is denormalised, and why the recompute counts the same field the
  `/bills` filter reads.

Both failures were silent and returned plausible numbers. That is the reason for the rule
below, not performance.

> **Never aggregate inside a mutation or a query.** Aggregate in an `internalAction`, which
> has no per-transaction document limit, paginating at 2,000 documents a page — then hand the
> finished result to one mutation that writes it atomically.

### When each recompute runs

| Trigger | What it refreshes |
| --- | --- |
| The **last** bill type of a sync ending, if the sync touched any bill | `recomputeCongressRollups`: stats, policy areas, sponsors, both chamber breakdowns. Each type's chain calls `mutations.finishSyncType` on every path that ends it (done, nothing to list, list fetch failed); exactly one gets `last: true`, and that call also closes the run's `syncSnapshots` row (`completed`, or `failed` if any type's fetch failed; overview.md, "Sync runs"). Fires nightly off `daily-incremental-sync` (01:00 UTC) and weekly off `weekly-full-sync` (Sun 02:00 UTC), both **current** Congress only |
| Cron `daily-recompute-stats`, 04:00 UTC | `recomputeAllStats({ only: "current" })`: the current Congress's stats and both chamber breakdowns. A safety net for a sync that died part-way |
| Cron `weekly-recompute-all-stats`, Thu 04:00 UTC | `recomputeAllStats({ only: "finished" })`: stats and both chamber breakdowns for every **finished** Congress, the day after Wednesday's repair pass |
| `reconcileMissingBills` completing a Congress | `recomputeCongressRollups` |
| `pnpm exec convex run --prod congressApi:triggerRecomputeStats '{}'` | Wraps `recomputeAllStats` |

The nightly entry point is `incrementalSync`. (A legacy `dailySync` wrapper around it, wired
to no cron, was deleted on 1 Oct 2026.)

`recomputeAllStats` discovers which Congresses have data by probing
`bills.hasBillsForCongress` for c = 93 … `max(120, currentCongress)` — 28 tiny indexed
queries. The floor of 120 exists so a newly seated Congress is never silently dropped.

Chamber recomputes are kept **sequential, never `Promise.all`** — each paginates 6–7k bills.

Each type used to recount everything itself as it finished, so a night's sync scanned the
whole current Congress eight times, and the 04:00 cron rescanned every finished Congress whose
numbers could not have moved. Together that was about 0.2 GB of database reads a day; see
[Database cost](overview.md#database-cost).

Freshness: the current Congress's rollups are recounted minutes after the nightly sync ends,
and its stats and chamber breakdowns again at 04:00. A finished Congress's stats and chamber
breakdowns are at most a week stale. Policy areas and sponsors ride on a sync or a reconcile
**ending** — there is no rollup cron that refreshes them independently, so a sync that dies
part-way leaves them stale until the next one, and closed Congresses only refresh when a
reconcile touches them.

---

## Drill-down

One chokepoint, `handleDrillDown`, which fires the analytics event, pins the Congress, adds
exactly one more filter, and pushes to `/bills`. (The hero's plain "Browse bills →"
link and the podcast links navigate on their own and are captured separately.)

**Topic links are the one exception, deliberately.** The "→" on each coloured row of the
topic wheel's legend, and the pinned topic's "See these bills", are real `<a href>` elements
rather than scripted pushes, because this is the only page search engines index and a
`router.push` passes no link equity to the topic hub pages at all. They fire
`dashboard_drilldown_clicked` themselves, with identical properties, and let the `href` do the
navigating — so the event still cannot be bypassed, but it now has two call sites rather than
one. If you add a new chart, route it through `handleDrillDown`.

| Element | Filter | Example URL |
| --- | --- | --- |
| "Bills and resolutions" figure | `congress` | `/bills?congress=119` |
| "From the House" / "From the Senate" figure | `chamber` | `/bills?congress=119&chamber=house` |
| "Became law" figure | `status=100` | `/bills?congress=119&status=100` |
| Stage row or square | `status` | `/bills?congress=119&status=40` |
| Topic legend "→", or pinned topic's "See these bills" | `policyArea` | Newest Congress: `/bills/topic/health` (the hub). Older: `/bills?congress=117&policyArea=Health` |
| "Other topics, or none tagged" slice | `congress` | `/bills?congress=119` |
| Sponsor bar | `sponsor` | `/bills?congress=119&sponsor=Rick+Scott` |
| State tile or top-five row | `state` | `/bills?congress=119&state=CA` |

The House and Senate figures used to be dead, because no single `billType` matches every
House-originated type. The `/bills` page has since gained a whole-chamber `chamber` filter,
which is exactly that union, so all four figures now drill through and share one hover.

---

## Known gaps

Recorded so they are decisions rather than surprises.

1. **~550 sponsor rows are read to render 10.** `getCongressDashboard` collects then slices.
   The `by_congress_and_count` index that would make this `.order('desc').take(10)` exists and
   is used by the answer engine, but not here.
2. **"Top" ordering is an artifact of insertion order.** Neither top list applies an
   `order()`. A future writer that inserted unsorted rows would produce a silently wrong
   "top 10" with no error.
3. **Four policy areas are fetched and discarded** on every load — the query returns 10 and the
   wheel colours 6, folding the rest, and untagged bills, into one grey slice.
4. **The monthly chart has no drill-through** — it is the only data section with neither a
   click target nor a link.
5. **Policy areas and sponsors have no independent refresh** — they only update when a sync
   or reconcile completes its last page (see the recompute table above).
6. **`getAllCongressOverview` is never skipped**, so a websocket subscription opens on every
   cold load even though the server-rendered payload already contains the answer.
7. **Nothing tests the dashboard itself.** No test renders `DashboardClient` or exercises
   `getCongressDashboard` / `getChamberDeepBreakdown`. The pure modules underneath *are*
   tested — `convex/billStage.test.ts` for the stage constants,
   `lib/starter-questions.test.ts` for the hero starters — but the rendering and the query
   shapes are not.
8. **The state map's seat counts are hard-coded** (2020 apportionment, in `home/state-map.tsx`).
   They must be revisited after the 2030 census, and the "per member" view deliberately does
   not exist for Congresses before the 118th rather than divide by the wrong seats.

---

## Adding a new precomputed metric

Worked example: *median days from introduction to first committee action, per Congress and
chamber.*

**1. Add the table** to `convex/schema.ts`, beside the other `congress*` tables. Prefer arrays
over records for anything with untrusted keys, and always store `updatedAt`.

```ts
congressTimeToCommittee: defineTable({
  congress: v.number(),
  chamber: v.union(v.literal("house"), v.literal("senate")),
  medianDays: v.number(),
  sampleSize: v.number(),
  updatedAt: v.string(),
}).index("by_congress_and_chamber", ["congress", "chamber"]),
```

**2. Add the atomic writer** to `convex/mutations.ts` as an `internalMutation`, patch-or-insert
against the index — copy the shape of `writeCongressChamberBreakdown`. Set `updatedAt` inside
the mutation, not in the caller.

> `mutations.ts` imports `internalMutation` from `./functions` (the trigger-wrapped version
> that keeps the `billsByStage` and `billsByChamber` aggregates in sync) and
> `internalAction` / `internalQuery` from `./_generated/server`. Using the wrong import is how
> an aggregate silently drifts from the table.

**3. Reuse an existing paginated reader.** `getBillsPageByCongress` paginates a whole Congress;
`getChamberBillsPage` paginates one (Congress, bill type). Only add a new `internalQuery` if
you need a different index or projection.

**4. Add the `internalAction` that aggregates.** Page size 2,000; loop with `for (;;)` and
break on `isDone`; annotate the page result with an explicit type alias — the codebase
declares `StatsBillPageResult`, `BillPageResult` and `ChamberBillPageResult` for exactly this
— to avoid circular-inference errors.

```ts
export const recomputeCongressTimeToCommittee = internalAction({
  args: { congress: v.number(), chamber: v.union(v.literal("house"), v.literal("senate")) },
  handler: async (ctx, args) => {
    const billTypes = args.chamber === "house" ? HOUSE_BILL_TYPES : SENATE_BILL_TYPES;
    for (const billType of billTypes) {
      let cursor: string | null = null;
      for (;;) {
        const page: ChamberBillPageResult = await ctx.runQuery(
          internal.mutations.getChamberBillsPage,
          { congress: args.congress, billType, cursor, numItems: 2000 },
        );
        for (const bill of page.page) { /* accumulate */ }
        if (page.isDone) break;
        cursor = page.continueCursor;
      }
    }
    await ctx.runMutation(internal.mutations.writeCongressTimeToCommittee, { /* … */ });
  },
});
```

Any real arithmetic belongs in its own unit-tested module, the way `convex/baseRates.ts` backs
the committee base rates and `convex/billStage.ts` backs stage derivation. That is what makes
the numbers testable without a database.

**5. Wire it into the schedule** — both places, or say in the PR which you are skipping:
post-sync (`recomputeCongressRollups` in `congressApi.ts`, which the last finishing sync type
and `reconcileMissingBills` both call) and nightly (`recomputeAllStats`). If it is expensive and historical data
barely moves, give it its own weekly cron instead, the way `weekly-committee-base-rates` does.

**6. Add the public read query** in `convex/bills.ts`: a single indexed row, and **always
return a zero-filled shape rather than `null`** when the row is missing, so a fresh deploy
renders an empty chart instead of crashing. Copy `getChamberDeepBreakdown`.

**7. Update the docs and analytics.** A new dashboard section needs its events registered in
[`analytics.md`](analytics.md) and helpers in `lib/analytics.ts` in the same commit, and this
file and the [reader guide](reader-guide.md) updated if what a reader sees has changed.

---

## Performance rules

| Pattern | Verdict |
| --- | --- |
| Single indexed row lookup | Fine |
| Small collection (`congressStats`, 3 rows) | Fine |
| `.take(n)` on an indexed range with a bounded `n` | Careful — know what happens when the cap binds |
| `.collect()` on a per-Congress table (~550 rows) | Tolerated on the dashboard today; index and `.take()` is better |
| `.collect()` on `bills` | Never — 18,472 documents blows the 16 MiB read cap and approaches the 32,000-document scan cap |
| Aggregating inside a mutation or query | Never — use an `internalAction` and paginate |
| Cross-table intersection to filter bills | Never — this is the bug that returned 0 of 2,070 Health matches. Denormalise instead |
