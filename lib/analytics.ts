import posthog from 'posthog-js';

import type { AnswerRatedProps } from '@/lib/answer-rating';
import { safeSessionStorage } from '@/lib/safe-storage';
import type { SponsorMatchKind } from '@/lib/sponsor-match';
import type { BillsSort } from '@/lib/bills/sort';
import type {
  SchoolSite,
  SignupSource,
  StudentBand,
  TeacherLevel,
  TeacherWant,
  WouldPay,
} from '@/lib/teachers';

/** Every text box with a length limit, for `text_limit_reached`. */
export type TextLimitSurface =
  | 'ask_home'
  | 'ask_panel'
  | 'bills_search'
  | 'header_search'
  | 'feedback'
  | 'found_it';

// Typed PostHog event helpers — the code counterpart of documentation/analytics.md.
//
// RULES (see documentation/analytics.md "The contract"):
//  - Every custom event the app sends lives here as a named helper.
//  - Components never call posthog.capture() with raw strings.
//  - Adding/removing a feature means adding/removing its helpers here AND
//    updating the registry table in documentation/analytics.md, in the same commit.
//
// Every helper is safe to call anywhere: it no-ops during SSR and when
// PostHog isn't configured (missing env vars).

function ready(): boolean {
  return typeof window !== 'undefined' && posthog.__loaded;
}

function capture(event: string, properties?: Record<string, unknown>) {
  if (!ready()) return;
  posthog.capture(event, properties);
}

/** Where a member's official accounts were shown when one was opened. */
export type MemberAccountSurface = 'bill_sponsor_card' | 'bill_cosponsors' | 'member_page';

/** sessionStorage key used to attribute Google OAuth completions after the redirect. */
const PENDING_GOOGLE_AUTH_KEY = 'ph_pending_google_auth';

/**
 * Where a filter change came from. `rail` is a pill in the always-visible row,
 * `panel` the "all filters" surface, `scope` the Congress switcher, and
 * `empty_state` the chip row shown when a filter set matches nothing.
 */
export type FilterSurface = 'rail' | 'panel' | 'scope' | 'empty_state';

/** How a bill's link left the page: the system share sheet, or the clipboard. */
export type ShareMethod = 'native' | 'copy';
/** `shared`/`cancelled` come from the share sheet, `copied`/`failed` from the clipboard. */
export type ShareOutcome = 'shared' | 'cancelled' | 'copied' | 'failed';

/** How the page is being shown: in the browser, or as the installed app. */
export type DisplayMode = 'browser' | 'standalone';

export type AuthIntent = 'sign_in' | 'sign_up';
/** Where a password reset ran: the signed-out page, or "Change password" on /account. */
export type PasswordResetSurface = 'forgot_password' | 'account';
export type LimitKind = 'anonymous' | 'authed';

