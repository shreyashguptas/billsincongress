# Analytics tracking plan (PostHog)

This file is the **single source of truth** for product analytics on Bills in Congress.
Every event we send to PostHog is registered here. If an event is not in this file, it
should not exist in the code — and if it's in this file, it must exist in the code.

- PostHog project: **BillsInCongress** (project id `451900`, US Cloud, `https://us.posthog.com`)
- Client SDK: `posthog-js`, initialized in `instrumentation-client.ts`
- Server SDK: `posthog-node`, wrapped in `lib/posthog-server.ts` (server-side `$exception` only; the AI traces and log lines are sent from Convex with `fetch`)
- Typed event helpers (use these, never call `posthog.capture` with a raw string): `lib/analytics.ts`

---

## ⚠️ The contract — read this before changing any feature

**These rules are mandatory for every code change (human or AI):**

1. **New feature → new events.** Any new user-facing feature MUST ship with analytics:
   - Add the event(s) to the registry table in this file.
   - Add a typed helper to `lib/analytics.ts`.
   - Call the helper from the feature code.
   - All three in the same commit as the feature.

2. **Removed feature → removed events.** When a feature is removed:
   - Delete its `lib/analytics.ts` helpers and all call sites.
   - Move its rows from the registry table to the "Retired events" section at the bottom
     of this file (with the date) — never silently delete history, since old data still
     exists in PostHog.

3. **Changed feature → reviewed events.** If a feature's UX changes (new steps, renamed
   buttons, different flow), check whether its events and properties still describe
   reality. Update names/properties if not, and note the change in "Retired events".

4. **Never rename an event casually.** Renaming breaks every insight, funnel, and
   dashboard built on it. If a rename is truly needed, treat it as remove + add and
   note it in "Retired events".

5. **Event names** are `snake_case`, lowercase, in `object_action` (past tense) form:
   `bill_viewed`, `signup_completed`, `bills_filters_applied`. Properties are
   `snake_case` too. Don't invent new naming styles.

6. **No identity data in event properties.** Email, name and account id go on the
   **person profile** via `identify()`, never on individual events.
   Reader-typed free text does reach event properties today, deliberately, because knowing
   what people ask is the point of collecting it: `answer_question_submitted.question` (the
   whole question), `answer_rated.question` and `.previous_question` when a reader says an
   answer was wrong (the same text again, sent with the answer so the report can be
   reproduced; `answer_rated.answer` is the assistant's text, which can quote the reader),
   the AI traces' `$ai_input` / `$ai_input_state` (the question and the whole conversation
   so far, kept 30 days — see "AI traces"), and — less obviously — `answer_question_submitted.scope_label` and
   `answer_starter_clicked.starter_text`, both of which interpolate the reader's typed title
   search into a label. The custom search events send a `query_length`, not the text
   (`bills_no_results` stopped sending `title_query` in the filter redesign), **but that does
   not keep search text out of PostHog**: the header search, the bills-list search and "See
   all matching bills" all land on `/bills?title=<text>`, and every filter (sponsor names
   included) is a URL parameter too. `$current_url` carries it on the pageview and every event
   from that page, it becomes `$referrer` on the next page and can land in the person's
   `$initial_*` properties, and session replay records the URL. `lib/redact-secrets.ts` strips
   only the unsubscribe token. A `query_length`-only property is therefore not a privacy
   control on its own; the URL has to be handled as well. All of this is
   disclosed in the Privacy Policy (`app/privacy/page.tsx`): §2 lists what typed text reaches
   analytics, §3 says question text goes to PostHog, and §6 names it on the PostHog entry; the
   reader guide's ["What is collected about you"](reader-guide.md#what-is-collected-about-you)
   says the same. Adding another free-text property is a privacy decision, not a routine one:
   raise it explicitly and update the Privacy Policy and the reader guide in the same change.

---

## What PostHog captures automatically (no code needed)

**Only one of these is configured in code.** `instrumentation-client.ts` sets exactly seven
keys — `api_host`, `ui_host`, `defaults: '2026-01-30'`, `capture_exceptions: true`,
`debug`, `session_recording` (text masking only, see below) and `before_send`. Everything
else in the table below comes from the `defaults: '2026-01-30'` preset plus **PostHog project
settings** (remote config), which means it can be changed by someone in the PostHog UI with no
commit here. There is no `autocapture` or `enable_heatmaps` key anywhere in this repository.

**The reader's email, name and photo never reach a replay** (since 1 Nov 2026). `session_recording`
sets `maskTextSelector: '*'` and `maskTextFn: maskReplayText` (`lib/replay-privacy.ts`), so
every text node replay records passes through one function. It stars out anything shaped like
an email address, wherever it appears, and the whole text of any element carrying
`PRIVATE_TEXT_CLASS` (`ph-mask`), which the two places that print the reader's name use (the
account menu and the `/account` heading). Other text is recorded unchanged. A new screen that
shows the reader's email is covered automatically; one that shows their name must add the class.

The avatar is not recorded at all. Text masking cannot hide a photo (its `src` is recorded as
is, and a Google sign-in's photo is the reader's face) or the initials (no `@`). `AvatarMark`
(`components/brand/pro-mark.tsx`, every place the avatar appears) and the photo crop dialog
carry `PRIVATE_BLOCK_CLASS` (`replay-private`), wired as `session_recording.blockSelector`, so
replay stores an empty box of the same size. It is a separate class rather than PostHog's
`ph-no-capture`, which would also drop autocaptured clicks on the account menu button.
`lib/replay-privacy.test.ts` fails if either piece of this wiring is removed.

| Capture | What it gives us | Turned on by |
|---|---|---|
| `$pageview` / `$pageleave` | Every page visited, time on page, exit pages, full URL, referrer | `defaults` preset |
| `$autocapture` | Every click on links/buttons/inputs across the whole site (incl. nav, footer, Learn/About CTAs) | `defaults` preset + project setting `autocapture_opt_out: null` |
| Session replay | Video-style recordings of real sessions, console logs, network perf | Project setting `session_recording_opt_in: true` |
| `$web_vitals` | LCP, CLS, FCP, INP per page | Project setting `autocapture_web_vitals_opt_in: true` |
| `$exception` | Uncaught JS errors and unhandled promise rejections (Error Tracking) — third-party noise filtered, see below. Since 13 Sep 2026 also reported explicitly by the error boundaries, which catch a render failure before the window-level handler can see it. Since 11 Dec 2026 also by `useOptionalQuery`, once per failed Convex query per widget that reads it (a shared query such as `users.currentUser` can report once from each of its widgets), in a part of the page the reader can do without (Save and Alert buttons, account menu, home page live chart), which no longer throws to a boundary | **Code**: `capture_exceptions: true` (also on project-side as `autocapture_exceptions_opt_in`, but the init key is what makes it independent of the UI toggle), plus `analytics.captureException()` from `app/error.tsx`, `app/global-error.tsx` and `lib/use-optional-query.ts` |
| Heatmaps | Click/move/scroll-depth maps per page (rendered from autocapture data) | Project setting `heatmaps_opt_in: true` |
| `$rageclick` | Repeated frustrated clicks on the same element | `defaults` preset |
| `$conversations_loaded` | PostHog's support (Conversations) widget loaded on the page. Arrives on every page view since 12 Sep 2026, about 5,700 events in the 30 days to 1 Oct 2026, so it is noise in any "all events" chart | PostHog project settings (the Conversations product), not this repository |
| `$workflows_email_*` | **Not captured: the project setting is off.** PostHog can record each email a workflow sends as `sent`, `delivered`, `bounced` and `blocked` events, but only when "Capture email engagement events" is on (Settings → Workflows → Engagement events; `workflows_config.capture_workflows_engagement_events`). On this project it is off, so none reach the event stream, although the emails do go out: in the 30 days to 1 Oct 2026 the workflow metrics show sign-in codes 7 sent, 7 delivered, 0 failed (one soft bounce on 30 Sep), billing 2 sent and 2 delivered (25 Sep), and bill alerts none ever sent. Delivery and bounces of every email the site sends (sign-up and password-reset codes, bill alerts, Pro plan-change notices) are recorded only in each workflow's Metrics and Invocations tabs. No opens or clicks are tracked either way, because tracking is off on those sends | PostHog Workflows, not the browser. The workflows are "Bills.Congress: sign-in codes", "…: bill alerts" and "…: billing"; see "Email" in [`overview.md`](overview.md#email). The site's request names its run `bic_email_requested`, but that is **not** an ingested event either (the workflow has no "Capture event" step); the payload, code included, is kept only in the workflow's Invocations tab |

Project-side settings worth knowing when reading this data, because none of them are
visible in the repo:

| Setting | Value | Consequence |
|---|---|---|
| `session_recording_masking_config` | `null` | No masking is configured here — replays use posthog-js defaults, which **mask the value of every input** (the ask box, the auth forms), plus the code's text mask above (email addresses and the reader's name). Other on-page text is **not** masked. So a question is hidden while it is being typed and visible again the moment the transcript renders it back as text. |
| `session_recording_retention_period` | `30d` | Replays are deleted after 30 days; older sessions cannot be reviewed. |
| `session_recording_sample_rate` | `null` | Every session is recorded, not a sample. |
| `capture_console_log_opt_in` | `true` | Console output is captured inside replays. |
| `anonymize_ips` | `false` | IPs reach PostHog and are used for city-level geo. |
| `event_retention_months` | `84` | Retention is *configured* at 84 months, but enforcement is off on this project, so no product event has actually been deleted yet. |
| `capture_dead_clicks` | `false` | No `$dead_click` events. |
| `test_account_filters` | person not in cohort `341621` | The "internal users" filter in the UI relies on this cohort. |

> **Every event loses the unsubscribe token before it is sent.** The same `before_send` hook
> first runs `redactEvent` (`lib/redact-secrets.ts`): the bill-alert unsubscribe link carries a
> token in its URL (`/alerts/unsubscribe?token=…`) that switches off a reader's alerts without
> signing in, so it is replaced with `[redacted]` in `$current_url`, `$referrer`, the person's
> `$initial_*` properties and a session replay's recorded page URL. Queries on those URLs still
> work; only the token's value is gone. Tested in `lib/redact-secrets.test.ts`.

> **`$exception` is filtered before it is sent.** Since 26 Aug 2026,
> `instrumentation-client.ts` passes a `before_send` hook that drops exceptions
> raised by software that is not this site: Microsoft Outlook's link scanner,
> browser-extension messaging failures, and the browser's own opaque
> `Script error.` reports that arrive with no stack frames. Those were roughly
> 300 of the ~320 exceptions recorded in the preceding ten weeks, which made the
> error count unreadable rather than merely wrong.
>
> Added 13 Sep 2026: the browser engine's benign `ResizeObserver loop` notices,
> which report no failure. These are deliberately not part of the count above —
> they were first seen on 1 Sep 2026, after that ten-week window closed, and
> numbered 3 events from one visitor.
>
> Added 1 Oct 2026: two more third-party sources. A crypto-wallet script that
> browsers inject (`window.ethereum`; 9 events from one Brave-on-iOS visitor on
> 30 Sep 2026 — this site has no wallet code), and Facebook's Android in-app
> browser losing its Java bridge (`Error invoking postMessage: Java object is
> gone`, 1 event). React's `Failed to execute 'removeChild' on 'Node'` is
> deliberately **not** dropped. Translators and page-rewriting extensions cause
> it, but its frames are identical to a real bug of ours, and every recorded
> instance (9 events, 3 visitors, 28–30 Sep 2026) came through the error
> boundaries, so each was a reader shown the error screen. They were: the shared
> `Select` rendered bare text that translation replaces, fixed the same day (see
> "Gaps worth fixing" in `overview.md`), so a new one is worth a look.
>
> The rules live in `lib/error-filter.ts` with the reasoning for each, and are
> tested against verbatim production messages in `lib/error-filter.test.ts`.
> Anything that this codebase could plausibly have caused is deliberately kept,
> including `SecurityError: The operation is insecure.` and
> `TypeError: Failed to fetch` — a dropped event cannot be investigated later.
>
> Two consequences when reading error charts: exception counts before and after
> 26 Aug 2026 are not comparable, and **only `$exception` is filtered** — every
> product event in the tables below is sent exactly as it was.
>
> A stale-asset `ChunkLoadError` is **not** filtered. Since 16 Oct 2026 an unhandled one
> also triggers one guarded page reload (window listener in `instrumentation-client.ts`, see
> "Error boundaries" in `overview.md`); the listener does not suppress the event, so it is
> still recorded, and a reader who recovered shows a second `$pageview` of the same URL
> seconds later.

