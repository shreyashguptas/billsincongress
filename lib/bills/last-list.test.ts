/**
 * The bill page's "All bills" link: it returns to the list the reader last
 * had in this tab.
 *
 * The request behind it: a reader set Topic and Outcome on /bills, opened a
 * bill, clicked "All bills", and had to set both filters again, four times in
 * one visit. The link went to plain /bills.
 */
import assert from 'node:assert/strict';
import { lastBillsListHref, rememberBillsList } from './last-list';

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

const items = new Map<string, string>();
const sessionStorage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};

it('links plain /bills on the server, where there is no storage', () => {
  assert.equal(lastBillsListHref(), '/bills');
});

(globalThis as { window?: unknown }).window = { sessionStorage };

it('links plain /bills before the reader has opened the list in this tab', () => {
  assert.equal(lastBillsListHref(), '/bills');
});

it('returns to the filters the reader set', () => {
  rememberBillsList('?policyArea=Health&status=100');
  assert.equal(lastBillsListHref(), '/bills?policyArea=Health&status=100');
});

it('returns to plain /bills after the reader cleared every filter', () => {
  rememberBillsList('?status=100');
  rememberBillsList('');
  assert.equal(lastBillsListHref(), '/bills');
});

it('ignores a stored value that is not a query string', () => {
  items.set('bic_bills_last_list', '//example.com');
  assert.equal(lastBillsListHref(), '/bills');
});

delete (globalThis as { window?: unknown }).window;

if (failures.length > 0) {
  console.error(`last-list: ${failures.length} failed, ${passed} passed\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`last-list: ${passed} passed`);
