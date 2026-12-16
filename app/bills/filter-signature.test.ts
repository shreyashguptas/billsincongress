/**
 * The key that mounts the /bills list fresh on a page link (`billsListKey`).
 *
 * The case that matters is the first one: a reader on /bills clicked "2" and
 * then "Next". Each click moved the URL to `page=2`, but the list stayed on
 * page 1, because the key and the list's own URL check held only the filters
 * (PostHog Inbox report 01a2235f).
 *
 * Run with: `pnpm test`. Uses node:assert rather than a test framework.
 */
import assert from 'node:assert/strict';
import { billsPageHref, filtersFromQuery } from '@/lib/bills/filter-url';
import { DEFAULT_FILTER_VALUES, billsListKey } from './filter-signature';

let passed = 0;
const failures: string[] = [];

function it(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(`  ✗ ${name}\n    ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** The key the server gives the list for a URL, as `app/bills/page.tsx` reads it. */
function keyFor(href: string): string {
  const { search } = new URL(href, 'https://billsincongress.com');
  const page = Number.parseInt(new URLSearchParams(search).get('page') ?? '1', 10);
  return billsListKey(filtersFromQuery(search), page);
}

it('mounts a new list for each page link clicked on /bills', () => {
  const base = DEFAULT_FILTER_VALUES;
  const seen = [keyFor('/bills')];
  for (const page of [2, 3]) {
    const key = keyFor(billsPageHref(base, page));
    assert.ok(!seen.includes(key), `page ${page} reused the key of an earlier page`);
    seen.push(key);
  }
});

it('mounts a new list for a page link on a filtered view', () => {
  const laws = { ...DEFAULT_FILTER_VALUES, status: '100', title: 'veterans' };
  assert.notEqual(keyFor(billsPageHref(laws, 1)), keyFor(billsPageHref(laws, 2)));
});

it('mounts a new list when the filters change and the page does not', () => {
  const laws = { ...DEFAULT_FILTER_VALUES, status: '100' };
  assert.notEqual(
    keyFor(billsPageHref(DEFAULT_FILTER_VALUES, 2)),
    keyFor(billsPageHref(laws, 2)),
  );
});

it('keeps the list for the same filters and page', () => {
  assert.equal(keyFor('/bills?status=100&page=2'), keyFor('/bills?page=2&status=100'));
});

if (failures.length > 0) {
  console.error(`filter-signature: ${failures.length} failed, ${passed} passed\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`filter-signature: ${passed} passed`);
