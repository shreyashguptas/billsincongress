import { query, internalQuery, QueryCtx } from "./_generated/server";
import { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { billsByChamber, billsByStage } from "./aggregates";
import { calculateBillStage, BillStages } from "./billStage";
import { buildJourney } from "./billJourney";
import { MIN_BASE_RATE_SAMPLE, MS_PER_DAY } from "./baseRates";
import { SEARCH_LIMIT, sanitizeSearchQuery } from "./searchQuery";
import {
  chamberBounds,
  chamberOf,
  HOUSE_BILL_TYPES,
  SENATE_BILL_TYPES,
} from "./chamber";
import {
  compareForOrder,
  concatStreams,
  mergeOrdered,
  takeFirst,
  type HubOrder,
} from "./hubOrder";
import {
  billMatchesRequest,
  candidateSurnames,
  mergeSponsorRows,
  nameKey,
} from "./catalog/sponsorName";
import type { SponsorRequest } from "./catalog/sponsorName";
import { officialAccounts, type OfficialAccounts } from "./memberAccounts";
import { cardsReady } from "./billCards";
import { EXTRA_COSPONSORS } from "./syncStatus";
// Who a sponsor filter means: every spelling and id of the members it names,
// read through an index (see that file for why).
import { sponsorRequestFor } from "./sponsorLookup";

// Generous safety caps; real bills have only a handful of each.
const MAX_SUMMARIES_PER_BILL = 50;
const MAX_TEXT_VERSIONS_PER_BILL = 50;

function summaryEffectiveDate(s: Doc<"billSummaries">): string {
  return s.actionDate || s.updateDate || "";
}

/**
 * The Library of Congress does NOT return summaries in chronological order, so
 * select by effective date, never by array position / `_creationTime`.
 */
function pickLatestSummary(
  summaries: Doc<"billSummaries">[],
): Doc<"billSummaries"> | null {
  if (summaries.length === 0) return null;
  return [...summaries].sort((a, b) => {
    const da = summaryEffectiveDate(a);
    const db = summaryEffectiveDate(b);
    return da < db ? 1 : da > db ? -1 : 0;
  })[0];
}

/** Rank a text version by finality: Public Law > Enrolled > Engrossed > ... */
function textVersionRank(type: string | undefined): number {
  const t = (type || "").toLowerCase();
  if (t.includes("public law") || t.includes("private law")) return 100;
  if (t.includes("enrolled")) return 90;
  if (t.includes("engrossed amendment")) return 80;
  if (t.includes("engrossed")) return 70;
  if (t.includes("reported")) return 60;
  if (t.includes("placed on calendar")) return 55;
  if (t.includes("referred")) return 50;
  if (t.includes("considered")) return 45;
  if (t.includes("introduced")) return 40;
  return 10;
}

/** Current text version: most final by rank, then most recent by date. */
function pickCurrentText(texts: Doc<"billText">[]): Doc<"billText"> | null {
  if (texts.length === 0) return null;
  return [...texts].sort((a, b) => {
    const ra = textVersionRank(a.type);
    const rb = textVersionRank(b.type);
    if (ra !== rb) return rb - ra;
    const da = a.date || "";
    const db = b.date || "";
    return da < db ? 1 : da > db ? -1 : 0;
  })[0];
}

/** Used by recomputeAllStats to discover which congresses to process. */
export const hasBillsForCongress = internalQuery({
  args: { congress: v.number() },
  handler: async (ctx, args) => {
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .first();
    return bill !== null;
  },
});

/**
 * The bill as the bill page and its share card draw it: the row plus its
 * policy area, latest summary, PDF link and committee base rate. Takes the
 * already-read row so `getPage` reads it once, not once per part.
 */
async function billWithDetails(ctx: QueryCtx, bill: Doc<"bills">) {
  const args = { billId: bill.billId };
  // Summaries / text versions are picked by date and finality, not array
  // position — the Library of Congress does not return them in order.
  const [subjects, summaries, texts] = await Promise.all([
    ctx.db
      .query("billSubjects")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first(),
    ctx.db
      .query("billSummaries")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .take(MAX_SUMMARIES_PER_BILL),
    ctx.db
      .query("billText")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .take(MAX_TEXT_VERSIONS_PER_BILL),
  ]);

  const summary = pickLatestSummary(summaries);
  const text = pickCurrentText(texts);

  // Committee base-rate context, only when the bucket has enough past bills.
  const stage = bill.progressStage ?? BillStages.INTRODUCED;
  let baseRate:
    | {
        base_rate_percent: number;
        base_rate_sample: number;
        days_in_committee: number;
      }
    | Record<string, never> = {};

  if (stage === BillStages.IN_COMMITTEE) {
    const chamber = chamberOf(bill.billType);
    // Counted from today's date in Washington, as the bill page dates its
    // journey ("days since it was introduced", app/bills/[id]/page.tsx). The
    // UTC count it used read 439 beside the journey's 438 on S. 2431 each
    // evening, and the number shown must be the one the bucket was chosen by.
    const introMs = Date.parse(bill.introducedDate);
    const todayMs = Date.parse(
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()),
    );
    const daysInCommittee = Number.isNaN(introMs)
      ? null
      : Math.max(0, Math.floor((todayMs - introMs) / MS_PER_DAY));

    if (daysInCommittee !== null) {
      const rows = await ctx.db
        .query("committeeBaseRates")
        .withIndex("by_chamber", (q) => q.eq("chamber", chamber))
        .collect();
      const row = rows.find(
        (r) =>
          daysInCommittee >= r.bucketStart && daysInCommittee < r.bucketEnd,
      );
      if (row && row.sampleSize >= MIN_BASE_RATE_SAMPLE) {
        baseRate = {
          base_rate_percent: row.ratePercent,
          base_rate_sample: row.sampleSize,
          days_in_committee: daysInCommittee,
        };
      }
    }
  }

  return {
    ...bill,
    bill_subjects: subjects
      ? { policy_area_name: subjects.policyAreaName || "" }
      : { policy_area_name: "" },
    latest_summary: summary?.text || "",
    pdf_url: text?.formatsUrlPdf || "",
    ...baseRate,
  };
}

export const getById = query({
  args: { billId: v.string() },
  handler: async (ctx, args) => {
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    if (!bill) return null;
    return await billWithDetails(ctx, bill);
  },
});

// Past this many stored actions the journey is not drawn, rather than drawn
// from part of the record. The longest bills of the 119th have ~115.
const MAX_JOURNEY_ACTIONS = 1000;

/**
 * What the bill page draws beyond the bill itself: its journey (the day it
 * reached each stage, and its votes) and the stage counts of every bill on its
 * topic in its Congress (the dot field).
 *
 * Each part is null when it cannot be drawn honestly: no topic, a topic row
 * counted before stage counts existed, parts that do not sum to the topic's
 * total, or more actions than the cap (a journey from part of the record would
 * misdate a stage).
 */
