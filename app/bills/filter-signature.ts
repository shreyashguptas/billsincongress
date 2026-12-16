import { effectiveSort } from '@/lib/bills/sort';

/**
 * Canonical signature of a bills filter set. Shared by the server page (to
 * record which filters it applied) and the client component (to decide whether
 * the server-rendered results already match the hydrated filter state).
 */
export interface BillsFilterValues {
  status: string;
  introducedDate: string;
  lastActionDate: string;
  sponsor: string[];
  title: string;
  state: string;
  policyArea: string;
  billType: string;
  billNumber: string;
  congress: string;
  /** Originating chamber — 'house' | 'senate' | 'all'. Distinct from billType,
   *  which names one of four measure kinds within a chamber. */
  chamber: string;
  /**
   * The reader's pick from the Sort menu, '' for none (lib/bills/sort.ts). Not
   * a filter: it narrows nothing, so it has no registry entry, chip or count.
   */
  sort: string;
}

export const DEFAULT_FILTER_VALUES: BillsFilterValues = {
  status: 'all',
  introducedDate: 'all',
  lastActionDate: 'all',
  sponsor: [],
  title: '',
  state: 'all',
  policyArea: 'all',
  billType: 'all',
  billNumber: '',
  congress: 'all',
  chamber: 'all',
  sort: '',
};

export function filterSignature(f: BillsFilterValues): string {
  return [
    // NUL-joined rather than comma-joined: a sponsor's name may contain a
    // comma, and ['A,B'] must not produce the same signature as ['A','B'].
    f.status, f.introducedDate, f.lastActionDate, f.sponsor.join('\u0000'),
    f.title, f.state, f.policyArea, f.billType, f.billNumber, f.congress,
    f.chamber,
    // The order applied, not the raw pick: a pick the filters no longer offer
    // falls back to the default, and the server and client must agree on that.
    effectiveSort(f),
  ].join('|');
}

/**
 * React key for the list on /bills: the filters the server applied and the
 * page. A page link is a router navigation, which keeps `BillsClient` mounted
 * with `useState` ignoring the new `initialBills` and `initialPage`, so the URL
 * moved to page 2 while page 1 stayed on screen. The filter signature has no
 * page in it, so the list's own URL check saw no change either. A new key
 * mounts the list fresh from the page the server rendered.
 */
export function billsListKey(f: BillsFilterValues, page: number): string {
  return `${filterSignature(f)}|${page}`;
}