export const analytics = {
  // Identity

  /** Tie all events (past anonymous + future) to the signed-in user. Idempotent. */
  identify(
    userId: string,
    props: {
      email?: string;
      name?: string;
      plan: string;
      email_verified: boolean;
    },
    accountCreatedAt: number,
  ) {
    if (!ready()) return;
    posthog.identify(userId, props, {
      account_created_at: new Date(accountCreatedAt).toISOString(),
    });
  },

  isIdentified(): boolean {
    if (!ready()) return false;
    return posthog._isIdentified();
  },

  /** Forget the current person (called on sign-out). */
  reset() {
    if (!ready()) return;
    posthog.reset();
  },

  /**
   * Report an exception an error boundary caught. A React error boundary
   * (`app/error.tsx`, `app/global-error.tsx`) stops the error before PostHog's
   * window-level capture sees it, so without this call these render failures
   * would vanish from error tracking. Produces a `$exception` event, so
   * `before_send` in `instrumentation-client.ts` still filters it.
   */
  captureException(error: unknown) {
    if (!ready()) return;
    posthog.captureException(error);
  },

  /**
   * The answer-prompt version a running PostHog prompt experiment assigned this
   * reader, sent with each question so the server answers with that version
   * (convex/answerPrompts.ts). A prompt experiment's flag carries
   * `{ prompt_name, prompt_version }` as each variant's payload; the flag's own
   * key is whatever PostHog generated, so it is found by its payload rather
   * than named here. Reading it through getFeatureFlagResult records the
   * `$feature_flag_called` exposure the experiment counts. null when no such
   * experiment is running, which is the normal case.
   */
  answerPromptAssignment(): { name: string; version: number } | null {
    // convex/catalog/promptTemplate.ts ANSWER_PROMPT_NAME; copied, not imported,
    // so the prompt text never ships to the browser. A test keeps them equal.
    const ANSWER_PROMPT_NAME = 'answer-system';
    if (!ready()) return null;
    try {
      const payloads = posthog.featureFlags.getFlagPayloads();
      for (const [key, raw] of Object.entries(payloads)) {
        let payload: unknown = raw;
        if (typeof raw === 'string') {
          // Another flag's plain-string payload must not end the search.
          try {
            payload = JSON.parse(raw);
          } catch {
            continue;
          }
        }
        if (!payload || typeof payload !== 'object') continue;
        const { prompt_name: name, prompt_version: version } = payload as Record<string, unknown>;
        if (name !== ANSWER_PROMPT_NAME || typeof version !== 'number') continue;
        posthog.getFeatureFlagResult(key);
        return { name, version };
      }
    } catch {
      // A malformed payload is not worth a failed question: answer with production.
    }
    return null;
  },

  /**
   * The arm of a client-side page experiment (a PostHog experiment whose flag
   * has `control` and `test` variants). Calls back once per mount. Only a
   * reader whose flags arrive within EXPERIMENT_WAIT_MS is put in the
   * experiment, and only then is the flag read, which records the
   * `$feature_flag_called` exposure (PostHog copies it to the
   * `$experiment_exposure` the experiment counts). A slower load calls back
   * with null and records nothing, in either arm alike, so a test block never
   * drops into a page the reader is already reading. Returns a cleanup.
   */
  experimentArm(flag: string, onArm: (arm: 'test' | 'control' | null) => void): () => void {
    const EXPERIMENT_WAIT_MS = 1500;
    if (!ready()) {
      onArm(null);
      return () => {};
    }
    let done = false;
    const settle = (arm: 'test' | 'control' | null) => {
      if (done) return;
      done = true;
      onArm(arm);
    };
    const timer = setTimeout(() => settle(null), EXPERIMENT_WAIT_MS);
    const unsubscribe = posthog.onFeatureFlags(() => {
      if (done) return;
      clearTimeout(timer);
      const value = posthog.getFeatureFlag(flag);
      settle(value === 'test' ? 'test' : value === 'control' ? 'control' : null);
    });
    return () => {
      done = true;
      clearTimeout(timer);
      unsubscribe?.();
    };
  },

  /**
   * The bill-page "ask at the top" experiment (flag `bill-page-ask-top`, from
   * 2026-12-11): `'test'` shows three starter questions under In short.
   */
  billAskTopArm(onArm: (arm: 'test' | 'control' | null) => void): () => void {
    return analytics.experimentArm('bill-page-ask-top', onArm);
  },

  /**
   * The bill-page "What next" experiment (flag `bill-page-what-next`, from
   * 2026-12): `'test'` adds the sponsor's other bills and more on the topic
   * after the summary, and links the sponsor's name and the topic tag in the
   * page header.
   */
  billWhatNextArm(onArm: (arm: 'test' | 'control' | null) => void): () => void {
    return analytics.experimentArm('bill-page-what-next', onArm);
  },

  /**
   * A reader in the test arm of `bill-page-what-next` followed one of its
   * links: a bill in "More from <sponsor>" or "More on <topic>", the "all"
   * link under either, or the sponsor's name or topic tag in the header.
   */
  billWhatNextClicked: (props: {
    from_bill_id: string;
    target: 'sponsor_bill' | 'topic_bill' | 'sponsor_all' | 'topic_all' | 'header_sponsor' | 'header_topic';
    to_path: string;
    /** 1-based, for the two bill lists. */
    position?: number;
  }) => capture('bill_what_next_clicked', props),

  /**
   * Headers that let server-side captures attach to the same person/session.
   * Spread into fetch() headers for API calls whose routes capture events or
   * write PostHog log lines (`/api/answer` → convex/posthogLogs.ts).
   */
  requestHeaders(): Record<string, string> {
    if (!ready()) return {};
    return {
      'X-PostHog-Distinct-Id': posthog.get_distinct_id(),
      'X-PostHog-Session-Id': posthog.get_session_id(),
    };
  },

  // Auth events

  signupFormSubmitted: () => capture('signup_form_submitted', { method: 'password' }),
  signupVerificationSubmitted: () => capture('signup_verification_submitted'),
  signupVerificationCodeResent: () => capture('signup_verification_code_resent'),
  signupCompleted: (method: 'password' | 'google') => capture('signup_completed', { method }),
  signupFailed: (step: 'credentials' | 'verification', reason: string) =>
    capture('signup_failed', { step, reason }),

  signinSubmitted: () => capture('signin_submitted', { method: 'password' }),
  signinCompleted: (method: 'password' | 'google') => capture('signin_completed', { method }),
  signinFailed: (reason: 'invalid_credentials' | 'other') => capture('signin_failed', { reason }),

  /**
   * Password reset: on /forgot-password (signed out) or from "Change
   * password" on /account (`surface`). On /forgot-password the request step
   * advances whatever the server says (so the form never reveals which emails
   * have accounts), which means `requested` counts attempts, not emails sent.
   */
  passwordResetRequested: (surface: PasswordResetSurface) => capture('password_reset_requested', { surface }),
  passwordResetCodeResent: (surface: PasswordResetSurface) => capture('password_reset_code_resent', { surface }),
  passwordResetSubmitted: (surface: PasswordResetSurface) => capture('password_reset_submitted', { surface }),
  passwordResetCompleted: (surface: PasswordResetSurface) => capture('password_reset_completed', { surface }),
  passwordResetFailed: (
    surface: PasswordResetSurface,
    reason: 'password_requirements' | 'invalid_code' | 'code_not_sent',
  ) =>
    capture('password_reset_failed', { surface, reason }),

  authGoogleClicked: (intent: AuthIntent) => capture('auth_google_clicked', { intent }),

  /**
   * A signed-out reader clicked Sign in or Sign up in the header. Which one
   * they were offered depends on `known_device` — whether an account has been
   * signed in on this browser before (lib/auth-cta.ts) — so it rides along to
   * show whether that guess sends people to the right form.
   */
  headerAuthClicked: (cta: AuthIntent, knownDevice: boolean) =>
    capture('header_auth_clicked', { cta, known_device: knownDevice }),

  signedOut: () => {
    capture('signed_out');
    // Forget the person so the next visitor on this device starts fresh.
    if (ready()) posthog.reset();
  },

  welcomeModalShown: () => capture('welcome_modal_shown'),

  // Profile photo (account page; components/account/avatar-button.tsx)

  /** A picked photo decoded and the crop dialog opened. */
  avatarEditorOpened: (props: { file_type: string; file_kb: number; had_photo: boolean }) =>
    capture('avatar_editor_opened', props),
  /** Closed the crop dialog without saving. */
  avatarEditorCancelled: () => capture('avatar_editor_cancelled'),
  /** The cropped photo was stored and is now the reader's avatar. */
  avatarSaved: (props: {
    format: 'webp' | 'jpeg';
    output_kb: number;
    zoom: number;
    replaced: 'upload' | 'google' | 'none';
    duration_ms: number;
  }) => capture('avatar_saved', props),
  /** A photo could not be read, uploaded or saved. `reason` is our code, never the file. */
  avatarFailed: (props: { stage: 'read' | 'upload' | 'save'; reason: string }) =>
    capture('avatar_failed', props),
  avatarRemoved: (previous: 'upload' | 'google') => capture('avatar_removed', { previous }),
  avatarGooglePictureRestored: () => capture('avatar_google_restored'),

  /**
   * Google OAuth does a full-page redirect, so completion can't be captured in
   * the click handler. Mark the intent before redirecting…
   */
  markPendingGoogleAuth(intent: AuthIntent) {
    safeSessionStorage.setItem(PENDING_GOOGLE_AUTH_KEY, intent);
  },

  /**
   * …and consume it after the user lands back authenticated. Fires
   * signup_completed or signin_completed based on whether the account is new.
   * Returns true if a pending Google auth was consumed.
   */
  consumePendingGoogleAuth(isFreshAccount: boolean): boolean {
    const pending = safeSessionStorage.getItem(PENDING_GOOGLE_AUTH_KEY);
    if (!pending) return false;
    safeSessionStorage.removeItem(PENDING_GOOGLE_AUTH_KEY);
    if (isFreshAccount) {
      analytics.signupCompleted('google');
    } else {
      analytics.signinCompleted('google');
    }
    return true;
  },

  // Dashboard (home page)

  dashboardCongressSelected: (congress: number) =>
    capture('dashboard_congress_selected', { congress }),

  dashboardDrilldownClicked: (filterType: string, filterValue: string | number, congress: number) =>
    capture('dashboard_drilldown_clicked', {
      filter_type: filterType,
      filter_value: filterValue,
      congress,
    }),

  /** Reader focused one party in the hero chamber (hover, or keyboard focus on
   *  its legend entry). Once per party per page view, so a mouse sweeping the
   *  arc does not flood the project. */
  homeChamberPartyFocused: (party: 'D' | 'R' | 'I' | 'U', congress: number) =>
    capture('home_chamber_party_focused', { party, congress }),

  /** Reader pinned a slice of the topic wheel by clicking it or its legend row.
   *  `is_rest` is the grey "everything else" slice. */
  homeTopicSelected: (props: { policy_area: string; is_rest: boolean; congress: number }) =>
    capture('home_topic_selected', props),

  /** Reader switched the state map between total bills and bills per member. */
  homeStateMapMeasureChanged: (measure: 'total' | 'per_member', congress: number) =>
    capture('home_state_map_measure_changed', { measure, congress }),

  // Bills browse

  /** `surface` says where "clear all" was pressed from — the bar, the panel, or
   *  the empty-result state, which are three different admissions of defeat. */
  billsFiltersCleared: (props?: {
    active_filter_count?: number;
    surface?: 'bar' | 'panel' | 'empty_state';
  }) => capture('bills_filters_cleared', props ?? {}),

  /**
   * The reader picked an order from the Sort menu on /bills. `from_sort` is
   * the order applied before, which is the filter set's default when they had
   * not picked one; `is_default` says whether they picked that default back.
   */
  billsSortChanged: (props: {
    from_sort: BillsSort;
    to_sort: BillsSort;
    is_default: boolean;
    active_filter_count: number;
  }) => capture('bills_sort_changed', props),

  /** The header's search field (lg and up). Length, not the text — the same
   *  rule as `bills_no_results`. An empty submit just opens /bills. */
  headerSearchSubmitted: (queryLength: number) =>
    capture('header_search_submitted', { query_length: queryLength }),

  /**
   * The browser could not reach Convex directly, so the bills reads for the rest
   * of this page load go through this site's own `/api/bills/query`. Once per
   * page load, at the first failed call; `query` names that call. Counts the
   * readers whose network blocks Convex — before the relay, every filter change
   * they made showed "No bills found".
   */
  billsQueryRelayed: (query: string) => capture('bills_query_relayed', { query }),

  billsLoadMoreClicked: (nextPage: number, loadedCount: number) =>
    capture('bills_load_more_clicked', { next_page: nextPage, loaded_count: loadedCount }),

  billsNoResults: (activeFilterCount: number, queryLength: number) =>
    capture('bills_no_results', {
      active_filter_count: activeFilterCount,
      // Length, not the text. What people search for is their business; how
      // long a query has to get before it dead-ends is ours.
      query_length: queryLength,
    }),

  /**
   * An empty title search named exactly one member of Congress ("jamie
   * raskin", "warner"), so the empty state offered their sponsor filter. Once
   * per empty result. `match_kind` says how the name matched; the text itself
   * is not sent, like every other free-text field here.
   */
  billsNoResultsSponsorSuggested: (matchKind: SponsorMatchKind, queryLength: number) =>
    capture('bills_no_results_sponsor_suggested', {
      match_kind: matchKind,
      query_length: queryLength,
    }),

  /** The reader took that offer: the text left the title search for the sponsor filter. */
  billsNoResultsSponsorAccepted: (matchKind: SponsorMatchKind, queryLength: number) =>
    capture('bills_no_results_sponsor_accepted', {
      match_kind: matchKind,
      query_length: queryLength,
    }),

  /**
   * An empty `/bills` title search read as a question ("how many bills…"), so
   * the empty state offered to ask it instead. Once per empty result. The text
   * is not sent.
   */
  billsNoResultsAskOffered: (queryLength: number) =>
    capture('bills_no_results_ask_offered', { query_length: queryLength }),

  /**
   * The reader took that offer: the question went to the assistant. Also fires
   * `answer_question_submitted` with `source: "typed"`, since the reader typed it.
   */
  billsNoResultsAskAccepted: (queryLength: number) =>
    capture('bills_no_results_ask_accepted', { query_length: queryLength }),

  /**
   * A text box refused an edit that went past its length limit, and said so
   * (`components/brand/length-limit.tsx`). Once per box per page load. Mostly a
   * check that the limits sit where readers never reach them.
   */
  textLimitReached: (surface: TextLimitSurface, limit: number) =>
    capture('text_limit_reached', { surface, limit }),

  /**
   * A filter moved off its default or changed value.
   *
   * This closes the gap documentation/analytics.md has flagged since the Apply
   * button was removed: there has been no way to see WHICH filters people use,
   * only that they hit zero results. Fired from one chokepoint in
   * bills-client.tsx, so it cannot drift per control.
   *
   * `filter_value` is deliberately omitted for free text and for sponsors —
   * those carry a length and a count instead.
   */
  billsFilterApplied: (props: {
    filter_kind: string;
    filter_value?: string;
    query_length?: number;
    sponsor_count?: number;
    surface: FilterSurface;
    active_filter_count: number;
  }) => capture('bills_filter_applied', props),

  /** A filter returned to its default outside the empty-result state. */
  billsFilterRemoved: (props: {
    filter_kind: string;
    surface: FilterSurface;
    active_filter_count: number;
  }) => capture('bills_filter_removed', props),

  /**
   * A picker opened. `layout` is the payoff property of the filter redesign: it
   * is the only way to learn whether the pointer test picks the right surface
   * for this audience. Cross-tab it against panel_closed.changes_made.
   */
  billsFilterPanelOpened: (props: {
    filter_kind: string;
    layout: 'sheet' | 'popover';
    active_filter_count: number;
  }) => capture('bills_filter_panel_opened', props),

  /** `dwell_ms` by filter_kind says whether hiding a filter cost anything. */
  billsFilterPanelClosed: (props: {
    filter_kind: string;
    layout: 'sheet' | 'popover';
    changes_made: number;
    dwell_ms: number;
    active_filter_count: number;
  }) => capture('bills_filter_panel_closed', props),

  /** In-picker search settled. Says whether long lists needed to be searchable. */
  billsFilterSearchUsed: (props: {
    filter_kind: string;
    query_length: number;
    result_count: number;
    selected: boolean;
  }) => capture('bills_filter_search_used', props),

  /**
   * A results list was a sample rather than the whole set — the backend's scan
   * gave up before filling the page. Reported by `list` itself rather than
   * inferred from the filters, so this fires when it actually happened and not
   * when it looked likely. Passive, once per filter set.
   */
  billsResultsTruncated: (props: {
    filter_kinds: string[];
    shown: number;
    known_total: number | null;
  }) => capture('bills_results_truncated', props),

  /** The Congress being browsed was switched on /bills. */
  billsCongressScopeChanged: (props: {
    congress: string;
    active_filter_count: number;
  }) => capture('bills_congress_scope_changed', props),

  /**
   * A reader dropped one filter from the empty-result state's chip row. Tells us
   * whether the escape hatch out of a dead end is actually being used, and which
   * filter people blame first. `filterKind` is the filter's key, never its value.
   */
  billsNoResultsFilterRemoved: (filterKind: string, activeFilterCount: number) =>
    capture('bills_no_results_filter_removed', {
      filter_kind: filterKind,
      active_filter_count: activeFilterCount,
    }),

  billCardClicked: (props: {
    bill_id: string;
    bill_type: string;
    bill_number: string;
    congress: number;
    policy_area: string;
    progress_stage: number | string;
  }) => capture('bill_card_clicked', props),

  // Hub pages (topic / chamber / status browse pages)

  /**
   * A hub page was rendered. Passive, once per view. `bill_count` is the exact
   * total for that hub, or null when the backend could not answer exactly — a
   * hub that reports 0 is worth noticing, since an empty hub is the doorway
   * page the design set out to avoid.
   */
  hubViewed: (props: {
    hub_kind: 'chamber' | 'status' | 'topic';
    hub_path: string;
    bill_count: number | null;
    page: number;
    /** Since 2026-09-30, when hubs gained a real order. Absent on earlier events. */
    order: 'newest' | 'oldest';
  }) => capture('hub_viewed', props),

  /**
   * The reader switched a hub between "Newest first" and "Oldest first". Fires
   * on the click; the page that follows reports its own `hub_viewed` with the
   * new `order`. `page` is the page they were on, which a change of order
   * resets to 1.
   */
  hubOrderChanged: (props: {
    hub_kind: 'chamber' | 'status' | 'topic';
    hub_path: string;
    from_order: 'newest' | 'oldest';
    to_order: 'newest' | 'oldest';
    page: number;
  }) => capture('hub_order_changed', props),

  /**
   * A link from one hub to a sibling hub, from a /bills filter picker into a
   * hub, from the site footer's three hub links, or from the foot of a bill
   * page (`bill_page`: its topic, stage and chamber).
   *
   * `placement` distinguishes the sibling row on a hub page, a picker footer,
   * the site footer (`footer`) and a bill page. `directory`, the "Guides to
   * every topic and stage" box on /bills, was removed on 2026-11-02.
   */
  hubLinkClicked: (props: {
    from_path: string;
    to_path: string;
    hub_kind: 'chamber' | 'status' | 'topic';
    placement?: 'filter_panel' | 'hub_siblings' | 'footer' | 'bill_page';
  }) => capture('hub_link_clicked', props),

  /**
   * A bill in the "Keep reading" list at the foot of a bill page (same topic,
   * same Congress, most recently acted on). `position` is 1–5, top first:
   * whether readers take the first link or read down the list.
   */
  relatedBillClicked: (props: {
    from_bill_id: string;
    to_bill_id: string;
    policy_area: string;
    position: number;
  }) => capture('related_bill_clicked', props),

  /**
   * Instant bill suggestions under the home ask box settled on a result set.
   * Passive, once per settled query (debounced), including zero results — the
   * zero rows are the searches the title index cannot serve. Query text is not
   * sent; its length and how it was matched are.
   */
  billSuggestionsShown: (props: {
    match_kind: 'number' | 'acronym' | 'title';
    query_length: number;
    result_count: number;
    congress: number;
  }) => capture('bill_suggestions_shown', props),

  /** A suggested bill was opened, by click/tap or by Enter on a highlighted row. */
  billSuggestionClicked: (props: {
    bill_id: string;
    position: number;
    method: 'click' | 'enter';
    match_kind: 'number' | 'acronym' | 'title';
    query_length: number;
  }) => capture('bill_suggestion_clicked', props),

  /** "See all matching bills" under the suggestions, which opens /bills filtered by the query. */
  billSuggestionsSeeAllClicked: (props: {
    match_kind: 'number' | 'acronym' | 'title';
    query_length: number;
    result_count: number;
  }) => capture('bill_suggestions_see_all_clicked', props),

  // Bill detail & AI chat

  billViewed: (props: {
    bill_id: string;
    bill_type: string;
    bill_number: string;
    congress: number;
    policy_area: string;
    progress_stage: number | string;
    has_summary: boolean;
    has_pdf: boolean;
  }) => capture('bill_viewed', props),

  /**
   * Fired when the committee base-rate context line is shown on a bill detail
   * page (passive — once per bill view). Lets us see how often the stat appears
   * and the historical odds visitors are actually seeing.
   */
  billBaseRateViewed: (props: {
    bill_id: string;
    chamber: 'house' | 'senate';
    days_in_committee: number;
    base_rate_percent: number;
    base_rate_sample: number;
  }) => capture('bill_base_rate_viewed', props),

  /**
   * The journey (the to-scale stage bar, its chapters and the Congress clock)
   * was drawn on a bill page. Passive, once per bill view. `bar_drawn` is false
   * when the bill has spent time in only one stage and the panel shows the plain
   * track instead.
   */
  billJourneyViewed: (props: {
    bill_id: string;
    progress_stage: number;
    chapters: number;
    total_days: number;
    outcome: 'law' | 'signed' | 'vetoed' | 'adopted' | 'expired' | 'open';
    bar_drawn: boolean;
  }) => capture('bill_journey_viewed', props),

  /**
   * The reader tapped "Show every step" under a bill's journey on a phone,
   * where the stages start collapsed to their phases (from `sm` up every step
   * is always shown, so this never fires there). Once per opening.
   */
  billJourneyExpanded: (props: { bill_id: string; chapters: number; events: number }) =>
    capture('bill_journey_expanded', props),

  /**
   * The reader scrolled to the "Among its peers" dot field on a bill page
   * (30% of it on screen). Once per bill view.
   */
  billPeersViewed: (props: {
    bill_id: string;
    policy_area: string;
    peer_total: number;
    law_count: number;
    ring_shown: boolean;
  }) => capture('bill_peers_viewed', props),

  billPdfOpened: (billId: string) => capture('bill_pdf_opened', { bill_id: billId }),

  /** A reader opened a member's page from a bill page. */
  memberPageLinkClicked: (props: { bioguide_id: string; from: 'bill_sponsor_card' | 'bill_cosponsors'; bill_id: string }) =>
    capture('member_page_link_clicked', props),

  /** A reader asked for every cosponsor of a bill beyond the first ten. */
  billCosponsorsExpanded: (props: { bill_id: string; total: number }) =>
    capture('bill_cosponsors_expanded', props),

  /** A reader opened one of a member's official accounts, or their website. */
  memberAccountClicked: (props: {
    platform: 'x' | 'facebook' | 'instagram' | 'youtube' | 'website';
    bioguide_id: string;
    surface: MemberAccountSurface;
    bill_id?: string;
  }) => capture('member_account_clicked', props),

  billSaveToggled: (props: {
    bill_id: string;
    action: 'saved' | 'unsaved';
    bill_type: string;
    bill_number: string;
    congress: number;
    policy_area: string;
    progress_stage: number | string;
  }) => capture('bill_save_toggled', props),

  /** Signed-out user clicked Save — the save-as-signup-driver conversion moment. */
  billSaveSigninRedirected: (billId: string) =>
    capture('bill_save_signin_redirected', { bill_id: billId }),

  /**
   * Reader pressed Share on a bill page. One event per press, whatever came of
   * it: `outcome` says whether the link went out. A `cancelled` share sheet is
   * a reader who looked and changed their mind, not an error.
   */
  billShareClicked: (props: {
    bill_id: string;
    method: ShareMethod;
    outcome: ShareOutcome;
    bill_type: string;
    bill_number: string;
    congress: number;
    policy_area: string;
    progress_stage: number | string;
  }) => capture('bill_share_clicked', props),

  // Installed app (PWA)

  /**
   * Tag every later event with how the site is being shown, so installed-app
   * use can be told apart from the browser without an event of its own. A
   * super property: it rides on every capture from this page load onwards.
   */
  registerDisplayMode(mode: DisplayMode) {
    if (!ready()) return;
    posthog.register({ display_mode: mode });
  },

  /**
   * Reader pressed "Install the app" in the footer. `browser_prompt` is the
   * browser's own install dialog (Chrome, Edge, Android), with the reader's
   * answer; `ios_instructions` is the how-to dialog shown on iPhone and iPad,
   * where Safari has no prompt to call.
   */
  appInstallClicked: (props:
    | { method: 'browser_prompt'; outcome: 'accepted' | 'dismissed' }
    | { method: 'ios_instructions' }) => capture('app_install_clicked', props),

  /**
   * The browser reports the site was installed (`appinstalled`), from our
   * button or its own install UI. Chromium only: Safari sends no such signal.
   */
  appInstalled: () => capture('app_installed'),

  // Pro plan: bill alerts + higher question allowance

  /**
   * A reader followed or unfollowed a bill for email alerts. From the bill page
   * the bill's properties ride along; the account page's Unfollow sends only
   * the id (it doesn't hold them).
   */
  billAlertToggled: (props: {
    bill_id: string;
    action: 'followed' | 'unfollowed';
    surface: 'bill_page' | 'account';
    bill_type?: string;
    bill_number?: string;
    congress?: number;
    policy_area?: string;
    progress_stage?: number | string;
  }) => capture('bill_alert_toggled', props),

  /**
   * A reader who is not on Pro pressed "Email me updates" and was shown the
   * Pro dialog over the bill — the alert-as-upgrade-driver moment. A
   * `signed_in: false` reader who presses Subscribe there signs in first.
   */
  billAlertUpsellShown: (props: { bill_id: string; signed_in: boolean }) =>
    capture('bill_alert_upsell_shown', props),

  /** Reader pressed a subscribe button; they are about to leave for Stripe. */
  proCheckoutStarted: (props: {
    interval: 'month' | 'year';
    surface: 'pro_page' | 'account' | 'alert_prompt' | 'rate_limit';
  }) => capture('pro_checkout_started', props),

  /** Checkout could not be opened. `reason` is our error code, never card data. */
  proCheckoutFailed: (props: { interval: 'month' | 'year'; reason: string }) =>
    capture('pro_checkout_failed', props),

  /** Reader came back from Stripe Checkout (success page or cancel link). */
  proCheckoutReturned: (outcome: 'success' | 'canceled') =>
    capture('pro_checkout_returned', { outcome }),

  /**
   * The account page saw the plan turn Pro after a successful checkout — i.e.
   * the Stripe webhook landed. The end of the upgrade funnel.
   */
  proActivated: (interval: 'month' | 'year' | 'unknown') =>
    capture('pro_activated', { interval }),

  /**
   * A reader pressed one of the next steps in the "Welcome to Pro" dialog the
   * account page shows once, after a successful checkout turns the plan Pro.
   */
  proWelcomeStepClicked: (step: 'follow_bill' | 'ask') =>
    capture('pro_welcome_step_clicked', { step }),

  /** Reader opened the Stripe billing portal (change card, switch, cancel). */
  billingPortalOpened: () => capture('billing_portal_opened'),

  /** Reader used the link in an alert email to stop all alert emails. */
  billAlertsUnsubscribed: (props: { removed: number }) =>
    capture('bill_alerts_unsubscribed', props),

  // Teacher sign-up test (/teachers). Multiple-choice answers only: the
  // teacher's email and school are stored in Convex and never sent here.

  /** The "Teaching with this?" line was shown to a visit from a school site (once per visit). */
  teacherBannerShown: (props: { route: string; school_site: SchoolSite }) =>
    capture('teacher_banner_shown', props),

  /** A visitor pressed "For teachers" on that line. */
  teacherBannerClicked: (props: { route: string; school_site: SchoolSite }) =>
    capture('teacher_banner_clicked', props),

  /** A visitor closed the line; it does not come back on that browser. */
  teacherBannerDismissed: (props: { route: string; school_site: SchoolSite }) =>
    capture('teacher_banner_dismissed', props),

  /** The /teachers form was saved in Convex. Never says whether the email had sent it before. */
  teacherSignupSubmitted: (props: {
    level: TeacherLevel;
    students: StudentBand;
    wants: TeacherWant[];
    would_pay: WouldPay;
    source: SignupSource;
    school_site: SchoolSite | null;
  }) => capture('teacher_signup_submitted', props),

  /** The form could not be saved. `reason` is our error code, never what was typed. */
  teacherSignupFailed: (props: { reason: string }) => capture('teacher_signup_failed', props),

  // Grounded answers
  //
  // `surface` says where the question was asked from, so one funnel covers every
  // place the answer thread is mounted. `surfaceFor()` — now in lib/page-context.ts,
  // where it is unit-tested — emits exactly four values: 'home', 'bill', 'filtered'
  // and 'other'. A fifth, 'panel', is passed literally by the two click events
  // fired from inside the panel ('answer_source_clicked', 'answer_entity_clicked'),
  // which describe a place rather than a page. There is no 'list' surface; it was
  // in an early draft and never shipped.

  answerQuestionSubmitted: (props: {
    surface: string;
    question: string;
    question_length: number;
    source: 'typed' | 'starter';
    question_number: number;
    /** Present only when asked from a filtered list (spec §6.3). */
    scope_label?: string;
  }) => capture('answer_question_submitted', props),

  answerReceived: (props: {
    surface: string;
    response_ms: number;
    answer_length: number;
    db_source_count: number;
    web_source_count: number;
    dropped: number;
    partial: boolean;
    /**
     * The assistant asked the reader a clarifying question instead of answering.
     * A healthy small number; a rising one means questions are arriving
     * ambiguous, or the assistant is dodging.
     */
    asked_reader: boolean;
    /**
     * The answer hit the token ceiling mid-sentence. Previously undetectable,
     * and it systematically ate the closing caveat.
     */
    truncated_by_length: boolean;
    /**
     * The PostHog AI trace that recorded this answer (convex/aiTrace.ts). A
     * PostHog-reserved name, hence the `$`: it is what joins this event to the
     * trace. Absent until the Convex side that sends it is deployed.
     */
    $ai_trace_id?: string;
  }) => capture('answer_received', props),

  /**
   * A question got no answer. `error` is a durable, specific reason, not one
   * opaque bucket:
   *   'connection_failed' — the request never delivered a byte.
   *   'stream_dropped'    — the connection was cut mid-answer. The fingerprint
   *                         of an idle timeout reaping a long, silent
   *                         generation; a rising rate here means the keep-alive
   *                         in app/api/answer/route.ts is losing.
   *   'no_stream_body'    — a response with no readable body.
   *   'stream_incomplete' — the stream ended with no done/error/rate-limit frame.
   *   'stalled_no_progress' — the reader saw nothing new for the stall window
   *                         and the client gave up. Distinct from
   *                         'stream_dropped' on purpose: nothing was cut, WE
   *                         stopped waiting, so folding the two together would
   *                         inflate the number that measures the keep-alive.
   *   'empty_model_output' — the model gave no answer and no lookup, even after
   *                         one nudge and a final round without tools. Until
   *                         #135's Convex deploy on 30 Sep 2026 at about
   *                         17:42 UTC (13:42 ET) the reader got a canned
   *                         apology and this was recorded as an
   *                         `answer_received`.
   *   any other string    — the server's own error message.
   * `stream_started` says whether any byte arrived before the failure and
   * `elapsed_ms` how long the reader waited — together they separate "never
   * connected" from "dropped after N seconds".
   */
  answerFailed: (props: {
    surface: string;
    error: string;
    elapsed_ms?: number;
    stream_started?: boolean;
    /** Present when the server got far enough to record a trace. */
    $ai_trace_id?: string;
  }) => capture('answer_failed', props),

  answerSourceClicked: (props: {
    surface: string;
    source_kind: 'db' | 'web';
    position: number;
    /**
     * The source is the bill whose page the reader is on, so the click scrolls
     * that page (to the timeline, the summary or the top) and opens nothing.
     */
    in_page: boolean;
  }) => capture('answer_source_clicked', props),

  /**
   * The grounding-health metric. A rising line means the model is citing rows
   * it was never given, and the fix is stronger `gotchas` in the catalog.
   */
  answerCitationUnresolved: (props: {
    surface: string;
    marker_count: number;
    model: string;
  }) => capture('answer_citation_unresolved', props),

  answerRateLimited: (props: {
    surface: string;
    limit_kind: LimitKind;
    max: number;
  }) => capture('answer_rate_limited', props),

  answerEntityClicked: (props: {
    surface: string;
    entity_kind: 'bill' | 'sponsor' | 'topic' | 'state';
    position: number;
    entity_id: string;
    /**
     * Where the bill was: a card after the answer, a card the answer's own
     * list item became, or a link in its running text.
     */
    placement: 'after_answer' | 'in_list' | 'in_text';
  }) => capture('answer_entity_clicked', props),

  /**
   * `has_conversation: false` is the number the always-available launcher was
   * added for. It was impossible before: the old pill only appeared once a
   * conversation already existed, so a cold open could not be recorded.
   */
  answerPanelOpened: (props: {
    surface: string;
    trigger: 'launcher' | 'header' | 'bill_page' | 'hero' | 'starter' | 'ask' | 'manual' | 'typing';
    has_conversation: boolean;
  }) => capture('answer_panel_opened', props),

  answerPanelClosed: (props: {
    surface: string;
    reason: 'manual' | 'escape' | 'swipe' | 'entity_navigation' | 'navigation';
    turn_count: number;
    dwell_ms: number;
  }) => capture('answer_panel_closed', props),

  /**
   * The other half of the mobile fix. `entity_navigation` closes should track
   * `answer_entity_clicked` on small viewports, and each one should be followed
   * by a restore — a gap between the two means readers are tapping bills and
   * not finding their way back to the conversation.
   */
  answerPanelRestored: (props: {
    surface: string;
    trigger: 'launcher' | 'header' | 'typing';
    turn_count: number;
    away_ms: number;
  }) => capture('answer_panel_restored', props),

  /**
   * The reader used the keyboard way into Ask and focus moved to an ask box
   * (`components/answers/ask-shortcut.tsx`). Since 2026-11-04 that is the `/`
   * key only, once per press, and `key` says so; before, any printable key
   * typed with nothing focused, once per run of typing, with no `key`. The
   * event keeps its name so saved insights keep counting. `target` says where
   * it went — `open_panel` opened (or restored) the panel for it, which also
   * sends `answer_panel_opened`/`restored` with trigger `typing`.
   */
  askTypedAnywhere: (props: {
    surface: string;
    target: 'panel' | 'hero' | 'open_panel';
    panel_phase: 'closed' | 'open' | 'minimized';
    key: 'slash';
  }) => capture('ask_typed_anywhere', props),

  /**
   * The reader turned the `/` shortcut off or back on. `placement` is the
   * switch they used: the line under the panel's composer or the footer's
   * On/Off control (one stored value). The footer's is on every screen; the
   * composer line shows with a mouse or trackpad, and on touch once `/` has
   * been pressed there. The choice is kept
   * in this browser only. A high `off` rate says the key is getting in
   * readers' way.
   */
  askShortcutToggled: (props: {
    surface: string;
    enabled: boolean;
    placement: 'composer' | 'footer';
  }) => capture('ask_shortcut_toggled', props),

  /**
   * Drag end only, debounced — a capture per pointermove would swamp every
   * other event on the site. `width_pct` is the readable one: raw pixels are
   * not comparable between a 1440 and a 3840 display.
   */
  answerPanelResized: (props: {
    surface: string;
    width_px: number;
    width_pct: number;
    viewport_width: number;
    method: 'drag' | 'keyboard' | 'reset';
  }) => capture('answer_panel_resized', props),

  /**
   * Whether the persistent panel is earning its complexity: a reader who kept
   * asking after moving to a different page.
   */
  answerSurvivedNavigation: (props: {
    from_surface: string;
    to_surface: string;
    turn_number: number;
  }) => capture('answer_survived_navigation', props),

  answerHistoryOpened: (props: { chat_count: number }) =>
    capture('answer_history_opened', props),

  answerHistoryThreadResumed: (props: {
    thread_id: string;
    age_days: number;
    message_count: number;
  }) => capture('answer_history_thread_resumed', props),

  answerThreadDeleted: (props: { scope: 'one' | 'all'; thread_count: number }) =>
    capture('answer_thread_deleted', props),

  /** A conversation started signed-out, kept on request after signing in. */
  answerAnonThreadSaved: (props: { turn_count: number }) =>
    capture('answer_anon_thread_saved', props),

  /**
   * A generated starter or chart question was used. On the home masthead the
   * data starters open a page instead of asking (`action: 'open_page'`, with the
   * `destination` path); only there is `action` sent. Kept on this event rather
   * than a new one so starter click-through stays one continuous series.
   */
  answerStarterClicked: (props: {
    surface: string;
    starter_text: string;
    action?: 'ask' | 'open_page';
    destination?: string;
  }) => capture('answer_starter_clicked', props),

  answerWebSearchUsed: (props: {
    surface: string;
    reason: string;
    result_count: number;
    engine: string;
  }) => capture('answer_web_search_used', props),

  /**
   * The reader's own verdict on one answer, from "Was this answer right?". A
   * "no" carries the question and the answer so it can be reproduced as a truth
   * case; a "yes" carries neither. The props are built, and tested, in
   * lib/answer-rating.ts.
   */
  answerRated: (props: AnswerRatedProps) => capture('answer_rated', props),

  rateLimitSignupClicked: (kind: LimitKind) =>
    capture('rate_limit_signup_clicked', { limit_kind: kind }),

  rateLimitSigninClicked: (kind: LimitKind) =>
    capture('rate_limit_signin_clicked', { limit_kind: kind }),

  /** A signed-in free reader at the daily cap clicked through to Pro. */
  rateLimitUpgradeClicked: () => capture('rate_limit_upgrade_clicked'),

  // Podcast cross-promotion

  podcastPromoClicked: (props: {
    placement: 'home' | 'learn' | 'bill';
    platform: 'spotify' | 'apple';
    bill_id?: string;
  }) => capture('podcast_promo_clicked', props),

  // Learn page (the picture guide). Its only interaction is the state picker.

  /** User picked their state in the "two rooms" seat pictures. */
  learnStateSelected: (state: string, representatives: number) =>
    capture('learn_state_selected', { state, representatives }),

  // Civics words (components/brand/term.tsx, lib/glossary.ts)

  /**
   * A reader opened a civics word's plain meaning (`<Term>`): a tap, a click
   * or Enter on the dotted word. `term` is the glossary id ("committee"),
   * `path` the page it was opened on. "More words in Learn" inside the popover
   * is autocaptured (`data-ph-capture-attribute-cta="term-more-in-learn"`).
   */
  termOpened: (props: { term: string; path: string }) => capture('term_opened', props),

  /**
   * A reader opened the "Words to know" list at the foot of a bill page on a
   * phone, where it starts folded (from `sm` up it is always open, so this
   * never fires there). `words` is how many the list holds. Once per opening.
   */
  billWordsExpanded: (props: { bill_id: string; words: number }) => capture('bill_words_expanded', props),

  // Feedback and surveys (components/feedback/). PostHog's own survey events,
  // not custom ones: their names and `$survey_*` properties are what fill the
  // Surveys tab, so they must stay exactly as PostHog's SDK would send them.

  /** Whether anything a reader types into a survey can reach PostHog at all. */
  canSendSurveys(): boolean {
    return ready();
  },

  /**
   * Calls back once with whether the survey is still open in PostHog: launched,
   * not stopped, and under its response limit (PostHog ends a survey when it
   * reaches the limit, which is how the 1,000-answer cap reaches the site).
   *
   * Deliberately not `getActiveMatchingSurveys`: that also needs each survey's
   * internal targeting flag, which this project's flags response does not
   * carry (surveys are off in its remote config, since the site draws its own),
   * so it reports nothing as active. Who has already seen it is the caller's
   * job (lib/feedback/visit.ts).
   */
  whenSurveyActive(surveyId: string, callback: (active: boolean) => void) {
    if (!ready()) return;
    let called = false;
    posthog.getSurveys((surveys, context) => {
      if (called || context?.isLoaded === false) return;
      called = true;
      const s = surveys.find((x) => x.id === surveyId);
      const now = Date.now();
      callback(
        !!s &&
          !!s.start_date &&
          new Date(s.start_date).getTime() <= now &&
          (!s.end_date || new Date(s.end_date).getTime() > now),
      );
    });
  },

  surveyShown(survey: SurveyRef, props?: { surface?: 'header' | 'menu' | 'footer' | 'prompt' }) {
    if (!ready()) return;
    capture('survey shown', { $survey_id: survey.id, $survey_name: survey.name, ...props });
    // Once per person: PostHog's display logic stops listing it on this browser.
    if (survey.once) posthog.surveys?.markSurveyAsSeen(survey.id);
  },

  surveyDismissed(survey: SurveyRef) {
    capture('survey dismissed', {
      $survey_id: survey.id,
      $survey_name: survey.name,
      // …and on every other browser this person signs in on.
      ...(survey.once ? { $set: { [`$survey_dismissed/${survey.id}`]: true } } : {}),
    });
  },

  /** `answers` in PostHog's question order; an unanswered question is `undefined`. */
  surveySent(survey: SurveyRef, answers: { id: string; question: string; response?: string }[]) {
    const byId: Record<string, string> = {};
    const byIndex: Record<string, string> = {};
    answers.forEach((a, i) => {
      if (a.response === undefined) return;
      byId[`$survey_response_${a.id}`] = a.response;
      byIndex[i === 0 ? '$survey_response' : `$survey_response_${i}`] = a.response;
    });
    capture('survey sent', {
      $survey_id: survey.id,
      $survey_name: survey.name,
      $survey_questions: answers.map((a) => ({ id: a.id, question: a.question, response: a.response ?? null })),
      $survey_completed: true,
      $survey_submission_id: crypto.randomUUID(),
      ...byIndex,
      ...byId,
      ...(survey.once ? { $set: { [`$survey_responded/${survey.id}`]: true } } : {}),
    });
  },
};

/** A survey as the helpers above need it. `once` for surveys a person sees a single time. */
export interface SurveyRef {
  id: string;
  name: string;
  once?: boolean;
}
