/**
 * The URL is the single source of truth for /bills filters, so these two
 * functions have to be exact inverses of each other.
 *
 * They used to be two hand-maintained lists of ten fields living inside
 * `bills-client.tsx`, next to a third hand-maintained list in `page.tsx` that
 * parsed the same parameters server-side. Adding a filter meant editing all
 * three; `chamber` was added to the service and to Convex and to none of them,
 * so it silently did not exist.
 *
 * Both are now generated from `FILTERS`, which makes being inverses structural
 * rather than a matter of remembering. `lib/bills/filter-registry.test.ts`
 * asserts the round trip for every filter, including the awkward values —
 * sponsor names containing commas, titles containing `&` and `=`.
 *
 * Filters are deliberately NOT persisted to browser storage: silently
 * re-applying a previous visit's filters produced an unexplained "No bills
 * found" for 358 people a month. The one exception keeps that rule: a bill
 * page's "All bills" link goes to this tab's last list URL
 * (lib/bills/last-list.ts), so the filters arrive in the URL, as chips.
 */
import {
  DEFAULT_FILTER_VALUES,
  type BillsFilterValues,
} from '@/app/bills/filter-signature';
import { clampFilterList, clampFilterText } from '@/lib/bill-query';
import { FILTERS, type FilterDefinition } from './filter-registry';
import { SORT_PARAM, isBillsSort, sortParamValue } from './sort';

/**
 * Serialise a filter set into a query string, omitting anything still at its
 * default. `page` is never emitted — any filter change resets to page 1.
 */
export function buildFilterQuery(f: BillsFilterValues): string {
  const p = new URLSearchParams();
  for (const definition of FILTERS) {
    const value = f[definition.field];
    if (Array.isArray(value)) {
      for (const v of value) if (v !== '') p.append(definition.param, v);
    } else if (value !== '' && value !== 'all') {
      p.set(definition.param, value);
    }
  }
  const sort = sortParamValue(f);
  if (sort) p.set(SORT_PARAM, sort);
  const qs = p.toString();
  return qs ? `?${qs}` : '';
}

/**
 * `/bills` URL for one page of a filter set. Page 1 carries no page parameter,
 * matching the canonical URL. Used by the page links once the reader changes
 * filters in the browser: the server-rendered links describe the filters the
 * page loaded with, so they sent a reader who had searched "veterans" to page
 * 2 of every bill.
 */
export function billsPageHref(f: BillsFilterValues, page: number): string {
  const query = new URLSearchParams(buildFilterQuery(f));
  if (page > 1) query.set('page', String(page));
  const qs = query.toString();
  return qs ? `/bills?${qs}` : '/bills';
}

/**
 * One single-value filter as a URL carries it, or undefined when it should not
 * apply: empty, or outside the filter's vocabulary (`accepts` in the registry —
 * `?introducedDate=junk` is no filter, not a filter Convex silently ignores).
 * Shared by this parser and the server's in `app/bills/page.tsx`.
 */
export function acceptedFilterValue(
  definition: FilterDefinition,
  raw: string | null | undefined,
): string | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const value = clampFilterText(raw);
  return definition.accepts && !definition.accepts(value) ? undefined : value;
}

/**
 * Inverse of `buildFilterQuery` — used on back/forward navigation.
 *
 * Values are cut to what `bills.list` accepts (`clampFilterText`): a URL is not
 * typed, so nothing else bounds it.
 */
export function filtersFromQuery(search: string): BillsFilterValues {
  const p = new URLSearchParams(search);
  const out = { ...DEFAULT_FILTER_VALUES };
  for (const definition of FILTERS) {
    if (definition.multi) {
      // De-duplicated: ?sponsor=A&sponsor=A must not filter on A twice, which
      // would show as "2 sponsors" on the pill.
      const values = clampFilterList(
        Array.from(new Set(p.getAll(definition.param).filter((s) => s !== ''))),
      );
      (out[definition.field] as string[]) = values;
    } else {
      const value = acceptedFilterValue(definition, p.get(definition.param));
      if (value !== undefined) (out[definition.field] as string) = value;
    }
  }
  const sort = p.get(SORT_PARAM);
  if (isBillsSort(sort)) out.sort = sort;
  return out;
}