async function billJourneyAndPeers(ctx: QueryCtx, bill: Doc<"bills">) {
  const args = { billId: bill.billId };
  const [actions, useCards] = await Promise.all([
    ctx.db
      .query("billActions")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .take(MAX_JOURNEY_ACTIONS + 1),
    cardsReady(ctx),
  ]);
  const journey =
    actions.length > MAX_JOURNEY_ACTIONS
      ? null
      : buildJourney(actions, bill.introducedDate, bill.billType);

  let peers: {
    policyArea: string;
    total: number;
    stageCounts: Array<{ stage: number; count: number }>;
    countedAt: string;
  } | null = null;
  const policyAreaName = bill.policyAreaName;
  if (policyAreaName) {
    // The one row for this bill's topic, not every topic in the Congress: a
    // row carries its whole stage ladder, and reading all ~33 of them was
    // ~80% of what a bill page read from the database.
    const row = await ctx.db
      .query("congressPolicyAreas")
      .withIndex("by_congress_and_policy_area", (q) =>
        q.eq("congress", bill.congress).eq("policyAreaName", policyAreaName),
      )
      .first();
    const parts = row?.stageCounts;
    if (
      row &&
      parts &&
      row.countedAt &&
      parts.reduce((sum, p) => sum + p.count, 0) === row.count
    ) {
      peers = {
        policyArea: row.policyAreaName,
        total: row.count,
        stageCounts: parts,
        countedAt: row.countedAt,
      };
    }
  }

  // A few bills on the same topic, most recently acted on. Bill pages were
  // near-orphans: each linked only to the site's navigation, so ~56,800 of them
  // were reachable almost only through the sitemap, and Bing indexed 13.3K of
  // the 56.8K it knew (Oct 2026). Each page now links to its neighbours. One
  // indexed range read of RELATED_BILLS + 1 rows; the bill itself is skipped.
  // Read from the bills' slim cards once every bill has one (convex/billCards.ts):
  // the same rows in the same order, at half the bytes.
  const related = policyAreaName
    ? (
        useCards
          ? await ctx.db
              .query("billCards")
              .withIndex("by_congress_policy_area_and_latest_action", (q) =>
                q.eq("congress", bill.congress).eq("policyAreaName", policyAreaName),
              )
              .order("desc")
              .take(RELATED_BILLS + 1)
          : await ctx.db
              .query("bills")
              .withIndex("by_congress_policy_area_and_latest_action", (q) =>
                q.eq("congress", bill.congress).eq("policyAreaName", policyAreaName),
              )
              .order("desc")
              .take(RELATED_BILLS + 1)
      )
        .filter((b) => b.billId !== bill.billId)
        .slice(0, RELATED_BILLS)
        .map(relatedRow)
    : [];

  // The sponsor's newest other bills in the same Congress, for the bill page's
  // "What next" block (an A/B test, flag bill-page-what-next). Newest by
  // introduced date, which the index orders, so the order is real. Never a
  // count: one short range read of SPONSOR_BILLS + 1 rows.
  const sponsorId = bill.sponsorBioguideId;
  const sponsorBills = sponsorId
    ? (
        useCards
          ? await ctx.db
              .query("billCards")
              .withIndex("by_sponsor_congress_and_introduced", (q) =>
                q.eq("sponsorBioguideId", sponsorId).eq("congress", bill.congress),
              )
              .order("desc")
              .take(SPONSOR_BILLS + 1)
          : await ctx.db
              .query("bills")
              .withIndex("by_sponsorBioguideId_and_congress_and_introducedDate", (q) =>
                q.eq("sponsorBioguideId", sponsorId).eq("congress", bill.congress),
              )
              .order("desc")
              .take(SPONSOR_BILLS + 1)
      )
        .filter((b) => b.billId !== bill.billId)
        .slice(0, SPONSOR_BILLS)
        .map(relatedRow)
    : [];

  return { journey, peers, related, sponsorBills, billUpdatedAt: bill.updatedAt };
}

/** Cosponsors a bill page draws with the page; the rest load when a reader asks. */
const COSPONSORS_ON_PAGE = 10;

/** Far above any bill's cosponsors (a whole House plus a Senate is 535). */
const MAX_COSPONSORS = 1000;

export interface BillCosponsor {
  bioguideId: string;
  name: string;
  party: string | null;
  state: string | null;
  district: number | null;
  sponsorshipDate: string;
  isOriginal: boolean;
  /** The member's confirmed official accounts, or null for a former member. */
  accounts: OfficialAccounts | null;
}

/**
 * A bill's current cosponsors in page order (original first, then by the day
 * they joined), the first `limit` with their confirmed accounts, and how many
 * there are. Withdrawn cosponsors are not listed or counted, as on
 * Congress.gov. `fetched` is false until the bill's cosponsors have been read
 * from Congress.gov at all, so a page never says "no cosponsors" for a bill it
 * has simply not checked yet.
 */
async function billCosponsors(
  ctx: QueryCtx,
  bill: Doc<"bills">,
  limit: number,
): Promise<{ fetched: boolean; total: number; shown: BillCosponsor[] }> {
  const fetched = ((bill.extraSyncedBits ?? 0) & EXTRA_COSPONSORS) !== 0;
  if (!fetched || !bill.cosponsorCount) return { fetched, total: 0, shown: [] };
  // The index is in page order with withdrawn members last, so a bill page
  // reads exactly the rows it shows (crawlers read every bill page), and
  // "Show all" reads the whole set in the same order.
  const read = Math.min(limit, MAX_COSPONSORS);
  const rows = (
    await ctx.db
      .query("billCosponsors")
      .withIndex("by_billId_and_sortKey", (q) => q.eq("billId", bill.billId))
      .take(read)
  ).filter((r) => !r.withdrawnDate);
  const shown = await Promise.all(
    rows.slice(0, limit).map(async (r) => ({
      bioguideId: r.bioguideId,
      name: `${r.firstName} ${r.lastName}`.trim(),
      party: r.party ?? null,
      state: r.state ?? null,
      district: r.district ?? null,
      sponsorshipDate: r.sponsorshipDate,
      isOriginal: r.isOriginal,
      accounts: await officialAccounts(ctx, r.bioguideId),
    })),
  );
  // The total is the stored count of current cosponsors, written with the
  // rows in one mutation (replaceBillCosponsors), so it is the whole set even
  // when the page read only the first rows.
  return { fetched, total: bill.cosponsorCount, shown };
}

/**
 * Every current cosponsor of a bill, with their accounts: what "Show all"
 * loads on a bill page. Bounded by the size of Congress.
 */
export const getCosponsors = query({
  args: { billId: v.string() },
  handler: async (ctx, args) => {
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    if (!bill) return null;
    return await billCosponsors(ctx, bill, MAX_COSPONSORS);
  },
});

/** How many same-topic bills a bill page links to. */
const RELATED_BILLS = 5;

/** The sponsor's other bills shown in a bill page's "What next" block. */
const SPONSOR_BILLS = 3;

/** One row of a bill page's short bill lists ("Keep reading", "What next"), from a bill or its card. */
function relatedRow(b: Doc<"bills"> | Doc<"billCards">) {
  return {
    billId: b.billId,
    billType: b.billType,
    billTypeLabel: b.billTypeLabel,
    billNumber: b.billNumber,
    title: b.title,
    progressStage: b.progressStage ?? null,
    latestActionDate: b.latestActionDate ?? null,
  };
}

/**
 * Everything the bill page draws, in one call: the bill (as `getById` returns
 * it), its journey and peers, its two short bill lists (from `billCards`), the
 * sponsor's official accounts (one indexed read of `memberShownAccounts`), and
 * the first cosponsors with theirs (one read of the bill's cosponsors, and one
 * of `memberShownAccounts` for each shown). One call and one read of the bill
 * row, where the page used to make two calls that each read it. Nearly every
 * bill-page render is a crawler on a bill Convex has not cached, so bytes per
 * call are most of the site's database bill: ~22 KB before the slim copies,
 * ~12.9 KB with them (Dec 2026, every bill in the production copy).
 */
export const getPage = query({
  args: { billId: v.string() },
  handler: async (ctx, args) => {
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    if (!bill) return null;
    const [details, extras, sponsorAccounts, cosponsors] = await Promise.all([
      billWithDetails(ctx, bill),
      billJourneyAndPeers(ctx, bill),
      officialAccounts(ctx, bill.sponsorBioguideId),
      billCosponsors(ctx, bill, COSPONSORS_ON_PAGE),
    ]);
    return { bill: details, extras: { ...extras, sponsorAccounts, cosponsors } };
  },
});

/**
 * Read-only diagnostic: a bill's stored actions, plus stored vs freshly
 * computed stage.
 *   pnpm exec convex run bills:debugBillStage '{"billId":"4199s118"}'
 */
export const debugBillStage = internalQuery({
  args: { billId: v.string() },
  handler: async (ctx, args) => {
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    const actions = await ctx.db
      .query("billActions")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .take(250);
    const computed = calculateBillStage(
      actions.map((a) => ({
        text: a.text,
        type: a.type,
        actionCode: a.actionCode,
      })),
    );
    return {
      billId: args.billId,
      exists: bill !== null,
      storedStage: bill?.progressStage,
      storedDescription: bill?.progressDescription,
      computedStage: computed.stage,
      computedDescription: computed.description,
      actionCount: actions.length,
      actions: actions.map((a) => ({
        date: a.actionDate,
        code: a.actionCode,
        type: a.type,
        text: a.text,
      })),
    };
  },
});

/**
 * Read-only spot-check for the enrichment backfill. Compare the subject count
 * against the live `/subjects` `pagination.count` (1hr119 ≈ 239) to confirm
 * fidelity.
 *   pnpm exec convex run bills:debugBillEnrichment '{"billId":"1hr119"}'
 */
export const debugBillEnrichment = internalQuery({
  args: { billId: v.string() },
  handler: async (ctx, args) => {
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .first();
    const legislativeSubjects = await ctx.db
      .query("billLegislativeSubjects")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .take(500);
    const texts = await ctx.db
      .query("billText")
      .withIndex("by_billId", (q) => q.eq("billId", args.billId))
      .take(100);
    return {
      billId: args.billId,
      extraSyncedBits: bill?.extraSyncedBits ?? 0,
      legislativeSubjectCount: legislativeSubjects.length,
      sampleSubjects: legislativeSubjects.slice(0, 8).map((s) => s.name),
      textVersionCount: texts.length,
      textVersionTypes: texts.map((t) => t.type),
    };
  },
});

