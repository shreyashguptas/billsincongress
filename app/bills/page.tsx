import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { billsService, type BillsCountResult } from '@/lib/services/bills-service';
import type { Bill } from '@/lib/types/bill';
import BillsClient, { type UrlFilters } from './bills-client';
import { CrawlablePagination } from '@/components/bills/crawlable-pagination';
import { pagesForCount } from '@/lib/pagination';
import { clampFilterList, clampFilterText } from '@/lib/bill-query';
import { FILTER_BY_FIELD } from '@/lib/bills/filter-registry';
import { acceptedFilterValue } from '@/lib/bills/filter-url';
import { SORT_PARAM, effectiveSort, isBillsSort, listSortArg } from '@/lib/bills/sort';
import {
  DEFAULT_FILTER_VALUES,
  billsListKey,
  filterSignature,
  type BillsFilterValues,
} from './filter-signature';

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const params = await searchParams;
  const { page } = parseRequest(params);
  return {
    title: 'All bills',
    description:
      'Browse every bill introduced in the United States Congress — filter by status, chamber, sponsor, state, policy area, and more.',
    alternates: {
      // Deep pages self-canonicalize; page 1 and every filter permutation
      // consolidate on /bills (filters are one-shot drill-down seeds, not
      // stable documents).
      canonical: page > 1 ? `/bills?page=${page}` : '/bills',
    },
  };
}

const ITEMS_PER_PAGE = 10;
// The Convex list query caps offset at 500, so (page - 1) * 10 must stay ≤ 500.
const MAX_PAGE = 51;

type SearchParams = Record<string, string | string[] | undefined>;

interface PageProps {
  searchParams: Promise<SearchParams>;
}

/**
 * One URL value, cut to what `bills.list` accepts. A pasted `?title=` past 120
 * characters otherwise reached Convex, which throws on it.
 */
function firstValue(v: string | string[] | undefined): string | undefined {
  const value = Array.isArray(v) ? v[0] : v;
  return value === undefined || value === '' ? undefined : clampFilterText(value);
}

/**
 * One filter's URL value, through the same check as the client's parser
 * (`acceptedFilterValue`): cut to the server's limits, and dropped when the
 * filter has a closed vocabulary that does not include it.
 */
function filterValue(
  params: SearchParams,
  field: Exclude<keyof UrlFilters, 'sponsor' | 'sort'>,
): string | undefined {
  const v = params[FILTER_BY_FIELD[field].param];
  return acceptedFilterValue(FILTER_BY_FIELD[field], Array.isArray(v) ? v[0] : v);
}

/**
 * URL for another page of the current view, keeping whatever filters are
 * already applied. Rebuilt from the incoming search params rather than from
 * the parsed filters, so a parameter this page does not model is carried
 * across rather than silently dropped when someone clicks page 2.
 */
function hrefForPage(params: SearchParams, page: number): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === 'page') continue;
    if (Array.isArray(value)) value.forEach((v) => v !== '' && query.append(key, v));
    else if (value !== undefined && value !== '') query.set(key, value);
  }
  // Page 1 is the canonical form and carries no page parameter, matching the
  // canonical URL generateMetadata emits.
  if (page > 1) query.set('page', String(page));
  const qs = query.toString();
  return qs ? `/bills?${qs}` : '/bills';
}

function allValues(v: string | string[] | undefined): string[] {
  if (v === undefined) return [];
  const values = Array.isArray(v) ? v : [v];
  return clampFilterList(Array.from(new Set(values.filter((s) => s !== ''))));
}

function parseRequest(params: SearchParams): {
  urlFilters: UrlFilters;
  applied: BillsFilterValues;
  page: number;
} {
  const urlFilters: UrlFilters = {
    status: filterValue(params, 'status'),
    introducedDate: filterValue(params, 'introducedDate'),
    lastActionDate: filterValue(params, 'lastActionDate'),
    title: filterValue(params, 'title'),
    state: filterValue(params, 'state'),
    policyArea: filterValue(params, 'policyArea'),
    billType: filterValue(params, 'billType'),
    billNumber: filterValue(params, 'billNumber'),
    congress: filterValue(params, 'congress'),
    chamber: filterValue(params, 'chamber'),
  };
  const sponsor = allValues(params.sponsor);
  if (sponsor.length > 0) urlFilters.sponsor = sponsor;
  const sort = firstValue(params[SORT_PARAM]);
  if (isBillsSort(sort)) urlFilters.sort = sort;

  const applied: BillsFilterValues = {
    status: urlFilters.status ?? DEFAULT_FILTER_VALUES.status,
    introducedDate: urlFilters.introducedDate ?? DEFAULT_FILTER_VALUES.introducedDate,
    lastActionDate: urlFilters.lastActionDate ?? DEFAULT_FILTER_VALUES.lastActionDate,
    sponsor: urlFilters.sponsor ?? DEFAULT_FILTER_VALUES.sponsor,
    title: urlFilters.title ?? DEFAULT_FILTER_VALUES.title,
    state: urlFilters.state ?? DEFAULT_FILTER_VALUES.state,
    policyArea: urlFilters.policyArea ?? DEFAULT_FILTER_VALUES.policyArea,
    billType: urlFilters.billType ?? DEFAULT_FILTER_VALUES.billType,
    billNumber: urlFilters.billNumber ?? DEFAULT_FILTER_VALUES.billNumber,
    congress: urlFilters.congress ?? DEFAULT_FILTER_VALUES.congress,
    chamber: urlFilters.chamber ?? DEFAULT_FILTER_VALUES.chamber,
    sort: urlFilters.sort ?? DEFAULT_FILTER_VALUES.sort,
  };

  const rawPage = Number.parseInt(firstValue(params.page) ?? '1', 10);
  const page = Math.min(Math.max(Number.isNaN(rawPage) ? 1 : rawPage, 1), MAX_PAGE);

  return { urlFilters, applied, page };
}

