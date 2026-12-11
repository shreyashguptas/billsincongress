import { safeSessionStorage } from '@/lib/safe-storage';

// The /bills address the reader last had, so a bill page's "All bills" link
// returns to the same filters instead of the bare list. Session storage: one
// tab, until it closes. The list never reads this back on its own; a plain
// /bills still opens with no filters (see lib/bills/filter-url.ts).

const KEY = 'bic_bills_last_list';

/** Records the list's query string (`?status=…`, or '' for no filters). */
export function rememberBillsList(search: string): void {
  safeSessionStorage.setItem(KEY, search);
}

/** The last /bills address in this tab, or plain /bills. */
export function lastBillsListHref(): string {
  const search = safeSessionStorage.getItem(KEY);
  return search && search.startsWith('?') ? `/bills${search}` : '/bills';
}
