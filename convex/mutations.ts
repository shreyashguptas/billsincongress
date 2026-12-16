import { internalMutation } from "./functions";
import {
  internalAction,
  internalQuery,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import {
  BILL_STAGES,
  DEFAULT_STAGE,
  HOUSE_BILL_TYPES,
  SENATE_BILL_TYPES,
} from "./aggregates";
import {
  calculateBillStage,
  leftCommittee,
  passedChamber,
  stageDateFor,
  BillStages,
} from "./billStage";
import { chamberOf } from "./chamber";
import { EXTRA_COSPONSORS, EXTRA_SPONSOR_IDENTITY } from "./syncStatus";
import { cosponsorSortKey, cosponsorsFingerprint } from "./cosponsors";
import { buildSponsorRows } from "./catalog/sponsorName";
import { sponsorNameRows } from "./sponsorLookup";
import type { SponsorBill } from "./catalog/sponsorName";
import { queueForIndexNow } from "./indexNow";
import { computeBaseRateBuckets, MS_PER_DAY } from "./baseRates";
import type { BaseRateSample, Chamber } from "./baseRates";

export const upsertBill = internalMutation({
  args: {
    billId: v.string(),
    congress: v.number(),
    billType: v.string(),
    billNumber: v.string(),
    billTypeLabel: v.string(),
    title: v.string(),
    titleWithoutNumber: v.optional(v.string()),
    introducedDate: v.string(),
    sponsorFirstName: v.optional(v.string()),
    sponsorLastName: v.optional(v.string()),
    sponsorParty: v.optional(v.string()),
    sponsorState: v.optional(v.string()),
    sponsorBioguideId: v.optional(v.string()),
    progressStage: v.optional(v.number()),
    progressDescription: v.optional(v.string()),
    // Written with progressStage, from the same `calculateBillStage` call.
    // `null` means "this stage has no date": it CLEARS a stored date, which an
    // absent argument cannot do (undefined is dropped on the way in). Leaving
    // the key out entirely — the repair path, which sends no stage fields —
    // leaves the stored date alone.
    stageDate: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();

    const { stageDate, ...rest } = args;
    const fields = {
      ...rest,
      // null → undefined: a patch removes the field, an insert omits it.
      ...("stageDate" in args ? { stageDate: stageDate ?? undefined } : {}),
    };
    const data = {
      ...fields,
      updatedAt: new Date().toISOString(),
    };

    if (existing) {
      // Skip no-op patches: any real write fires the aggregate triggers
      // (convex/functions.ts) and restamps `updatedAt`. That was the sitemap's
      // <lastmod> until Oct 2026 (it is now the latest action date,
      // lib/sitemap-ids.ts), and the monthly re-pull resends every bill
      // unchanged, so blind patching would fire ~18,000 needless writes.
      const changed = (Object.keys(fields) as Array<keyof typeof fields>).some(
        (key) => (existing as Record<string, unknown>)[key] !== fields[key],
      );
      if (!changed) return existing._id;

      // Only ping IndexNow for fields a reader actually sees; everything else
      // here is metadata the monthly re-pull rewrites unchanged.
      if (
        existing.progressStage !== args.progressStage ||
        existing.progressDescription !== args.progressDescription ||
        existing.title !== args.title
      ) {
        await queueForIndexNow(ctx, args.billId, "status");
      }
      await ctx.db.patch(existing._id, data);
      return existing._id;
    } else {
      const id = await ctx.db.insert("bills", data);
      await queueForIndexNow(ctx, args.billId, "new");
      return id;
    }
  },
});

/** Replaces (not merges) all stored actions for a bill. */
export const upsertBillActions = internalMutation({
  args: {
    billId: v.string(),
    actions: v.array(
      v.object({
        actionCode: v.optional(v.string()),
        actionDate: v.string(),
        sourceSystemCode: v.optional(v.number()),
        sourceSystemName: v.optional(v.string()),
        text: v.string(),
        type: v.optional(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const latestActionDate =
      args.actions.reduce<string | null>((latest, action) => {
        return latest === null || action.actionDate > latest
          ? action.actionDate
          : latest;
      }, null) ?? undefined;

    const existing = await ctx.db
      .query("billActions")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .collect();
    for (const doc of existing) {
      await ctx.db.delete(doc._id);
    }

    for (const action of args.actions) {
      await ctx.db.insert("billActions", {
        billId: args.billId,
        ...action,
      });
    }

    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    if (bill && latestActionDate) {
      if (bill.latestActionDate !== latestActionDate) {
        await queueForIndexNow(ctx, args.billId, "action");
      }
      await ctx.db.patch(bill._id, { latestActionDate });
    }
  },
});

/**
 * Mirrors the policy area onto the bill itself — that copy is what the topic
 * filter reads (see the `policyAreaName` note in schema.ts). Both must be
 * written here or they drift apart.
 */
export const upsertBillSubject = internalMutation({
  args: {
    billId: v.string(),
    policyAreaName: v.optional(v.string()),
    policyAreaUpdateDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("billSubjects")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        policyAreaName: args.policyAreaName,
        policyAreaUpdateDate: args.policyAreaUpdateDate,
      });
    } else {
      await ctx.db.insert("billSubjects", args);
    }

    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    if (bill && bill.policyAreaName !== args.policyAreaName) {
      await queueForIndexNow(ctx, args.billId, "topic");
      await ctx.db.patch(bill._id, { policyAreaName: args.policyAreaName });
    }
  },
});

export const upsertBillSummary = internalMutation({
  args: {
    billId: v.string(),
    actionDate: v.optional(v.string()),
    actionDesc: v.optional(v.string()),
    text: v.string(),
    updateDate: v.string(),
    versionCode: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("billSummaries")
      .withIndex("by_billId_and_date", (q) =>
        q.eq("billId", args.billId).eq("updateDate", args.updateDate)
      )
      .first();

    if (existing) {
      if (existing.text !== args.text) {
        await queueForIndexNow(ctx, args.billId, "summary");
      }
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert("billSummaries", args);
      await queueForIndexNow(ctx, args.billId, "summary");
    }
  },
});

export const upsertBillText = internalMutation({
  args: {
    billId: v.string(),
    date: v.optional(v.string()),
    formatsUrlTxt: v.optional(v.string()),
    formatsUrlPdf: v.optional(v.string()),
    type: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("billText")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert("billText", args);
    }
  },
});

export const replaceBillLegislativeSubjects = internalMutation({
  args: {
    billId: v.string(),
    subjects: v.array(
      v.object({
        name: v.string(),
        updateDate: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("billLegislativeSubjects")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .collect();
    for (const doc of existing) {
      await ctx.db.delete(doc._id);
    }
    for (const subject of args.subjects) {
      await ctx.db.insert("billLegislativeSubjects", {
        billId: args.billId,
        name: subject.name,
        updateDate: subject.updateDate,
      });
    }
  },
});

/**
 * Replaces ALL text versions for a bill; `getById` picks the current one by
 * finality/date, so every version must be stored, not just the last.
 */
export const replaceBillTextVersions = internalMutation({
  args: {
    billId: v.string(),
    versions: v.array(
      v.object({
        date: v.optional(v.string()),
        formatsUrlTxt: v.optional(v.string()),
        formatsUrlPdf: v.optional(v.string()),
        type: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("billText")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .collect();
    for (const doc of existing) {
      await ctx.db.delete(doc._id);
    }
    for (const version of args.versions) {
      await ctx.db.insert("billText", {
        billId: args.billId,
        ...version,
      });
    }
  },
});

/** Far above any bill's cosponsors (a whole House plus a Senate is 535). */
const MAX_COSPONSORS = 1000;

/**
 * Replace a bill's cosponsors with the set Congress.gov lists, and mark the
 * bill's cosponsors as fetched. Writes nothing but the bit when the set is
 * unchanged, so a routine re-sync does not churn hundreds of rows.
 */
export const replaceBillCosponsors = internalMutation({
  args: {
    billId: v.string(),
    cosponsors: v.array(
      v.object({
        bioguideId: v.string(),
        firstName: v.string(),
        lastName: v.string(),
        party: v.optional(v.string()),
        state: v.optional(v.string()),
        district: v.optional(v.number()),
        sponsorshipDate: v.string(),
        isOriginal: v.boolean(),
        withdrawnDate: v.optional(v.string()),
      }),
    ),
  },
  // The bill row written, so a caller can tell its own row got the bit; null when no bill.
  returns: v.union(v.id("bills"), v.null()),
  handler: async (ctx, args) => {
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    if (!bill) return null;
    const fingerprint = cosponsorsFingerprint(args.cosponsors);
    const cosponsorCount = args.cosponsors.filter((c) => !c.withdrawnDate).length;
    const bits = (bill.extraSyncedBits ?? 0) | EXTRA_COSPONSORS;
    if (bill.cosponsorsFingerprint === fingerprint) {
      if (bits !== bill.extraSyncedBits || bill.cosponsorCount !== cosponsorCount) {
        await ctx.db.patch(bill._id, { extraSyncedBits: bits, cosponsorCount });
      }
      return bill._id;
    }
    const existing = await ctx.db
      .query("billCosponsors")
      .withIndex("by_billId_and_sortKey", (q) => q.eq("billId", args.billId))
      .take(MAX_COSPONSORS);
    for (const row of existing) await ctx.db.delete(row._id);
    for (const row of args.cosponsors.slice(0, MAX_COSPONSORS)) {
      await ctx.db.insert("billCosponsors", {
        billId: args.billId,
        congress: bill.congress,
        ...row,
        sortKey: cosponsorSortKey(row),
      });
    }
    await ctx.db.patch(bill._id, { extraSyncedBits: bits, cosponsorCount, cosponsorsFingerprint: fingerprint });
    return bill._id;
  },
});

/**
 * OR-in enrichment bits (1 = legislativeSubjects, 2 = text versions), kept
 * separate from `syncedEndpoints` so repair / SYNC_COMPLETE logic is untouched.
 */
export const setBillExtraSyncedBits = internalMutation({
  args: {
    billId: v.string(),
    bits: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    if (!existing) return;
    const current = existing.extraSyncedBits || 0;
    await ctx.db.patch(existing._id, {
      extraSyncedBits: current | args.bits,
    });
  },
});

/** Sync-status bitmask: OR only, so bits are added and never removed. */
export const updateBillSyncStatus = internalMutation({
  args: {
    billId: v.string(),
    endpointBits: v.number(),
    lastSyncAttempt: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();

    if (!existing) return;

    const currentMask = existing.syncedEndpoints || 0;
    const newMask = currentMask | args.endpointBits;

    await ctx.db.patch(existing._id, {
      syncedEndpoints: newMask,
      lastSyncAttempt: args.lastSyncAttempt,
    });
  },
});

export const writeCongressStats = internalMutation({
  args: {
    congress: v.number(),
    totalCount: v.number(),
    houseCount: v.number(),
    senateCount: v.number(),
    stageCounts: v.array(
      v.object({
        stage: v.number(),
        description: v.string(),
        count: v.number(),
      }),
    ),
    typeCounts: v.optional(
      v.array(v.object({ billType: v.string(), count: v.number() })),
    ),
    resolutionStageCounts: v.optional(
      v.array(v.object({ stage: v.number(), simple: v.number(), concurrent: v.number() })),
    ),
  },
  handler: async (ctx, args) => {
    const stats = {
      congress: args.congress,
      totalCount: args.totalCount,
      houseCount: args.houseCount,
      senateCount: args.senateCount,
      stageCounts: args.stageCounts,
      typeCounts: args.typeCounts,
      resolutionStageCounts: args.resolutionStageCounts,
      updatedAt: new Date().toISOString(),
    };

    const existingStats = await ctx.db
      .query("congressStats")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .first();

    if (existingStats) {
      await ctx.db.patch(existingStats._id, stats);
    } else {
      await ctx.db.insert("congressStats", stats);
    }
  },
});

type StatsBillPageResult = {
  page: Array<{
    billType: string;
    progressStage?: number;
  }>;
  isDone: boolean;
  continueCursor: string;
};

/**
 * Recomputes congressStats for one congress by paginating every bill in an
 * action, so the counts are exact rather than aggregate-derived.
 */
export const recomputeCongressStats = internalAction({
  args: { congress: v.number() },
  handler: async (ctx, args) => {
    let cursor: string | null = null;
    let totalCount = 0;
    let houseCount = 0;
    let senateCount = 0;
    const stageCounts = new Map<number, number>();
    // Per measure type, from the loop that already reads billType. "How many
    // BILLS have been introduced" had no exact source: 18,476 measures is far
    // past any scan ceiling, so counting hr and s directly comes back
    // incomplete, and the only number on hand counted resolutions as bills.
    const typeCounts = new Map<string, number>();
    // Simple and concurrent resolutions per stage (see schema.ts).
    const resolutionStages = new Map<number, { simple: number; concurrent: number }>();

    for (;;) {
      const page: StatsBillPageResult = await ctx.runQuery(
        internal.mutations.getBillsPageByCongress,
        { congress: args.congress, cursor, numItems: 2000 },
      );

      for (const bill of page.page) {
        totalCount += 1;
        if (bill.billType.startsWith("h")) houseCount += 1;
        if (bill.billType.startsWith("s")) senateCount += 1;
        typeCounts.set(bill.billType, (typeCounts.get(bill.billType) ?? 0) + 1);
        const simple = bill.billType === "hres" || bill.billType === "sres";
        const concurrent = bill.billType === "hconres" || bill.billType === "sconres";
        if ((simple || concurrent) && bill.progressStage !== undefined) {
          const held = resolutionStages.get(bill.progressStage) ?? { simple: 0, concurrent: 0 };
          if (simple) held.simple += 1;
          else held.concurrent += 1;
          resolutionStages.set(bill.progressStage, held);
        }
        if (bill.progressStage !== undefined) {
          stageCounts.set(
            bill.progressStage,
            (stageCounts.get(bill.progressStage) ?? 0) + 1,
          );
        }
      }

      if (page.isDone) break;
      cursor = page.continueCursor;
    }

    await ctx.runMutation(internal.mutations.writeCongressStats, {
      congress: args.congress,
      totalCount,
      houseCount,
      senateCount,
      stageCounts: BILL_STAGES.map(({ stage, description }) => ({
        stage,
        description,
        count: stageCounts.get(stage) ?? 0,
      })).filter((s) => s.count > 0),
      typeCounts: [...typeCounts.entries()]
        .map(([billType, count]) => ({ billType, count }))
        .sort((a, b) => b.count - a.count),
      resolutionStageCounts: [...resolutionStages.entries()]
        .map(([stage, c]) => ({ stage, ...c }))
        .sort((a, b) => a.stage - b.stage),
    });
  },
});

/*
 * Paginated policy-area / sponsor recomputes.
 *
 * Per-transaction doc limits truncate these counts (an earlier `.take(10000)`
 * undercounted c119 by ~10x), so aggregation runs in an internal action
 * chaining paginated queries (actions have no doc limit) and one mutation
 * writes the result atomically.
 */

export const getBillsPageByCongress = internalQuery({
  args: {
    congress: v.number(),
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("bills")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .paginate({ cursor: args.cursor, numItems: args.numItems });
  },
});

/** Paginated fetch of the whole bills table, projected to the backfill fields. */
export const getBillBackfillPage = internalQuery({
  args: {
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("bills")
      .paginate({ cursor: args.cursor, numItems: args.numItems });
    return {
      bills: page.page.map((b) => ({
        _id: b._id,
        billId: b.billId,
        congress: b.congress,
        billType: b.billType,
        billNumber: b.billNumber,
        progressStage: b.progressStage,
        progressDescription: b.progressDescription,
        latestActionDate: b.latestActionDate,
        introducedDate: b.introducedDate,
        stageDate: b.stageDate,
        extraSyncedBits: b.extraSyncedBits ?? 0,
        sponsorBioguideId: b.sponsorBioguideId,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Store a bill's sponsor id and re-cased name from its Congress.gov detail
 * (backfillSponsorIdentity), and mark it done in `extraSyncedBits`.
 *
 * `updatedAt` is left alone: it is the sitemap's <lastmod>, and this changes
 * nothing about the bill a search engine should re-read. A field the detail
 * left empty is not cleared.
 */
export const setBillSponsorIdentity = internalMutation({
  args: {
    billId: v.string(),
    sponsorFirstName: v.optional(v.string()),
    sponsorLastName: v.optional(v.string()),
    sponsorParty: v.optional(v.string()),
    sponsorState: v.optional(v.string()),
    sponsorBioguideId: v.optional(v.string()),
  },
  handler: async (ctx, { billId, ...fields }) => {
    const existing = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", billId))
      .first();
    if (!existing) return;
    const patch: Record<string, unknown> = {
      extraSyncedBits: (existing.extraSyncedBits ?? 0) | EXTRA_SPONSOR_IDENTITY,
    };
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && (existing as Record<string, unknown>)[key] !== value) patch[key] = value;
    }
    // While here: a title stored with a line break inside it (two in the 119th)
    // is put on one line, as the sync now stores every title.
    const oneLine = existing.title.replace(/\s+/g, " ").trim();
    if (oneLine !== existing.title) patch.title = oneLine;
    await ctx.db.patch(existing._id, patch);
  },
});

/**
 * Same projection scoped to one congress via by_congress, so a per-congress
 * backfill does not paginate the whole table (the current congress sorts last,
 * behind ~37k older bills).
 */
export const getBillBackfillPageByCongress = internalQuery({
  args: {
    congress: v.number(),
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("bills")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .paginate({ cursor: args.cursor, numItems: args.numItems });
    return {
      bills: page.page.map((b) => ({
        _id: b._id,
        billId: b.billId,
        congress: b.congress,
        billType: b.billType,
        billNumber: b.billNumber,
        progressStage: b.progressStage,
        progressDescription: b.progressDescription,
        latestActionDate: b.latestActionDate,
        introducedDate: b.introducedDate,
        stageDate: b.stageDate,
        extraSyncedBits: b.extraSyncedBits ?? 0,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Re-derives progressStage / progressDescription / stageDate /
 * latestActionDate from the stored actions and patches only what changed.
 *
 * Uses the trigger-wrapped internalMutation so the billsByStage / billsByChamber
 * aggregates stay in sync. Bills with no stored actions are skipped, correctly
 * leaving latestActionDate unset ("excluded from recency filters").
 *
 * Call sites must keep numItems small (≤40): reading up to 250 actions per bill
 * must stay within Convex's per-transaction read limit.
 */
export const rederiveBillFieldsFromActions = internalMutation({
  args: {
    bills: v.array(
      v.object({
        _id: v.id("bills"),
        billId: v.string(),
        progressStage: v.optional(v.number()),
        progressDescription: v.optional(v.string()),
        latestActionDate: v.optional(v.string()),
        // Optional so a backfill run started before this field existed still
        // validates; an absent introducedDate just means no fallback date.
        introducedDate: v.optional(v.string()),
        stageDate: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    let changed = 0;
    let skippedNoActions = 0;
    for (const bill of args.bills) {
      const actions = await ctx.db
        .query("billActions")
        .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
        .take(250);
      if (actions.length === 0) {
        skippedNoActions++;
        // Nothing to re-derive the stage from, but a bill still at
        // "Introduced" is dated by its introduction, which it always has.
        const fallback = stageDateFor(
          { stage: BillStages.INTRODUCED, stageDate: null },
          bill.introducedDate,
        );
        if (
          (bill.progressStage === undefined ||
            bill.progressStage === BillStages.INTRODUCED) &&
          fallback !== undefined &&
          bill.stageDate !== fallback
        ) {
          await ctx.db.patch(bill._id, { stageDate: fallback });
          changed++;
        }
        continue;
      }
      const computed = calculateBillStage(
        actions.map((a) => ({
          text: a.text,
          type: a.type,
          actionCode: a.actionCode,
          actionDate: a.actionDate,
        })),
      );
      const { stage, description } = computed;
      const stageDate = stageDateFor(computed, bill.introducedDate);
      // Mirror upsertBillActions' max-actionDate reducer exactly.
      const latestActionDate =
        actions.reduce<string | null>(
          (latest, a) =>
            latest === null || a.actionDate > latest ? a.actionDate : latest,
          null,
        ) ?? undefined;

      const patch: {
        progressStage?: number;
        progressDescription?: string;
        latestActionDate?: string;
        stageDate?: string;
      } = {};
      if (
        bill.progressStage !== stage ||
        bill.progressDescription !== description
      ) {
        patch.progressStage = stage;
        patch.progressDescription = description;
      }
      // Also clears a date that is no longer true: an Introduced bill dated by
      // its introduction that then moves on through an undated action.
      if (bill.stageDate !== stageDate) {
        patch.stageDate = stageDate;
      }
      if (latestActionDate && bill.latestActionDate !== latestActionDate) {
        patch.latestActionDate = latestActionDate;
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(bill._id, patch);
        changed++;
      }
      // Into Out of committee (50) from below it — In committee (40), or
      // Introduced (20) for a Rule XIV bill — here is a re-label of the stored
      // record, not a move: the calendar action is already old, and the stage
      // existed only from 2026-10-06. Advance every follower's watermark with
      // it, or the next digest would report each such bill as news.
      const before = bill.progressStage ?? BillStages.INTRODUCED;
      if (before < BillStages.OUT_OF_COMMITTEE && stage === BillStages.OUT_OF_COMMITTEE) {
        const followers = await ctx.db
          .query("billAlerts")
          .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
          .take(1000);
        for (const alert of followers) {
          if (alert.lastSeenStage !== undefined && alert.lastSeenStage < BillStages.OUT_OF_COMMITTEE) {
            await ctx.db.patch(alert._id, { lastSeenStage: BillStages.OUT_OF_COMMITTEE });
          }
        }
      }
    }
    return { changed, skippedNoActions };
  },
});

/**
 * Paginated bill numbers for one (congress, billType); reconcileMissingBills
 * diffs them against the live API list. Lives here, in a permanent module, so
 * the recurring cron has no dependency on that module.
 */
export const getBillNumbersForCongressType = internalQuery({
  args: {
    congress: v.number(),
    billType: v.string(),
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("bills")
      .withIndex("by_congress_and_type", (q) =>
        q.eq("congress", args.congress).eq("billType", args.billType),
      )
      .paginate({ cursor: args.cursor, numItems: args.numItems });
    return {
      numbers: page.page.map((b) => b.billNumber),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** Replace the congressPolicyAreas rows for a congress in one transaction. */
export const writeCongressPolicyAreas = internalMutation({
  args: {
    congress: v.number(),
    areas: v.array(
      v.object({
        policyAreaName: v.string(),
        count: v.number(),
        stageCounts: v.optional(
          v.array(v.object({ stage: v.number(), count: v.number() })),
        ),
      }),
    ),
    countedAt: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("congressPolicyAreas")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .take(10000);
    for (const doc of existing) await ctx.db.delete(doc._id);
    for (const area of args.areas) {
      await ctx.db.insert("congressPolicyAreas", {
        congress: args.congress,
        policyAreaName: area.policyAreaName,
        count: area.count,
        stageCounts: area.stageCounts,
        countedAt: args.countedAt,
      });
    }
  },
});

/** Replace the congressSponsors rows for a congress in one transaction. */
export const writeCongressSponsors = internalMutation({
  args: {
    congress: v.number(),
    sponsors: v.array(
      v.object({
        sponsorName: v.string(),
        sponsorParty: v.optional(v.string()),
        sponsorState: v.optional(v.string()),
        billCount: v.number(),
        sponsorBioguideId: v.optional(v.string()),
        spellings: v.optional(v.array(v.string())),
        chamber: v.optional(v.union(v.literal("house"), v.literal("senate"))),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("congressSponsors")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .take(10000);
    for (const doc of existing) await ctx.db.delete(doc._id);
    for (const s of args.sponsors) {
      await ctx.db.insert("congressSponsors", {
        congress: args.congress,
        sponsorName: s.sponsorName,
        sponsorParty: s.sponsorParty,
        sponsorState: s.sponsorState,
        billCount: s.billCount,
        sponsorBioguideId: s.sponsorBioguideId,
        spellings: s.spellings,
        chamber: s.chamber,
      });
    }
    // The names a sponsor filter looks members up by (convex/sponsorLookup.ts),
    // replaced in the same transaction, so the lookup never points at a row
    // this mutation removed.
    const staleNames = await ctx.db
      .query("congressSponsorNames")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .take(50000);
    for (const doc of staleNames) await ctx.db.delete(doc._id);
    for (const row of sponsorNameRows(args.congress, args.sponsors)) {
      await ctx.db.insert("congressSponsorNames", row);
    }
  },
});

type BillPageResult = {
  page: Array<{
    billId: string;
    billType: string;
    introducedDate: string;
    policyAreaName?: string;
    progressStage?: number;
    sponsorFirstName?: string;
    sponsorLastName?: string;
    sponsorParty?: string;
    sponsorState?: string;
    sponsorBioguideId?: string;
  }>;
  isDone: boolean;
  continueCursor: string;
};

/**
 * Recomputes congressPolicyAreas for one congress by counting each bill's own
 * `policyAreaName` — the same field the topic list filters on, so a count can
 * never claim bills the list cannot render (incident: see the `policyAreaName`
 * note in schema.ts).
 */
export const recomputeCongressPolicyAreas = internalAction({
  args: { congress: v.number() },
  handler: async (ctx, args) => {
    // Taken BEFORE the scan: a bill written while it runs carries a later
    // updatedAt, so the bill page treats it as possibly miscounted rather than
    // ringing a dot that may not be it.
    const countedAt = new Date().toISOString();
    const counts = new Map<string, number>();
    // Per topic, per stage — from the same rows as `counts`, so they sum to it.
    const stages = new Map<string, Map<number, number>>();
    let cursor: string | null = null;
    for (;;) {
      const page: BillPageResult = await ctx.runQuery(
        internal.mutations.getBillsPageByCongress,
        { congress: args.congress, cursor, numItems: 2000 },
      );
      for (const b of page.page) {
        if (b.policyAreaName) {
          counts.set(
            b.policyAreaName,
            (counts.get(b.policyAreaName) ?? 0) + 1,
          );
          const stage = b.progressStage ?? DEFAULT_STAGE;
          const byStage = stages.get(b.policyAreaName) ?? new Map<number, number>();
          byStage.set(stage, (byStage.get(stage) ?? 0) + 1);
          stages.set(b.policyAreaName, byStage);
        }
      }
      if (page.isDone) break;
      cursor = page.continueCursor;
    }

    const areas = [...counts.entries()]
      .map(([policyAreaName, count]) => ({
        policyAreaName,
        count,
        stageCounts: [...(stages.get(policyAreaName) ?? new Map<number, number>())]
          .map(([stage, n]) => ({ stage, count: n }))
          .sort((a, b) => a.stage - b.stage),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 50);

    await ctx.runMutation(internal.mutations.writeCongressPolicyAreas, {
      congress: args.congress,
      areas,
      countedAt,
    });
  },
});

/**
 * Recomputes congressSponsors for one congress, paginating all bills so the
 * counts are never truncated.
 */
export const recomputeCongressSponsors = internalAction({
  args: { congress: v.number() },
  handler: async (ctx, args) => {
    const bills: SponsorBill[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page: BillPageResult = await ctx.runQuery(
        internal.mutations.getBillsPageByCongress,
        { congress: args.congress, cursor, numItems: 2000 },
      );
      for (const b of page.page) {
        bills.push({
          billType: b.billType,
          introducedDate: b.introducedDate,
          sponsorFirstName: b.sponsorFirstName,
          sponsorLastName: b.sponsorLastName,
          sponsorParty: b.sponsorParty,
          sponsorState: b.sponsorState,
          sponsorBioguideId: b.sponsorBioguideId,
        });
      }
      if (page.isDone) break;
      cursor = page.continueCursor;
    }

    // One row per MEMBER, by Congress.gov id (see buildSponsorRows). Store EVERY
    // member (~550): the homepage slices to top 10, but the /bills sponsor filter
    // needs the full list. Do not truncate here.
    const sponsors = buildSponsorRows(bills);

    await ctx.runMutation(internal.mutations.writeCongressSponsors, {
      congress: args.congress,
      sponsors,
    });
  },
});

/*
 * Chamber deep breakdown precompute. Paginates the bills table to dodge the
 * 16K-doc per-mutation read limit, aggregates in an action, then writes the row
 * atomically; `getChamberDeepBreakdown` reads it in O(1) instead of scanning
 * 6-7K docs.
 */

function normaliseParty(raw: string | undefined): "D" | "R" | "I" | "U" {
  if (!raw) return "U";
  const v = raw.trim().toUpperCase();
  if (v === "D") return "D";
  if (v === "R") return "R";
  if (v === "I" || v === "ID" || v === "IND") return "I";
  return "U";
}

export const getChamberBillsPage = internalQuery({
  args: {
    congress: v.number(),
    billType: v.string(),
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("bills")
      .withIndex("by_congress_and_type", (q) =>
        q.eq("congress", args.congress).eq("billType", args.billType),
      )
      .paginate({ cursor: args.cursor, numItems: args.numItems });
  },
});

/** Atomic write of a (congress, chamber) breakdown row. */
export const writeCongressChamberBreakdown = internalMutation({
  args: {
    congress: v.number(),
    chamber: v.union(v.literal("house"), v.literal("senate")),
    total: v.number(),
    partyCounts: v.object({
      D: v.number(),
      R: v.number(),
      I: v.number(),
      U: v.number(),
    }),
    partyLawCounts: v.object({
      D: v.number(),
      R: v.number(),
      I: v.number(),
      U: v.number(),
    }),
    stateCounts: v.array(
      v.object({ state: v.string(), count: v.number() }),
    ),
    stageCounts: v.optional(
      v.array(
        v.object({
          stage: v.number(),
          description: v.string(),
          count: v.number(),
        }),
      ),
    ),
    monthly: v.array(
      v.object({
        month: v.string(),
        count: v.number(),
        becameLaw: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("congressChamberBreakdowns")
      .withIndex("by_congress_and_chamber", (q) =>
        q.eq("congress", args.congress).eq("chamber", args.chamber),
      )
      .unique();

    const data = {
      congress: args.congress,
      chamber: args.chamber,
      total: args.total,
      partyCounts: args.partyCounts,
      partyLawCounts: args.partyLawCounts,
      stateCounts: args.stateCounts,
      monthly: args.monthly,
      stageCounts: args.stageCounts,
      updatedAt: new Date().toISOString(),
    };

    if (existing) {
      await ctx.db.patch(existing._id, data);
    } else {
      await ctx.db.insert("congressChamberBreakdowns", data);
    }
  },
});

type ChamberBillPageResult = {
  page: Array<{
    sponsorParty?: string;
    sponsorState?: string;
    progressStage?: number;
    introducedDate: string;
  }>;
  isDone: boolean;
  continueCursor: string;
};

/**
 * Recomputes one (congress, chamber) breakdown, paginating every bill type in
 * the chamber so the total is never silently truncated.
 */
export const recomputeCongressChamberBreakdown = internalAction({
  args: {
    congress: v.number(),
    chamber: v.union(v.literal("house"), v.literal("senate")),
  },
  handler: async (ctx, args) => {
    const billTypes =
      args.chamber === "house" ? HOUSE_BILL_TYPES : SENATE_BILL_TYPES;

    const partyCounts: Record<"D" | "R" | "I" | "U", number> = {
      D: 0,
      R: 0,
      I: 0,
      U: 0,
    };
    const partyLawCounts: Record<"D" | "R" | "I" | "U", number> = {
      D: 0,
      R: 0,
      I: 0,
      U: 0,
    };
    const stateCounts = new Map<string, number>();
    const monthCounts = new Map<string, { total: number; law: number }>();
    // Per-stage counts FOR THIS CHAMBER. Accumulated in the loop that was
    // already reading progressStage for partyLawCounts, so it costs nothing.
    // Without it, a chamber-filtered stats row had no chamber-scoped ladder and
    // the answer engine fell back to the whole-Congress one: "how many House
    // bills became law" was answered 104, which is both chambers, when the House
    // figure is 64.
    const stageCounts = new Map<number, number>();
    let total = 0;

    for (const billType of billTypes) {
      let cursor: string | null = null;
      for (;;) {
        const page: ChamberBillPageResult = await ctx.runQuery(
          internal.mutations.getChamberBillsPage,
          {
            congress: args.congress,
            billType,
            cursor,
            numItems: 2000,
          },
        );
        for (const bill of page.page) {
          total += 1;
          const party = normaliseParty(bill.sponsorParty);
          const isLaw = bill.progressStage === 100;
          partyCounts[party] += 1;
          if (isLaw) partyLawCounts[party] += 1;
          if (bill.progressStage !== undefined) {
            stageCounts.set(
              bill.progressStage,
              (stageCounts.get(bill.progressStage) ?? 0) + 1,
            );
          }

          // Only valid ASCII state codes, so the top-states list gets no
          // "Unknown" bucket.
          if (
            bill.sponsorState &&
            /^[A-Z]{2,3}$/.test(bill.sponsorState)
          ) {
            stateCounts.set(
              bill.sponsorState,
              (stateCounts.get(bill.sponsorState) || 0) + 1,
            );
          }

          // introducedDate is "YYYY-MM-DD"; bucket by month.
          const month = (bill.introducedDate || "").slice(0, 7);
          if (month) {
            const entry = monthCounts.get(month) || {
              total: 0,
              law: 0,
            };
            entry.total += 1;
            if (isLaw) entry.law += 1;
            monthCounts.set(month, entry);
          }
        }
        if (page.isDone) break;
        cursor = page.continueCursor;
      }
    }

    const stateCountsArr = [...stateCounts.entries()]
      .map(([state, count]) => ({ state, count }))
      .sort((a, b) => b.count - a.count);
    const monthly = [...monthCounts.entries()]
      .map(([month, v]) => ({
        month,
        count: v.total,
        becameLaw: v.law,
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    await ctx.runMutation(
      internal.mutations.writeCongressChamberBreakdown,
      {
        congress: args.congress,
        chamber: args.chamber,
        total,
        partyCounts,
        partyLawCounts,
        stateCounts: stateCountsArr,
        monthly,
        // Zero-count stages are dropped, matching recomputeCongressStats.
        stageCounts: BILL_STAGES.map(({ stage, description }) => ({
          stage,
          description,
          count: stageCounts.get(stage) ?? 0,
        })).filter((s) => s.count > 0),
      },
    );
  },
});

export const createSyncSnapshot = internalMutation({
  args: {
    syncType: v.string(),
    congress: v.number(),
    billType: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("syncSnapshots", {
      ...args,
      startedAt: new Date().toISOString(),
      status: "running",
    });
  },
});

/**
 * One sync batch's counts. Every batch of every bill type adds its own to the
 * snapshot's totals, inside a mutation, so the totals are the sum over all
 * eight types. Each batch used to overwrite them with its own type's figures,
 * so a row could read 14 processed while 169 bills had synced.
 */
const syncBatchCounts = {
  processed: v.number(),
  success: v.number(),
  failed: v.number(),
};

function addBatchCounts(
  snapshot: Doc<"syncSnapshots">,
  batch: { processed: number; success: number; failed: number },
) {
  return {
    totalProcessed: (snapshot.totalProcessed ?? 0) + batch.processed,
    totalSuccess: (snapshot.totalSuccess ?? 0) + batch.success,
    totalFailed: (snapshot.totalFailed ?? 0) + batch.failed,
  };
}

function appendDetail(snapshot: Doc<"syncSnapshots">, line: string): string {
  return snapshot.errorDetails ? `${snapshot.errorDetails}\n${line}` : line;
}

/**
 * Adds the counts of a batch that does NOT end its type's chain (the batch
 * that does reports them through finishSyncType). `note` records a pause, such
 * as a rate-limit backoff, without failing the run.
 */
export const recordSyncBatch = internalMutation({
  args: {
    snapshotId: v.id("syncSnapshots"),
    ...syncBatchCounts,
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot) return;
    await ctx.db.patch(args.snapshotId, {
      ...addBatchCounts(snapshot, args),
      ...(args.note ? { errorDetails: appendDetail(snapshot, args.note) } : {}),
    });
  },
});

/**
 * Records that one bill type's sync chain has ended, and says whether this was
 * the last of the snapshot's types to end. Exactly one caller gets
 * `last: true`: mutations are serialized, and a type that ends twice is only
 * counted the first time.
 *
 * The last type to end also closes the snapshot, since only this mutation
 * knows the run is over. It is "completed" when every type's chain reached the
 * end of its list, and "failed" when any chain ended on an `error`. The
 * site's "Updated X ago" (bills.getSyncStatus) reads only completed rows, so
 * it names the last time every bill type was actually checked. The snapshot
 * used to be closed per type, by whichever type first finished a batch that
 * had bills in it, so a night on which every list came back empty stayed
 * "running" for ever and readers were shown the day before.
 */
export const finishSyncType = internalMutation({
  args: {
    snapshotId: v.id("syncSnapshots"),
    billType: v.string(),
    billsSynced: v.number(),
    typeCount: v.number(),
    batch: v.optional(v.object(syncBatchCounts)),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot) return { last: false, billsSynced: 0 };
    const finished = snapshot.typesFinished ?? [];
    const total = snapshot.billsSynced ?? 0;
    if (finished.includes(args.billType)) {
      return { last: false, billsSynced: total };
    }
    const typesFinished = [...finished, args.billType];
    const typesFailed = [
      ...(snapshot.typesFailed ?? []),
      ...(args.error ? [args.billType] : []),
    ];
    const billsSynced = total + args.billsSynced;
    const last = typesFinished.length >= args.typeCount;
    await ctx.db.patch(args.snapshotId, {
      typesFinished,
      typesFailed,
      billsSynced,
      // Always written, so a closed row reads 0, not blank, on a quiet night.
      ...addBatchCounts(snapshot, args.batch ?? { processed: 0, success: 0, failed: 0 }),
      ...(args.error
        ? { errorDetails: appendDetail(snapshot, `${args.billType}: ${args.error}`) }
        : {}),
      ...(last
        ? {
            status: typesFailed.length > 0 ? "failed" : "completed",
            completedAt: new Date().toISOString(),
          }
        : {}),
    });
    return { last, billsSynced };
  },
});

const DELETE_CONGRESS_BATCH_SIZE = 50;

/**
 * Delete one bounded batch of bills for a specific congress, including related
 * child rows. Callers that need a full wipe must loop until `hasMore` is false.
 */
export const deleteCongressBills = internalMutation({
  args: { congress: v.number() },
  handler: async (ctx, args) => {
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .take(DELETE_CONGRESS_BATCH_SIZE);

    let deleted = 0;
    for (const bill of bills) {
      const actions = await ctx.db
        .query("billActions")
        .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
        .collect();
      for (const doc of actions) await ctx.db.delete(doc._id);

      const subjects = await ctx.db
        .query("billSubjects")
        .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
        .collect();
      for (const doc of subjects) await ctx.db.delete(doc._id);

      const summaries = await ctx.db
        .query("billSummaries")
        .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
        .collect();
      for (const doc of summaries) await ctx.db.delete(doc._id);

      const textVersions = await ctx.db
        .query("billText")
        .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
        .collect();
      for (const doc of textVersions) await ctx.db.delete(doc._id);

      const titles = await ctx.db
        .query("billTitles")
        .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
        .collect();
      for (const doc of titles) await ctx.db.delete(doc._id);

      await ctx.db.delete(bill._id);
      deleted++;
    }

    return {
      deleted,
      hasMore: bills.length === DELETE_CONGRESS_BATCH_SIZE,
    };
  },
});

/**
 * Deletes the precomputed stats rows for a congress. Does NOT touch the bills
 * table — run `deleteCongressBills` first if it still has bill rows.
 *
 *     pnpm exec convex run --prod mutations:deleteCongressStats '{"congress": 108}'
 */
export const deleteCongressStats = internalMutation({
  args: { congress: v.number() },
  handler: async (ctx, args) => {
    const stats = await ctx.db
      .query("congressStats")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .collect();
    for (const s of stats) await ctx.db.delete(s._id);

    const policyAreas = await ctx.db
      .query("congressPolicyAreas")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .take(10000);
    for (const p of policyAreas) await ctx.db.delete(p._id);

    const sponsors = await ctx.db
      .query("congressSponsors")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .take(10000);
    for (const s of sponsors) await ctx.db.delete(s._id);

    return {
      congressStats: stats.length,
      congressPolicyAreas: policyAreas.length,
      congressSponsors: sponsors.length,
    };
  },
});

/*
 * Committee base rates: from FINISHED congresses only, the share of bills that,
 * having sat in committee N days, ever advanced past committee. Paginate in an
 * action, aggregate via the pure helper, swap the table in one mutation.
 * Math + definitions live in `./baseRates` (unit-tested in baseRates.test.ts).
 */

type BaseRatePageResult = {
  page: Array<{
    billId: string;
    billType: string;
    introducedDate: string;
    progressStage?: number;
  }>;
  isDone: boolean;
  continueCursor: string;
};

export const getBillActionsForBaseRate = internalQuery({
  args: { billId: v.string() },
  handler: async (ctx, args) => {
    const actions = await ctx.db
      .query("billActions")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .collect();
    return actions.map((a) => ({
      text: a.text,
      type: a.type,
      actionCode: a.actionCode,
      actionDate: a.actionDate,
    }));
  },
});

/**
 * Recompute the committeeBaseRates table from every finished Congress's bills.
 * Run weekly by cron, and on demand for the initial backfill:
 *   pnpm exec convex run --prod mutations:recomputeCommitteeBaseRates
 */
export const recomputeCommitteeBaseRates = internalAction({
  args: {},
  handler: async (ctx): Promise<{ finishedCongresses: number[]; samples: number }> => {
    // Current congress by year (mirrors recomputeAllStats); only strictly
    // earlier congresses are "finished" and safe to learn base rates from.
    const currentCongress =
      Math.floor((new Date().getFullYear() - 1789) / 2) + 1;

    const finishedCongresses: number[] = [];
    for (let c = 93; c < currentCongress; c++) {
      const has = await ctx.runQuery(internal.bills.hasBillsForCongress, {
        congress: c,
      });
      if (has) finishedCongresses.push(c);
    }

    const samples: BaseRateSample[] = [];

    for (const congress of finishedCongresses) {
      let cursor: string | null = null;
      for (;;) {
        // Explicit type (like StatsBillPageResult) breaks the recursive-inference
        // cycle, but widened with the fields the base-rate timing needs.
        const page: BaseRatePageResult = await ctx.runQuery(
          internal.mutations.getBillsPageByCongress,
          { congress, cursor, numItems: 2000 },
        );

        for (const bill of page.page) {
          const stage = bill.progressStage ?? BillStages.INTRODUCED;
          // Reference group: bills that reached committee.
          if (stage < BillStages.IN_COMMITTEE) continue;

          const chamber: Chamber = chamberOf(bill.billType);
          // Advanced past committee = left it: out of committee (50) or any
          // stage beyond. Vetoed (85) passed both chambers first.
          const advanced = stage >= BillStages.OUT_OF_COMMITTEE;

          if (!advanced) {
            samples.push({ chamber, advanced: false, firstAdvanceDays: null });
            continue;
          }

          // Advanced: find the EARLIEST action that took it out of committee —
          // a floor calendar or a chamber passage — to time it.
          const actions = await ctx.runQuery(
            internal.mutations.getBillActionsForBaseRate,
            { billId: bill.billId },
          );
          const introMs = Date.parse(bill.introducedDate);
          let firstAdvanceMs: number | null = null;
          for (const a of actions) {
            if (passedChamber(a) === null && !leftCommittee(a)) continue;
            const ms = Date.parse(a.actionDate);
            if (Number.isNaN(ms)) continue;
            if (firstAdvanceMs === null || ms < firstAdvanceMs) firstAdvanceMs = ms;
          }

          const firstAdvanceDays =
            firstAdvanceMs !== null && !Number.isNaN(introMs)
              ? Math.max(0, Math.floor((firstAdvanceMs - introMs) / MS_PER_DAY))
              : null;

          samples.push({ chamber, advanced: true, firstAdvanceDays });
        }

        if (page.isDone) break;
        cursor = page.continueCursor;
      }
    }

    await ctx.runMutation(internal.mutations.writeCommitteeBaseRates, {
      buckets: computeBaseRateBuckets(samples),
    });

    console.log(
      `committee base rates: ${samples.length} bills across congresses ${finishedCongresses.join(", ")}`,
    );
    return { finishedCongresses, samples: samples.length };
  },
});

/** Atomically replace the committeeBaseRates table with a fresh set of rows. */
export const writeCommitteeBaseRates = internalMutation({
  args: {
    buckets: v.array(
      v.object({
        chamber: v.union(v.literal("house"), v.literal("senate")),
        bucketStart: v.number(),
        bucketEnd: v.number(),
        advancedCount: v.number(),
        totalCount: v.number(),
        ratePercent: v.number(),
        sampleSize: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("committeeBaseRates").collect();
    for (const row of existing) await ctx.db.delete(row._id);

    const updatedAt = new Date().toISOString();
    for (const b of args.buckets) {
      await ctx.db.insert("committeeBaseRates", { ...b, updatedAt });
    }
  },
});
