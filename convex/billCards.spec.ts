/// <reference types="vite/client" />
/**
 * The slim copies a bill page reads (`billCards`, `memberShownAccounts`), run
 * as real Convex mutations against an in-memory database. Each case is a way a
 * reader could see something the full rows do not say: a card left behind by a
 * bill that changed, a list read from cards before every bill has one, an
 * account shown from a copy the member's row has moved past.
 *
 * That the page is the same, byte for byte, on every bill in production is
 * scripts/truth/bill-page.test.ts.
 */
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import aggregateTest from "@convex-dev/aggregate/test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { billCardOf, BILL_CARDS_FILL } from "./billCards";
import { sameShown, shownAccountsOf } from "./memberShownAccounts";
import type { MemberRecord } from "./memberAccountsParse";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  aggregateTest.register(t, "billsByChamber");
  aggregateTest.register(t, "billsByStage");
  return t;
}
type T = ReturnType<typeof setup>;

async function addBill(t: T, n: number, introducedDate: string) {
  await t.mutation(internal.mutations.upsertBill, {
    billId: `${n}hr119`,
    congress: 119,
    billType: "hr",
    billNumber: String(n),
    billTypeLabel: "H.R.",
    title: `Bill ${n}`,
    introducedDate,
    sponsorFirstName: "Ada",
    sponsorLastName: "Lovelace",
    sponsorBioguideId: "L000001",
    progressStage: 20,
  });
  await t.mutation(internal.mutations.upsertBillSubject, { billId: `${n}hr119`, policyAreaName: "Health" });
}

const cardOf = (t: T, billId: string) =>
  t.run((ctx) => ctx.db.query("billCards").withIndex("by_billId", (q) => q.eq("billId", billId)).unique());
const billOf = (t: T, billId: string) =>
  t.run((ctx) => ctx.db.query("bills").withIndex("by_billId", (q) => q.eq("billId", billId)).unique());

function stripSystem<R extends { _id: unknown; _creationTime: unknown }>(row: R) {
  const { _id, _creationTime, ...rest } = row;
  void _id;
  void _creationTime;
  return rest;
}

describe("billCards", () => {
  test("a bill's card is written with it and follows every change a card holds", async () => {
    const t = setup();
    await addBill(t, 1, "2025-01-03");
    expect(stripSystem((await cardOf(t, "1hr119"))!)).toEqual(billCardOf((await billOf(t, "1hr119"))!));
    expect((await cardOf(t, "1hr119"))!.policyAreaName).toBe("Health");

    // A new action dates the bill; a new title renames it.
    await t.mutation(internal.mutations.upsertBillActions, {
      billId: "1hr119",
      actions: [{ actionDate: "2025-02-01", text: "Referred to the Committee on Energy and Commerce." }],
    } as never);
    await t.mutation(internal.mutations.upsertBill, {
      billId: "1hr119",
      congress: 119,
      billType: "hr",
      billNumber: "1",
      billTypeLabel: "H.R.",
      title: "Renamed",
      introducedDate: "2025-01-03",
    });
    const bill = (await billOf(t, "1hr119"))!;
    expect(stripSystem((await cardOf(t, "1hr119"))!)).toEqual(billCardOf(bill));
    expect((await cardOf(t, "1hr119"))!.title).toBe("Renamed");
  });

  test("a deleted bill takes its card with it", async () => {
    const t = setup();
    await addBill(t, 1, "2025-01-03");
    await t.mutation(internal.mutations.deleteCongressBills, { congress: 119 });
    expect(await billOf(t, "1hr119")).toBeNull();
    expect(await cardOf(t, "1hr119")).toBeNull();
  });

  test("the page reads its lists from cards only once every bill has one, and they are the same", async () => {
    const t = setup();
    for (let n = 1; n <= 6; n++) await addBill(t, n, `2025-01-0${n}`);
    // Bills stored before cards existed: no card, as on the day this ships.
    await t.run(async (ctx) => {
      for (const card of await ctx.db.query("billCards").collect()) await ctx.db.delete(card._id);
    });
    const before = await t.query(api.bills.getPage, { billId: "1hr119" });
    expect(before!.extras.related.length).toBe(5);
    expect(before!.extras.sponsorBills.map((b) => b.billId)).toEqual(["6hr119", "5hr119", "4hr119"]);

    await t.mutation(internal.billCards.fill, { cursor: null });
    await t.finishAllScheduledFunctions(() => {});
    const job = await t.run((ctx) =>
      ctx.db.query("backgroundJobs").withIndex("by_name", (q) => q.eq("name", BILL_CARDS_FILL)).unique(),
    );
    expect(job!.state).toBe("done");
    const after = await t.query(api.bills.getPage, { billId: "1hr119" });
    expect(after).toEqual(before);

    // It is the cards being read now: a card that disagreed would show.
    await t.run(async (ctx) => {
      const card = (await ctx.db.query("billCards").withIndex("by_billId", (q) => q.eq("billId", "6hr119")).unique())!;
      await ctx.db.patch(card._id, { title: "From the card" });
    });
    const fromCards = await t.query(api.bills.getPage, { billId: "1hr119" });
    expect(fromCards!.extras.sponsorBills[0].title).toBe("From the card");
  });
});