Server-rendered pages with no interactivity (the About page and the legal pages — `/terms`,
`/privacy`) intentionally have **no custom code** — their clicks are covered by autocapture.
Five CTAs carry a `data-ph-capture-attribute-*` tag so they can be filtered by name in
PostHog: `about-github` and `about-browse-bills` (`app/about/page.tsx`),
`learn-enacted-bills` and `learn-browse-bills` (`app/learn/page.tsx`) and `home-browse-bills`
(`components/dashboard/home/shared.tsx`, the "Browse bills" link beside the hero's Congress
picker). The legal pages carry **no** such tags —
they have no analytics markup of any kind. The Learn page has one interaction (the state
picker) and fires one custom event — see "Learn page" below.

---

## Custom event registry

### Identity & auth

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `signup_form_submitted` | User submits the email+password sign-up form | `method: "password"` | `components/auth/sign-up-form.tsx` |
| `signup_verification_submitted` | User submits the 6-digit email verification code | — | `components/auth/sign-up-form.tsx` |
| `signup_verification_code_resent` | User clicks "Resend code" | — | `components/auth/sign-up-form.tsx` |
| `signup_completed` | Account creation fully done (email verified, or Google OAuth return for a fresh account) | `method: "password" \| "google"` | `components/auth/sign-up-form.tsx`, `components/analytics/posthog-auth-sync.tsx` |
| `signup_failed` | Sign-up step errored | `step: "credentials" \| "verification"`, `reason` | `components/auth/sign-up-form.tsx` |
| `signin_submitted` | User submits the sign-in form | `method: "password"` | `components/auth/sign-in-form.tsx` |
| `signin_completed` | Sign-in succeeded (password, or Google OAuth return for an existing account) | `method: "password" \| "google"` | `components/auth/sign-in-form.tsx`, `components/analytics/posthog-auth-sync.tsx` |
| `signin_failed` | Sign-in failed | `reason: "invalid_credentials" \| "other"` | `components/auth/sign-in-form.tsx` |
| `password_reset_requested` | Reader asks for a reset code (added 2026-09-30): submits their email on `/forgot-password` (`surface: "forgot_password"`), or presses "Email me a code" under "Change password" on `/account` (`"account"`). On `/forgot-password` the form moves on to the code step whatever the server says, so this counts attempts, not emails sent; compare with the sign-in codes workflow's own metrics in PostHog | `surface: "forgot_password" \| "account"` | `components/auth/reset-password-form.tsx` (on `/account`, inside `components/account/change-password-button.tsx`) |
| `password_reset_code_resent` | Reader clicks "Resend code" on the reset step | `surface` | `components/auth/reset-password-form.tsx` (on `/account`, inside `components/account/change-password-button.tsx`) |
| `password_reset_submitted` | Reader submits the 6-digit code and a new password | `surface` | `components/auth/reset-password-form.tsx` (on `/account`, inside `components/account/change-password-button.tsx`) |
| `password_reset_completed` | The new password was saved; the reader is signed in and every other session on the account is signed out (from `/account` the reader simply stays signed in). Not also sent as `signin_completed` | `surface` | `components/auth/reset-password-form.tsx` (on `/account`, inside `components/account/change-password-button.tsx`) |
| `password_reset_failed` | A reset was refused. `invalid_code` covers a wrong or expired code, too many tries and an address with no password account, which the form deliberately cannot tell apart — and also any other failure (a dropped connection, a server error), so it is not purely a count of bad codes. `code_not_sent` is `/account` only: the reset code could not be sent (the five-an-hour limit, or a failed request) and the dialog said so; `/forgot-password` never reports it, so it cannot reveal which addresses have accounts | `surface`, `reason: "password_requirements" \| "invalid_code" \| "code_not_sent"` | `components/auth/reset-password-form.tsx` (on `/account`, inside `components/account/change-password-button.tsx`) |
| `header_auth_clicked` | Signed-out reader clicks Sign in or Sign up in the header (added 2026-09-25). A device where an account has been signed in before is offered only Sign in; any other device gets both on desktop and Sign up alone on phones; an auth page shows only the other form (`lib/auth-cta.ts`) | `cta: "sign_in" \| "sign_up"`, `known_device` | `components/auth/user-menu.tsx` |
| `auth_google_clicked` | User clicks a "Continue with Google" button (before OAuth redirect) | `intent: "sign_in" \| "sign_up"` | `components/auth/google-button.tsx` |
| `signed_out` | User signs out | — | `components/auth/user-menu.tsx`, `app/account/page.tsx` |
| `welcome_modal_shown` | New-user welcome/celebration modal appeared | — | `components/auth/welcome-new-user.tsx` |
| `avatar_editor_opened` | Reader picked a photo from the account page's avatar and it decoded; the crop dialog opened (added 2026-09-29) | `file_type` (the picked file's MIME type), `file_kb` (its size), `had_photo` | `components/account/avatar-button.tsx` |
| `avatar_editor_cancelled` | Reader closed the crop dialog without saving | — | `components/account/avatar-button.tsx` |
| `avatar_saved` | The cropped photo was uploaded and attached; it is now the reader's avatar | `format: "webp" \| "jpeg"` (JPEG only where the browser cannot encode WebP), `output_kb`, `zoom` (1–4, two decimals), `replaced: "upload" \| "google" \| "none"`, `duration_ms` (Upload press to attached) | `components/account/avatar-button.tsx` |
| `avatar_failed` | A photo could not be read (`stage: "read"`: not an image the browser can open, or over 50 MB), uploaded (`"upload"`) or attached (`"save"`: rejected by the server, or rate limited) | `stage`, `reason` (our code, e.g. `UNREADABLE_IMAGE`, `TOO_LARGE`, `RATE_LIMITED`, `AVATAR_INVALID`) | `components/account/avatar-button.tsx` |
| `avatar_removed` | Reader chose "Remove photo"; the avatar is back to initials | `previous: "upload" \| "google"` | `components/account/avatar-button.tsx` |
| `avatar_google_restored` | Reader chose "Use Google photo" to show their Google picture again | — | `components/account/avatar-button.tsx` |