/** Shared filter args for the bills list + count queries. */
const BILLS_FILTER_ARGS = {
  congress: v.optional(v.number()),
  progressStage: v.optional(v.number()),
  sponsorState: v.optional(v.string()),
  billType: v.optional(v.string()),
  // Whole originating chamber (all four House or all four Senate types), as
  // opposed to `billType`, which is a single one of them.
  chamber: v.optional(v.union(v.literal("house"), v.literal("senate"))),
  titleFilter: v.optional(v.string()),
  // Exact full names ("First Last"). Empty or missing = no sponsor filter.
  // A bill matches if "sponsorFirstName sponsorLastName" is in the list.
  sponsorFilter: v.optional(v.array(v.string())),
  billNumber: v.optional(v.string()),
  policyArea: v.optional(v.string()),
  introducedDateFilter: v.optional(v.string()),
  lastActionDateFilter: v.optional(v.string()),
};

type BillsFilterArgs = {
  congress?: number;
  progressStage?: number;
  sponsorState?: string;
  billType?: string;
  chamber?: "house" | "senate";
  titleFilter?: string;
  sponsorFilter?: string[];
  billNumber?: string;
  policyArea?: string;
  introducedDateFilter?: string;
  lastActionDateFilter?: string;
};

type BillsCountResult = {
  count: number | null;
  exact: boolean;
};

const unknownCount = (): BillsCountResult => ({ count: null, exact: false });

/**
 * How a sponsor name is compared: case, spacing and accents ignored, the same
 * rule as the answer engine. Stored rows spell some members two ways ("ADAM
 * SCHIFF" / "Adam Schiff", "NYDIA VELAZQUEZ" / "Nydia Velázquez"), so a filter
 * for one spelling must reach both.
 */
const normaliseName = nameKey;

const MAX_LIST_LIMIT = 50;
const MAX_LIST_OFFSET = 500;
const MAX_LIST_SCAN = 1200;
// Congress defines 33 policy areas, so this only needs to be comfortably above
// that to read them all.
const MAX_POLICY_AREAS_PER_CONGRESS = 1000;
const MAX_SPONSOR_FILTERS = 10;
const MAX_TEXT_FILTER_LENGTH = 120;

function clampPageNumber(
  value: number | undefined,
  fallback: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(Math.floor(value), max));
}

function validatePublicFilters(args: BillsFilterArgs) {
  const boundedStrings: Array<[string, string | undefined]> = [
    ["titleFilter", args.titleFilter],
    ["billNumber", args.billNumber],
    ["policyArea", args.policyArea],
    ["sponsorState", args.sponsorState],
    ["billType", args.billType],
    ["introducedDateFilter", args.introducedDateFilter],
    ["lastActionDateFilter", args.lastActionDateFilter],
  ];
  for (const [name, value] of boundedStrings) {
    if (value !== undefined && value.length > MAX_TEXT_FILTER_LENGTH) {
      throw new Error(`${name} is too long.`);
    }
  }
  if (
    args.sponsorFilter &&
    (args.sponsorFilter.length > MAX_SPONSOR_FILTERS ||
      args.sponsorFilter.some((s) => s.length > MAX_TEXT_FILTER_LENGTH))
  ) {
    throw new Error("Too many sponsor filters.");
  }
}

function cutoffDateForFilter(filter: string | undefined): string | null {
  if (!filter || filter === "all") return null;
  const daysByFilter: Record<string, number> = {
    week: 7,
    month: 30,
    "3months": 90,
    "6months": 180,
    year: 365,
  };
  const days = daysByFilter[filter];
  if (!days) return null;
  const date = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

/** Congress to filter by, defaulting to the latest; `null` if no bills exist. */
async function resolveCongress(
  ctx: QueryCtx,
  requested: number | undefined,
): Promise<number | null> {
  if (requested !== undefined) return requested;
  const latestBill = await ctx.db
    .query("bills")
    .withIndex("by_congress")
    .order("desc")
    .first();
  return latestBill?.congress ?? null;
}

/**
 * In-memory predicate matching a bill against every filter arg; no DB reads.
 *
 * The policy-area check reads `bill.policyAreaName` directly — see the note on
 * that field in schema.ts for why the old cross-table intersection was broken.
 */
function buildBillPredicate(
  args: BillsFilterArgs,
  sponsors?: SponsorRequest | null,
): (bill: Doc<"bills">) => boolean {
  // Every word must appear in the title, narrowing the `search_title` index's
  // relevance-ranked OR into an AND: Convex text search matches *any* term, so
  // "sunshine protection act" would otherwise match all 1,024 bills containing
  // "act". Relevance ranking puts every-term matches at the top, so they survive
  // the 1,024-result ceiling; prefix typing still resolves.
  const titleWords = args.titleFilter
    ? args.titleFilter
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 0)
    : null;

  const wantedSponsors =
    args.sponsorFilter && args.sponsorFilter.length > 0
      ? new Set(args.sponsorFilter.map(normaliseName))
      : null;

  const match = (bill: Doc<"bills">): boolean => {
    if (args.progressStage !== undefined && bill.progressStage !== args.progressStage) return false;
    if (args.sponsorState && bill.sponsorState !== args.sponsorState) return false;
    if (args.billType && bill.billType !== args.billType) return false;
    if (args.chamber && chamberOf(bill.billType) !== args.chamber) return false;
    if (args.billNumber && bill.billNumber !== args.billNumber) return false;
    const introducedCutoff = cutoffDateForFilter(args.introducedDateFilter);
    if (introducedCutoff && bill.introducedDate < introducedCutoff) return false;
    const lastActionCutoff = cutoffDateForFilter(args.lastActionDateFilter);
    if (
      lastActionCutoff &&
      (bill.latestActionDate ?? "") < lastActionCutoff
    ) {
      return false;
    }
    if (titleWords) {
      const title = bill.title.toLowerCase();
      for (const w of titleWords) {
        if (!title.includes(w)) return false;
      }
    }
    if (sponsors) {
      // Resolved against the member rows: any spelling of the member, and their
      // id where the bill carries one (see resolveSponsorRequest).
      if (!billMatchesRequest(bill, sponsors)) return false;
    } else if (wantedSponsors) {
      const fullName = normaliseName(
        `${bill.sponsorFirstName ?? ""} ${bill.sponsorLastName ?? ""}`,
      );
      if (!wantedSponsors.has(fullName)) return false;
    }
    if (args.policyArea && bill.policyAreaName !== args.policyArea) return false;
    return true;
  };

  return match;
}

async function enrichWithSubjects(ctx: QueryCtx, page: Doc<"bills">[]) {
  return Promise.all(
    page.map(async (bill) => {
      const subject = await ctx.db
        .query("billSubjects")
        .withIndex("by_billId", (q) => q.eq("billId", bill.billId))
        .first();
      return {
        ...bill,
        bill_subjects: subject
          ? { policy_area_name: subject.policyAreaName || "" }
          : { policy_area_name: "" },
      };
    }),
  );
}

/**
 * Whole-corpus text search over bill titles via the `search_title` index. Unlike
 * the scan below it reaches the whole Congress (no MAX_LIST_SCAN cut-off) and
 * returns relevance order rather than newest-first.
 *
 * Convex text search is an OR across terms, so `match` (every word must appear)
 * narrows afterwards; without that, "sunshine protection act" reports the
 * 1,024-result ceiling because every bill with "act" in its title is a hit.
 *
 * `capped` therefore reports whether the *narrowed* set filled the ceiling.
 * Convex ranks documents matching more terms higher, so if fewer than
 * SEARCH_LIMIT survive the filter, the count is a real total, not a floor.
 */
async function searchBillsByTitle(
  ctx: QueryCtx,
  args: BillsFilterArgs,
  congressFilter: number,
  titleFilter: string,
  match: (bill: Doc<"bills">) => boolean,
): Promise<{ matches: Doc<"bills">[]; capped: boolean }> {
  const query = sanitizeSearchQuery(titleFilter);
  if (query === "") return { matches: [], capped: false };

  const hits = await ctx.db
    .query("bills")
    .withSearchIndex("search_title", (q) => {
      let search = q.search("title", query).eq("congress", congressFilter);
      // These three are filterFields on the index, so they narrow inside the
      // search rather than afterwards.
      if (args.billType !== undefined) {
        search = search.eq("billType", args.billType);
      }
      if (args.progressStage !== undefined) {
        search = search.eq("progressStage", args.progressStage);
      }
      if (args.sponsorState !== undefined) {
        search = search.eq("sponsorState", args.sponsorState);
      }
      return search;
    })
    .take(SEARCH_LIMIT);

  const matches = hits.filter(match);
  return { matches, capped: matches.length >= SEARCH_LIMIT };
}

