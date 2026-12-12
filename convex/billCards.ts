/**
 * `billCards`: a slim copy of each bill for a bill page's two short lists,
 * "Keep reading" (same topic, latest action first) and "What next" (the
 * sponsor's newest other bills).
 *
 * WHY. Those lists read RELATED_BILLS + 1 and SPONSOR_BILLS + 1 whole bill
 * rows, ten of ~0.85 KB, to show seven fields of each: 8.4 KB of the ~22 KB a
 * bill page read (measured over every bill in the production copy, Dec 2026).
 * Nearly every bill-page render is a crawler on a bill Convex has not cached,
 * so bytes per read are the bill. A card is ~0.4 KB.
 *
 * KEPT IN STEP by a trigger on `bills` (convex/functions.ts): every bill
 * insert, change and delete through the wrapped mutations writes the card in
 * the same transaction, and only when a field the card holds changed. The
 * one-time fill (`fill`, started by `afterDeploy:run`) writes the cards of the
 * bills already stored; until it is done, `cardsReady` is false and the page
 * reads `bills` as it always did.
 *
 * Rows already written do not follow a later change to `billCardOf`: after
 * one, run the fill again by hand (it rewrites only the cards that differ):
 *   pnpm exec convex run --deployment industrious-llama-331 billCards:fill '{}'
 */
import { v } from "convex/values";
import type { GenericMutationCtx } from "convex/server";
import { internalMutation, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { DataModel, Doc } from "./_generated/dataModel";
import type { WithoutSystemFields } from "convex/server";

/** The `backgroundJobs` row of the one-time fill; `done` means every bill has a card. */
export const BILL_CARDS_FILL = "bill-cards-fill";

/** Bills per fill mutation: ~0.85 KB each read, plus the card. */
const FILL_PAGE = 400;

/** How often a running fill marks itself alive; `afterDeploy` takes two hours of silence for dead. */
const HEARTBEAT_MS = 10 * 60 * 1000;

export type BillCard = WithoutSystemFields<Doc<"billCards">>;

/** A bill's card. Optional fields are left out when the bill has none, as on the bill row. */
export function billCardOf(bill: Doc<"bills">): BillCard {
  return {
    billId: bill.billId,
    congress: bill.congress,
    billType: bill.billType,
    billTypeLabel: bill.billTypeLabel,
    billNumber: bill.billNumber,
    title: bill.title,
    introducedDate: bill.introducedDate,
    ...(bill.progressStage !== undefined ? { progressStage: bill.progressStage } : {}),
    ...(bill.latestActionDate !== undefined ? { latestActionDate: bill.latestActionDate } : {}),
    ...(bill.policyAreaName !== undefined ? { policyAreaName: bill.policyAreaName } : {}),
    ...(bill.sponsorBioguideId !== undefined ? { sponsorBioguideId: bill.sponsorBioguideId } : {}),
    billCreationTime: bill._creationTime,
  };
}

const KEYS: Array<keyof BillCard> = [
  "billId",
  "congress",
  "billType",
  "billTypeLabel",
  "billNumber",
  "title",
  "introducedDate",
  "progressStage",
  "latestActionDate",
  "policyAreaName",
  "sponsorBioguideId",
  "billCreationTime",
];

export function sameCard(a: BillCard, b: BillCard): boolean {
  return KEYS.every((k) => a[k] === b[k]);
}

type WriterCtx = Pick<GenericMutationCtx<DataModel>, "db">;

/** Make the stored card match `bill` (null: the bill was deleted). Writes only on a difference. */
export async function writeCard(ctx: WriterCtx, billId: string, bill: Doc<"bills"> | null) {
  const stored = await ctx.db
    .query("billCards")
    .withIndex("by_billId", (q) => q.eq("billId", billId))
    .unique();
  if (!bill) {
    if (stored) await ctx.db.delete("billCards", stored._id);
    return;
  }
  const card = billCardOf(bill);
  if (!stored) await ctx.db.insert("billCards", card);
  else if (!sameCard(stored, card)) await ctx.db.replace("billCards", stored._id, card);
}

/**
 * Whether every bill has a card, so a page can read the lists from them. One
 * indexed read of one small row.
 */
export async function cardsReady(ctx: QueryCtx): Promise<boolean> {
  const job = await ctx.db
    .query("backgroundJobs")
    .withIndex("by_name", (q) => q.eq("name", BILL_CARDS_FILL))
    .unique();
  return job?.state === "done";
}

/**
 * The one-time fill: every stored bill's card, FILL_PAGE bills a mutation,
 * each scheduling the next. Bills written meanwhile get their cards from the
 * trigger; this skips any card already right. Marks the job done in the same
 * transaction as the last page, so `cardsReady` turns true only once every
 * bill has a card. ~49 MB of bill rows read once.
 */
export const fill = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("bills")
      .paginate({ cursor: args.cursor ?? null, numItems: FILL_PAGE });
    for (const bill of page.page) await writeCard(ctx, bill.billId, bill);

    // Every bill page reads this row (`cardsReady`), and a write to it drops
    // them all from Convex's cache, so the chain writes it when it finishes
    // and as a heartbeat at most every HEARTBEAT_MS, not on every page.
    const now = Date.now();
    const job = await ctx.db
      .query("backgroundJobs")
      .withIndex("by_name", (q) => q.eq("name", BILL_CARDS_FILL))
      .unique();
    const state = page.isDone ? ("done" as const) : ("running" as const);
    const fields = { state, heartbeatAt: now, ...(page.isDone ? { finishedAt: now } : {}) };
    if (!job) await ctx.db.insert("backgroundJobs", { name: BILL_CARDS_FILL, startedAt: now, ...fields });
    else if (page.isDone || job.state !== state || now - job.heartbeatAt >= HEARTBEAT_MS) {
      await ctx.db.patch("backgroundJobs", job._id, fields);
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.billCards.fill, { cursor: page.continueCursor });
    } else {
      console.log("[bill cards] fill done");
    }
    return null;
  },
});