### Bill discovery (dashboard + browse)

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `dashboard_congress_selected` | User switches Congress with the dropdown in the home hero | `congress` | `components/dashboard/home/shared.tsx` |
| `dashboard_drilldown_clicked` | User clicks any home-page stat or chart that drills into the bills data: the four headline figures, a stage in "Where bills stand", a topic's "→" link or the pinned topic's "See these bills", the grey "Other topics, or none tagged" slice's browse link, a sponsor bar, a state tile (a click; on a touch screen the second tap, since the first only selects the state), a top-five row, or the state readout's "See its bills →" link. Destination is a filtered `/bills` URL, except a policy area on the newest Congress, which goes to that topic's hub page. `filter_type` is one of `congress`, `chamber` (House/Senate cards, since 24 Sep 2026), `status`, `policyArea`, `sponsor`, `state` | `filter_type`, `filter_value`, `congress` | `components/dashboard/dashboard-client.tsx` (`handleDrillDown`), `components/dashboard/home/topic-wheel.tsx`, `components/dashboard/home/state-map.tsx` |
| `home_chamber_party_focused` | Reader hovers a party's seats in the hero chamber, or hovers, focuses or clicks/taps (pins) its legend entry. Once per party per page view | `party: "D" \| "R" \| "I" \| "U"`, `congress` | `components/dashboard/home/hero.tsx` |
| `home_topic_selected` | Reader pins a slice of the topic wheel (clicking the slice or its legend row). Unpinning sends nothing | `policy_area`, `is_rest` (the grey "Other topics, or none tagged" slice), `congress` | `components/dashboard/home/topic-wheel.tsx` |
| `home_state_map_measure_changed` | Reader switches the state map between total bills and bills per member | `measure: "total" \| "per_member"`, `congress` | `components/dashboard/home/state-map.tsx` |
| `bills_filter_applied` | A filter moves off its default or changes value. Fires from one chokepoint, so it cannot drift per control | `filter_kind`, `filter_value` (omitted for `title` and `sponsor`), `query_length` (`title` only), `sponsor_count` (`sponsor` only), `surface`, `active_filter_count` | `app/bills/bills-client.tsx` |
| `bills_filter_removed` | A filter returns to its default outside the empty-result state | `filter_kind`, `surface`, `active_filter_count` | `app/bills/bills-client.tsx` |
| `bills_filter_panel_opened` | A filter picker or the "All filters" panel opens | `filter_kind` (or `"all"`), `layout`, `active_filter_count` | `components/bills/filters/filter-field.tsx`, `components/bills/filters/all-filters-panel.tsx` |
| `bills_filter_panel_closed` | It closes | `filter_kind`, `layout`, `changes_made`, `dwell_ms`, `active_filter_count` | `components/bills/filters/filter-field.tsx` |
| `bills_filter_search_used` | In-picker search settles (500ms debounce, once per settled query) | `filter_kind`, `query_length`, `result_count`, `selected` | `components/bills/filters/option-list.tsx` |
| `bills_congress_scope_changed` | Reader switches which Congress /bills is showing | `congress`, `active_filter_count` | `components/bills/filters/congress-scope.tsx` |
| `bills_results_truncated` | The backend reported the results list as a sample rather than the whole set (passive, once per filter set) | `filter_kinds`, `shown`, `known_total` | `app/bills/bills-client.tsx` |
| `bills_filters_cleared` | User clicks "Clear all" filters | `active_filter_count`, `surface` | `app/bills/bills-client.tsx`, `components/bills/filters/filter-bar.tsx`, `components/bills/filters/all-filters-panel.tsx` |
| `bills_sort_changed` | Reader picks an order from the Sort menu on /bills (added 2026-11-02). Every order is newest first; which ones are offered depends on the filters (`lib/bills/sort.ts`) | `from_sort` and `to_sort` (`relevance` — a title search's "Best match", `stage` — the day the bill reached the Outcome filtered on, `latestAction`, `introduced`; `from_sort` is the filter set's default when the reader had not picked), `is_default` (they picked the default back), `active_filter_count` | `app/bills/bills-client.tsx` |
| `header_search_submitted` | Reader submits the search field in the site header (lg and up; added 2026-09-25 with the redesign). Lands on `/bills?title=…`, or plain `/bills` when empty. Since 2026-11-24 a search made on `/bills` updates the list in place (no page load; `lib/header-search.ts`), and one made elsewhere shows "Searching…" until the page arrives, so a second submit within 30 s from the list should now mean a new search, not a retry of a stuck one. Still fires when the list already shows that search (nothing else happens then) | `query_length` | `components/navigation.tsx` |
| `bills_load_more_clicked` | User clicks "Load more bills" | `next_page`, `loaded_count` | `app/bills/bills-client.tsx` |
| `bills_no_results` | A filtered search returned zero bills (UX friction signal) | `active_filter_count`, `query_length` | `app/bills/bills-client.tsx` |
| `bills_query_relayed` | The browser could not reach Convex directly (a connection failure, not a Convex error), so this page load's bills reads — list, count, sponsor picker, sync status — switch to the same-origin `/api/bills/query` relay. Once per page load, at the first failed call. Added 2026-09-25 | `query` (`list` \| `listCount` \| `listAllSponsors` \| `getSyncStatus`: the call that failed first) | `lib/services/bills-service.ts` |
| `bills_no_results_filter_removed` | User drops one filter via a chip in the empty-result state — measures whether the dead-end escape hatch works, and which filter people blame first | `filter_kind`, `active_filter_count` | `app/bills/bills-client.tsx` |
| `bills_no_results_sponsor_suggested` | An empty `/bills` title search named exactly one member of Congress ("jamie raskin", "warner"), so the empty state offered "Show bills sponsored by …" (passive, once per empty result). Added 2026-09-30 | `match_kind` (`full_name` \| `first_last` \| `last_name`), `query_length` | `app/bills/bills-client.tsx` |
| `bills_no_results_sponsor_accepted` | Reader clicks that offer: the text leaves the title search and the member is added to the sponsor filter. Also fires `bills_filter_applied`/`bills_filter_removed` with `surface: "empty_state"`. Added 2026-09-30 | `match_kind`, `query_length` | `app/bills/bills-client.tsx` |
| `bills_no_results_ask_offered` | An empty `/bills` title search read as a question ("how many bills about…": it ends in "?", or opens with how/what/which/who/why/when/where and runs to three words or more), so the empty state offered "Ask this question" (passive, once per empty result; a member's name gets the sponsor offer instead). Added 2026-10-04 | `query_length` | `app/bills/bills-client.tsx` |
| `bills_no_results_ask_accepted` | Reader clicks that offer: the question goes to the assistant with the list's other filters but not the title search. Also fires `answer_question_submitted` with `source: "typed"`. Added 2026-10-04 | `query_length` | `app/bills/bills-client.tsx` |
| `bill_card_clicked` | User clicks a bill row in a bill list (`/bills` or a hub page). Named for the card the row replaced in the 2026-09-25 redesign; the name is kept so saved insights keep working | `bill_id`, `bill_type`, `bill_number`, `congress`, `policy_area`, `progress_stage` | `components/bills/bill-card.tsx` |
| `bill_suggestions_shown` | Instant bill suggestions under the home ask box settle on a result set while the list is open (passive, 150ms debounce, once per settled query and Congress, including zero results; never fires for text over 120 characters (since 2026-09-30) or text that reads as a question (since 2026-10-04), neither of which is searched | `match_kind` (`number` \| `acronym` \| `title`), `query_length`, `result_count`, `congress` | `components/answers/hero-ask.tsx` |
| `bill_suggestion_clicked` | Reader opens a suggested bill from the home ask box | `bill_id`, `position` (1-based), `method` (`click` \| `enter`), `match_kind`, `query_length` | `components/answers/hero-ask.tsx` |
| `bill_suggestions_see_all_clicked` | Reader clicks "See all matching bills" under the suggestions, which opens `/bills` filtered by the typed text and the Congress on screen | `match_kind`, `query_length`, `result_count` | `components/answers/hero-ask.tsx` |
| `hub_viewed` | A topic / chamber / status hub page was rendered (passive, once per view+order+page) | `hub_kind`, `hub_path`, `bill_count`, `page`, `order` (`newest` \| `oldest`; added 2026-09-30, absent on earlier events) | `app/bills/_hub/hub-view-tracker.tsx` |
| `hub_order_changed` | Reader switches a hub between "Newest first" and "Oldest first" (added 2026-09-30, when hubs gained a real date order). The page that follows reports its own `hub_viewed` with the new `order` | `hub_kind`, `hub_path`, `from_order`, `to_order`, `page` (the page they were on; a change of order returns to page 1) | `app/bills/_hub/hub-view-tracker.tsx` (`HubOrderSwitch`) |
| `hub_link_clicked` | User clicks a link into a hub from a /bills filter picker footer, a sibling row on another hub, the foot of a bill page (`placement: "bill_page"`, since 2026-10-14: the bill's topic, stage and chamber pages), or the site footer (`placement: "footer"`, since 2026-09-25: House bills, Senate bills and Bills that became law; before that the footer's seven chamber and stage links reported only `$autocapture`). **Not** the homepage topic wheel's links, which go to a topic hub but report `dashboard_drilldown_clicked` instead. `placement: "directory"`, the "Guides to every topic and stage" box on /bills, stopped on 2026-11-02 when the box was removed | `from_path`, `to_path`, `hub_kind`, `placement` | `app/bills/_hub/hub-view-tracker.tsx`, `components/bills/filters/filter-field.tsx`, `components/footer.tsx`, `components/bills/bill-related.tsx` (each through `HubLinkTracker` or the helper directly) |

**`filter_kind` vocabulary** (shared by `bills_filter_applied`,
`bills_filter_removed`, `bills_filter_panel_*` and
`bills_no_results_filter_removed`, and defined once in
`lib/bills/filter-registry.ts`): `title`, `bill_number`,
`status`, `policy_area`, `state`, `bill_type`, `sponsor`, `introduced_date`,
`last_action_date`, `congress`, `chamber`. These are deliberately NOT renamed to
match the reader-facing labels ("Outcome", "Topic", "Sponsor's state") — the
labels are free to change, the metric vocabulary is joined against historical
data and against `dashboard_drilldown_clicked.filter_type`.

**`filter_kind: "status"`, `filter_value: "20"` changed meaning on 2026-10-16.**
The value is still "Just introduced", but it now means the bills introduced in
the last 30 days, at any stage, instead of stage 20 (11 placeholder numbers in
the whole 119th; `lib/bills/just-introduced.ts`), except with an earlier
Congress chosen, where it is still stage 20. The value was kept so saved
insights and old `/bills?status=20` links keep working. Before that date, a
`bills_no_results` on a `status=20` URL was the stage being empty; after it, it
is a real empty combination.

**`layout` is the payoff property of the filter redesign.** It records whether a
picker opened as a bottom `sheet` or an anchored `popover`, which is chosen by
the reader's pointer device rather than by screen width. Cross-tabbing
`bills_filter_panel_closed.changes_made` by `layout` is the only way to find out
whether one of the two surfaces underperforms for this audience; `dwell_ms` by
`filter_kind` says whether putting a filter behind a tap cost anything.

**No raw reader text on any of these events.** `title` sends `query_length` and
`sponsor` sends `sponsor_count`. `bills_no_results` was changed in the same
commit to send `query_length` instead of the raw `title_query` it used to carry;
the property is additive-by-replacement, so historic `title_query` data is
untouched and no saved insight breaks.

**Home search suggestions (added 2026-09-24).** Most home ask-box entries are
searches, not questions: from 13 to 23 Sep 2026, 265 of 340 typed entries were four
words or fewer and 66 were a bare bill reference, each waiting 10–40 seconds for an
AI answer. `bill_suggestions_*` measure whether showing matching bills while the
reader types replaces those waits. Read them against `answer_question_submitted`
(`surface: "home"`, `source: "typed"`) in the same session: a falling share of short
typed questions alongside rising `bill_suggestion_clicked` is the win. Like the
events above, no query text is sent.

**`bills_no_results` before 2026-09-25 also counts failed requests.** `fetchBills` returned a
request that never reached Convex as an empty page, so readers on networks that block
`*.convex.cloud` fired this event on every filter change — 105 of 439 events (17 of 89 people)
in the week to 25 Sep 2026 came from sessions whose console shows the request failing, and
those are only the sessions that were recorded. Failed requests now go through a same-origin
relay (`bills_query_relayed`) or show an error, and fire nothing here.

**`bills_no_results` volumes before 2026-08-29 are inflated and not comparable.**
The search box had no debounce, so every keystroke fired a query and every
intermediate prefix that matched nothing fired this event — 10,597 events from
1,436 people in 90 days, with a query-length distribution decaying smoothly from
one character. The 250ms debounce added with the filter redesign means it now
fires roughly once per settled search.

### Bill detail & AI chat

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `bill_viewed` | Bill detail page rendered (top of the chat funnel) | `bill_id`, `bill_type`, `bill_number`, `congress`, `policy_area`, `progress_stage`, `has_summary`, `has_pdf` | `components/bills/bill-details.tsx` |
| `bill_base_rate_viewed` | Committee base-rate context line shown on a bill detail page (passive, once per bill view). Not shown, so not sent, for a bill whose Congress has ended (since 4 Nov 2026) | `bill_id`, `chamber`, `days_in_committee`, `base_rate_percent`, `base_rate_sample` | `components/bills/bill-details.tsx` |
| `bill_journey_viewed` | The journey (the to-scale stage bar, its chapters and the Congress clock) drawn on a bill page, in its own "How it got here" section under the summary (in the status panel above it until 2026-11-04) (passive, once per bill view). `bar_drawn` is false when the bill has spent time in only one stage and the plain track shows instead; `outcome` is `law`, `signed`, `vetoed`, `adopted`, `expired` or `open` | `bill_id`, `progress_stage`, `chapters`, `total_days`, `outcome`, `bar_drawn` | `components/bills/bill-journey.tsx` |
| `bill_journey_expanded` | Reader tapped "Show every step" under a bill's journey on a phone, where the stages start folded to their phases (since 2026-11-04; from `sm` up every step is always shown, so it never fires there). Once per opening; arriving by the status card's "How it got here" link opens the steps without it | `bill_id`, `chapters`, `events` (dated moments revealed) | `components/bills/bill-journey.tsx` |
| `bill_peers_viewed` | The reader scrolled to the "Among its peers" dot field on a bill page (30% of it on screen; once per bill view) | `bill_id`, `policy_area`, `peer_total`, `law_count`, `ring_shown` | `components/bills/bill-peers.tsx` |
| `related_bill_clicked` | Reader clicks one of the up to five same-topic bills in "Keep reading" at the foot of a bill page (same Congress, most recently acted on; since 2026-10-14) | `from_bill_id`, `to_bill_id`, `policy_area`, `position` (1–5, top first) | `components/bills/bill-related.tsx` |
| `bill_what_next_clicked` | Reader in the test arm of the `bill-page-what-next` experiment follows one of its links: a bill in "More from <sponsor>" or "More on <topic>" (the "What next" section after the summary), the "All …" link under either, or the sponsor's name or topic tag in the page header, which are links only in that arm (since 2026-12-11) | `from_bill_id`, `target: "sponsor_bill" \| "topic_bill" \| "sponsor_all" \| "topic_all" \| "header_sponsor" \| "header_topic"`, `to_path`, `position` (1–3, the two bill lists only) | `components/bills/bill-what-next.tsx`, `components/bills/bill-details.tsx` |
| `bill_pdf_opened` | User clicks "Read full text (PDF)" | `bill_id` | `components/bills/bill-details.tsx` |
| `member_account_clicked` | User opens one of a member's official accounts, or their website, from a bill page (the sponsor's box or the cosponsors list) or a member's page | `platform` (`x`, `facebook`, `instagram`, `youtube`, `website`), `bioguide_id`, `surface` (`bill_sponsor_card`, `bill_cosponsors`, `member_page`), `bill_id` (bill pages only) | `components/bills/member-accounts.tsx`, `components/bills/bill-cosponsors.tsx` |
| `member_page_link_clicked` | User opens a member's page from a bill page, by the sponsor's or a cosponsor's name (only members in office are links) | `bioguide_id`, `from` (`bill_sponsor_card`, `bill_cosponsors`), `bill_id` | `components/bills/bill-details.tsx`, `components/bills/bill-cosponsors.tsx` |
| `bill_cosponsors_expanded` | User clicks "Show all N cosponsors" on a bill page (the page draws the first ten) | `bill_id`, `total` | `components/bills/bill-cosponsors.tsx` |
| `bill_save_toggled` | Signed-in user saves or unsaves a bill on the detail page | `bill_id`, `action: "saved" \| "unsaved"`, `bill_type`, `bill_number`, `congress`, `policy_area`, `progress_stage` | `components/bills/save-bill-button.tsx` |
| `bill_save_signin_redirected` | Signed-out user clicked Save and was sent to sign-in (conversion moment) | `bill_id` | `components/bills/save-bill-button.tsx` |
| `bill_share_clicked` | Reader pressed Share on a bill page (added 2026-09-25). One event per press, whatever came of it | `bill_id`, `method: "native" \| "copy"` (system share sheet on touch devices, clipboard elsewhere), `outcome: "shared" \| "cancelled" \| "copied" \| "failed"`, `bill_type`, `bill_number`, `congress`, `policy_area`, `progress_stage` | `components/bills/share-bill-button.tsx` |
| `rate_limit_signup_clicked` | User clicks "Sign up free" in the rate-limit dialog (key conversion moment) | `limit_kind` | `components/bills/rate-limit-dialog.tsx`, now rendered only from `components/answers/answer-panel.tsx` |
| `rate_limit_signin_clicked` | User clicks "I have an account" in the rate-limit dialog | `limit_kind` | `components/bills/rate-limit-dialog.tsx`, same render site |
| `rate_limit_upgrade_clicked` | A signed-in free reader at the daily cap clicks "See Pro" in the rate-limit dialog | — | `components/bills/rate-limit-dialog.tsx`, same render site |

> **Reading `bill_share_clicked`.** `outcome: "shared"` means the reader picked a
> target in the share sheet; the browser never says which app, so nothing records where a
> link went. `cancelled` is a reader who opened the sheet and closed it — a real signal
> (they looked), not an error. There is no event for a shared link being *opened*: the
> link is deliberately the bare canonical URL, with no tracking parameter, and messaging
> apps send no referrer. Arrivals from shares show up only as direct traffic.

> **Reading `has_summary`.** It means "Congress has published a CRS summary for
> this bill" — nothing more. Since 18 Aug 2026 every bill page also renders an
> "At a glance" paragraph built from the bill's own fields, so `has_summary:
> false` no longer implies the page had no prose on it. Since 4 Nov 2026 that
> paragraph shows only on bills without a summary, and a bill page with a summary opens
> with an "In short" sentence (its first sentence); without one, a single line says there is
> no plain-language summary yet and points to that paragraph. The property is
> deliberately unrenamed: existing insights and funnels are built on it.

### Pro plan (billing + bill alerts)

Added with the Pro plan. The upgrade funnel is
`bill_alert_upsell_shown` / `rate_limit_upgrade_clicked` → `pro_checkout_started` →
`pro_checkout_returned (success)` → `pro_activated` (→ `pro_welcome_step_clicked`). `pro_activated` is the only event
that proves the Stripe webhook landed: it fires when the account page sees `users.plan`
turn `pro`, never on the success URL alone (a reader can open that by hand).

> Changed 29 Sep 2026: "Email me updates" used to send a reader not on Pro to `/pro`; it now
> opens the Pro dialog over the bill, with the subscribe buttons in it. The events and their
> names are unchanged, but the step between `bill_alert_upsell_shown` and
> `pro_checkout_started` is now one click rather than a page load and a scroll, so conversion
> before and after that date is not like for like. A dialog closed without subscribing sends
> nothing; it is `bill_alert_upsell_shown` without a following `pro_checkout_started`.
> Stripe now returns a reader who paid from the dialog to the bill, not `/account`, so
> `pro_checkout_returned` and `pro_activated` fire from the bill page for them.

No event carries card data, prices paid or Stripe ids. Revenue lives in Stripe.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `bill_alert_upsell_shown` | A reader not on Pro pressed "Email me updates" on a bill page and was shown the Pro dialog over the bill (Free and Pro side by side, with the subscribe buttons). Before 2026-09-29 the same press sent them to `/pro` instead | `bill_id`, `signed_in` | `components/bills/bill-alert-button.tsx` |
| `bill_alert_toggled` | A reader followed or unfollowed a bill for email alerts. Also sent (`followed`, `surface: "bill_page"`) when a reader comes back from a checkout started on a bill and the page follows that bill for them | `bill_id`, `action: "followed" \| "unfollowed"`, `surface: "bill_page" \| "account"`; from the bill page also `bill_type`, `bill_number`, `congress`, `policy_area`, `progress_stage` | `components/bills/bill-alert-button.tsx`, `app/account/account-view.tsx` (Unfollow) |
| `pro_checkout_started` | Reader pressed a subscribe button and is about to leave for Stripe Checkout | `interval: "month" \| "year"`, `surface: "pro_page" \| "alert_prompt"` (`alert_prompt`: the bill page's Pro dialog, or a legacy `/pro?bill=…` link; `account` and `rate_limit` are accepted but not sent today) | `components/pro/plan-compare.tsx` (`useProCheckout`), used by `components/pro/pro-dialog.tsx` and `components/pro/subscribe-panel.tsx` |
| `pro_checkout_failed` | Checkout could not be opened | `interval`, `reason` (our error code, e.g. `BILLING_NOT_CONFIGURED`) | `components/pro/plan-compare.tsx` (`useProCheckout`) |
| `pro_checkout_returned` | Reader came back from Stripe: the success URL (`/account?checkout=success`, or `/bills/<id>?checkout=success` when the checkout started from that bill's Pro dialog) or the cancel URL (`/pro?checkout=canceled`, or the bill's) | `outcome: "success" \| "canceled"` | `app/account/page.tsx`, `components/bills/bill-alert-button.tsx`, `components/pro/subscribe-panel.tsx` |
| `pro_activated` | After a successful checkout, the page Stripe returned to saw the plan become Pro (the webhook landed): the account page, or since 2026-09-29 the bill page the checkout started from. Since 2026-09-24 the same moment opens the one-time "Welcome to Pro" celebration (confetti and a dialog), so this event also counts the celebrations shown | `interval: "month" \| "year" \| "unknown"` | `app/account/page.tsx`, `components/bills/bill-alert-button.tsx` |
| `pro_welcome_step_clicked` | A new subscriber pressed a next step in the "Welcome to Pro" dialog: "Follow a bill" (goes to `/bills`) or "Ask away" (opens the ask panel, which also sends `answer_panel_opened` with trigger `manual`). Closing the dialog sends nothing. On a bill page the first step reads "You're following this bill" and only closes the dialog, so it sends nothing either | `step: "follow_bill" \| "ask"` | `components/pro/welcome-to-pro.tsx` |
| `billing_portal_opened` | Reader pressed "Manage billing" and is being sent to the Stripe customer portal | — | `app/account/account-view.tsx` |
| `bill_alerts_unsubscribed` | Reader used the link in an alert email to stop all alert emails | `removed` (number of bills unfollowed) | `app/alerts/unsubscribe/unsubscribe-form.tsx` |

Not tracked by us: whether an alert email was opened or clicked — tracking is off on the
alerts workflow, so there is no pixel and no rewritten link. Delivery and bounces are recorded
only in the workflow's Metrics and Invocations tabs: no `$workflows_email_*` events reach the
event stream, because the project setting "Capture email engagement events" is off (see the
automatic-capture table). The alerts workflow has not sent an email yet. A one-click unsubscribe from a mail client's own button goes to
PostHog, not to us: it puts the address on PostHog's opt-out list, and
`bill_alerts_unsubscribed` does not fire.

### Grounded answers

The answer engine that replaces prompt-stuffed bill chat. `surface` names where the
question was asked, so one funnel covers every place the thread is mounted rather than
one funnel per page. `surfaceFor()` lives in `lib/page-context.ts`, where it is
unit-tested (it used to be inline and untested in `answer-provider.tsx`), and emits
exactly four values: **`home`** (path `/`), **`bill`**
(`/bills/<id>`), **`filtered`** (any other `/bills…` path, and any scoped ask) and
**`other`** (everywhere else). A fifth, **`panel`**, is passed literally by the two
click events fired from inside the panel (`answer_source_clicked`,
`answer_entity_clicked`), which describe a place rather than a page. No code path
emits `list`.

> Corrected 29 Aug 2026: `surfaceFor` used to treat any single segment under `/bills/`
> as a bill id, so the seven hub routes (`/bills/enacted`, `/bills/house`, …) reported
> `surface: "bill"`. They now correctly report `filtered`. Readings of `bill` before that
> date include hub traffic.
>
> Also corrected that day: `answer_panel_opened` used to report `surface: "panel"` on
> every open. It now reports the page the reader opened it from, which is what makes it
> comparable with the rest of the family.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `answer_question_submitted` | Reader submits a question | `surface`, `question`, `question_length`, `source: "typed" \| "starter"`, `question_number`, `scope_label` (filtered lists only) | `components/answers/answer-provider.tsx` |
| `answer_received` | Answer completed | `surface`, `response_ms`, `answer_length`, `db_source_count`, `web_source_count`, `dropped`, `partial`, `asked_reader` — the assistant asked a clarifying question instead of answering, `truncated_by_length` — the answer hit the token ceiling mid-sentence, `$ai_trace_id` — the answer's AI trace (see "AI traces" below; present since 30 Sep 2026). Fires when the finished answer arrives, before the panel's word-by-word reveal (up to 5s) has finished drawing it, so `response_ms` is the server's time, not the time until the reader sees the last word | `components/answers/answer-provider.tsx` |
| `answer_failed` | Request errored (not rate limit) | `surface`, `error` — one of `"connection_failed"`, `"stream_dropped"` (connection cut mid-answer, the idle-timeout fingerprint), `"no_stream_body"`, `"stream_incomplete"`, `"stalled_no_progress"` (the reader saw nothing new for 45s and the client stopped waiting — not a cut connection), `"empty_model_output"` (the model gave no answer and no lookup, even after one nudge and a final round without tools; a reply that writes a lookup out as text instead of making it counts as no answer **once the 2026-10-02 stability fix is deployed to Convex**, so expect a few more of these from then on, in place of answers that showed readers raw `fetch_dataset(…)` lines and numbers nobody looked up; **until #135's Convex deploy on 30 Sep 2026 at about 17:42 UTC (13:42 ET) the reader got a canned apology instead, recorded as an `answer_received`**, so no `empty_model_output` event predates that deploy), or the server's message — including the proxy's own "The answer took too long and was stopped." when a hung stream hits the cap in `lib/sse-keepalive.ts`, `elapsed_ms` — ms waited before failing, `stream_started` — whether any byte arrived first, `$ai_trace_id` — when the server got far enough to record a trace. **Before 13 Sep 2026 every one of these was recorded as a single `"network_error"`**, so that value still fills the history and a chart spanning the change will show it giving way to the specific reasons rather than a real drop | `components/answers/answer-provider.tsx` |
| `answer_source_clicked` | A numbered source was clicked | `surface`, `source_kind: "db" \| "web"`, `position`, `in_page` — the source is the bill whose page the reader is on, so the click scrolls that page to its journey, its summary or its top and opens no page (since late November 2026; before that, such a click did nothing and fired no `$pageview`) | `components/answers/source-list.tsx` |
| `answer_citation_unresolved` | The server deleted a citation the model invented | `surface`, `marker_count`, `model` — the model that wrote the answer, as the server reports it on `done` since 2026-10-22: `'claude-sonnet-5-5'` (the answer model since 2026-10-23), `'claude-haiku-5-5'` or `'openai/gpt-oss-120b'` (`'unknown'` from a server older than the page). Before that it was a hardcoded literal: `'claude-haiku-5.5'` from 2026-10-13, `'gpt-oss-120b'` from 2026-10-05, `'deepseek-v4-flash'` before, whatever model actually answered | `components/answers/answer-provider.tsx` |
| `answer_rate_limited` | Reader hit the daily question cap | `surface`, `limit_kind: "anonymous" \| "authed"`, `max` | `components/answers/answer-provider.tsx` |
| `answer_entity_clicked` | A bill card, chip or bill link inside an answer was clicked | `surface`, `entity_kind: "bill" \| "sponsor" \| "topic" \| "state"`, `position`, `entity_id`, `placement: "after_answer" \| "in_list" \| "in_text"` (a card after the prose; a card the answer's own list item became; a link in its running text — `in_list` and `in_text` since 2026-10-26, and for those `position` is the bill's order of first mention in the answer) | `components/answers/entity-block.tsx`, `components/answers/bill-mentions.tsx` |
| `answer_panel_opened` | The persistent ask panel was opened | `surface`, `trigger: "launcher" \| "header" \| "bill_page" \| "hero" \| "starter" \| "ask" \| "manual" \| "typing"` (`typing` is the keyboard way in, see `ask_typed_anywhere`: from 2026-10-23 any printable key typed with nothing focused, from 2026-11-04 only the `/` key — the value kept its name so trends run across the change, and fewer `typing` opens after that date is the fix, not a fault. `header` from 2026-11-04: "Ask" in the header, which replaced the corner pill below 1024px wide or under 500px tall, and on bill pages at every width, so phone and tablet opens, and computer opens from a bill page, that were `launcher` are `header` from then on — add the two together for a trend across that date), `has_conversation` | `components/answers/answer-provider.tsx` |
| `answer_panel_closed` | The panel was dismissed, or stepped aside for a page the reader opened from it. `swipe` covers every drag-to-close: down on the phone sheet and, since 2026-11-01, right on the floating rail, by finger or mouse | `surface`, `reason: "manual" \| "escape" \| "swipe" \| "entity_navigation" \| "navigation"`, `turn_count`, `dwell_ms` | `components/answers/answer-provider.tsx` |
| `answer_panel_restored` | A set-aside conversation was reopened from the launcher, or (from 2026-10-23) by the keyboard way in (`typing`: any printable key typed with nothing focused, and from 2026-11-04 only `/`), or (from 2026-11-04) from "Ask" in the header | `surface`, `trigger: "launcher" \| "header" \| "typing"`, `turn_count`, `away_ms` | `components/answers/answer-provider.tsx` |
| `ask_typed_anywhere` | The reader used the keyboard way into Ask and focus moved to an ask box. **From 2026-11-04 that is the `/` key only** ("Press / to ask"), once per press, and the event carries `key: "slash"`; it is never sent for a letter, with Cmd/Ctrl/Alt/AltGr held, on a held key's repeats, while a form control or widget (input, checkbox, select, combobox, slider, listbox, menu, editable region, dialog) has focus, or once the reader has turned the shortcut off (see `ask_shortcut_toggled`). From 2026-10-23 to 2026-11-04 (no `key` property) it was any printable key typed with no text box focused, once per run of typing — a letter pressed on a focused link included, which is why it was narrowed (WCAG 2.1.4). The name was kept so saved insights keep counting; expect far fewer events after 2026-11-04. Added 2026-10-23 | `surface`, `target: "hero"` (the home page's box, on screen) `\| "panel"` (the open panel's composer) `\| "open_panel"` (the panel opened, or came back, for it — also sends `answer_panel_opened`/`answer_panel_restored` with trigger `typing`), `panel_phase: "closed" \| "open" \| "minimized"`, `key: "slash"` (from 2026-11-04) | `components/answers/ask-shortcut.tsx` |
| `ask_shortcut_toggled` | The reader turned the `/` shortcut off or back on. Sent only when the value changes. One setting, kept in this browser only (`bic_ask_shortcut` in localStorage), with two switches: the footer's is on every screen, touch ones included (a tablet or phone with a keyboard can press `/`); the composer's is drawn with a mouse or trackpad, and on a touch screen once `/` has been pressed there. Added 2026-11-04 | `surface`, `enabled: boolean` (the new value), `placement: "composer"` (the "Turn off"/"Turn on" line under the panel's composer) `\| "footer"` (the "/ to ask" On/Off control beside the theme switch) | `components/answers/ask-shortcut.tsx` |
| `answer_panel_resized` | The docked panel's width was changed by drag, keyboard or a double-click reset | `surface`, `width_px`, `width_pct`, `viewport_width`, `method: "drag" \| "keyboard" \| "reset"` | `components/answers/resize-handle.tsx` |
| `answer_survived_navigation` | Reader asked a follow-up after navigating to another page mid-conversation | `from_surface`, `to_surface`, `turn_number` | `components/answers/answer-provider.tsx` |
| `answer_history_opened` | Signed-in reader opened their saved conversations | `chat_count` | `components/answers/history-list.tsx` |
| `answer_history_thread_resumed` | Signed-in reader reopened a past conversation | `thread_id`, `age_days`, `message_count` | `components/answers/history-list.tsx` |
| `answer_thread_deleted` | Reader deleted one conversation or all of them | `scope: "one" \| "all"`, `thread_count` | `components/answers/history-list.tsx` |
| `answer_anon_thread_saved` | A signed-out conversation was kept after signing in | `turn_count` | `components/answers/answer-provider.tsx` |
| `answer_starter_clicked` | A generated starter or chart question was used. Since 2026-09-24 the three home masthead starters open the page that answers them instead of asking, so `answer_question_submitted` with `source: "starter"` on `home` drops from that date by design | `surface: "home" \| "filtered" \| "bill" \| "bill_summary" \| "bill_top"` (`bill_summary`: the pill beside a bill's summary, since 2026-11-04; `bill`: the closing band; `bill_top`: the starters under In short, shown only to the test arm of the `bill-page-ask-top` experiment, from 2026-12), `starter_text`; home masthead only: `action: "ask" \| "open_page"`, and `destination` (path) when `open_page` | `components/answers/hero-ask.tsx`, `components/answers/ask-about.tsx` (also every home chart's "Ask about this"), `components/answers/scope-ask-bar.tsx`, `components/bills/ask-about-bill.tsx` (`AskAboutBill`, `AskSummaryChip`, `AskBillTop`) |
| `answer_web_search_used` | The answer fell back to the open web and at least one result survived the other-bill filter (`convex/catalog/webResults.ts`, from 2026-10-09) | `surface`, `reason`, `result_count` (results shown, after the filter), `engine` — who ran the search, as the server reports it on `done` since 2026-10-22: `'anthropic'` (Claude's web search, the default) or `'exa'` (its fallback through OpenRouter); `'unknown'` from a server older than the page. Before 2026-10-22 it was always the literal `'exa'` | `components/answers/answer-provider.tsx` |
| `answer_rated` | Reader answered "Was this answer right?" under a finished answer. Once per answer; a clarifying question gets no check. Added 30 Sep 2026 | `surface` (where the question was asked), `verdict: "right" \| "wrong"`, `answer_id`, `question_number`, `answer_length`, `db_source_count`, `web_source_count`, `chat_id` (signed-in threads only), `$ai_trace_id` — the rated answer's AI trace, which holds everything the model was given (absent for an answer restored after a refresh). **`wrong` only:** `question`, `previous_question` (follow-ups only), `answer` — the text the reader saw, up to 8,000 characters, `answer_clipped`, `sources` — the cited handles. Built and tested in `lib/answer-rating.ts` | `components/answers/answer-check.tsx` via `components/answers/answer-provider.tsx` |

> **`dropped` is the grounding-health number.** It counts citations the model
> produced for rows it was never handed, which the server deletes before display.
> Zero is the expected value. A rising line means the catalog's `gotchas` in
> `convex/catalog/datasets.ts` need strengthening — that is the fix, not a prompt
> patch elsewhere.

### Learn page (picture guide)

The Learn page explains how Congress works in pictures, for readers as young as eight. It
was rebuilt on 2026-09-25 as a server-rendered page with one interaction, the state
picker; the step-through journey and the quiz it used to have are retired (see "Retired
events"). The two onward buttons carry `data-ph-capture-attribute-cta` tags and are
covered by autocapture.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `learn_state_selected` | User picks their state in the "two rooms" seat pictures | `state`, `representatives` | `app/learn/components/two-rooms.tsx` |

### Civics words (`<Term>`)

Added 2026-11-04. A civics word ("committee", "cosponsor", "simple resolution") shows a
dotted underline where it first appears on a page; a tap, click or Enter opens its plain
meaning from `lib/glossary.ts`. The popover's "More words in Learn" link carries
`data-ph-capture-attribute-cta="term-more-in-learn"` and is covered by autocapture, so
`term_opened` → that click → a `/learn` pageview is the whole funnel. The status card's
"How a bill becomes law" link is autocaptured too (`cta="bill-status-learn-road"`). The
plain stage sentence in the status card and the committee line on the home page are text,
so they send nothing. Only words in running sentences are marked: since the design review
fixes (2026-11-04) a label, heading or grid cell never is, so the bill page's number, Congress,
"Sponsored by", stage name and journey stage names, and a member page's seat line and list
headings, send no `term_opened` (expect fewer for `sponsor`, `congress-number` and the stage
ids). Those words still appear in the page's "Words to know" list.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `term_opened` | User opens a civics word's definition popover (each open counts, not once per page) | `term` (glossary id, e.g. `committee`, `in-committee`, `simple-resolution`), `path` (the page's pathname) | `components/brand/term.tsx` |
| `bill_words_expanded` | Reader tapped "Show the words (n)" to open the "Words to know" list at the foot of a bill page on a phone, where it starts folded (from `sm` up the list is always open, so it never fires there). Once per opening. The list's "Every word, in Learn" link is autocaptured (`data-ph-capture-attribute-cta="bill-words-all-in-learn"`) | `bill_id`, `words` (how many the list holds, at most 9) | `components/bills/bill-words.tsx` |

### Teacher sign-up test

Added with pull request #252 (December 2026). Students reach the site from Google Classroom, Canvas, Teams and
Schoology, sent by their teachers. Visits that start from one of those sites see a
"Teaching with this?" line under the header (`components/teachers/teacher-banner.tsx`)
pointing to `/teachers`, a page whose form asks teachers whether they want class tools
and would pay $50 a year for them. The funnel is `teacher_banner_shown` →
`teacher_banner_clicked` → `$pageview` of `/teachers` → `teacher_signup_submitted`. The
`?from=` on the page's address (`banner`, `footer`, `email`) says how a teacher came.

**The teacher's email and school never reach PostHog.** They are saved in Convex
(`teacherSignups`) and read only by the owner's scheduled check; the events below carry
only the multiple-choice answers. Typed text is masked in session replay by PostHog's
defaults, and the thank-you does not repeat the address.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `teacher_banner_shown` | The "Teaching with this?" line was shown to a visit that came from a school site. Once per visit (session storage `bic_teacher_banner_shown`) | `route` (`home`, `bill`, `list`, `hub`, `learn`, `other`), `school_site` (`google_classroom`, `canvas`, `teams`, `schoology`) | `components/teachers/teacher-banner.tsx` |
| `teacher_banner_clicked` | The visitor pressed "For teachers" on that line | `route`, `school_site` | same |
| `teacher_banner_dismissed` | The visitor closed the line. It does not come back on that browser (local storage `bic_teacher_banner_dismissed`) | `route`, `school_site` | same |
| `teacher_signup_submitted` | The `/teachers` form was saved in Convex | `level`, `students`, `wants` (array of `assign_bills`, `see_questions`, `member_votes`, `track_reading`), `would_pay` (`yes_myself`, `yes_school`, `no`, `not_sure`), `source` (`banner`, `footer`, `email`, `direct`), `school_site` (or null). No `is_new`: the server does not say whether an email sent the form before, so nobody can test an address | `components/teachers/teacher-signup-form.tsx` |
| `teacher_signup_failed` | The form could not be saved | `reason` (our error code: `INVALID_EMAIL`, `SCHOOL_REQUIRED`, `RATE_LIMITED`, `UNKNOWN`) | same |

### Podcast cross-promotion

The owner's podcast ("The Federalist Papers: Explained") is promoted in three places:
the home page (full promo section), the foot of the Learn page (compact promo) and the
end of every bill detail page (compact promo after the Q&A). The `placement`
property exists to settle, with data, which placements earn their spot.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `podcast_promo_clicked` | User clicks "Listen on Spotify" / "Listen on Apple Podcasts" in any podcast promo | `placement: "home" \| "learn" \| "bill"`, `platform: "spotify" \| "apple"`, `bill_id` (bill pages only) | `components/podcast-promo.tsx` (rendered by `components/dashboard/dashboard-client.tsx`, `app/learn/page.tsx`, `components/bills/bill-details.tsx`) |

### Installed app (PWA)

Added 2026-09-25 with the installable app (documentation/overview.md, "The installed
app"). The funnel is `app_install_clicked` → `app_installed`, and `display_mode` says how
much of the site's use happens inside the installed app.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `app_install_clicked` | Reader pressed "Install the app" in the footer. On Chrome, Edge and Android it raises the browser's install prompt and fires after the reader answers; on iPhone and iPad it opens the Add to Home Screen instructions | `method: "browser_prompt" \| "ios_instructions"`; with `browser_prompt`, `outcome: "accepted" \| "dismissed"` | `components/pwa/install-app-button.tsx` |
| `app_installed` | The browser reports the site was installed (`appinstalled`), from our button or the browser's own install UI. Chromium only — Safari sends no install signal, so iOS installs are never counted | — | `components/pwa/pwa-setup.tsx` |

**Super property `display_mode`** (`"browser"` \| `"standalone"`), registered once per page
load by `components/pwa/pwa-setup.tsx` via `analytics.registerDisplayMode()`, rides on
every event after it. `standalone` means the site was opened from the Home Screen or dock,
iOS included. Break any insight down by it to compare installed-app readers with browser
readers. Events captured before the component mounts (the first `$pageview`) do not carry
it.

### Feedback and surveys

Added 2026-09-29. Two forms the site draws itself, each backed by a PostHog survey of type
`api` so the answers land in PostHog's **Surveys** tab with its own charts and filters
(documentation/overview.md, "Reader feedback"). Because the Surveys tab reads PostHog's own
event names and `$survey_*` properties, these three events are **PostHog's**, not
`object_action` names of ours: renaming them would take the answers out of the Surveys tab.
They are still sent only through the helpers in `lib/analytics.ts` (`surveyShown`,
`surveyDismissed`, `surveySent`).

| Survey | PostHog id | Questions (id order) |
|---|---|---|
| "Feedback" (the header / menu / footer box) | `01a0ee82-e9d6-0000-2be7-a3a3010e9529` | "What would you like to share?" (`Issue` \| `Idea`), "What's on your mind?" (the message), "Picture" (a link to the attached picture in Convex storage, or unanswered) |
| "Did you find what you were looking for?" (the page-3 prompt) | `01a0ee82-f301-0000-9572-4b5e0e2d5cd3` | "Did you find what you were looking for?" (`Yes` \| `No`), "What was missing?" (optional, asked only after No). Response limit 1,000 |

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `survey shown` | The Feedback box opens, or the page-3 prompt appears | `$survey_id`, `$survey_name`, `surface: "header" \| "menu" \| "footer" \| "prompt"` | `components/feedback/feedback-box.tsx`, `components/feedback/found-it-prompt.tsx` |
| `survey dismissed` | The Feedback box closes without sending, or the prompt is closed before answering | `$survey_id`, `$survey_name`; for the prompt also `$set: {"$survey_dismissed/<id>": true}` | same |
| `survey sent` | Feedback is sent, or the prompt is answered (Yes; or No, with or without the follow-up; closing after No sends the No) | `$survey_id`, `$survey_name`, `$survey_questions` (`[{id, question, response}]`), `$survey_response_<question id>` per answered question plus the legacy index keys (`$survey_response`, `$survey_response_1`, …), `$survey_completed: true`, `$survey_submission_id`; for the prompt also `$set: {"$survey_responded/<id>": true}` | same, plus `components/feedback/feedback-panel.tsx` |

**Reader-typed free text, deliberately** (contract rule 6). The feedback message and the
prompt's "What was missing?" are the whole point of these forms, so they ride on `survey sent`
verbatim, as does the picture's public link. Disclosed in the Privacy Policy (§2, "Feedback you
send") in the same commit.

**Free-plan budget.** Every `survey sent` counts toward PostHog's 1,500 free survey responses a
month, across both surveys. The prompt's 1,000-response limit is what keeps it inside that: the
site shows the prompt only while PostHog has the survey open (`analytics.whenSurveyActive`).

### Text boxes with a length limit

Every text box with a limit says so in the same way (`components/brand/length-limit.tsx`,
`documentation/brand.md` "Length limits"): a count from 90% of the limit, then a nudge and the
limit in words. The limits are 2,000 characters for a question and for feedback, and 120 for a
bill search.

| Event | Fired when | Properties | Where (file) |
|---|---|---|---|
| `text_limit_reached` | A box refused an edit (typed or pasted) that went past its limit. Once per box per page load. Expect it to be rare: in Sep 2026 no bill search went past 80 characters. Added 2026-10-04 | `surface` (`ask_home` \| `ask_panel` \| `bills_search` \| `header_search` \| `feedback` \| `found_it`), `limit` | `components/brand/length-limit.tsx` |

### Server-side events

`posthog-node` (`lib/posthog-server.ts`) is used for one thing only: reporting an exception
from an API route, through `captureServerException`. No API route sends a product event.
The last one, `bill_chat_message_processed`, went with the old per-bill chat route on
1 Oct 2026 (see "Retired events"). The header names the browser uses to tie a server event to
its person (`x-posthog-distinct-id`, `x-posthog-session-id`) are still exported from that file;
today they are read only by `app/api/answer/route.ts`, which forwards them to Convex for the AI
traces below.

| Event | Fired when | Properties | Where (file) | Status |
|---|---|---|---|---|
| `$exception` (server) | An API route threw | error details, `route` | `app/api/bill-chat/usage/route.ts` (called by the account page), `app/api/alerts/unsubscribe/route.ts`, `app/api/bills/query/route.ts` | Live |

#### AI traces (every answer, from Convex)

Since 30 Sep 2026 every question the answer engine handles is recorded as a PostHog **AI
Observability** trace, sent from Convex rather than from an API route:
`convex/aiTrace.ts` collects the events during the turn and posts them in one request to
PostHog's batch API just before the `/answer/stream` response closes (an httpAction cannot
run `posthog-node`). The browser sends `analytics.requestHeaders()` on
`fetch('/api/answer')`; `app/api/answer/route.ts` forwards the two ids, plus the panel's
conversation id, to Convex in the body, where they are re-validated. Nothing is sent
without `POSTHOG_KEY` in the Convex deployment's environment; it is set in production, and the
first traces arrived on 30 Sep 2026. See "Deploying Convex" in
[`overview.md`](overview.md#deploying-convex).

These are PostHog's own event names and properties, so they do not follow rule 5. Every
event carries `$ai_trace_id` (one per question), `$ai_session_id` (the conversation: a random id pinned on a
thread's first question and kept for its follow-ups; a resumed saved thread uses its chat id),
`distinct_id` (the browser's, so the trace joins the person) and `$session_id` (so it
links to the replay). With no valid id from the browser the trace is recorded under its
own id with `$process_person_profile: false`.

| Event | Fired when | Properties | Where (file) | Status |
|---|---|---|---|---|
| `$ai_generation` | Each model call: every round of the answer loop, and the web-search call | `$ai_span_name: "answer" \| "web_search"`, `$ai_model` (the model that served it. Since 22 Oct 2026 the Claude API's own id. Since 23 Oct 2026 `claude-sonnet-5-5` for the answer and the web lookup, and `claude-haiku-5-5` once Sonnet has failed in a turn or a lookup (from 22 to 23 Oct it was the other way round: Haiku answered, Sonnet backed it up); `openai/gpt-oss-120b` for the last resort and the Exa web lookup. From 13 to 22 Oct 2026 Claude was `anthropic/claude-haiku-5.5` through OpenRouter), `$ai_provider` (`"anthropic"` for the Claude API, `"openrouter"` for gpt-oss; always `"openrouter"` before 22 Oct 2026), `$ai_base_url` (`https://api.anthropic.com` or `https://openrouter.ai/api/v1`), `openrouter_host` (ours, since 5 Oct 2026, OpenRouter generations only: the host OpenRouter routed to — "Cerebras", "Groq", "Amazon Bedrock" for gpt-oss, which exposes a failover to the same model on a slower host; "Anthropic" on Claude generations from 13 to 22 Oct 2026), `$ai_input` — every message sent, system prompt and tool results included, each clipped at 20,000 characters, `$ai_output_choices` (without Claude's thinking blocks; since 27 Oct 2026 a Claude answer round carries `reasoning`, the summary of its thinking; the web lookup does not), `$ai_input_tokens` (on Claude, the uncached input only), `$ai_output_tokens`, `$ai_cache_read_input_tokens` and `$ai_cache_creation_input_tokens` (Claude; the web lookup's are non-zero only since 2026-11-01, when it started caching its own rounds), `$ai_total_cost_usd` (what the call cost us: for Claude, computed from the price table `CLAUDE_PRICES` in `convex/claude.ts`, the 1.1x US-inference price, one-hour cache writes at 2x input since 2026-11-01, and $0.01 a web search included; for gpt-oss, OpenRouter's `usage.cost`), ours on Claude generations: `anthropic_inference_geo` (where Anthropic says it ran; every request asks for `us`), `anthropic_stop_reason` (`end_turn`, `tool_use`, `max_tokens`, `refusal`…), `anthropic_effort`, `web_search_requests` (the web lookup's server-side searches), and `web_fetch_requests` (since 26 Oct 2026: the pages it fetched to read in full; at most one), `$ai_latency` (s), `$ai_http_status`, `$ai_tools`, `$ai_temperature` (OpenRouter generations only: no temperature is sent to Claude), `$ai_max_tokens`, `$ai_is_error`, `$ai_error` — a Claude call that failed, was refused, or names a model with no price on file is its own errored generation, followed by the generation of the next model in the chain that answered the same round | `convex/answer.ts` (`callModel`, `searchWeb`) and `convex/claude.ts` (`callClaude`, `searchWebClaude`) via `convex/aiTrace.ts` | Live (since 30 Sep 2026) |
| `$ai_span` | Each lookup the model made | `$ai_span_name` (the tool: `describe_dataset`, `fetch_dataset`, `search_web`, `ask_reader`), `$ai_input_state` — its arguments, `$ai_output_state` — what it was handed back, clipped at 20,000, `$ai_latency`, `$ai_is_error` (the call was invalid) | `convex/answer.ts` (tool loop) | Live (since 30 Sep 2026) |
| `$ai_trace` | The turn ended, answered or failed | `$ai_input_state` — the reader's question, `$ai_output_state` — the answer as shown (after citation resolution), each as a one-message chat list (`[{role, content}]`), the shape PostHog's trace view renders, `$ai_latency`, `$ai_is_error`, `$ai_error`, and ours: `outcome: "answered" \| "asked_reader" \| "failed"`, `dropped`, `partial`, `truncated_by_length`, `db_source_count`, `web_source_count`, `signed_in` | `convex/answer.ts` (`stream`) | Live (since 30 Sep 2026) |

Every one of the three AI events also carries, since 5 Oct 2026, `$ai_prompt_name`
(`answer-system`), `$ai_prompt_version` (the PostHog prompt version that wrote the answer;
absent when the in-code default served) and ours, `answer_prompt_source` (`posthog` or
`code`). These are the properties PostHog prompt management joins generations to versions
on, and a prompt experiment's cost, latency and evaluation metrics are scoped by them. See
"Answer prompt" in overview.md.

**Prompt experiments.** No event of ours: while a PostHog prompt experiment is running,
`analytics.answerPromptAssignment()` reads its flag with `getFeatureFlagResult`, which
records PostHog's own `$feature_flag_called` exposure event, and the question request carries
`prompt: { name, version }` to the server. With no experiment running nothing is read or sent.

**Bill-page ask experiment (`bill-page-ask-top`).** No event of ours either: a PostHog
experiment on flag `bill-page-ask-top` (variants `control` and `test`, 50/50, set up 2026-12-11)
tests whether showing a bill page's three starter questions under In short, rather than only at
the foot, keeps readers longer. `analytics.billAskTopArm()` reads the flag with `getFeatureFlag`,
which records `$feature_flag_called`, but only when the flags arrive within 1.5 s of the page
mounting, in either arm alike; a slower load reads nothing and the reader is not in the
experiment, so the block never drops into a page already being read. Clicks in the test arm send
`answer_starter_clicked` with `surface: "bill_top"`. Experiment 711325 in PostHog. Primary
metric: an exposed reader asks a question within a day (`answer_question_submitted`).
Secondary: time on pages per reader (sum of `$pageleave` `$prev_pageview_duration`, capped at
p99), opens another page (`$pageview` after exposure), and the guardrail, p90
`$web_vitals_CLS_value` on bill pages. When it ends, keep the winner and delete the flag
read, the `bill_top` arm if it loses, and this paragraph's experiment wording.

**Bill-page "What next" experiment (`bill-page-what-next`).** A second, independent PostHog
experiment (variants `control` and `test`, 50/50, set up 2026-12-11; its own flag, so a reader's
arm here says nothing about their arm in `bill-page-ask-top` and the two can be read separately).
The test arm adds a "What next" section right after a bill's summary, "More from <sponsor>" (their
three newest other bills of the Congress) and "More on <topic>" (three of the topic's most recently
acted on), each with an "All …" link, and makes the sponsor's name and the topic tag in the page
header links. "Keep reading" at the foot is unchanged for everyone. Both experiments read their
flag through `analytics.experimentArm(flag, onArm)`, with the same 1.5 s rule as above. Clicks
send `bill_what_next_clicked`. Experiment 711440 in PostHog. Primary metric: an exposed reader
opens another page (`$pageview` after exposure). Secondary: time on pages per reader (as above)
and the p90 CLS guardrail on bill pages. `bill_what_next_clicked` is not an experiment metric
(PostHog refuses an event it has not yet received); read it by `target` beside the results. When it ends, keep the winner
and delete the flag read, the losing arm, this paragraph's experiment wording and, if it loses,
`bill_what_next_clicked` (to "Retired events").