/**
 * Exact number of bills in one policy area of one congress, from the precomputed
 * `congressPolicyAreas` table.
 *
 * Returns null ONLY when that congress has no rows at all, i.e. the table was
 * never built. A topic absent from a built table genuinely has zero bills and
 * returns 0 — callers must not conflate the two.
 *
 * This count comes from `congressPolicyAreas` while the list beside it filters
 * on `bills.policyAreaName`. They cannot drift because `upsertBillSubject`
 * writes both in one transaction, after the bill row exists, with a shallow
 * `patch` (not `replace`).
 */
async function policyAreaSize(
  ctx: QueryCtx,
  congress: number,
  policyArea: string,
): Promise<number | null> {
  const rows = await ctx.db
    .query("congressPolicyAreas")
    .withIndex("by_congress", (q) => q.eq("congress", congress))
    .take(MAX_POLICY_AREAS_PER_CONGRESS);
  if (rows.length === 0) return null;
  return rows.find((r) => r.policyAreaName === policyArea)?.count ?? 0;
}

/**
 * Bills sponsored from one state in one congress, from the precomputed
 * `congressChamberBreakdowns` rows. Null when neither chamber's row was built;
 * a state absent from built rows sponsored none.
 */
async function sponsorStateSize(
  ctx: QueryCtx,
  congress: number,
  state: string,
): Promise<number | null> {
  const [house, senate] = await Promise.all(
    (["house", "senate"] as const).map((chamber) =>
      ctx.db
        .query("congressChamberBreakdowns")
        .withIndex("by_congress_and_chamber", (q) =>
          q.eq("congress", congress).eq("chamber", chamber),
        )
        .first(),
    ),
  );
  if (!house && !senate) return null;
  const countForState = (rows: Array<{ state: string; count: number }>) =>
    rows.find((r) => r.state === state)?.count ?? 0;
  return countForState(house?.stateCounts ?? []) + countForState(senate?.stateCounts ?? []);
}

/**
 * Which index `list` should iterate for these filters.
 *
 * Only matters when both a policy area and a progress stage are filtered, since
 * each has its own index and either can be the smaller set. Both sizes are
 * already precomputed, so asking is two cheap reads and removes the guesswork —
 * see the comment at the call site for the case that made this necessary.
 */
async function narrowestIndexFor(
  ctx: QueryCtx,
  congress: number,
  args: BillsFilterArgs,
): Promise<"policyArea" | "progressStage" | "sponsorState" | "congress"> {
  const topic = args.policyArea;
  const stage = args.progressStage;

  // A state filter is dramatically more selective than a whole congress —
  // Wyoming sponsors 161 bills of the 119th's 18,472 — and `by_congress_and_
  // sponsor_state` already exists. Without this the loop iterated the whole
  // congress newest-first, hit MAX_LIST_SCAN 1,000+ bills before finding the
  // matches, and returned 2 rows for a filter the count query correctly
  // reported as 161. Only used when no topic/stage filter is present, because
  // those two can be sized against the aggregates below and this one cannot.
  if (topic === undefined && stage === undefined && args.sponsorState !== undefined) {
    return "sponsorState";
  }

  if (topic === undefined && stage === undefined) return "congress";
  if (stage === undefined) return "policyArea";
  if (topic === undefined) return "progressStage";

  const [stageSize, topicSize] = await Promise.all([
    billsByStage
      .countBatch(ctx, [{ namespace: congress, bounds: { eq: stage } }])
      .then(([n]) => n),
    policyAreaSize(ctx, congress, topic),
  ]);

  // A missing topic size means the precomputed table has no row for it. The
  // stage size is always available from the aggregate, so prefer that index
  // rather than iterate a set of unknown size.
  if (topicSize === null) return "progressStage";
  return stageSize <= topicSize ? "progressStage" : "policyArea";
}

/**
 * Spellings of a surname to try against the case-sensitive
 * `by_congress_and_sponsor_last` index. Stored surnames are not consistently
 * cased (the 118th holds both "Lee" and "LEE"). Same rule as the answer
 * engine's copy in catalog/fetch.ts; keep the two the same.
 */
function surnameSpellings(surname: string): string[] {
  const trimmed = surname.trim();
  if (trimmed === "") return [];
  const title = trimmed
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
  return [...new Set([trimmed, title, trimmed.toUpperCase()])];
}

/**
 * Every bill in one congress whose sponsor surname could belong to one of
 * `names`, newest first. The caller's predicate then keeps only exact
 * full-name matches.
 *
 * A sponsor filter has no index of its own, and a `by_congress` scan stops at
 * MAX_LIST_SCAN: a drilldown to Rick Scott showed 6 of his 185 bills, and
 * "Load more" repeated the same capped scan. The surname index reaches all of
 * them. A surname can start at any word of the name ("Monica De La Cruz"), so
 * every candidate split is read. All reads share one MAX_LIST_SCAN budget, and
 * `complete` is false when that budget ran out.
 */
async function billsBySponsorSurname(
  ctx: QueryCtx,
  congress: number,
  names: string[],
  request: SponsorRequest | null,
): Promise<{ bills: Doc<"bills">[]; complete: boolean }> {
  // The index is case-sensitive, so a hand-typed "michael mccaul" never reaches
  // the stored "McCaul" by guessing spellings. Read every stored spelling of the
  // members the filter names; the guesses stay as a fallback for when the
  // congressSponsors precompute has not run.
  const storedNames = request?.spellings ?? [];
  const spellings = new Set([
    ...storedNames.flatMap(candidateSurnames),
    ...names.flatMap((name) => candidateSurnames(name).flatMap(surnameSpellings)),
  ]);
  const bills: Doc<"bills">[] = [];
  let complete = true;
  for (const spelling of spellings) {
    const budget = MAX_LIST_SCAN - bills.length;
    // Newest first, so a budget that runs out keeps the newest matches.
    const rows = await ctx.db
      .query("bills")
      .withIndex("by_congress_and_sponsor_last", (q) =>
        q.eq("congress", congress).eq("sponsorLastName", spelling),
      )
      .order("desc")
      .take(budget);
    bills.push(...rows);
    if (rows.length === budget) {
      complete = false;
      break;
    }
  }
  // The same order a `by_congress` scan with `.order("desc")` gives.
  bills.sort((a, b) => b._creationTime - a._creationTime);
  return { bills, complete };
}

/**
 * The orders a reader can pick on /bills, each newest first:
 *
 *  - stage:        the day the bill reached the stage filtered on (`stageDate`) —
 *                  "when it became law" under Outcome: Became law.
 *  - latestAction: the bill's most recent action.
 *  - introduced:   the day it was introduced.
 */
const LIST_SORT = v.union(
  v.literal("stage"),
  v.literal("latestAction"),
  v.literal("introduced"),
);
type ListSort = "stage" | "latestAction" | "introduced";

function sortDateOf(sort: ListSort): (bill: Doc<"bills">) => string | undefined {
  if (sort === "stage") return (bill) => bill.stageDate;
  if (sort === "introduced") return (bill) => bill.introducedDate;
  return (bill) => bill.latestActionDate;
}

/**
 * Rows newest first by `sort`'s date, undated last, ties as an index breaks
 * them. Only for a set that was read whole: sorting part of a set would claim
 * an order the rest of it might break.
 */
function sortRows(rows: Doc<"bills">[], sort: ListSort): Doc<"bills">[] {
  return [...rows].sort(compareForOrder<Doc<"bills">>("newest", sortDateOf(sort)));
}

type NarrowIndex = Awaited<ReturnType<typeof narrowestIndexFor>>;

/** The bills of the set `narrowestIndexFor` chose, in stored (insertion) order, newest first. */
function narrowBills(
  ctx: QueryCtx,
  congress: number,
  args: BillsFilterArgs,
  iterateBy: NarrowIndex,
): AsyncIterable<Doc<"bills">> {
  if (iterateBy === "policyArea") {
    return ctx.db
      .query("bills")
      .withIndex("by_congress_and_policy_area", (q) =>
        q.eq("congress", congress).eq("policyAreaName", args.policyArea),
      )
      .order("desc");
  }
  if (iterateBy === "progressStage") {
    return ctx.db
      .query("bills")
      .withIndex("by_congress_and_progress_stage", (q) =>
        q.eq("congress", congress).eq("progressStage", args.progressStage),
      )
      .order("desc");
  }
  if (iterateBy === "sponsorState") {
    return ctx.db
      .query("bills")
      .withIndex("by_congress_and_sponsor_state", (q) =>
        q.eq("congress", congress).eq("sponsorState", args.sponsorState),
      )
      .order("desc");
  }
  return ctx.db
    .query("bills")
    .withIndex("by_congress", (q) => q.eq("congress", congress))
    .order("desc");
}