export default async function BillsPage({ searchParams }: PageProps): Promise<ReactElement> {
  const params = await searchParams;
  const { urlFilters, applied, page } = parseRequest(params);

  const serviceArgs = {
    status: applied.status,
    introducedDateFilter: applied.introducedDate,
    lastActionDateFilter: applied.lastActionDate,
    sponsorFilter: applied.sponsor,
    titleFilter: applied.title,
    stateFilter: applied.state,
    policyArea: applied.policyArea,
    billType: applied.billType,
    billNumber: applied.billNumber,
    congress: applied.congress,
    // Already plumbed through the service and Convex, and used by the hub
    // pages — it was only ever missing from the URL parsing here.
    chamber: applied.chamber === 'all' ? null : (applied.chamber as 'house' | 'senate'),
  };
  const sort = listSortArg(effectiveSort(applied));

  // Server-render the requested page of results so crawlers (and first paint)
  // get real bill links without JavaScript. A failed read is rethrown, so the
  // reader gets the error page and its "Try again" with a 500. It used to fall
  // back to an empty shell for the client to fill, but that shell showed
  // "Congress unavailable" with no page links and handed crawlers an empty list,
  // and signed-out pages are now cached at the edge (cloudflare-worker.ts), so it
  // would have been served to everyone at the data centre for five minutes.
  // Only the count may fail on its own: the page then states no total.
  let initialBills: Bill[] | null = null;
  let initialHasMore = false;
  let initialTruncated = false;
  let initialTotal: BillsCountResult | null = null;
  // Every Congress with data. Drives both the header's "(2021–2026 ·
  // 117th–119th)" span and the filter band's scope switcher, so the client no
  // longer fetches it a second time — which used to mean that on
  // /bills?congress=118 the switcher had no options until that fetch returned,
  // and opening it wiped the filter.
  let congressNumbers: number[] = [];
  try {
    const [billsResponse, countResult, availableCongresses] = await Promise.all([
      billsService.fetchBills({ page, itemsPerPage: ITEMS_PER_PAGE, ...serviceArgs, sort }),
      billsService
        .fetchBillsCount(serviceArgs)
        .catch(() => ({ count: null, exact: false })),
      billsService.getAvailableCongressNumbers(),
    ]);
    initialBills = billsResponse.data;
    initialHasMore = billsResponse.hasMore;
    initialTruncated = billsResponse.truncated ?? false;
    initialTotal = countResult;
    congressNumbers = availableCongresses;
  } catch (error) {
    console.error('Server-side bills fetch failed:', error);
    throw error;
  }

  return (
    <BillsClient
      key={billsListKey(applied, page)}
      initialBills={initialBills}
      initialHasMore={initialHasMore}
      initialTruncated={initialTruncated}
      initialTotal={initialTotal}
      initialPage={page}
      urlFilters={urlFilters}
      serverFilterSignature={filterSignature(applied)}
      congressNumbers={congressNumbers}
      maxPage={MAX_PAGE}
      serverPagination={
        /* Server-rendered page links. The list is a client component whose
           "Load more" button a crawler cannot press, which is why depth on
           this page was unreachable while the hub pages were not. Filters
           are carried through, so these work as controls and not only as
           crawl paths. BillsClient swaps them for links built from its own
           filters once the reader changes any. */
        <CrawlablePagination
          page={page}
          {...pagesForCount(initialTotal, page, initialHasMore, ITEMS_PER_PAGE, MAX_PAGE)}
          hrefForPage={(n) => hrefForPage(params, n)}
          className="mb-12 justify-center"
        />
      }
    />
  );
}