**Evaluations.** PostHog writes one `$ai_evaluation` event per trace each evaluation scores
(its own event, not ours): "Answer uses internal jargon", "Answer shows raw tags" and "Answer
shows its thinking" (Hog, live since 5 Oct 2026; the jargon check skips citation handles such as
`[[cite:bill_actions:…]]` since 2 Nov 2026, so its pass rate across that date is not comparable) and "Answer states only what the lookups
support" (LLM judge, live; judged by Claude Sonnet 5.5 since 22 Oct 2026, by `openai/gpt-5.6-luna`
through OpenRouter before; rubric revised 19 Oct 2026; pass rates across either change are not
comparable). Listed in overview.md under
"Recording and the wrong-answer loop".

Since 2026-10-05 the model reasons privately, at low effort until 2026-10-23 and medium since
(`OPENROUTER_REASONING`, see "Model configuration" in overview.md). On a gpt-oss generation, `$ai_output_choices` also carries the
round's `reasoning` text: what the model thought, which the reader never sees. Since
2026-10-27 a Claude answer round carries `reasoning` too (the web lookup does not): the summary Anthropic returns of its
thinking (`display: "summarized"`, `THINKING` in `convex/claude.ts`), which the raw thinking
never is. Before that Claude's thinking came back empty and the trace showed what it did, never
why. Its thinking blocks themselves go back to Claude and are never put on the trace. On both,
the thinking tokens are counted in `$ai_output_tokens` and the cost; the summary adds none.