/**
 * A stream already in `sort` order, newest first, and which filter its index
 * enforces (null: only the Congress). The index is the order's guarantee:
 * filtering the stream afterwards drops rows but never reorders them, so the
 * first matches are the newest matches even when the scan stops early.
 *
 * A date window on the sorted date becomes the range's lower bound, so a
 * window that holds fewer bills than a page ends the read instead of scanning
 * older bills up to the cap.
 */
function orderedBills(
  ctx: QueryCtx,
  congress: number,
  args: BillsFilterArgs,
  sort: ListSort,
  prefer: NarrowIndex,
): { rows: AsyncIterable<Doc<"bills">>; enforces: NarrowIndex | null } {
  if (sort === "stage" && args.progressStage !== undefined) {
    const stage = args.progressStage;
    return {
      rows: ctx.db
        .query("bills")
        .withIndex("by_congress_stage_and_stage_date", (q) =>
          q.eq("congress", congress).eq("progressStage", stage),
        )
        .order("desc"),
      enforces: "progressStage",
    };
  }

  if (sort === "introduced") {
    const since = cutoffDateForFilter(args.introducedDateFilter);
    return {
      rows: ctx.db
        .query("bills")
        .withIndex("by_congress_and_introduced", (q) =>
          since === null
            ? q.eq("congress", congress)
            : q.eq("congress", congress).gte("introducedDate", since),
        )
        .order("desc"),
      enforces: null,
    };
  }

  // Latest action. Each index here ends in latestActionDate, after the filter
  // it enforces; take the one for the filter the caller found narrowest.
  const since = cutoffDateForFilter(args.lastActionDateFilter);
  const stage = args.progressStage;
  const area = args.policyArea;
  if (area !== undefined && (prefer === "policyArea" || stage === undefined)) {
    return {
      rows: ctx.db
        .query("bills")
        .withIndex("by_congress_policy_area_and_latest_action", (q) => {
          const range = q.eq("congress", congress).eq("policyAreaName", area);
          return since === null ? range : range.gte("latestActionDate", since);
        })
        .order("desc"),
      enforces: "policyArea",
    };
  }
  if (stage !== undefined) {
    return {
      rows: ctx.db
        .query("bills")
        .withIndex("by_congress_stage_and_action", (q) => {
          const range = q.eq("congress", congress).eq("progressStage", stage);
          return since === null ? range : range.gte("latestActionDate", since);
        })
        .order("desc"),
      enforces: "progressStage",
    };
  }
  const byType = (billType: string) =>
    ctx.db
      .query("bills")
      .withIndex("by_congress_type_and_latest_action", (q) => {
        const range = q.eq("congress", congress).eq("billType", billType);
        return since === null ? range : range.gte("latestActionDate", since);
      })
      .order("desc");
  if (args.billType !== undefined) return { rows: byType(args.billType), enforces: null };
  if (args.chamber !== undefined) {
    // A chamber is four bill types, each its own ordered range (as listSorted).
    const types = args.chamber === "house" ? HOUSE_BILL_TYPES : SENATE_BILL_TYPES;
    return {
      rows: mergeOrdered(
        types.map(byType),
        compareForOrder<Doc<"bills">>("newest", (bill) => bill.latestActionDate),
      ),
      enforces: null,
    };
  }
  return {
    rows: ctx.db
      .query("bills")
      .withIndex("by_congress_and_latest_action", (q) =>
        since === null
          ? q.eq("congress", congress)
          : q.eq("congress", congress).gte("latestActionDate", since),
      )
      .order("desc"),
    enforces: null,
  };
}

/**
 * The size of the set `narrowBills` would read, from the precomputed tables
 * (congressStats, congressPolicyAreas, congressChamberBreakdowns), or null when
 * none is built. Only a hint for skipping a read: these rows are rebuilt daily.
 */
async function precomputedSize(
  ctx: QueryCtx,
  congress: number,
  args: BillsFilterArgs,
  iterateBy: NarrowIndex,
): Promise<number | null> {
  if (iterateBy === "policyArea" && args.policyArea !== undefined) {
    return policyAreaSize(ctx, congress, args.policyArea);
  }
  if (iterateBy === "sponsorState" && args.sponsorState !== undefined) {
    return sponsorStateSize(ctx, congress, args.sponsorState);
  }
  if (iterateBy === "progressStage" && args.progressStage !== undefined) {
    const stats = await ctx.db
      .query("congressStats")
      .withIndex("by_congress", (q) => q.eq("congress", congress))
      .first();
    if (!stats) return null;
    return stats.stageCounts.find((s) => s.stage === args.progressStage)?.count ?? 0;
  }
  return null;
}

/** The first `needed` rows of `rows` that `match`, read at most MAX_LIST_SCAN deep. */
async function scanMatches(
  rows: AsyncIterable<Doc<"bills">>,
  match: (bill: Doc<"bills">) => boolean,
  needed: number,
): Promise<{ matches: Doc<"bills">[]; scanned: number }> {
  const matches: Doc<"bills">[] = [];
  let scanned = 0;
  for await (const bill of rows) {
    scanned++;
    if (match(bill)) {
      matches.push(bill);
      if (matches.length >= needed) break;
    }
    if (scanned >= MAX_LIST_SCAN) break;
  }
  return { matches, scanned };
}

/**
 * The first `needed` matches in `sort` order, and whether a scan cap stopped
 * the read (so a short page may not be the whole set).
 *
 * Two ways to an honest order, tried in turn:
 *
 *  1. The narrowest filtered set, read whole and sorted in memory. Taken when
 *     an ordered index does not enforce that filter itself (a sponsor's state,
 *     or "date introduced" under Outcome: Became law) and the set fits under
 *     the scan cap — Wyoming's 161 bills, a Congress's few hundred laws. A set
 *     the precomputed counts put over the cap (California, Health) skips
 *     straight to 2 instead of reading 1,201 rows to find that out.
 *  2. An index range already in that order, filtered as it streams. Its first
 *     matches are the newest matches; the cap can only shorten the list,
 *     never reorder it.
 */
async function sortedMatches(
  ctx: QueryCtx,
  congress: number,
  args: BillsFilterArgs,
  sort: ListSort,
  match: (bill: Doc<"bills">) => boolean,
  needed: number,
): Promise<{ matches: Doc<"bills">[]; capped: boolean }> {
  const iterateBy = await narrowestIndexFor(ctx, congress, args);
  const ordered = orderedBills(ctx, congress, args, sort, iterateBy);

  if (
    iterateBy !== "congress" &&
    ordered.enforces !== iterateBy &&
    // A set the precomputed counts already put over the cap is not read whole
    // only to be thrown away. Those counts are a day old at most, so this is a
    // hint, never the guarantee: `takeFirst` below still decides.
    ((await precomputedSize(ctx, congress, args, iterateBy)) ?? 0) <= MAX_LIST_SCAN
  ) {
    const set = await takeFirst(narrowBills(ctx, congress, args, iterateBy), MAX_LIST_SCAN + 1);
    if (set.length <= MAX_LIST_SCAN) {
      return { matches: sortRows(set.filter(match), sort), capped: false };
    }
  }

  const { matches, scanned } = await scanMatches(ordered.rows, match, needed);
  return { matches, capped: scanned >= MAX_LIST_SCAN };
}

/**
 * List bills with filtering and offset-based pagination.
 *
 * With `sort`, rows come in that date order, newest first (`sortedMatches`).
 * Without it, it streams an index newest-first and stops as soon as `offset + limit + 1` bills
 * match (the +1 is what `hasMore` reads). Do not `.collect()` a whole congress
 * here — that is ~19K docs.
 *
 * A total count is intentionally NOT returned: computing it needs a full filter
 * scan. Callers that need the total should call `listCount` in parallel.
 */
