'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, useEffect, useRef, type ReactNode } from 'react';
import { billsService, type BillsCountResult } from '@/lib/services/bills-service';
import { analytics, type FilterSurface } from '@/lib/analytics';
import { formatCount } from '@/lib/utils';
import type { Bill } from '../../lib/types/bill';
import { X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SourceLine } from '@/components/brand/section';
import { Term } from '@/components/brand/term';
import BillCard, { BillRowSkeleton } from '@/components/bills/bill-card';
import { ScopeAskBar } from '@/components/answers/scope-ask-bar';
import { AskPageContext } from '@/components/answers/ask-page-context';
import { validCongress } from '@/lib/page-context';
import { scopeFromFilters } from '@/lib/answer-scope';
import { FilterBar } from '@/components/bills/filters/filter-bar';
import {
  DEFAULT_FILTER_VALUES,
  filterSignature,
  type BillsFilterValues,
} from './filter-signature';
import {
  FILTER_BY_FIELD,
  activeFilterCount,
  activeFilters,
  isSet,
  scanLimitedActive,
} from '@/lib/bills/filter-registry';
import { billsPageHref, buildFilterQuery, filtersFromQuery } from '@/lib/bills/filter-url';
import { rememberBillsList } from '@/lib/bills/last-list';
import {
  defaultSort,
  effectiveSort,
  isBillsSort,
  listSortArg,
  sortDateLabel,
  sortOptions,
} from '@/lib/bills/sort';
import { CrawlablePagination } from '@/components/bills/crawlable-pagination';
import { pagesForCount } from '@/lib/pagination';
import { loadSponsors } from '@/components/bills/filters/sponsor-source';
import { matchSponsorName, type SponsorMatchKind } from '@/lib/sponsor-match';
import { readsAsQuestion } from '@/lib/bill-suggest';
import { useAnswers } from '@/components/answers/answer-provider';

const SyncStatus = dynamic(() => import('@/components/bills/sync-status'), { ssr: false });

const ITEMS_PER_PAGE = 10;

/** Shown when a page of bills could not be fetched — never as "no results". */
const LOAD_FAILED_MESSAGE =
  "Bills didn't load. Check your connection, then change a filter or reload the page to try again.";

/** Filter values the server derived from URL search params (absent = not in URL). */
export interface UrlFilters {
  status?: string;
  introducedDate?: string;
  lastActionDate?: string;
  title?: string;
  state?: string;
  policyArea?: string;
  billType?: string;
  billNumber?: string;
  congress?: string;
  chamber?: string;
  sponsor?: string[];
  /** The Sort menu's pick (lib/bills/sort.ts), when the URL carries one. */
  sort?: string;
}

export interface BillsClientProps {
  /** First page of results fetched on the server; null if the server fetch failed. */
  initialBills: Bill[] | null;
  initialHasMore: boolean;
  initialTruncated?: boolean;
  /** Null when the server couldn't count; `exact: false` means "at least this many". */
  initialTotal: BillsCountResult | null;
  initialPage: number;
  urlFilters: UrlFilters;
  /**
   * Signature of the filter set the server actually applied (URL values over
   * defaults). When the hydrated client state matches it, the initial fetch
   * is skipped — the server-rendered results are already correct.
   */
  serverFilterSignature: string;
  /** Every Congress with data. Fetched on the server; the client never asks. */
  congressNumbers: number[];
  /**
   * The page links for the filters the server applied, server-rendered so a
   * crawler with no JavaScript can walk them. Shown only while the list is
   * still the one the server rendered (same filters, same page): otherwise they
   * would lead to a page of the old list, so links built from the current
   * filters, page and count replace them.
   */
  serverPagination?: ReactNode;
  /** Deepest page the list query can serve. */
  maxPage: number;
}