PostHog keeps the large properties (`$ai_input`, `$ai_output_choices`, `$ai_input_state`,
`$ai_output_state`, `$ai_tools`) for **30 days** only, in the `posthog.ai_events` table;
the rest of each event stays in `events` like any other. So a wrong answer worth keeping
must be saved to a dataset (or into `scripts/truth/questions.ts`) inside that window.

The client events join these by the same id: `answer_received`, `answer_failed` and
`answer_rated` carry `$ai_trace_id` when the server sent one. Not on the CLI path
(`answer:ask`), which records nothing.

### PostHog Logs

Log lines are not events: they go to PostHog Logs (OpenTelemetry, `/i/v1/logs`), not to
the event stream, and are not in funnels or insights. Free to 10 GB a month, kept 14 days;
the Logs billing limit is set to $0, so past the free tier they stop rather than bill.

They are sent from our own code, `convex/posthogLogs.ts`, because Convex's built-in log
streaming needs its Professional plan. They use the same `POSTHOG_KEY` (and
`POSTHOG_HOST`) as the AI traces above; with no key in the Convex environment nothing is
sent. The key is set in production, and lines have arrived since 30 Sep 2026 at 17:42 UTC.
Service name: `billsincongress-convex`.

The trace and the line are two views of one question. The trace holds the text (question,
lookups, answer) for 30 days; the line holds none of it and is the cheap thing to count,
alert on and filter: "every failed answer this week, with its replay". `trace_id` on the
line opens its trace.