export const list = query({
  args: {
    ...BILLS_FILTER_ARGS,
    offset: v.optional(v.number()),
    limit: v.optional(v.number()),
    // Absent: the stored order (and, for a title search, relevance).
    sort: v.optional(LIST_SORT),
  },
  handler: async (ctx, args) => {
    validatePublicFilters(args);
    const limit = Math.max(
      1,
      clampPageNumber(args.limit, 9, MAX_LIST_LIMIT),
    );
    const offset = clampPageNumber(args.offset, 0, MAX_LIST_OFFSET);

    const congressFilter = await resolveCongress(ctx, args.congress);
    if (congressFilter === null) return { data: [], hasMore: false, truncated: false };

    const searchQuery = args.titleFilter?.trim() || null;
    const sponsors = await sponsorRequestFor(ctx, congressFilter, args.sponsorFilter);
    const match = buildBillPredicate(args, sponsors);
    // "When it reached this stage" needs a stage to be about.
    const sort: ListSort | undefined =
      args.sort === "stage" && args.progressStage === undefined ? "latestAction" : args.sort;

    // Fast path: a text query goes through the search index, which reaches the
    // whole Congress instead of stopping at the scan cap below.
    if (searchQuery !== null) {
      const found = await searchBillsByTitle(
        ctx,
        args,
        congressFilter,
        searchQuery,
        match,
      );
      const matches = sort === undefined ? found.matches : sortRows(found.matches, sort);
      return {
        data: await enrichWithSubjects(ctx, matches.slice(offset, offset + limit)),
        hasMore: matches.length > offset + limit,
        // Full-text search has its own ceiling, reported via listCount's
        // `exact` flag. In relevance order the first page is still the best
        // matches; sorted by date, a capped set may be missing newer ones.
        truncated: sort !== undefined && found.capped,
      };
    }

    // Fast path: bill number is an exact indexed lookup — skip the scan cap entirely.
    // A congress typically has at most ~8 bills with the same number (one per bill type),
    // so collect() is safe here.
    if (args.billNumber) {
      const hits = await ctx.db
        .query("bills")
        .withIndex("by_congress_and_bill_number", (q) =>
          q.eq("congress", congressFilter).eq("billNumber", args.billNumber!)
        )
        .collect();
      const filtered = sort === undefined ? hits.filter(match) : sortRows(hits.filter(match), sort);
      return {
        data: await enrichWithSubjects(ctx, filtered.slice(offset, offset + limit)),
        hasMore: filtered.length > offset + limit,
        truncated: false, // exact indexed lookup — nothing was skipped
      };
    }

    if (args.sponsorFilter && args.sponsorFilter.length > 0) {
      const { bills, complete } = await billsBySponsorSurname(
        ctx,
        congressFilter,
        args.sponsorFilter,
        sponsors,
      );
      const filtered = sort === undefined ? bills.filter(match) : sortRows(bills.filter(match), sort);
      if (!complete) {
        console.warn("bills.list hit scan cap reading sponsor surnames", {
          congress: congressFilter,
          sponsorFilterCount: args.sponsorFilter.length,
          scanned: bills.length,
          matches: filtered.length,
        });
      }
      return {
        data: await enrichWithSubjects(ctx, filtered.slice(offset, offset + limit)),
        hasMore: filtered.length > offset + limit,
        // An unread surname can hold newer matches than the ones on this page.
        truncated: !complete,
      };
    }

    const needed = offset + limit + 1;

    // A chosen order ("Sort" on /bills). Without one, the list keeps the order
    // the index happens to store — insertion order, which is not a date.
    if (sort !== undefined) {
      const sorted = await sortedMatches(ctx, congressFilter, args, sort, match, needed);
      // Same rule as the unsorted scan below: the cap only matters when it
      // stopped the page from filling.
      const truncated = sorted.capped && sorted.matches.length <= offset + limit;
      if (truncated) {
        console.warn("bills.list hit scan cap before filling a sorted page", {
          congress: congressFilter,
          sort,
          offset,
          limit,
          matches: sorted.matches.length,
        });
      }
      return {
        data: await enrichWithSubjects(ctx, sorted.matches.slice(offset, offset + limit)),
        hasMore: sorted.matches.length > offset + limit,
        truncated,
      };
    }

    // Iterate the narrowest index the filters allow. This is a correctness
    // matter, not an optimisation: the loop below stops at MAX_LIST_SCAN, so
    // matches sitting past the cap in whichever set is iterated are never seen.
    // Neither index is reliably smaller — "Health" holds 2,070 bills in the
    // 119th while only 104 became law, and iterating Health newest-first hit the
    // cap 870 bills short and reported *no* enacted health bills. So size both
    // and take the smaller; `match` still applies every other filter.
    const iterateBy = await narrowestIndexFor(ctx, congressFilter, args);
    const { matches, scanned } = await scanMatches(
      narrowBills(ctx, congressFilter, args, iterateBy),
      match,
      needed,
    );

    // The scan gave up before filling the page: there may well be more matches
    // past the cap that we never looked at. Returning only `hasMore: false` here
    // let the UI present a truncated list as the complete set — the count query
    // said 161 Wyoming bills while this returned 2. Surface it instead.
    const truncated = scanned >= MAX_LIST_SCAN && matches.length <= offset + limit;

    if (truncated) {
      console.warn("bills.list hit scan cap before filling page", {
        congress: congressFilter,
        filters: {
          progressStage: args.progressStage ?? null,
          sponsorState: args.sponsorState ?? null,
          billType: args.billType ?? null,
          chamber: args.chamber ?? null,
          // Text, bill-number and sponsor filters never reach this scan —
          // they return through their own indexes above.
          policyArea: args.policyArea ?? null,
          introducedDateFilter: args.introducedDateFilter ?? null,
          lastActionDateFilter: args.lastActionDateFilter ?? null,
        },
        offset,
        limit,
        matches: matches.length,
        scanned,
      });
    }

    return {
      data: await enrichWithSubjects(ctx, matches.slice(offset, offset + limit)),
      hasMore: matches.length > offset + limit,
      truncated,
    };
  },
});

/**
 * The bills of one hub page in a real date order — "Newest first" or "Oldest
 * first" on /bills/enacted, /bills/house, /bills/topic/health and the rest.
 *
 * Unlike `list`, the order here is a promise, so this only takes the four hub
 * shapes an index can serve whole: a stage, a topic, a chamber, or the bills
 * introduced in the last 30 days. Each reads
 * an index that enforces its entire filter, so there is no scan cap, nothing
 * filtered in memory, and page 10 is as correct as page 1. (`list` walks
 * insertion order, which on /bills/enacted buried the newest laws on pages 2
 * and 3 under dates that were introduction dates.)
 *
 *  - stage:   by `stageDate`, the day the bill reached that stage — when it
 *             became law, was vetoed, passed a chamber.
 *  - topic:   by `latestActionDate`.
 *  - chamber: by `latestActionDate`, merging the chamber's four bill types.
 *  - introduced: by `introducedDate`, one range of the introduced-date index
 *             (/bills/introduced, "Just introduced"; lib/bills/just-introduced.ts).
 *
 * Bills with no date sort last in both directions (see convex/hubOrder.ts).
 * scripts/truth/hub-order.test.ts runs `sortedBills` against a copy of
 * production.
 * `sortedBy` says which date the order is by, so the page labels the date it
 * shows with what it actually is.
 */
export const listSorted = query({
  args: {
    congress: v.optional(v.number()),
    scope: v.union(
      v.object({ kind: v.literal("stage"), progressStage: v.number() }),
      v.object({ kind: v.literal("topic"), policyArea: v.string() }),
      v.object({
        kind: v.literal("chamber"),
        chamber: v.union(v.literal("house"), v.literal("senate")),
      }),
      v.object({ kind: v.literal("introduced"), window: v.literal("month") }),
    ),
    order: v.union(v.literal("newest"), v.literal("oldest")),
    offset: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { scope, order } = args;
    if (scope.kind === "topic" && scope.policyArea.length > MAX_TEXT_FILTER_LENGTH) {
      throw new Error("policyArea is too long.");
    }
    const limit = Math.max(1, clampPageNumber(args.limit, 9, MAX_LIST_LIMIT));
    const offset = clampPageNumber(args.offset, 0, MAX_LIST_OFFSET);
    const sortedBy: "stageDate" | "latestActionDate" | "introducedDate" =
      scope.kind === "stage"
        ? "stageDate"
        : scope.kind === "introduced"
          ? "introducedDate"
          : "latestActionDate";

    const congress = await resolveCongress(ctx, args.congress);
    if (congress === null) return { data: [], hasMore: false, sortedBy };

    const rows = await takeFirst(
      sortedBills(ctx, congress, scope, order),
      offset + limit + 1,
    );
    return {
      data: await enrichWithSubjects(ctx, rows.slice(offset, offset + limit)),
      hasMore: rows.length > offset + limit,
      sortedBy,
    };
  },
});

export type HubScope =
  | { kind: "stage"; progressStage: number }
  | { kind: "topic"; policyArea: string }
  | { kind: "chamber"; chamber: "house" | "senate" }
  | { kind: "introduced"; window: "month" };

/**
 * One hub's bills as an ordered stream. Newest-first is a single descending
 * range per index prefix (an index already puts "" and absent below every
 * date); oldest-first reads dated, "", then absent, so undated bills stay last.
 */
