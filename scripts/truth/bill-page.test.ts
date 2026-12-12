/**
 * The bill page reads slim copies (`billCards`, `memberShownAccounts`) in place
 * of whole rows. This proves it shows exactly what it did, on every bill in
 * the production copy, and says how much less it reads.
 *
 * WHY. `bills.getPage` was ~30% of all Convex database reads in Nov–Dec 2026:
 * ~32,000 renders a day, nearly all crawlers each on a different bill, so the
 * cost is bytes per call, and 73% of those bytes were ten whole bill rows for
 * the two short lists and the full account row of every member shown. A slim
 * copy is only worth having if it gives the SAME page, so this renders every
 * bill twice:
 *   - "before": no cards, no shown-accounts rows, the fill not done — the page
 *     reads `bills` and `memberAccounts`, the code it has always run;
 *   - "after": both copies built from the rows exactly as the triggers write
 *     them (`billCardOf`, `shownAccountsOf`), the fill done.
 * and requires the two outputs to be identical, byte for byte. The cards are
 * created in the REVERSE of the bills' order, so a list that leaned on a
 * card's own `_creationTime` for its tie-break, rather than the bill's, would
 * come back in a different order and fail here.
 *
 * The same for every member page and every bill's "Show all" cosponsors, which
 * read the members' accounts through the same helper.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CACHE_MISSING_MESSAGE,
  FakeDb,
  TRUTH_CACHE_SKIP_EXIT,
  cacheAvailable,
  parseSchema,
  truthCacheRequired,
  type Row,
} from "./fakedb";
import { billCardOf, BILL_CARDS_FILL } from "../../convex/billCards";
import { shownAccountsOf } from "../../convex/memberShownAccounts";

const TABLES = [
  "bills",
  "billActions",
  "billSummaries",
  "billSubjects",
  "billText",
  "billCosponsors",
  "committeeBaseRates",
  "memberAccounts",
  "congressPolicyAreas",
  "congressStats",
] as const;

if (!cacheAvailable()) {
  console.log(`bill-page.test.ts — ${CACHE_MISSING_MESSAGE}`);
  process.exit(truthCacheRequired() ? 1 : TRUTH_CACHE_SKIP_EXIT);
}

const path = (name: string) => join(".truth-cache", `${name}.jsonl`);
let raw: Record<string, Row[]>;
try {
  raw = Object.fromEntries(
    TABLES.map((t) => [
      t,
      readFileSync(path(t), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    ]),
  );
} catch (error) {
  // A copy taken before the bill page's tables were added to dump.ts.
  console.log(
    `bill-page.test.ts — the copy in .truth-cache/ lacks a table the bill page reads ` +
      `(${error instanceof Error ? error.message : String(error)}). Re-run scripts/truth/dump.ts.`,
  );
  process.exit(truthCacheRequired() ? 1 : TRUTH_CACHE_SKIP_EXIT);
}

const schema = parseSchema(readFileSync("convex/schema.ts", "utf8"));

// Built as the triggers write them. Reverse order: see the header.
const cards: Row[] = [...raw.bills].reverse().map((bill, i) => ({
  ...billCardOf(bill as never),
  _id: `card-${i}`,
  _creationTime: 1_000_000 + i,
}));
const shown: Row[] = raw.memberAccounts.map((row, i) => ({
  bioguideId: row.bioguideId,
  shown: shownAccountsOf(row as never),
  _id: `shown-${i}`,
  _creationTime: 1_000_000 + i,
}));
const doneJob: Row = {
  _id: "job-0",
  _creationTime: 1,
  name: BILL_CARDS_FILL,
  state: "done",
  startedAt: 1,
  heartbeatAt: 1,
  finishedAt: 1,
};

const before = new FakeDb({ ...raw, billCards: [], memberShownAccounts: [], backgroundJobs: [] }, schema);
const after = new FakeDb({ ...raw, billCards: cards, memberShownAccounts: shown, backgroundJobs: [doneJob] }, schema);

/** A ctx over `db` that adds up the rows and JSON bytes every read returns. */
function counting(db: FakeDb) {
  const total = { rows: 0, bytes: 0 };
  const add = (rows: Array<Row | null>) => {
    for (const r of rows) {
      if (!r) continue;
      total.rows++;
      total.bytes += Buffer.byteLength(JSON.stringify(r));
    }
  };
  const ctx = {
    db: {
      query(table: string) {
        const q = db.query(table);
        const wrapped: any = {
          withIndex(name: string, fn?: any) {
            q.withIndex(name, fn);
            return wrapped;
          },
          order(d: "asc" | "desc") {
            q.order(d);
            return wrapped;
          },
          take: async (n: number) => {
            const r = await q.take(n);
            add(r);
            return r;
          },
          first: async () => {
            const r = await q.first();
            add([r]);
            return r;
          },
          unique: async () => {
            const r = await q.unique();
            add([r]);
            return r;
          },
          collect: async () => {
            const r = await q.collect();
            add(r);
            return r;
          },
        };
        return wrapped;
      },
    },
  };
  return { ctx, total };
}