| Line (body) | Level | Written when | Attributes | Where (file) |
|---|---|---|---|---|
| `answer served` | INFO, or WARN when the answer was `partial`, `truncated` or had citations dropped | The answer exists, just before it streams to the reader. A write that fails after this (the reader closed the panel) is not logged as a second outcome | `sessionId`, `posthogDistinctId` (when the browser sent them), `trace_id`, `signed_in`, `page`, `bill_id` (bill pages), `duration_ms`, `lookups`, `partial`, `truncated`, `dropped_citations`, `used_web`, `asked_reader` | `convex/answer.ts` (`stream`) |
| `answer failed` | ERROR | The answer loop threw ("Failed to get a response."), or it ended with no answer (`reason`, e.g. `empty_model_output`: every round came back empty) | the identity/page attributes above, `duration_ms`, and either `error_kind` (when it threw: a fixed label such as `openrouter_503`, never the message, because an upstream error body can quote the question) or `reason` + `lookups` (when it ended empty) | `convex/answer.ts` (`stream`) |
| `member accounts synced` | INFO | The daily copy of the suggested accounts was written (`memberAccounts.sync`) | `members`, `accounts`, `added`, `changed`, `left`, `rejected` (values that were not a handle and were dropped), `overrides`, `overrides_redundant` (override entries the source file now carries too: delete them), `overrides_redundant_ids` (their members' bioguide ids, comma-separated, sorted, each once; "" for none; only as many whole ids as fit in a log attribute's 500 characters, about 62), `overrides_redundant_ids_truncated` (true when some ids did not fit: `memberAccounts:reviewList` has them all), `overrides_stale` (override entries where the file carries an account that is neither ours nor the one ours replaced: the account changed again), `overrides_stale_ids` and `overrides_stale_ids_truncated` (as above), `forced`. Counts and bioguide ids only, never an account or a name. See "Sending corrections upstream" in `documentation/overview.md` | `convex/memberAccounts.ts` |
| `member accounts sync refused` | WARN | The download looked broken (too few or too many members, or more than 40 accounts vanishing from members still in office), so nothing was written. Rerun with `force` once a person has looked | the counts above, `problem` | `convex/memberAccounts.ts` |
| `member accounts sync failed` | ERROR | A download or parse failed | `error_kind` (a fixed label: `timeout`, `bad_yaml`, `bad_shape`, `bad_override`, the file and HTTP status, or `other`) | `convex/memberAccounts.ts` |
| `member sites checked` | INFO, or WARN when more than a tenth of the sites failed | A pass of the daily check of members' own websites ended (`memberAccounts.checkSites`): the first pass, then up to two retries of the sites that blocked it, one line each | `pass` (`first`, `retry 1`, `retry 2`), `sites`, `ok`, `blocked`, `rate_limited` (of `blocked`, those refused with 429), `failed`, `accounts_confirmed`, `accounts_unconfirmed` | `convex/memberAccounts.ts` |