export function sortedBills(
  ctx: QueryCtx,
  congress: number,
  scope: HubScope,
  order: HubOrder,
): AsyncIterable<Doc<"bills">> {
  if (scope.kind === "stage") {
    const stage = scope.progressStage;
    const index = "by_congress_stage_and_stage_date" as const;
    if (order === "newest") {
      return ctx.db
        .query("bills")
        .withIndex(index, (q) => q.eq("congress", congress).eq("progressStage", stage))
        .order("desc");
    }
    return concatStreams([
      () =>
        ctx.db
          .query("bills")
          .withIndex(index, (q) =>
            q.eq("congress", congress).eq("progressStage", stage).gt("stageDate", ""),
          ),
      () =>
        ctx.db
          .query("bills")
          .withIndex(index, (q) =>
            q.eq("congress", congress).eq("progressStage", stage).eq("stageDate", ""),
          ),
      () =>
        ctx.db
          .query("bills")
          .withIndex(index, (q) =>
            q.eq("congress", congress).eq("progressStage", stage).eq("stageDate", undefined),
          ),
    ]);
  }

  // "Just introduced" (/bills/introduced): every bill introduced in the window,
  // read as one range of the introduced-date index, so the set is whole and the
  // order is real. Every bill has an introduced date, so there is no undated tail.
  if (scope.kind === "introduced") {
    const since = cutoffDateForFilter(scope.window) ?? "";
    return ctx.db
      .query("bills")
      .withIndex("by_congress_and_introduced", (q) =>
        q.eq("congress", congress).gte("introducedDate", since),
      )
      .order(order === "newest" ? "desc" : "asc");
  }

  if (scope.kind === "topic") {
    const area = scope.policyArea;
    const index = "by_congress_policy_area_and_latest_action" as const;
    if (order === "newest") {
      return ctx.db
        .query("bills")
        .withIndex(index, (q) => q.eq("congress", congress).eq("policyAreaName", area))
        .order("desc");
    }
    return concatStreams([
      () =>
        ctx.db
          .query("bills")
          .withIndex(index, (q) =>
            q.eq("congress", congress).eq("policyAreaName", area).gt("latestActionDate", ""),
          ),
      () =>
        ctx.db
          .query("bills")
          .withIndex(index, (q) =>
            q.eq("congress", congress).eq("policyAreaName", area).eq("latestActionDate", ""),
          ),
      () =>
        ctx.db
          .query("bills")
          .withIndex(index, (q) =>
            q
              .eq("congress", congress)
              .eq("policyAreaName", area)
              .eq("latestActionDate", undefined),
          ),
    ]);
  }

  // A chamber is four bill types, each its own ordered range; merging them
  // reads only as many rows as the page needs, plus one look-ahead per type.
  const types = scope.chamber === "house" ? HOUSE_BILL_TYPES : SENATE_BILL_TYPES;
  const index = "by_congress_type_and_latest_action" as const;
  const byType = (billType: string): AsyncIterable<Doc<"bills">> =>
    order === "newest"
      ? ctx.db
          .query("bills")
          .withIndex(index, (q) => q.eq("congress", congress).eq("billType", billType))
          .order("desc")
      : concatStreams([
          () =>
            ctx.db
              .query("bills")
              .withIndex(index, (q) =>
                q.eq("congress", congress).eq("billType", billType).gt("latestActionDate", ""),
              ),
          () =>
            ctx.db
              .query("bills")
              .withIndex(index, (q) =>
                q.eq("congress", congress).eq("billType", billType).eq("latestActionDate", ""),
              ),
          () =>
            ctx.db
              .query("bills")
              .withIndex(index, (q) =>
                q
                  .eq("congress", congress)
                  .eq("billType", billType)
                  .eq("latestActionDate", undefined),
              ),
        ]);
  return mergeOrdered(
    types.map(byType),
    compareForOrder<Doc<"bills">>(order, (bill) => bill.latestActionDate),
  );
}

/**
 * Exact count of bills matching filters when we can answer from precomputed
 * tables or aggregate components.
 *
 * Complex filter combinations return `{ count: null, exact: false }` instead
 * of scanning an entire congress and tripping Convex's read limit.
 *
 * Text queries are the exception: the search index returns the full matching
 * set in one read, so the count is free. It is exact unless the search hit
 * SEARCH_LIMIT, in which case `exact: false` tells the UI to present the number
 * as a floor rather than a total.
 */
export const listCount = query({
  args: BILLS_FILTER_ARGS,
  handler: async (ctx, args) => {
    validatePublicFilters(args);
    const congressFilter = await resolveCongress(ctx, args.congress);
    if (congressFilter === null) return { count: 0, exact: true };

    const searchQuery = args.titleFilter?.trim() || null;
    if (searchQuery !== null) {
      const { matches, capped } = await searchBillsByTitle(
        ctx,
        args,
        congressFilter,
        searchQuery,
        buildBillPredicate(args, await sponsorRequestFor(ctx, congressFilter, args.sponsorFilter)),
      );
      return { count: matches.length, exact: !capped };
    }

    const activeFilters = [
      args.progressStage !== undefined,
      args.sponsorState !== undefined,
      args.billType !== undefined,
      args.chamber !== undefined,
      args.titleFilter !== undefined && args.titleFilter.trim() !== "",
      args.sponsorFilter !== undefined && args.sponsorFilter.length > 0,
      args.billNumber !== undefined && args.billNumber.trim() !== "",
      args.policyArea !== undefined,
      args.introducedDateFilter !== undefined && args.introducedDateFilter !== "all",
      args.lastActionDateFilter !== undefined && args.lastActionDateFilter !== "all",
    ].filter(Boolean).length;

    if (activeFilters === 0) {
      const stats = await ctx.db
        .query("congressStats")
        .withIndex("by_congress", (q) => q.eq("congress", congressFilter))
        .first();
      if (stats) return { count: stats.totalCount, exact: true };

      const ns = { namespace: congressFilter };
      const [houseCount, senateCount] = await billsByChamber.countBatch(ctx, [
        { ...ns, bounds: chamberBounds("house") },
        { ...ns, bounds: chamberBounds("senate") },
      ]);
      if (houseCount + senateCount === 0) {
        const bill = await ctx.db
          .query("bills")
          .withIndex("by_congress", (q) => q.eq("congress", congressFilter))
          .first();
        if (bill) return unknownCount();
      }
      return { count: houseCount + senateCount, exact: true };
    }

    if (activeFilters === 1 && args.billType !== undefined) {
      const [count] = await billsByChamber.countBatch(ctx, [
        {
          namespace: congressFilter,
          bounds: { eq: args.billType },
        },
      ]);
      return { count, exact: true };
    }

    if (activeFilters === 1 && args.chamber !== undefined) {
      // The aggregate is keyed by billType, and every type in a chamber shares
      // its first letter, so one prefix range covers the whole chamber.
      const [count] = await billsByChamber.countBatch(ctx, [
        { namespace: congressFilter, bounds: chamberBounds(args.chamber) },
      ]);
      return { count, exact: true };
    }

    if (activeFilters === 1 && args.progressStage !== undefined) {
      const [count] = await billsByStage.countBatch(ctx, [
        {
          namespace: congressFilter,
          bounds: { eq: args.progressStage },
        },
      ]);
      return { count, exact: true };
    }

    if (activeFilters === 1 && args.policyArea !== undefined) {
      const size = await policyAreaSize(ctx, congressFilter, args.policyArea);
      return size === null ? unknownCount() : { count: size, exact: true };
    }

    if (
      activeFilters === 1 &&
      args.sponsorFilter &&
      args.sponsorFilter.length > 0
    ) {
      const hasRows = await ctx.db
        .query("congressSponsors")
        .withIndex("by_congress", (q) => q.eq("congress", congressFilter))
        .first();
      if (!hasRows) return unknownCount();
      // The members the list resolves, counted from their rows: any spelling
      // their bills carry, and their id across Congresses (sponsorRequestFor).
      const request = await sponsorRequestFor(ctx, congressFilter, args.sponsorFilter);
      const count = (request?.rows ?? []).reduce((total, row) => total + row.billCount, 0);
      return { count, exact: true };
    }

    if (activeFilters === 1 && args.sponsorState !== undefined) {
      const size = await sponsorStateSize(ctx, congressFilter, args.sponsorState);
      return size === null ? unknownCount() : { count: size, exact: true };
    }

    return unknownCount();
  },
});

/**
 * Every member who sponsored a bill in any congress we hold, one entry each
 * (see mergeSponsorRows). Powers the sponsor dropdown on /bills.
 */