async function main() {
  const bills = await import("../../convex/bills");
  const members = await import("../../convex/members");
  const run = (fn: any, ctx: unknown, args: Record<string, unknown>) => fn._handler(ctx, args);

  const old = counting(before);
  const slim = counting(after);
  let checked = 0;
  for (const bill of raw.bills) {
    const a = JSON.stringify(await run(bills.getPage, old.ctx, { billId: bill.billId }));
    const b = JSON.stringify(await run(bills.getPage, slim.ctx, { billId: bill.billId }));
    if (a !== b) assert.deepStrictEqual(JSON.parse(b), JSON.parse(a), `bill page ${bill.billId} changed`);
    checked++;
  }
  console.log(`  ok - every bill page is identical (${checked} bills)`);

  const perCall = (t: { rows: number; bytes: number }) => ({
    rows: +(t.rows / checked).toFixed(1),
    kb: +(t.bytes / checked / 1000).toFixed(1),
  });
  const o = perCall(old.total);
  const n = perCall(slim.total);
  console.log(
    `  bills.getPage reads per call: ${o.kb} KB in ${o.rows} rows before, ${n.kb} KB in ${n.rows} rows after ` +
      `(${Math.round((1 - slim.total.bytes / old.total.bytes) * 100)}% less)`,
  );
  // A floor, so a change that quietly reads whole rows again shows up here.
  assert.ok(
    slim.total.bytes < 0.6 * old.total.bytes,
    `the slim page reads ${n.kb} KB per call, not under 60% of ${o.kb} KB`,
  );

  let memberPages = 0;
  for (const row of raw.memberAccounts) {
    const a = JSON.stringify(await run(members.getPage, { db: before }, { bioguideId: row.bioguideId }));
    const b = JSON.stringify(await run(members.getPage, { db: after }, { bioguideId: row.bioguideId }));
    if (a !== b) assert.deepStrictEqual(JSON.parse(b), JSON.parse(a), `member page ${row.bioguideId} changed`);
    memberPages++;
  }
  console.log(`  ok - every member page is identical (${memberPages} members)`);

  let lists = 0;
  for (const bill of raw.bills) {
    if (!bill.cosponsorCount || bill.cosponsorCount <= 10) continue;
    const a = JSON.stringify(await run(bills.getCosponsors, { db: before }, { billId: bill.billId }));
    const b = JSON.stringify(await run(bills.getCosponsors, { db: after }, { billId: bill.billId }));
    if (a !== b) assert.deepStrictEqual(JSON.parse(b), JSON.parse(a), `cosponsors of ${bill.billId} changed`);
    lists++;
  }
  console.log(`  ok - every "Show all" cosponsor list is identical (${lists} bills)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