- `sessionId` and `posthogDistinctId` are the attribute names PostHog uses to link a line to
  the session replay and the person. They come from the browser and are dropped unless
  they look like PostHog ids (`readTraceIdentity` in `convex/aiTrace.ts`, shared with the
  trace).
- **The question text is never on a line**, and a test (`convex/answerLogs.spec.ts`)
  fails if it ever is.
- Before setting the token in Convex, `scripts/posthog-logs-smoke.ts` sends one test line
  built by the same code, to prove PostHog accepts the format and the key.
- Adding a line follows the same contract as an event: register it in this table, send it
  through `scheduleLog` in `convex/posthogLogs.ts`, never await the send on a reader's path.

---

## Person identification

Implemented in `components/analytics/posthog-auth-sync.tsx` (mounted in `app/layout.tsx`).

- **Anonymous visitors** get an auto-generated PostHog anonymous ID. All pre-signup
  activity is recorded against it.
- When a user **signs in / signs up** (any method), we call
  `posthog.identify(<convex user id>, {...})`. PostHog automatically merges the
  anonymous history into the identified person — so we can see the full journey from
  first visit → signup → usage.
- When a user **signs out** we call `posthog.reset()` so the next person on the same
  device isn't mixed into their profile.
- Separately, and not part of PostHog: the header remembers that an account has been
  signed in on this browser (`localStorage` key `bic_known_account`, value `1`, kept after
  sign-out; `lib/auth-cta.ts`). It decides whether a signed-out visitor is offered Sign in
  or Sign up, and reaches PostHog only as the `known_device` property of
  `header_auth_clicked`.

**Person properties.** The first four are `$set` (overwritten on every page load while
signed in). `account_created_at` is `$set_once` — written the first time and never
updated, so it stays the true account age.

| Property | How | Meaning |
|---|---|---|
| `email` | `$set` | Account email |
| `name` | `$set` | Display name (if any) |
| `plan` | `$set` | `free` or `pro`. `pro` is written to `users.plan` only by the Stripe webhook (`convex/billing.ts`) and reaches PostHog on the reader's next page load. |
| `email_verified` | `$set` | Whether email verification completed |
| `account_created_at` | `$set_once` | Account creation timestamp (ISO string) |

Google sign-in cannot be observed at click time on the return leg, so the intent is
stashed in `sessionStorage` under `ph_pending_google_auth` when the button is clicked and
consumed after the redirect. A returning Google user counts as a **sign-up** rather than a
sign-in if the account is less than 10 minutes old (`FRESH_ACCOUNT_WINDOW_MS`).

---

## Funnels & insights in PostHog (UI work, not code)

**26 saved insights already exist, and six are broken.** Five still query the retired
`bill_chat_*` events and have been flat since 27 Aug 2026, when bill chat was replaced. The
sixth is unrelated: it queries `bills_filters_applied` and has been flat since 13 Jun 2026.
Rebuild them on the `answer_*` equivalents:

| Broken insight | short_id | Still queries | Rebuild on |
|---|---|---|---|
| AI chat questions per day (anonymous vs signed-in) | `AhBFHb00` | `bill_chat_question_submitted` | `answer_question_submitted`, break down by `surface` |
| Activation: sign-up → first AI question | `eYbtcY58` | `signup_completed` → `bill_chat_question_submitted` | `signup_completed` → `answer_question_submitted` |
| Bill discovery → AI chat funnel | `qcr4jGHS` | `bill_chat_question_submitted` as the last step | `answer_question_submitted` |
| Weekly retention: AI chat users | `V2vWhvQ3` | `bill_chat_question_submitted` | `answer_question_submitted` |
| Rate limit → sign-up conversion | `cztOt3GV` | `bill_chat_rate_limited` | `answer_rate_limited` |
| Bill searches & filters applied per day | `pI36FO07` | `bills_filters_applied` | `bills_filter_applied` (singular), broken down by `filter_kind`; see the note under "Retired events" |

These are the saved insights the project should maintain in the PostHog UI:

1. **Sign-up funnel** — `$pageview (/sign-up)` → `signup_form_submitted` → `signup_completed`.
   Where do people abandon account creation?
   The header's share of the way in: `header_auth_clicked` (`cta = sign_up`) →
   `signup_completed`. Broken down by `known_device`, `header_auth_clicked` also shows
   whether the device guess sends people to the right form: a `known_device = false` click
   on Sign up followed by `signin_completed` means an existing account holder was shown the wrong
   button first.
2. **Rate-limit conversion funnel** — `answer_rate_limited` → `rate_limit_signup_clicked`
   → `signup_completed`. Does hitting the free limit convert visitors into accounts?
3. **Discovery-to-engagement funnel** — `$pageview (/bills)` → `bill_card_clicked` →
   `bill_viewed` → `answer_question_submitted`. Where does interest drop off?