export default function BillsClient({
  initialBills,
  initialHasMore,
  initialTruncated = false,
  initialTotal,
  initialPage,
  urlFilters,
  serverFilterSignature,
  congressNumbers,
  serverPagination,
  maxPage,
}: BillsClientProps) {
  const [bills, setBills] = useState<Bill[]>(initialBills ?? []);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [truncated, setTruncated] = useState(initialTruncated);
  // `totalBills` is loaded asynchronously — kept off the critical render path
  // so bills appear fast. `null` means "still loading / unknown".
  const [totalBills, setTotalBills] = useState<BillsCountResult | null>(initialTotal);
  const [currentPage, setCurrentPage] = useState(initialPage);

  // The URL is the single source of truth for filters. Values arrive as props
  // the server already applied, so server HTML and the first client render
  // always agree — and a filtered view can be shared, bookmarked, and walked
  // back through. Filters are deliberately NOT persisted to browser storage:
  // silently re-applying a previous visit's filters produced an unexplained
  // "No bills found" for 358 people a month.
  //
  // One object rather than eleven hooks, so every change goes through a single
  // chokepoint. That is what makes one analytics call site, one chip
  // implementation and one URL writer possible — the three things that had
  // drifted apart when each filter carried its own state.
  const [filters, setFilters] = useState<BillsFilterValues>(() => ({
    ...DEFAULT_FILTER_VALUES,
    ...Object.fromEntries(
      Object.entries(urlFilters).filter(([, v]) => v !== undefined),
    ),
  }));

  const [isLoading, setIsLoading] = useState(initialBills === null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * The filter signature whose fetch came back with zero bills — set only once
   * a result is known, never inferred from render-time `bills`/`isLoading`,
   * which still describe the previous filters on the render where they change.
   */
  const [confirmedEmpty, setConfirmedEmpty] = useState<string | null>(
    initialBills !== null && initialBills.length === 0 ? serverFilterSignature : null,
  );

  const currentSignature = filterSignature(filters);
  const chips = activeFilters(filters);
  const filtersActive = chips.length > 0;
  const sort = effectiveSort(filters);
  // Each row shows the date the list is sorted on, labelled.
  const rowDateLabel = sortDateLabel(sort, filters.status);
  const rowDate = (bill: Bill) =>
    rowDateLabel === null
      ? undefined
      : {
          label: rowDateLabel,
          value:
            sort === 'stage'
              ? bill.stage_date
              : sort === 'introduced'
                ? bill.introduced_date
                : bill.latest_action_date,
        };

  /**
   * The one place a filter changes. Fires the analytics that
   * documentation/analytics.md has recorded as missing since the Apply button
   * was removed, and resets pagination so page 4 of one filter set never
   * becomes page 4 of another.
   */
  const setFilter = (patch: Partial<BillsFilterValues>, surface: FilterSurface) => {
    setCurrentPage(1);
    setFilters((previous) => {
      const next = { ...previous, ...patch };
      for (const [field, value] of Object.entries(patch)) {
        const definition = FILTER_BY_FIELD[field];
        if (!definition) continue;
        const count = activeFilterCount(next);
        if (isSet(value as string | string[])) {
          analytics.billsFilterApplied({
            filter_kind: definition.kind,
            // Free text and sponsor names are the reader's business; a length
            // and a count tell us what we need without keeping either.
            ...(definition.field === 'title'
              ? { query_length: String(value).length }
              : definition.field === 'sponsor'
                ? { sponsor_count: (value as string[]).length }
                : { filter_value: String(value) }),
            surface,
            active_filter_count: count,
          });
        } else if (isSet(previous[definition.field])) {
          analytics.billsFilterRemoved({
            filter_kind: definition.kind,
            surface,
            active_filter_count: count,
          });
        }
      }
      return next;
    });
  };

  const handleClearAllFilters = () => {
    setCurrentPage(1);
    setFilters(DEFAULT_FILTER_VALUES);
  };

  const handleSortChange = (value: string) => {
    if (!isBillsSort(value) || value === sort) return;
    analytics.billsSortChanged({
      from_sort: sort,
      to_sort: value,
      is_default: value === defaultSort(filters),
      active_filter_count: chips.length,
    });
    setCurrentPage(1);
    setFilters((previous) => ({ ...previous, sort: value }));
  };

  // Mirror filter state into the address bar. Uses the History API directly
  // rather than the Next router: the results are already fetched client-side, so
  // a router navigation would re-render the server component and fetch the same
  // page twice.
  const syncedSignature = useRef(serverFilterSignature);
  // NUL-joined so the pair round-trips unambiguously: a title may contain
  // spaces or any printable separator, but never a NUL.
  const syncedText = useRef(`${filters.title}\u0000${filters.billNumber}`);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (currentSignature === syncedSignature.current) return;

    const text = `${filters.title}\u0000${filters.billNumber}`;
    const textChanged = text !== syncedText.current;
    syncedSignature.current = currentSignature;
    syncedText.current = text;

    const url = `${window.location.pathname}${buildFilterQuery(filters)}`;
    // A search commit replaces the current entry, so Back doesn't have to walk
    // through every settled query. Choosing a value pushes a real entry, so
    // Back returns to the previous filter set.
    if (textChanged) window.history.replaceState({}, '', url);
    else window.history.pushState({}, '', url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSignature]);

  // Re-read the filters out of the URL. The signature refs are updated first
  // so the sync effect above treats this as already-current and doesn't push
  // the entry straight back on.
  const adoptUrlFilters = () => {
    const f = filtersFromQuery(window.location.search);
    syncedSignature.current = filterSignature(f);
    syncedText.current = `${f.title}\u0000${f.billNumber}`;
    setCurrentPage(1);
    setFilters(f);
  };

  // Back/forward.
  useEffect(() => {
    window.addEventListener('popstate', adoptUrlFilters);
    return () => window.removeEventListener('popstate', adoptUrlFilters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A URL change on /bills from outside this component: the header search
  // writes /bills?title=… with the History API (lib/header-search.ts), and any
  // router navigation to /bills while already here keeps this component
  // mounted with useState ignoring the new props. Either way the list adopts
  // the address bar here. Our own history writes leave the URL matching the
  // filters, so this only acts on a change from outside.
  const urlSearch = useSearchParams().toString();
  // `urlSearch` is only the trigger: it can lag our own history writes, so
  // the comparison reads the address bar itself.
  useEffect(() => {
    if (filterSignature(filtersFromQuery(window.location.search)) === currentSignature) return;
    adoptUrlFilters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSearch]);

  // After the two effects above have settled the address bar: a bill page's
  // "All bills" link returns here, filters and page included.
  useEffect(() => {
    rememberBillsList(window.location.search);
  }, [currentSignature, urlSearch]);

  const serviceArgs = (f: BillsFilterValues) => ({
    status: f.status,
    introducedDateFilter: f.introducedDate,
    lastActionDateFilter: f.lastActionDate,
    sponsorFilter: f.sponsor,
    titleFilter: f.title,
    stateFilter: f.state,
    policyArea: f.policyArea,
    billType: f.billType,
    billNumber: f.billNumber,
    congress: f.congress,
    chamber: f.chamber === 'all' ? null : (f.chamber as 'house' | 'senate'),
  });

  const handleLoadMore = async () => {
    setIsLoadingMore(true);
    setError(null);
    analytics.billsLoadMoreClicked(currentPage + 1, bills.length);
    try {
      const nextPage = currentPage + 1;
      const response = await billsService.fetchBills({
        page: nextPage,
        itemsPerPage: ITEMS_PER_PAGE,
        ...serviceArgs(filters),
        sort: listSortArg(sort),
      });
      const existing = new Set(bills.map((b) => b.id));
      const newBills = response.data.filter((b) => !existing.has(b.id));
      setBills((prev) => [...prev, ...newBills]);
      setHasMore(response.hasMore);
      setTruncated(response.truncated ?? false);
      setCurrentPage(nextPage);
    } catch {
      setError(LOAD_FAILED_MESSAGE);
    } finally {
      setIsLoadingMore(false);
    }
  };

  // Skip the initial fetch: filters now come only from the URL, so the
  // server-rendered results always match the first client render. The signature
  // check stays as a cheap guard in case a future prop path diverges.
  const isFirstFetchRun = useRef(true);

  useEffect(() => {
    if (isFirstFetchRun.current) {
      isFirstFetchRun.current = false;
      if (initialBills !== null && currentSignature === serverFilterSignature) {
        return;
      }
    }

    // Cancel flag so a slow stale fetch can't overwrite fresh state when
    // filters change rapidly.
    let cancelled = false;

    setIsLoading(true);
    setError(null);
    // Clear count while the new count query is in flight so the header
    // doesn't briefly show a stale "of X" against fresh bills. Counts now
    // render only when Convex can answer from precomputed data.
    setTotalBills(null);

    const filterArgs = serviceArgs(filters);

    // Fire page + count in parallel. We don't await both together; bills render
    // as soon as the page query resolves, and exact counts fill in when cheap.
    billsService
      .fetchBills({ page: 1, itemsPerPage: ITEMS_PER_PAGE, ...filterArgs, sort: listSortArg(sort) })
      .then((response) => {
        if (cancelled) return;
        setBills(response.data);
        setHasMore(response.hasMore);
        setTruncated(response.truncated ?? false);
        setCurrentPage(1);
        setConfirmedEmpty(response.data.length === 0 ? currentSignature : null);
        // UX friction signal: an active filter combination matched nothing.
        if (response.data.length === 0 && activeFilterCount(filters) > 0) {
          analytics.billsNoResults(activeFilterCount(filters), filters.title.length);
        }
      })
      .catch(() => {
        if (cancelled) return;
        // Clear the old rows: leaving them up would show the previous filter's
        // bills under the new filter's chips. The empty state stays hidden
        // while there is an error, so a failed request never reads as "no
        // bill matches".
        setBills([]);
        setHasMore(false);
        setTruncated(false);
        setConfirmedEmpty(null);
        setError(LOAD_FAILED_MESSAGE);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    billsService
      .fetchBillsCount(filterArgs)
      .then((result) => {
        if (cancelled) return;
        setTotalBills(result);
      })
      .catch((e) => {
        // Count failures are non-fatal — bills still render without a total.
        console.error('Error fetching bills count:', e);
      });

    return () => {
      cancelled = true;
    };
    // One dependency, not eleven. `sponsor` is an array, so a new-but-equal
    // identity used to trigger a full refetch on every unrelated render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSignature]);

  /*
   * Whether this list is a sample rather than the whole set.
   *
   * This used to be inferred here — active scan-limited filters, an exact
   * count, and no more pages — because the backend did not say. It does now:
   * `list` reports `truncated` when its scan gave up before filling the page,
   * so the inference is gone. A guess and an answer looked the same on screen
   * and only one of them was right.
   */
  const limitedKinds = scanLimitedActive(filters);
  const knownTotal = totalBills?.exact ? totalBills.count : null;

  const reportedTruncation = useRef<string>('');
  useEffect(() => {
    if (!truncated) return;
    if (reportedTruncation.current === currentSignature) return;
    reportedTruncation.current = currentSignature;
    analytics.billsResultsTruncated({
      filter_kinds: limitedKinds,
      shown: bills.length,
      known_total: knownTotal,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [truncated, currentSignature]);

  /*
   * A member's name typed into the title search. Titles never contain one, so
   * "jamie raskin" is always empty while his sponsor filter is not. When a
   * title search comes back empty, check the text against the sponsor list and
   * offer that filter instead. The list is only fetched here, on an empty
   * title search, and shared with the sponsor picker.
   */
  const [sponsorSuggestion, setSponsorSuggestion] = useState<{
    forSignature: string;
    name: string;
    kind: SponsorMatchKind;
  } | null>(null);
  const suggestionReported = useRef('');
  const emptyTitleSearch =
    confirmedEmpty === currentSignature && !error && filters.title !== '';

  useEffect(() => {
    if (!emptyTitleSearch) return;
    const signature = currentSignature;
    const title = filters.title;
    let cancelled = false;
    loadSponsors()
      .then((sponsors) => {
        if (cancelled) return;
        const match = matchSponsorName(title, sponsors);
        if (!match) return;
        setSponsorSuggestion({ forSignature: signature, name: match.sponsor.name, kind: match.kind });
        if (suggestionReported.current === signature) return;
        suggestionReported.current = signature;
        analytics.billsNoResultsSponsorSuggested(match.kind, title.length);
      })
      // Optional help on an empty page: without the list there is simply no
      // suggestion.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emptyTitleSearch, currentSignature]);

  const suggestedSponsor =
    sponsorSuggestion?.forSignature === currentSignature ? sponsorSuggestion : null;

  /*
   * A question typed into the title search ("how many bills about school
   * lunch…"). It matches no title, so the reader lands on "No bills found":
   * about half the /bills searches over 40 characters in Sep 2026 were
   * questions. Offer to ask it instead. A member's name wins over this; the two
   * rarely overlap.
   */
  const { ask, busy: askBusy } = useAnswers();
  const offerAsk =
    emptyTitleSearch && !suggestedSponsor && readsAsQuestion(filters.title);
  const askOfferReported = useRef('');
  useEffect(() => {
    if (!offerAsk || askOfferReported.current === currentSignature) return;
    askOfferReported.current = currentSignature;
    analytics.billsNoResultsAskOffered(filters.title.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerAsk, currentSignature]);

  // Re-keying the results list on the filter signature makes new rows
  // cross-fade/stagger in when filters change, while a "load more" (same
  // signature) leaves the existing rows untouched.
  const resultsKey = currentSignature;

  return (
    <div>
      {/* Page head: the title and where the data comes from. The Congress
          switcher in the filter band already says which years are covered. */}
      <header className="container-editorial pb-6 pt-10 sm:pb-8 sm:pt-14">
        <h1 className="text-display-md text-ink sm:text-display-xl">All bills</h1>
        {/* Most rows are not bills at all, and most of those can never become
            law: say so, with the two words a tap from their meaning. */}
        <p className="mt-3 max-w-measure text-[1.0625rem] leading-[1.6] text-ink-2">
          Every <Term id="bill">bill</Term> and <Term id="resolution">resolution</Term> on the record. Only bills
          and joint resolutions can become law.
        </p>
        <SourceLine className="mt-3">
          Source: Congress.gov
          <SyncStatus />
        </SourceLine>
      </header>

      <FilterBar
        values={filters}
        onChange={setFilter}
        onClearAll={handleClearAllFilters}
        congressNumbers={congressNumbers}
      />

      <div className="container-editorial pb-10 pt-8 lg:pt-10">
        <div className="flex flex-col gap-10 lg:gap-12">
          {/* Results column */}
          <div className="flex-1 min-w-0">
            {/* The results bar. The ink rule under it is where the register
                starts. */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-ink pb-3">
              {/* Every branch that can appear or disappear here is its own keyed
                  element, never a bare text node. Browser translation swaps
                  text nodes for its own wrappers, and React then crashes
                  ("removeChild … not a child of this node") when it removes or
                  inserts next to a node that is no longer there. */}
              <p className="text-sm text-ink-2">
                {/* Loading comes first, the same as the list below: during a
                    refetch `bills` still holds the previous result, and its
                    count over skeleton rows describes a list that is gone. */}
                {isLoading ? (
                  <span key="loading">Loading…</span>
                ) : bills.length > 0 ? (
                  <span key="results">
                    Showing{' '}
                    <span className="font-medium text-ink tabular">
                      {formatCount(bills.length)}
                    </span>
                    {/*
                      Three different states, and they must not be conflated:

                      - a known total → "of 2,121"
                      - a capped search, which knows only a floor → "of 1,024+",
                        never presented as the full total
                      - still in flight → "of …", holding the slot so the line
                        does not reflow when the count lands

                      When the count comes back genuinely unavailable — Convex
                      declines to count two or more non-Congress filters — the
                      phrase is dropped entirely. An ellipsis there would promise
                      a number that is never coming.
                    */}
                    {totalBills?.count != null ? (
                      <span key="total">
                        {' '}of{' '}
                        <span className="font-medium text-ink tabular">
                          {formatCount(totalBills.count)}
                          {totalBills.exact ? '' : '+'}
                        </span>
                      </span>
                    ) : totalBills === null ? (
                      <span key="pending">
                        {' '}of{' '}
                        <span className="font-medium text-ink-3 tabular">…</span>
                      </span>
                    ) : null}
                    {/* "Showing 1 bills" — the plural only ever showed up once
                        the "of N" phrase could be absent. */}
                    <span>
                      {totalBills?.count === 1 || (totalBills?.count == null && bills.length === 1)
                        ? ' bill'
                        : ' bills'}
                    </span>
                    {filtersActive && <span className="ml-1">· filtered</span>}
                    {/* The scan gave up before finding every match, so this list
                        is a sample of the count beside it, not the whole of it.
                        Saying so is the difference between an incomplete answer
                        and a wrong one. */}
                    {truncated && (
                      <span className="ml-1">
                        · partial list — narrow the filters or search by title to
                        reach the rest
                      </span>
                    )}
                  </span>
                ) : error ? (
                  <span key="error">Bills did not load</span>
                ) : (
                  <span key="empty">No matching bills</span>
                )}
              </p>
              {/*
                The highest-intent surface on the site (spec §6.3): the reader
                has already said exactly what they care about and is looking at
                more rows than they want to read. Renders nothing on an
                unfiltered list — "explain all 19,000 bills" is not a question.
              */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <ScopeAskBar
                  scope={scopeFromFilters(filters)}
                  count={totalBills?.count ?? bills.length}
                />
                <Select value={sort} onValueChange={handleSortChange}>
                  <SelectTrigger
                    aria-label="Sort bills"
                    className="h-9 w-auto gap-1.5 border-line-strong bg-transparent py-0 pl-3 pr-2.5 text-caption text-ink hover:border-ink data-[state=open]:border-ink touchable:h-11"
                  >
                    <span className="text-ink-3">Sort:</span>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {sortOptions(filters).map((option) => (
                      <SelectItem key={option.value} value={option.value} className="text-caption">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {/* The same scope, published for questions TYPED into the panel —
                  the reader is looking at these rows either way. */}
              <AskPageContext
                congress={validCongress(filters.congress)}
                scope={scopeFromFilters(filters)}
              />
            </div>

            {error && (
              <Alert
                variant="destructive"
                className="mt-6 rounded-md border-error/30 px-4 py-3 text-sm dark:border-error/30"
              >
                {error}
              </Alert>
            )}

            <div key={resultsKey}>
              {isLoading ? (
                Array.from({ length: 4 }).map((_, i) => <BillRowSkeleton key={i} />)
              ) : bills.length > 0 ? (
                bills.map((bill, i) => (
                  <div
                    key={bill.id}
                    className="animate-rise-in"
                    style={{ animationDelay: `${(i % ITEMS_PER_PAGE) * 35}ms` }}
                  >
                    <Suspense fallback={<BillRowSkeleton />}>
                      <BillCard bill={bill} date={rowDate(bill)} />
                    </Suspense>
                  </div>
                ))
              ) : error ? null : (
                <div className="border-b border-line px-4 py-14 text-center sm:py-20">
                  <p className="font-serif text-display-sm text-ink">No bills found</p>
                  {offerAsk && (
                    <div className="mx-auto mt-3 max-w-measure">
                      <p className="text-ui text-ink-2">
                        This search matches words in bill titles, so a question finds
                        nothing here. The assistant can answer it from the same data.
                      </p>
                      <Button
                        type="button"
                        disabled={askBusy}
                        onClick={() => {
                          analytics.billsNoResultsAskAccepted(filters.title.length);
                          // The list's other filters still apply; the question
                          // itself must not, or the answer is about the bills
                          // whose titles contain it, which is none.
                          void ask(filters.title, {
                            source: 'typed',
                            scope: scopeFromFilters({ ...filters, title: '' }),
                          });
                        }}
                        className="mt-5 h-auto min-h-10 max-w-full whitespace-normal"
                      >
                        Ask this question
                      </Button>
                    </div>
                  )}
                  {suggestedSponsor && (
                    <div className="mx-auto mt-3 max-w-measure">
                      <p className="text-ui text-ink-2">
                        Bill titles don&apos;t name their sponsors. To see what a member
                        introduced, filter by sponsor.
                      </p>
                      <Button
                        type="button"
                        onClick={() => {
                          analytics.billsNoResultsSponsorAccepted(
                            suggestedSponsor.kind,
                            filters.title.length,
                          );
                          // Already filtered by this sponsor (readers did both):
                          // the title text is all that stands in the way. One
                          // name reaches every stored spelling of the member;
                          // the server compares names without case or accents.
                          setFilter(
                            filters.sponsor.includes(suggestedSponsor.name)
                              ? { title: '' }
                              : {
                                  title: '',
                                  sponsor: [...filters.sponsor, suggestedSponsor.name],
                                },
                            'empty_state',
                          );
                        }}
                        className="mt-5 h-auto min-h-10 max-w-full whitespace-normal"
                      >
                        Show bills sponsored by {suggestedSponsor.name}
                      </Button>
                    </div>
                  )}
                  {filtersActive ? (
                    <>
                      <p className="mx-auto mt-3 max-w-measure text-ui text-ink-2">
                        No bill matches{' '}
                        {chips.length === 1
                          ? 'this filter'
                          : `all ${chips.length} of these filters`}
                        . Remove one to widen the search.
                      </p>
                      <div className="mt-6 flex flex-wrap justify-center gap-2">
                        {chips.map((chip) => (
                          <Button
                            key={chip.definition.field}
                            type="button"
                            variant="outline"
                            onClick={() => {
                              analytics.billsNoResultsFilterRemoved(
                                chip.definition.kind,
                                chips.length,
                              );
                              setFilter(
                                {
                                  [chip.definition.field]: chip.definition.multi
                                    ? []
                                    : chip.definition.field === 'title' ||
                                        chip.definition.field === 'billNumber'
                                      ? ''
                                      : 'all',
                                } as Partial<BillsFilterValues>,
                                'empty_state',
                              );
                            }}
                            className="group h-9 max-w-full gap-1.5 rounded-sm pl-3 pr-2 font-normal"
                          >
                            <span className="truncate">
                              <span className="text-ink-2">{chip.definition.label}:</span>{' '}
                              <span className="font-medium">{chip.label}</span>
                            </span>
                            <X
                              className="h-4 w-4 shrink-0 text-ink-3 group-hover:text-ink"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            <span className="sr-only">Remove this filter</span>
                          </Button>
                        ))}
                      </div>
                      <div className="mt-6">
                        <Button
                          onClick={() => {
                            analytics.billsFiltersCleared({
                              active_filter_count: chips.length,
                              surface: 'empty_state',
                            });
                            handleClearAllFilters();
                          }}
                          variant="outline"
                          size="sm"
                        >
                          Clear all filters
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="mt-3 text-ui text-ink-2">
                      No bills are available right now. Please try again shortly.
                    </p>
                  )}
                </div>
              )}
            </div>


            {hasMore && (
              <div className="mt-10 text-center">
                <Button onClick={handleLoadMore} disabled={isLoadingMore} size="lg">
                  {isLoadingMore ? 'Loading…' : 'Load more bills'}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="container-editorial">
        {/* The server's links fit only the list the server rendered: the same
            filters AND the same page. Coming back to the first-load filters
            refetches page 1, and "Load more" moves the page on. */}
        {currentSignature === serverFilterSignature && currentPage === initialPage
          ? serverPagination
          : !isLoading &&
            !error && (
              <CrawlablePagination
                page={currentPage}
                {...pagesForCount(totalBills, currentPage, hasMore, ITEMS_PER_PAGE, maxPage)}
                hrefForPage={(n) => billsPageHref(filters, n)}
                className="mb-12 justify-center"
              />
            )}
      </div>
    </div>
  );
}