export const listAllSponsors = query({
  handler: async (ctx) => {
    const rows = await ctx.db.query("congressSponsors").collect();

    // One entry per member across every Congress, not per stored spelling: the
    // picker used to offer "ADAM SCHIFF" and "Adam Schiff" as two people, each
    // with part of his bills.
    //
    // Then one entry per NAME. The filter matches on the name alone, so two
    // members who share one (for different states; none do in the 2026-10-04
    // data) cannot be told apart by it: picking either returns both. One entry,
    // with both members' bills and no party or state, says what the filter does
    // and keeps every option's value unique.
    const byName = new Map<
      string,
      { name: string; party?: string; state?: string; billCount: number }
    >();
    for (const m of mergeSponsorRows(rows)) {
      const key = nameKey(m.sponsorName);
      const held = byName.get(key);
      if (!held) {
        byName.set(key, {
          name: m.sponsorName,
          party: m.sponsorParty,
          state: m.sponsorState,
          billCount: m.billCount,
        });
        continue;
      }
      held.billCount += m.billCount;
      held.party = undefined;
      held.state = undefined;
    }
    return [...byName.values()].sort((a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
    );
  },
});

/** Distinct congress numbers from precomputed stats (~5 tiny rows). */
export const getCongressNumbers = query({
  handler: async (ctx) => {
    const stats = await ctx.db.query("congressStats").collect();
    return stats.map((s) => s.congress).sort((a, b) => b - a);
  },
});

/**
 * Cursor-paginated feed of the bills in one sitemap file: one Congress, and
 * optionally the bills introduced in [introducedFrom, introducedBefore), the
 * quarter that file covers (lib/sitemap-ids.ts). Returns only the id and the
 * dates; the sitemap route loops pages of 2,500 to stay well under per-query
 * read limits. The general `list` query is unusable here — it caps offset at
 * 500 by design.
 */
export const listForSitemap = query({
  args: {
    congress: v.number(),
    introducedFrom: v.optional(v.string()),
    introducedBefore: v.optional(v.union(v.string(), v.null())),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const { introducedFrom, introducedBefore } = args;
    const result =
      introducedFrom === undefined
        ? await ctx.db
            .query("bills")
            .withIndex("by_congress", (q) => q.eq("congress", args.congress))
            .paginate(args.paginationOpts)
        : await ctx.db
            .query("bills")
            .withIndex("by_congress_and_introduced", (q) => {
              const from = q.eq("congress", args.congress).gte("introducedDate", introducedFrom);
              return introducedBefore ? from.lt("introducedDate", introducedBefore) : from;
            })
            .paginate(args.paginationOpts);
    return {
      page: result.page.map((b) => ({
        billId: b.billId,
        latestActionDate: b.latestActionDate ?? null,
        introducedDate: b.introducedDate,
      })),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/**
 * The latest sync run that checked every bill type: the site's "Updated X ago"
 * (components/bills/sync-status.tsx). A run is closed by the last of its types
 * to end (mutations.finishSyncType); "running" and "failed" rows are skipped,
 * so the time shown is never later than the last full successful check.
 */
export const getSyncStatus = query({
  args: {},
  handler: async (ctx) => {
    const completedSnapshot = await ctx.db
      .query("syncSnapshots")
      .withIndex("by_status", (q) => q.eq("status", "completed"))
      .order("desc")
      .first();

    if (!completedSnapshot) {
      return null;
    }

    return {
      syncType: completedSnapshot.syncType,
      completedAt: completedSnapshot.completedAt,
      totalProcessed: completedSnapshot.totalProcessed,
      totalSuccess: completedSnapshot.totalSuccess,
      totalFailed: completedSnapshot.totalFailed,
    };
  },
});

/** Stats for one congress. Uses ONLY precomputed tables — no heavy queries. */
export const getCongressDashboard = query({
  args: { congress: v.number() },
  handler: async (ctx, args) => {
    const stats = await ctx.db
      .query("congressStats")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .first();

    if (!stats) {
      return null;
    }

    const policyAreas = await ctx.db
      .query("congressPolicyAreas")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .collect();

    const topPolicyAreas = policyAreas.slice(0, 10).map(p => ({
      name: p.policyAreaName,
      count: p.count,
    }));

    const sponsors = await ctx.db
      .query("congressSponsors")
      .withIndex("by_congress", (q) => q.eq("congress", args.congress))
      .collect();

    // Merged before ranking, so a member stored under two spellings is ranked
    // on all their bills, not on whichever spelling holds more.
    const topSponsors = mergeSponsorRows(sponsors)
      .sort((a, b) => b.billCount - a.billCount)
      .slice(0, 10)
      .map(s => ({
      name: s.sponsorName,
      count: s.billCount,
      party: s.sponsorParty,
      state: s.sponsorState,
    }));

    const statusBreakdown = {
      introduced: 0,
      inCommittee: 0,
      outOfCommittee: 0,
      passedOneChamber: 0,
      passedBothChambers: 0,
      vetoed: 0,
      toPresident: 0,
      signed: 0,
      becameLaw: 0,
    };

    for (const stage of stats.stageCounts) {
      switch (stage.stage) {
        case 20: statusBreakdown.introduced = stage.count; break;
        case 40: statusBreakdown.inCommittee = stage.count; break;
        case 50: statusBreakdown.outOfCommittee = stage.count; break;
        case 60: statusBreakdown.passedOneChamber = stage.count; break;
        case 80: statusBreakdown.passedBothChambers = stage.count; break;
        case 85: statusBreakdown.vetoed = stage.count; break;
        case 90: statusBreakdown.toPresident = stage.count; break;
        case 95: statusBreakdown.signed = stage.count; break;
        case 100: statusBreakdown.becameLaw = stage.count; break;
      }
    }

    // Bills and joint resolutions: the measures that can become law. "About 1 in
    // N" divides by these, not by every measure: simple and concurrent
    // resolutions never go to the President, so counting them made the odds look
    // longer than they are. Absent until the row carries typeCounts.
    const lawCapableCount = stats.typeCounts
      ? stats.typeCounts
          .filter((t) => ["hr", "s", "hjres", "sjres"].includes(t.billType))
          .reduce((n, t) => n + t.count, 0)
      : undefined;

    // Resolutions that are FINISHED where they sit: a simple resolution agreed to
    // by its chamber (stage 60), a concurrent one agreed to by both (80). The
    // home page notes them under those rows, which otherwise read as half-way to
    // law. Absent until the row carries resolutionStageCounts.
    const finishedResolutions = stats.resolutionStageCounts
      ? {
          passedOneChamber:
            stats.resolutionStageCounts.find((r) => r.stage === 60)?.simple ?? 0,
          passedBothChambers:
            stats.resolutionStageCounts.find((r) => r.stage === 80)?.concurrent ?? 0,
        }
      : undefined;

    return {
      congress: args.congress,
      totalBills: stats.totalCount,
      lawCapableCount,
      finishedResolutions,
      houseCount: stats.houseCount,
      senateCount: stats.senateCount,
      statusBreakdown,
      topSponsors,
      topPolicyAreas,
    };
  },
});

export const getAllCongressOverview = query({
  handler: async (ctx) => {
    const stats = await ctx.db.query("congressStats").collect();

    return stats
      .sort((a, b) => a.congress - b.congress)
      .map(s => ({
        congress: s.congress,
        totalCount: s.totalCount,
        houseCount: s.houseCount,
        senateCount: s.senateCount,
        stageCounts: s.stageCounts,
        updatedAt: s.updatedAt,
      }));
  },
});

/**
 * Per-chamber deep breakdown for one Congress (party / state / monthly).
 *
 * Reads one precomputed `congressChamberBreakdowns` row, written by
 * `recomputeCongressChamberBreakdown` after each sync and by the daily stats
 * cron. Returns an empty-shape response when that row isn't built yet.
 */
export const getChamberDeepBreakdown = query({
  args: {
    congress: v.number(),
    chamber: v.union(v.literal("house"), v.literal("senate")),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("congressChamberBreakdowns")
      .withIndex("by_congress_and_chamber", (q) =>
        q.eq("congress", args.congress).eq("chamber", args.chamber),
      )
      .unique();

    if (!row) {
      return {
        chamber: args.chamber,
        total: 0,
        partyCounts: { D: 0, R: 0, I: 0, U: 0 } as Record<
          "D" | "R" | "I" | "U",
          number
        >,
        partyLawCounts: { D: 0, R: 0, I: 0, U: 0 } as Record<
          "D" | "R" | "I" | "U",
          number
        >,
        stateCounts: {} as Record<string, number>,
        monthly: [] as Array<{
          month: string;
          count: number;
          becameLaw: number;
        }>,
      };
    }

    return {
      chamber: args.chamber,
      total: row.total,
      partyCounts: row.partyCounts,
      partyLawCounts: row.partyLawCounts,
      stateCounts: Object.fromEntries(
        row.stateCounts.map((s) => [s.state, s.count]),
      ),
      monthly: row.monthly,
    };
  },
});