4. **Activation** — `signup_completed` → `answer_question_submitted` within 1 day.
5. **Trends**: daily `signup_completed` (by method), daily `answer_question_submitted`
   (by surface), daily unique visitors, `bills_no_results` rate.
   Also: `podcast_promo_clicked` broken down by `placement` (and against page views of
   each placement's page) — decides whether each promo placement keeps its spot.
6. **Retention**: weekly retention on `answer_question_submitted`.
7. **Grounding health** — daily `answer_citation_unresolved`, and `dropped` on
   `answer_received`. This is the metric that says whether answers are actually
   anchored to our data. A rising line means the catalog's gotchas need
   strengthening. Give it a dashboard tile.
8. **Fallback discipline** — `answer_web_search_used` as a share of `answer_received`.
   It should be a small minority. A rising share means our catalog has a real gap,
   or the fallback-only rule has stopped holding.
9. **Clarifying questions** — `asked_reader` as a share of `answer_received`. A small
   share is healthy: it means the assistant asks rather than guessing when a question
   has two readings that give different numbers. A rising share means questions are
   arriving ambiguous, or the assistant has started dodging answerable ones.
10. **Cut-off answers** — `truncated_by_length` as a share of `answer_received`. Should be
   near zero. It was previously undetectable, and because an answer states its claim
   before its qualification, truncation removes precisely the caveat that made the
   claim honest.
11. **Where intent actually lives** — `answer_question_submitted` split by `surface`.
   The spec's bet is that `filtered` converts best per impression. If it does not,
   the ask bar is in the wrong place.
12. **Step-aside and return rate** — `answer_entity_clicked` →
    `answer_panel_closed (reason: entity_navigation)` → `answer_panel_restored`, split by
    viewport width. This is the number that says whether the mobile fix worked: readers
    used to tap a bill inside an answer and see nothing happen, because the sheet covered
    the page it had just opened. A large first drop means the panel is not stepping aside;
    a large second drop means readers cannot find their way back to the conversation.
13. **Cold asks** — `answer_panel_opened` where `has_conversation` is false, split by
    `surface`. The always-available launcher (and, from 2026-11-04 below 1024px wide or under
    500px tall and on bill pages, "Ask" in the header, trigger `header`) exists so that a reader on a hub page or the
    Learn guide — pages with no ask box of their own — can ask anything at all. This
    number was impossible to record before it, because the old pill only appeared once a
    conversation already existed.
14. **Web analytics dashboard**: PostHog's built-in one (enabled by default).
15. **Reader-reported wrong answers** — `answer_rated` where `verdict = wrong`, as a table of
    `question`, `answer`, `sources` and `$ai_trace_id`, newest first. Open the trace (AI
    Observability → Traces) to see what the model was given; add it to a dataset within 30
    days, before PostHog drops its text. Each row is a candidate case for
    `scripts/truth/questions.ts`. Alongside it, the share of ratings that are `wrong`, and
    ratings as a share of `answer_received`: a check nobody taps says nothing either way.

---

## PostHog Self-driving (Inbox)

Self-driving watches production signals (errors, session replay via Replay Vision,
health checks) and can open GitHub PRs. **Nothing merges automatically** — every PR
is reviewed like any other.

| Setting | Value |
|---|---|
| PostHog project | BillsInCongress (`451900`) |
| Setup script | `pnpm posthog:self-driving` (after `posthog-cli login`) |
| Integration report | [`posthog-setup-report.md`](posthog-setup-report.md) |
| GitHub repo | `shreyashguptas/billsincongress` |
| Billing | Inbox limit **$0** — first 3 PRs/month free, paid PRs blocked |
| AI provider | PostHog AI (no BYOK / Claude subscription) |

### Signal sources enabled by setup

| Source | Route |
|---|---|
| Error tracking (`issue_created`, `issue_reopened`, `issue_spiking`) | Native inbox source |
| Health checks (`health_issue`) | Native inbox source |
| Support (`conversations` / `ticket`) | Native inbox source (idle until a channel is connected) |
| Session replay | **Replay Vision scanners** (two monitors, "Bill discovery and answer breakage" on `/bills` URLs and "Bill research frustration" on `$rageclick`; the setup script finds them by type and prompt, not name, so a re-run updates rather than duplicates) — not `session_analysis_cluster` |
| Scout findings | On by default via `signals_scout` gate |

### Scout troop (tuned for this product)

| Scout | Status | Why |
|---|---|---|
| `signals-scout-general` | Enabled | Cross-product correlations |
| `signals-scout-product-analytics` | Enabled | Heavy custom event usage |
| `signals-scout-web-analytics` | Enabled | Pageviews / traffic |
| `signals-scout-health-checks` | Enabled | Instrumentation gaps |
| `signals-scout-error-tracking` | Disabled | Covered by native error source |
| `signals-scout-session-replay` | Disabled | Covered by Replay Vision scanners |
| All other scouts | Disabled | Keep troop under ~10 for signal quality |

Scout scratchpad key `billsincongress-analytics-contract` carries the analytics
contract so agent PRs see the same rules as humans.

### Rules for Self-driving PRs touching analytics

Same as "The contract" above, plus:

- `instrumentation-client.ts` is the only `posthog.init()` site.
- Free-text event properties need an explicit privacy decision + Privacy Policy update.
- Do not change exception filtering without `lib/error-filter.test.ts` coverage.

---

## Configuration

| Env var | Value | Where it lives |
|---|---|---|
| `NEXT_PUBLIC_POSTHOG_KEY` | The project's public API key (`phc_…`) | `.env.local` for local dev **and** a GitHub Actions repo secret for deploys |
| `NEXT_PUBLIC_POSTHOG_HOST` | `https://t.billsincongress.com` (reverse proxy — see below). Note `.env.example` ships the direct `https://us.i.posthog.com` value, and that is also the code fallback when the variable is unset — the proxy is in effect only because the GitHub Actions secret is set to it | `.env.local` for local dev **and** a GitHub Actions repo secret for deploys |

- The key is a **public** client key (it ships in the JS bundle by design); it is not a secret.
- If PostHog env vars are missing, all analytics code no-ops — the site works fine without them.
- Both vars are **build-time**, and deploys run in CI (`.github/workflows/deploy.yml`, and
  `ci.yml` for builds). Changing either one means updating **both** `.env.local` and the
  GitHub repo secret (`gh secret set <NAME>`) — updating only the local file has no effect
  on production.

### Reverse proxy (managed by PostHog)

Events are sent to `https://t.billsincongress.com`, a **PostHog managed reverse proxy**
on our own domain, so ad-blockers that blocklist `*.posthog.com` don't silently drop
events. Set up 2026-08-05.

How it works:

- A `CNAME` record for `t` in the `billsincongress.com` Cloudflare zone points at a
  PostHog-issued target (`…​.cf-prod-us-proxy.proxyhog.com`).
- The record **must stay "DNS only" (grey cloud)** in Cloudflare. Turning the orange
  cloud on breaks PostHog's SSL provisioning.
- PostHog issues and renews the certificate; there is nothing for us to maintain and it
  is free on PostHog Cloud.
- The subdomain is deliberately generic (`t`, not `analytics`/`ph`/`posthog`) because
  ad-blockers blocklist those words.
- Managed in PostHog under Settings → Managed reverse proxy.

Notes:

- `ui_host` stays `https://us.posthog.com` so toolbar/replay links point at the real app.
- Both browser events and server-side events (`lib/posthog-server.ts`) go through the
  proxy, since both read `NEXT_PUBLIC_POSTHOG_HOST`.
- This replaces the previously-planned custom Cloudflare Worker proxy — no Worker needed.
  A Next.js `/ingest` rewrite is still **not safe** on OpenNext/Cloudflare (known
  ETag/304 and redirect bugs), so don't reintroduce one.

### PostHog CLI

`@posthog/cli` is installed as a dev dependency (`pnpm exec posthog-cli --help`).
Authenticate once with `pnpm exec posthog-cli login`. It is used for ad-hoc queries and by one
script, `pnpm posthog:self-driving` (`scripts/posthog-self-driving-setup.ts`, see "PostHog
Self-driving" above), which calls its `api` commands to configure the Inbox. The script
skips the scanner step when the CLI does not expose the `vision-scanners-*` tools, which 0.7.34
did not (the CLI is now 0.18.9 and this has not been re-checked); the two monitors were created by PostHog's wizard on 13 Sep 2026. Nothing in the
build or any GitHub workflow invokes it, so despite what an earlier version of this file said,
**sourcemaps are not uploaded**. Stack traces in Error Tracking are therefore against minified
production bundles. Wiring sourcemap upload into `cf:build` is an open improvement, not
something that already happens.

---

## Wired in code but never observed

Re-checked 1 Oct 2026 against the previous 30 days. An event that *cannot* fire is a silent
instrumentation bug, not a quiet feature, so an absence here is worth a look before it is put
down to rarity.

**Now arriving.** Three events on the 29 Aug 2026 version of this list have since been seen:
`hub_link_clicked` (39 in 30 days), `rate_limit_signin_clicked` (9) and `answer_rate_limited`
(66).

**Not seen once in 30 days**, on paths that have existed for longer than that:

| Event | Most likely explanation |
|---|---|
| `bill_alert_toggled` | Following a bill needs Pro. Worth confirming it fires the next time a subscriber follows or unfollows a bill. |
| `bill_alerts_unsubscribed` | Needs an alert email to have gone out first, and then a reader to use its unsubscribe link. |
| `pro_welcome_step_clicked` | Needs a new subscriber to press a step in the "Welcome to Pro" dialog. |
| `answer_thread_deleted` | Requires a signed-in reader to delete a saved conversation. |
| `answer_anon_thread_saved` | Requires signing in mid-conversation and choosing "Keep it". |

**Zero in 30 days, but new or expected to be rare:** the five `password_reset_*` events
(shipped 30 Sep 2026), `signup_failed`, `signup_verification_code_resent`,
`avatar_editor_cancelled`, `avatar_failed`, `avatar_removed`, `avatar_google_restored`,
`pro_checkout_failed` and `rate_limit_upgrade_clicked`.

**Stopped arriving:** `answer_history_opened` and `answer_history_thread_resumed` last arrived
on 31 Aug 2026. Both need a signed-in reader to open their saved conversations, so this may be
a quiet month rather than a break, but it is the one entry here that used to work.

---

## Retired events

| Event | Properties | Retired | Why |
| --- | --- | --- | --- |
| `bill_chat_message_processed` | `bill_id`, `success`, `rate_limited`, `user_type`, `question_length` | 2026-10-01 | Server-side (`posthog-node`) event from `app/api/bill-chat/send/route.ts`, the old per-bill chat route. The route had had no caller in the app since bill chat became the grounded answer panel, and was deleted with `convex/llm.ts`, `convex/chatAnalytics.ts` and `captureServerEvent`. Last event 27 Aug 2026. |
| `learn_journey_step_viewed` | `step` (1–7), `step_title`, `method: "next" \| "back" \| "jump"` | 2026-09-25 | The seven-step journey stepper was replaced by a static picture path when the Learn page was rebuilt for young readers and page speed. Last 30 days before retirement: 125 events from 18 people. |
| `learn_quiz_answered` | `question` (1–5), `correct` | 2026-09-25 | The civics quiz was removed in the same rebuild. Last 30 days: 86 events from 16 people. |
| `learn_quiz_completed` | `score`, `total` | 2026-09-25 | Quiz removed (see above). Last 30 days: 16 events from 14 people. |
| `learn_quiz_restarted` | — | 2026-09-25 | Quiz removed (see above). Last 30 days: 2 events from 1 person. |
| `bill_chat_question_submitted` | `bill_id`, `question`, `question_length`, `source`, `question_number`, `user_type` | 2026-08-26 | Replaced by `answer_question_submitted` when bill chat became the grounded answer panel. Deliberately not renamed — renaming breaks saved insights and funnels. `surface: "bill"` is the closest equivalent of the old `bill_id`-scoped view. |
| `bill_chat_answer_received` | `bill_id`, `response_ms`, `answer_length` | 2026-08-26 | Replaced by `answer_received`, which adds source counts and the grounding-health `dropped` property. |
| `bill_chat_failed` | `bill_id`, `error` | 2026-08-26 | Replaced by `answer_failed`. |
| `bill_chat_rate_limited` | `bill_id`, `limit_kind`, `max` | 2026-08-26 | Replaced by `answer_rate_limited`. The rate-limit dialog and its two conversion events (`rate_limit_signup_clicked`, `rate_limit_signin_clicked`) are unchanged and still live. |
| `bills_filters_applied` | `status`, `bill_type`, `congress`, `state`, `policy_area`, `introduced_date`, `last_action_date`, `title_query`, `bill_number`, `sponsor_count`, `active_filter_count` | 2026-06-13 | The "Apply filters" button it fired from was removed when the mobile filter sheet became an always-visible inline filter bar, and filters now apply as they change. The event had no call site from that commit onward, so no data has been collected since — this row only formalises a removal that already happened in the code. Historic data before then is still in PostHog. (This row previously recorded the date as 2026-08-12, which was when the removal was written down rather than when it happened; the last event actually arrived 13 Jun 2026.) |

**Gap now closed (2026-08-29).** Filter *usage* was uninstrumented from the
removal of this event until the bills filter redesign — there was no way to see
which filters people applied, only `bills_no_results` when a combination
returned nothing, which is how a completely broken topic filter went unnoticed.
`bills_filter_applied` and `bills_filter_removed` now cover it, per change
rather than per Apply click. The old name was deliberately not revived: reusing
it would silently merge two different semantics in historic charts.