function member(n: number): MemberRecord {
  const id = `M${String(n).padStart(6, "0")}`;
  return {
    bioguideId: id,
    name: `Member ${n}`,
    chamber: "house",
    state: "CA",
    officialWebsiteUrl: `https://m${n}.house.gov`,
    accounts: [
      { platform: "x" as const, label: `@m${n}`, url: `https://x.com/m${n}`, source: "congress-legislators" as const },
    ],
  };
}
const congress = (count: number) => Array.from({ length: count }, (_, i) => member(i));

describe("memberShownAccounts", () => {
  const shownRow = (t: T, id: string) =>
    t.run((ctx) => ctx.db.query("memberShownAccounts").withIndex("by_bioguideId", (q) => q.eq("bioguideId", id)).unique());
  const fullRow = (t: T, id: string) =>
    t.run((ctx) => ctx.db.query("memberAccounts").withIndex("by_bioguideId", (q) => q.eq("bioguideId", id)).unique());
  const accountsOf = (t: T, id: string) =>
    t.run(async (ctx) => {
      const { officialAccounts } = await import("./memberAccounts");
      return officialAccounts(ctx as never, id);
    });

  test("follows the sync, the site check and a member leaving office", async () => {
    const t = setup();
    await t.mutation(internal.memberAccounts.apply, { records: congress(539), force: false, now: "2026-11-01T00:00:00Z" });
    expect((await shownRow(t, "M000000"))!.shown).toEqual(shownAccountsOf((await fullRow(t, "M000000"))!));

    await t.mutation(internal.memberAccounts.recordSiteChecks, {
      results: [{ bioguideId: "M000000", status: "ok", links: ["x:m0"] }],
      now: "2026-11-01T08:10:00Z",
    });
    expect((await shownRow(t, "M000000"))!.shown!.accounts).toEqual([
      { platform: "x", label: "@m0", url: "https://x.com/m0", source: "congress-legislators" },
    ]);

    await t.mutation(internal.memberAccounts.apply, { records: congress(539).slice(1), force: false, now: "2026-11-02T00:00:00Z" });
    expect((await shownRow(t, "M000000"))!.shown).toBeNull();
    expect(await accountsOf(t, "M000000")).toBeNull();
  });

  test("a member with no shown row yet gets the same answer from the full row", async () => {
    const t = setup();
    await t.mutation(internal.memberAccounts.apply, { records: congress(539), force: false, now: "2026-11-01T00:00:00Z" });
    await t.mutation(internal.memberAccounts.recordSiteChecks, {
      results: [{ bioguideId: "M000001", status: "ok", links: ["x:m1"] }],
      now: "2026-11-01T08:10:00Z",
    });
    const slim = await accountsOf(t, "M000001");
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("memberShownAccounts").collect()) await ctx.db.delete(row._id);
    });
    expect(await accountsOf(t, "M000001")).toEqual(slim);
    expect(slim!.accounts).toHaveLength(1);

    await t.mutation(internal.memberShownAccounts.fill, {});
    expect(await t.run((ctx) => ctx.db.query("memberShownAccounts").collect())).toHaveLength(539);
    expect(await accountsOf(t, "M000001")).toEqual(slim);
  });

  test("a stored row with its fields in another order is not taken for changed", () => {
    // Convex returns a stored object's fields in its own order, so a row the
    // daily site check left as it was must not be rewritten (and every page
    // that read it dropped from the cache) for that alone.
    const written = {
      accounts: [{ platform: "x" as const, label: "@m0", url: "https://x.com/m0", source: "congress-legislators" as const }],
      officialWebsiteUrl: "https://m0.house.gov",
    };
    const stored = JSON.parse(
      '{"officialWebsiteUrl":"https://m0.house.gov","accounts":[{"label":"@m0","platform":"x","source":"congress-legislators","url":"https://x.com/m0"}]}',
    );
    expect(sameShown(stored, written)).toBe(true);
    expect(sameShown(stored, { ...written, officialWebsiteUrl: null })).toBe(false);
    expect(sameShown(null, null)).toBe(true);
    expect(sameShown(null, written)).toBe(false);
  });
});
