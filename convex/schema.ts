import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  levelValidator,
  schoolSiteValidator,
  sourceValidator,
  studentsValidator,
  wantValidator,
  wouldPayValidator,
} from "./teacherSignupFields";

export default defineSchema({
  // `authTables` provides authAccounts, authSessions, authRefreshTokens,
  // authVerificationCodes and authRateLimits. `users` is overridden below to add
  // app-managed billing columns alongside the auth-managed identity fields.
  ...authTables,

  users: defineTable({
    // Auth-managed (mirrors authTables.users shape so the library can write here)
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    image: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),

    // App-managed billing. `plan` is optional because @convex-dev/auth inserts
    // new users with only the auth fields; every read treats undefined as "free".
    plan: v.optional(v.union(v.literal("free"), v.literal("pro"))),
    stripeCustomerId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    stripeSubscriptionStatus: v.optional(
      v.union(
        v.literal("active"),
        v.literal("trialing"),
        v.literal("past_due"),
        v.literal("canceled"),
        v.literal("incomplete"),
        v.literal("incomplete_expired"),
        v.literal("unpaid"),
        v.literal("paused"),
      ),
    ),
    stripePriceId: v.optional(v.string()),
    stripeCurrentPeriodEnd: v.optional(v.number()), // unix seconds
    cancelAtPeriodEnd: v.optional(v.boolean()),

    // App-managed profile photo (convex/avatars.ts). Kept apart from `image`,
    // which @convex-dev/auth overwrites with the Google picture on every
    // Google sign-in. `avatarHidden` is "show my initials": set by Remove,
    // so a removed Google picture does not come back at the next sign-in.
    avatarStorageId: v.optional(v.id("_storage")),
    avatarHidden: v.optional(v.boolean()),
  })
    .index("email", ["email"])
    .index("by_avatarStorageId", ["avatarStorageId"])
    .index("by_stripeCustomerId", ["stripeCustomerId"])
    .index("by_stripeSubscriptionId", ["stripeSubscriptionId"]),

  // Stripe webhook idempotency. Every incoming event id is recorded; duplicate
  // deliveries short-circuit to a 200 ack without re-applying side effects.
  stripeEvents: defineTable({
    eventId: v.string(),
    type: v.string(),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    status: v.union(
      v.literal("received"),
      v.literal("processed"),
      v.literal("failed"),
    ),
    error: v.optional(v.string()),
  }).index("by_eventId", ["eventId"]),

  // Forward-compat audit log for Pro feature usage. `kind` is intentionally a
  // free-form string so adding a new feature later doesn't require a migration.
  usageEvents: defineTable({
    userId: v.id("users"),
    kind: v.string(),
    billId: v.optional(v.string()),
    createdAt: v.number(),
    metadata: v.optional(v.any()),
  })
    .index("by_user_and_kind", ["userId", "kind"])
    .index("by_user_and_createdAt", ["userId", "createdAt"]),

  // Saved bills (plain bookmarks). One row per (user, bill); unsave deletes
  // the row, so a re-save gets a fresh _creationTime and sorts as newest.
  savedBills: defineTable({
    userId: v.id("users"),
    billId: v.string(), // References bills.billId composite key, e.g. "1hr119"
    savedAt: v.number(), // epoch ms
  })
    .index("by_user", ["userId"])
    .index("by_user_and_bill", ["userId", "billId"]),

  // Bills a Pro subscriber gets emailed about. Separate from `savedBills`: a
  // bookmark is free and silent, an alert is paid and sends mail, and the
  // watermark below changes every time a digest goes out.
  //
  // The watermark is what makes "new" exact. `upsertBillActions` deletes and
  // re-inserts every action on each sync, so `_creationTime` says nothing about
  // which actions are new. Instead each alert remembers the latest action date
  // it has reported and a fingerprint of every action ON that date: an action
  // is new when it is dated later, or dated the same day with an unseen
  // fingerprint (a second House action posted the next morning for yesterday).
  billAlerts: defineTable({
    userId: v.id("users"),
    billId: v.string(), // References bills.billId, e.g. "1234hr119"
    createdAt: v.number(), // epoch ms
    lastSeenActionDate: v.optional(v.string()), // YYYY-MM-DD; unset = no actions yet
    lastSeenActionFingerprints: v.array(v.string()), // actions dated lastSeenActionDate
    lastSeenStage: v.optional(v.number()),
    lastEmailedAt: v.optional(v.number()), // epoch ms of the last digest naming it
  })
    .index("by_user", ["userId"])
    .index("by_user_and_bill", ["userId", "billId"])
    // Every reader following one bill: the stage re-derivation advances their
    // watermark when a stage is only re-labelled (In committee to Out of
    // committee), so no digest calls a months-old committee report news.
    .index("by_billId", ["billId"]),

  bills: defineTable({
    billId: v.string(), // Composite key: "{number}{type}{congress}" e.g. "1234hr119"
    congress: v.number(),
    billType: v.string(), // "hr", "s", "hjres", etc.
    billNumber: v.string(),
    billTypeLabel: v.string(), // "H.R.", "S.", etc.
    title: v.string(),
    titleWithoutNumber: v.optional(v.string()),
    introducedDate: v.string(), // ISO date string
    sponsorFirstName: v.optional(v.string()),
    sponsorLastName: v.optional(v.string()),
    sponsorParty: v.optional(v.string()),
    sponsorState: v.optional(v.string()),
    // Congress.gov's permanent member id ("R000608"). The only way to count a
    // member once when their bills spell them two ways ("Jacky" and "Jacklyn"
    // Rosen), and twice when two members share a name (the Menendezes in the
    // 118th). See convex/sponsorIdentity.ts. Absent on rows not yet backfilled.
    sponsorBioguideId: v.optional(v.string()),
    // Current cosponsors (withdrawn ones not counted), and a fingerprint of the
    // stored `billCosponsors` rows so a sync rewrites them only when they
    // change. Absent until the bill's cosponsors are first fetched.
    cosponsorCount: v.optional(v.number()),
    cosponsorsFingerprint: v.optional(v.string()),
    progressStage: v.optional(v.number()), // 20, 40, 50 (out of committee), 60, 80, 85 (vetoed), 90, 95, 100
    progressDescription: v.optional(v.string()),
    latestActionDate: v.optional(v.string()),
    // The day the bill reached its current stage: when it became law, was
    // vetoed, passed its first chamber, went to committee — or, still at
    // "Introduced", its introduction date. Derived with the stage
    // (`calculateBillStage` + `stageDateFor`) and written alongside it, so the
    // two never disagree. This, not
    // latestActionDate, is what "newest law first" means: a committee can act on
    // a bill after it is signed, and 5 of 758 laws had a later latest action.
    // Absent (never "") when nothing dates it, so undated bills sort last.
    stageDate: v.optional(v.string()),
    // Denormalised copy of billSubjects.policyAreaName: a topic filter must be
    // an indexed lookup. The cross-table intersection it replaced matched the
    // oldest 2,000 subject rows against the newest 1,200 bills of one congress
    // and silently returned 0 of 2,070 real Health matches. Kept in sync by
    // `upsertBillSubject`; populated for existing rows by `policyAreaBackfill`.
    policyAreaName: v.optional(v.string()),
    syncedEndpoints: v.optional(v.number()), // bitmask: 1=detail, 2=actions, 4=subjects, 8=summaries, 16=text
    // Enrichment progress, kept SEPARATE from syncedEndpoints so the existing
    // repair logic / SYNC_COMPLETE checks are untouched. Bits:
    //   1 = all legislativeSubjects stored, 2 = all text versions stored.
    extraSyncedBits: v.optional(v.number()),
    lastSyncAttempt: v.optional(v.string()), // ISO timestamp of last sync attempt
    updatedAt: v.string(),
  })
    .index("by_billId", ["billId"])
    .index("by_congress", ["congress"])
    .index("by_congress_and_type", ["congress", "billType"])
    .index("by_congress_and_progress_stage", ["congress", "progressStage"])
    .index("by_congress_and_policy_area", ["congress", "policyAreaName"])
    // The PAIRS below each need their own index, and the reason is correctness,
    // not speed. A filter the chosen index does not enforce is applied in memory
    // over a capped window, so anything outside that window is invisible — and an
    // empty result then reads as "none exist". Both of these shipped wrong
    // answers to readers:
    //   {policyArea, progressStage} scanned the 200 newest bills in a topic (all
    //     still in committee) and reported that no Health bill had become law.
    //   {sponsorState, progressStage} answered "we don't have data on Texas bills
    //     that became law" when eleven had, including H.R. 1.
    // Same failure as the `policyAreaName` note above, one filter further along.
    .index("by_congress_policy_area_and_stage", [
      "congress",
      "policyAreaName",
      "progressStage",
    ])
    .index("by_congress_state_and_stage", ["congress", "sponsorState", "progressStage"])
    // The home page seats every measure by its sponsor's party, including a
    // "party not recorded" block (the 117th's eleven H.R. numbers reserved for the
    // Speaker or the Minority Leader, which Congress.gov lists with no sponsor). Without this index the
    // answer engine could not list them: a party filter over a whole Congress
    // is past every scan cap. A missing party is indexed as undefined.
    .index("by_congress_and_sponsor_party", ["congress", "sponsorParty"])
    // Ordering indexes. Without a real sort the answer engine had none at all:
    // it read rows in insertion order and then asserted a date sort that did not
    // exist, once naming a "most recent" law while a later row in its own result
    // carried a later date. Row order is only ever claimed when an index or a
    // complete in-memory set actually guarantees it.
    .index("by_congress_and_latest_action", ["congress", "latestActionDate"])
    .index("by_congress_and_introduced", ["congress", "introducedDate"])
    .index("by_congress_stage_and_action", [
      "congress",
      "progressStage",
      "latestActionDate",
    ])
    // The hub pages' two orders ("Newest first" / "Oldest first",
    // app/bills/_hub). Each index enforces the hub's whole filter, so a sorted
    // page is a real index range over the complete set — never a capped scan
    // sorted in memory. Stage hubs sort by the date the bill reached that stage;
    // topic and chamber hubs by latest action. A chamber is four bill types,
    // merged in order by `listSorted`.
    .index("by_congress_stage_and_stage_date", [
      "congress",
      "progressStage",
      "stageDate",
    ])
    .index("by_congress_policy_area_and_latest_action", [
      "congress",
      "policyAreaName",
      "latestActionDate",
    ])
    .index("by_congress_type_and_latest_action", [
      "congress",
      "billType",
      "latestActionDate",
    ])
    .index("by_progress_stage", ["progressStage"])
    .index("by_sponsor_state", ["sponsorState"])
    .index("by_updated_at", ["updatedAt"])
    // Lets the repair job + completeness diagnostic find INCOMPLETE bills via a
    // range scan (syncedEndpoints < 31) instead of scanning the whole table.
    // Convex orders undefined < numbers, so the range also returns legacy bills
    // (field missing). Complete bills (31) are never read.
    .index("by_syncedEndpoints", ["syncedEndpoints"])
    .index("by_congress_and_bill_number", ["congress", "billNumber"])
    // Congress-scoped sponsor lookups for the answer engine. `by_sponsor_state`
    // above is NOT congress-scoped: without these, "bills from Maryland this
    // Congress" scanned only the newest 200 of ~18,000 rows and filtered in
    // memory — the same class of silent miss as the policyArea note above.
    .index("by_congress_and_sponsor_state", ["congress", "sponsorState"])
    .index("by_congress_and_sponsor_last", ["congress", "sponsorLastName"])
    // A member's own bills in a Congress, newest first: the member page.
    .index("by_sponsorBioguideId_and_congress_and_introducedDate", [
      "sponsorBioguideId",
      "congress",
      "introducedDate",
    ])
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["congress", "billType", "progressStage", "sponsorState"],
    }),

  // A bill as a bill page's short lists draw it ("Keep reading", "What next"):
  // the few fields `relatedRow` shows plus those the two lists are read by.
  // ~0.4 KB where the bill row is ~0.85 KB, and a bill page read ten bill rows
  // for these lists, so this halves the largest part of every bill-page read
  // (convex/billCards.ts). Kept in step with `bills` by a trigger
  // (convex/functions.ts); `billCreationTime` is the bill's own `_creationTime`,
  // the tie-break the bills indexes order equal dates by, so a list read here
  // comes back in the same order as one read from `bills`.
  billCards: defineTable({
    billId: v.string(),
    congress: v.number(),
    billType: v.string(),
    billTypeLabel: v.string(),
    billNumber: v.string(),
    title: v.string(),
    introducedDate: v.string(),
    progressStage: v.optional(v.number()),
    latestActionDate: v.optional(v.string()),
    policyAreaName: v.optional(v.string()),
    sponsorBioguideId: v.optional(v.string()),
    billCreationTime: v.number(),
  })
    .index("by_billId", ["billId"])
    .index("by_congress_policy_area_and_latest_action", [
      "congress",
      "policyAreaName",
      "latestActionDate",
      "billCreationTime",
    ])
    .index("by_sponsor_congress_and_introduced", [
      "sponsorBioguideId",
      "congress",
      "introducedDate",
      "billCreationTime",
    ]),

  billActions: defineTable({
    billId: v.string(), // References bills.billId
    actionCode: v.optional(v.string()),
    actionDate: v.string(),
    sourceSystemCode: v.optional(v.number()),
    sourceSystemName: v.optional(v.string()),
    text: v.string(),
    type: v.optional(v.string()),
  })
    .index("by_billId", ["billId"])
    // Bill alerts read only the actions on or after the last reported day
    // (convex/alerts.ts), so a quiet followed bill costs a row or two a day
    // instead of its whole history.
    .index("by_billId_and_actionDate", ["billId", "actionDate"]),

  // Bill subjects / policy areas (one-to-one: bill -> subject)
  billSubjects: defineTable({
    billId: v.string(),
    policyAreaName: v.optional(v.string()),
    policyAreaUpdateDate: v.optional(v.string()),
  })
    .index("by_billId", ["billId"])
    .index("by_policy_area", ["policyAreaName"]),

  billSummaries: defineTable({
    billId: v.string(),
    actionDate: v.optional(v.string()),
    actionDesc: v.optional(v.string()),
    text: v.string(),
    updateDate: v.string(),
    versionCode: v.optional(v.string()),
  })
    .index("by_billId", ["billId"])
    .index("by_billId_and_date", ["billId", "updateDate"]),

  billText: defineTable({
    billId: v.string(),
    date: v.optional(v.string()),
    formatsUrlTxt: v.optional(v.string()),
    formatsUrlPdf: v.optional(v.string()),
    type: v.optional(v.string()),
  }).index("by_billId", ["billId"]),

  // A bill's cosponsors as Congress.gov lists them (convex/cosponsors.ts),
  // replaced as a set by the sync (`replaceBillCosponsors`). Withdrawn
  // cosponsors stay, with `withdrawnDate`. The first index is a bill's
  // cosponsors in page order; the second is a member's cosponsorships in a
  // Congress, newest first, for the member page.
  billCosponsors: defineTable({
    billId: v.string(),
    congress: v.number(),
    bioguideId: v.string(),
    firstName: v.string(),
    lastName: v.string(),
    party: v.optional(v.string()),
    state: v.optional(v.string()),
    district: v.optional(v.number()),
    sponsorshipDate: v.string(),
    isOriginal: v.boolean(),
    withdrawnDate: v.optional(v.string()),
    // `cosponsorSortKey`: page order, so a bill page reads exactly its first
    // ten rows from the index, and they are the same ten "Show all" begins with.
    sortKey: v.string(),
  })
    .index("by_billId_and_sortKey", ["billId", "sortKey"])
    .index("by_bioguideId_and_congress_and_sponsorshipDate", ["bioguideId", "congress", "sponsorshipDate"]),

  // Detailed legislative subjects (one-to-many: bill -> subjects). Distinct
  // from the single policy area kept in billSubjects — the Library of Congress
  // returns a rich list of legislative subjects per bill (e.g. HR1/119 has
  // 239). Stored replace-all per bill by the sync + enrichment backfill, and
  // indexed by name to support a future "filter by subject" feature.
  billLegislativeSubjects: defineTable({
    billId: v.string(),
    name: v.string(),
    updateDate: v.optional(v.string()),
  })
    .index("by_billId", ["billId"])
    .index("by_name", ["name"]),

  billTitles: defineTable({
    billId: v.string(),
    title: v.string(),
    titleType: v.optional(v.string()),
    titleTypeCode: v.optional(v.number()),
    updateDate: v.optional(v.string()),
    billTextVersionCode: v.optional(v.string()),
    billTextVersionName: v.optional(v.string()),
    chamberCode: v.optional(v.string()),
    chamberName: v.optional(v.string()),
  }).index("by_billId", ["billId"]),

  // Precomputed analytics — tiny table read by homepage instead of scanning all bills
  congressStats: defineTable({
    congress: v.number(),
    totalCount: v.number(),
    houseCount: v.number(),
    senateCount: v.number(),
    stageCounts: v.array(
      v.object({
        stage: v.number(),
        description: v.string(),
        count: v.number(),
      })
    ),
    // Measures of each type. Optional so the schema accepts rows written before
    // this existed; a missing value means "we cannot break the total down".
    //
    // Without it, "how many BILLS have been introduced" had no exact answer: the
    // 119th holds 18,476 measures, far past any scan ceiling, so counting hr and
    // s directly comes back incomplete — and the only number on hand, 18,476,
    // counts resolutions too. The assistant either quoted it as "bills" or said
    // it could not find out. It is 15,550.
    typeCounts: v.optional(
      v.array(v.object({ billType: v.string(), count: v.number() })),
    ),
    // Simple and concurrent resolutions per stage. A simple resolution is
    // finished once its one chamber agrees to it (stage 60), a concurrent one
    // once both do (80); neither ever goes to the President. The home page
    // counted 633 adopted resolutions in the 119th's "Passed one chamber" as if
    // they were half-way to law. Optional: rows written before it carry none.
    resolutionStageCounts: v.optional(
      v.array(v.object({ stage: v.number(), simple: v.number(), concurrent: v.number() })),
    ),
    updatedAt: v.string(),
  }).index("by_congress", ["congress"]),

  // Bills whose page has meaningfully changed and that IndexNow has not been
  // told about yet. Drained twice a day by `convex/indexNow.ts`.
  //
  // A separate table rather than a field on `bills`: mutations.ts writes through
  // the trigger-wrapped `internalMutation`, so marking and unmarking a bill
  // would fire both bill aggregates' triggers twice per change.
  indexNowQueue: defineTable({
    billId: v.string(),
    queuedAt: v.string(), // ISO
    reason: v.string(), // "new" | "status" | "action" | "summary" | "topic" | "seed"
    // 0 = a change a reader would see, 1 = the one-time backlog seed. Changes
    // must never queue behind the seed; see `convex/indexNow.ts`.
    priority: v.number(),
  })
    .index("by_billId", ["billId"]) // dedupe
    .index("by_priority_and_queuedAt", ["priority", "queuedAt"]), // drain order

  // Precomputed policy areas per congress
  congressPolicyAreas: defineTable({
    congress: v.number(),
    policyAreaName: v.string(),
    count: v.number(),
    // The same bills as `count`, split by progressStage, counted in the same
    // pass over the whole Congress, so the parts always sum to `count`. Drawn as
    // the dot field on a bill page ("Of 2,181 Health bills…"). Optional so rows
    // written before it existed still validate; a row without it draws nothing.
    stageCounts: v.optional(
      v.array(v.object({ stage: v.number(), count: v.number() })),
    ),
    // When this row was counted. A bill changed after this may not be counted
    // where it now stands, so the page only rings "this bill" for bills that
    // have not changed since.
    countedAt: v.optional(v.string()),
  })
    .index("by_congress", ["congress"])
    .index("by_congress_and_count", ["congress", "count"])
    // The bill page's one row (bills.getPage). Topic names are unique within
    // a Congress: writeCongressPolicyAreas replaces the whole set at once.
    .index("by_congress_and_policy_area", ["congress", "policyAreaName"]),

  // Precomputed sponsors per congress
  congressSponsors: defineTable({
    congress: v.number(),
    sponsorName: v.string(),
    sponsorParty: v.optional(v.string()),
    sponsorState: v.optional(v.string()),
    billCount: v.number(),
    // One row per MEMBER since sponsor ids are stored (buildSponsorRows): the
    // id, and every "First Last" spelling their bills carry, so a filter by
    // either "Jacky Rosen" or "Jacklyn Rosen" reaches all of her bills. Both
    // absent on rows counted from bills without ids.
    sponsorBioguideId: v.optional(v.string()),
    spellings: v.optional(v.array(v.string())),
  })
    .index("by_congress", ["congress"])
    .index("by_congress_and_count", ["congress", "billCount"])
    // A state's members must be readable WITHOUT first ranking every member in
    // the Congress. The answer engine used to take the top 300 by bill count and
    // then filter to a state, so California came back as 29 of its 54 members —
    // flagged complete — and "who introduced the fewest bills in California"
    // named the wrong person by 20 places. 250 of the 550 members of the 119th
    // were unreachable entirely.
    .index("by_congress_and_state", ["congress", "sponsorState"])
    // A sponsor filter on /bills reads only the members it names
    // (convex/sponsorLookup.ts): their rows by shown name, and a member found
    // in another Congress by id. It used to read every member of the Congress,
    // and every Congress for a former member, on each of the ~3,000 sponsor
    // page requests a day, the largest share of the site's database reads.
    .index("by_congress_and_name", ["congress", "sponsorName"])
    .index("by_congress_and_bioguide", ["congress", "sponsorBioguideId"]),

  // Every name a congressSponsors row answers to (its shown name and each
  // spelling its bills carry), normalised by catalog/sponsorName.ts `nameKey`.
  // Written with the rows by mutations.writeCongressSponsors; the lookup a
  // sponsor filter starts from.
  congressSponsorNames: defineTable({
    nameKey: v.string(),
    congress: v.number(),
    // The congressSponsors row this name belongs to: its shown name (with the
    // Congress, the by_congress_and_name key) and its member id, if any.
    sponsorName: v.string(),
    sponsorBioguideId: v.optional(v.string()),
  })
    .index("by_name_key", ["nameKey", "congress"])
    .index("by_congress", ["congress"]),

  // Precomputed party / state / monthly aggregations per (congress, chamber).
  // Replaces the per-load 13K-doc scan in getChamberDeepBreakdown — homepage
  // reads a single row via the by_congress_and_chamber index.
  congressChamberBreakdowns: defineTable({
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
    // Stored as array (not record) to keep the validator simple — Convex
    // object keys must be valid identifiers and we don't want to risk
    // edge-case state codes breaking the schema.
    stateCounts: v.array(
      v.object({ state: v.string(), count: v.number() }),
    ),
    monthly: v.array(
      v.object({
        month: v.string(),
        count: v.number(),
        becameLaw: v.number(),
      }),
    ),
    // Per-stage counts FOR THIS CHAMBER. Optional so the schema accepts rows
    // written before this field existed; the answer engine treats a missing
    // value as "no chamber-scoped stage figures available" rather than falling
    // back to the whole-Congress ladder.
    //
    // Its absence was a critical defect: a chamber-filtered stats row carried the
    // whole-Congress `stageCounts`, so "how many House bills became law" was
    // answered 104 — the figure for both chambers — when the answer is 64. The
    // model then printed the party split in the next sentence, which sums to 64,
    // and did not notice it had contradicted itself.
    stageCounts: v.optional(
      v.array(
        v.object({
          stage: v.number(),
          description: v.string(),
          count: v.number(),
        }),
      ),
    ),
    updatedAt: v.string(),
  }).index("by_congress_and_chamber", ["congress", "chamber"]),

  // Precomputed committee "base rates": for bills from FINISHED Congresses that
  // were still in committee N days after introduction, what share ever advanced
  // past committee. ~8 rows (chamber × day-bucket). Read by the bill detail page
  // to show honest historical context, never a per-bill prediction.
  committeeBaseRates: defineTable({
    chamber: v.union(v.literal("house"), v.literal("senate")),
    bucketStart: v.number(), // days in committee (inclusive lower bound)
    bucketEnd: v.number(), // exclusive upper bound; OPEN_BUCKET_END for 365+
    advancedCount: v.number(),
    totalCount: v.number(),
    ratePercent: v.number(),
    sampleSize: v.number(),
    updatedAt: v.string(),
  }).index("by_chamber", ["chamber"]),

  // Bill chat sessions — one per signed-in user and bill. `sessionId` is kept
  // only for compatibility with rows created before chat required sign-in.
  billChats: defineTable({
    billId: v.string(),
    sessionId: v.string(),
    userId: v.optional(v.id("users")),
    createdAt: v.string(),
  })
    .index("by_billId_and_session", ["billId", "sessionId"])
    .index("by_billId_and_userId", ["billId", "userId"])
    .index("by_userId", ["userId"]),

  billChatMessages: defineTable({
    chatId: v.id("billChats"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.string(),
    createdAt: v.string(),
  }).index("by_chatId", ["chatId"]),

  // Saved conversations for signed-in readers (spec §4.7). Distinct from the
  // bill-scoped `billChats`.
  //
  // `userId` is REQUIRED, not optional, and that is the point: an anonymous
  // conversation cannot be represented here at all, so it cannot be leaked or
  // exposed by a forgotten ownership check. Anonymous transcripts stay in the
  // browser's session storage and are never sent here.
  chats: defineTable({
    userId: v.id("users"),
    title: v.string(), // first question, truncated
    createdAt: v.number(),
    lastActivityAt: v.number(),
    messageCount: v.number(),
  }).index("by_user_and_lastActivity", ["userId", "lastActivityAt"]),

  // Turns within a saved conversation. Citations, entities and the work log are
  // stored WITH the message so reopening re-renders identically without
  // re-running any tool, freezing the answer as it was given even after the
  // bill's status changes.
  //
  // `userId` is denormalised as defence in depth (spec §4.8 Rule 4); the primary
  // control is always resolving the parent chat through `requireOwnedChat`.
  chatMessages: defineTable({
    chatId: v.id("chats"),
    userId: v.id("users"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.string(),
    citations: v.optional(v.array(v.string())),
    allowed: v.optional(v.array(v.string())),
    entities: v.optional(v.any()),
    webReason: v.optional(v.string()),
    webSources: v.optional(
      v.array(
        v.object({
          handle: v.string(),
          url: v.string(),
          title: v.string(),
          excerpt: v.string(),
        }),
      ),
    ),
    workLog: v.optional(v.array(v.object({ tool: v.string(), detail: v.string() }))),
    createdAt: v.number(),
  })
    .index("by_chat_and_createdAt", ["chatId", "createdAt"])
    .index("by_user", ["userId"]),

  // Signed-in bill chat analytics. Times are recorded by Convex in UTC as both
  // epoch milliseconds and ISO strings so analysis is timezone-independent.
  billChatAnalyticsSessions: defineTable({
    userId: v.id("users"),
    billId: v.string(),
    clientSessionId: v.string(),
    chatId: v.id("billChats"),
    startedAtUtc: v.number(),
    startedAtIso: v.string(),
    lastActivityAtUtc: v.number(),
    lastActivityIso: v.string(),
    questionCount: v.number(),
    planAtTime: v.union(v.literal("free"), v.literal("pro")),
  })
    .index("by_user_and_startedAt", ["userId", "startedAtUtc"])
    .index("by_user_and_clientSession", ["userId", "clientSessionId"])
    .index("by_user_and_clientSession_and_billId", [
      "userId",
      "clientSessionId",
      "billId",
    ])
    .index("by_billId", ["billId"])
    .index("by_chatId", ["chatId"]),

  billChatAnalyticsTurns: defineTable({
    analyticsSessionId: v.id("billChatAnalyticsSessions"),
    userId: v.id("users"),
    billId: v.string(),
    chatId: v.id("billChats"),
    userMessageId: v.id("billChatMessages"),
    assistantMessageId: v.id("billChatMessages"),
    billSnapshot: v.object({
      billId: v.string(),
      congress: v.number(),
      billType: v.string(),
      billNumber: v.string(),
      billTypeLabel: v.string(),
      title: v.string(),
      introducedDate: v.string(),
      sponsorFirstName: v.string(),
      sponsorLastName: v.string(),
      sponsorParty: v.string(),
      sponsorState: v.string(),
      progressStage: v.number(),
      progressDescription: v.string(),
      policyArea: v.string(),
      hasSummary: v.boolean(),
      summaryLength: v.number(),
      hasPdf: v.boolean(),
    }),
    model: v.string(),
    // Which OpenRouter upstream actually served the turn, when it reports one.
    provider: v.optional(v.string()),
    createdAtUtc: v.number(),
    createdAtIso: v.string(),
    answeredAtUtc: v.number(),
    answeredAtIso: v.string(),
    latencyMs: v.number(),
    planAtTime: v.union(v.literal("free"), v.literal("pro")),
  })
    .index("by_user_and_createdAt", ["userId", "createdAtUtc"])
    .index("by_session_and_createdAt", [
      "analyticsSessionId",
      "createdAtUtc",
    ])
    .index("by_billId_and_createdAt", ["billId", "createdAtUtc"])
    .index("by_chatId", ["chatId"]),

  // Sync snapshots for audit trail
  syncSnapshots: defineTable({
    syncType: v.string(), // "historical" or "daily"
    congress: v.number(),
    billType: v.optional(v.string()),
    startedAt: v.string(),
    completedAt: v.optional(v.string()),
    // "running" until the last bill type's chain ends (finishSyncType), then
    // "completed", or "failed" if any type's chain ended on an error. Only
    // completed rows feed the site's "Updated X ago" (bills.getSyncStatus).
    status: v.string(),
    // Summed over every batch of every bill type (recordSyncBatch and
    // finishSyncType); final once the row is closed.
    totalProcessed: v.optional(v.number()),
    totalSuccess: v.optional(v.number()),
    totalFailed: v.optional(v.number()),
    totalSkipped: v.optional(v.number()),
    errorDetails: v.optional(v.string()),
    // The bill types whose sync chains have ended, and how many bills they
    // touched between them (mutations.finishSyncType). The per-Congress
    // rollups are recounted once, by the chain that ends last, and only when
    // something was synced: they used to be recounted by every type's chain,
    // eight whole-Congress scans a night where one does.
    typesFinished: v.optional(v.array(v.string())),
    billsSynced: v.optional(v.number()),
    // The bill types whose chains ended on an error; any one makes the
    // closed row "failed". `errorDetails` has a line for each.
    typesFailed: v.optional(v.array(v.string())),
  })
    .index("by_congress", ["congress"])
    .index("by_status", ["status"]),

  // Pictures readers attach to the header's Feedback box (convex/feedback.ts).
  // The message itself goes to PostHog with a link to the file; this row only
  // exists so a daily cron can delete each picture 180 days after it arrived,
  // and so avatars.sweepOrphans knows the file is not an orphaned photo.
  // Nothing here identifies who sent it.
  feedbackPictures: defineTable({
    storageId: v.id("_storage"),
    contentType: v.string(),
    size: v.number(),
  }).index("by_storageId", ["storageId"]),

  // Copies of the answer model's instructions from PostHog prompt management
  // (convex/answerPrompts.ts), one row per version. A cron refreshes the one
  // labelled `production` every five minutes and answers read from here, so a
  // reader never waits on PostHog. Empty table = the in-code DEFAULT_TEMPLATE.
  answerPrompts: defineTable({
    name: v.string(),
    version: v.number(),
    template: v.string(),
    isProduction: v.boolean(),
    fetchedAt: v.number(),
    // When a fetch of this version was last tried. A row with an empty
    // template is a version tried and not (yet) copied: an experiment arm
    // PostHog rejected, or a version number a client made up. It stops that
    // version being re-fetched on every question (review on #171).
    attemptedAt: v.optional(v.number()),
  }).index("by_name_version", ["name", "version"]),

  // Long one-off jobs that convex/afterDeploy.ts starts by itself after a
  // merge, so a deploy never waits on someone remembering a command. One row
  // per job: `heartbeatAt` is written by every run of the job's chain, so a
  // chain that died (a crash between runs) is restarted by the next deploy
  // instead of being taken for one still running.
  backgroundJobs: defineTable({
    name: v.string(),
    state: v.union(v.literal("running"), v.literal("done")),
    startedAt: v.number(),
    heartbeatAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_name", ["name"]),

  // Each member's official social media accounts and website, one row per
  // member: suggested daily by the congress-legislators project plus our
  // reviewed fixes, and confirmed against the member's own .gov website
  // (convex/memberAccounts.ts). A member who leaves office keeps
  // their row with `inOffice: false`, and no page shows their accounts: official
  // accounts are archived or handed on when a member leaves.
  memberAccounts: defineTable({
    bioguideId: v.string(),
    name: v.string(),
    chamber: v.union(v.literal("house"), v.literal("senate")),
    state: v.string(),
    party: v.optional(v.string()),
    district: v.optional(v.number()),
    inOffice: v.boolean(),
    officialWebsiteUrl: v.optional(v.string()),
    // At most one per platform (four), so the list is bounded.
    accounts: v.array(
      v.object({
        platform: v.union(
          v.literal("x"),
          v.literal("facebook"),
          v.literal("instagram"),
          v.literal("youtube"),
        ),
        label: v.string(),
        url: v.string(),
        source: v.union(v.literal("congress-legislators"), v.literal("override")),
        proofUrl: v.optional(v.string()),
        // When the member's own official website was last seen linking this
        // exact account, and what to show for it: the account's address (for
        // YouTube, the exact form the site linked: channel id, @handle, /user/
        // or /c/) and its label. Absent = not confirmed, and no page shows
        // it: the file suggests accounts, the member's own .gov site confirms.
        confirmedAt: v.optional(v.string()),
        shown: v.optional(v.object({ url: v.string(), label: v.string() })),
      }),
    ),
    // The last check of the member's official website (checkSites). `links`
    // is every social account that page links, kept for the review list.
    siteCheck: v.optional(
      v.object({
        status: v.union(v.literal("ok"), v.literal("blocked"), v.literal("failed")),
        checkedAt: v.string(),
        lastOkAt: v.optional(v.string()),
        links: v.array(v.string()),
      }),
    ),
    // Overrides for this member that the source file has caught up with
    // ("redundant") or moved past ("stale"), from the latest sync, for
    // `reviewList`. Shown nowhere: the overrides still apply. At most one per
    // platform (four).
    overrideFindings: v.optional(
      v.array(
        v.object({
          platform: v.union(
            v.literal("x"),
            v.literal("facebook"),
            v.literal("instagram"),
            v.literal("youtube"),
          ),
          status: v.union(v.literal("redundant"), v.literal("stale")),
          // The source's account on that platform that day, "" for none.
          sourceUrl: v.string(),
        }),
      ),
    ),
    // `recordFingerprint` of the suggested accounts, so a sync rewrites only
    // rows that changed, and `changedAt` says when this member's row last did.
    fingerprint: v.string(),
    changedAt: v.string(),
  }).index("by_bioguideId", ["bioguideId"]),

  // The teacher sign-up test (/teachers, convex/teacherSignups.ts): one row per
  // time the form was sent, never changed afterwards. The form is public and
  // anyone can type any address, so a second send for an email is a new row,
  // not a replacement: nobody can erase a teacher's answers. The
  // email and school live here and nowhere else: never in PostHog events,
  // replays or emails. Read by the owner's scheduled check through
  // `teacherSignups:listSince`; kept until the owner deletes them or a teacher
  // asks (hi@billsincongress.com).
  teacherSignups: defineTable({
    email: v.string(),
    school: v.string(),
    level: levelValidator,
    students: studentsValidator,
    // At most the four tools on the form, so the list is bounded.
    wants: v.array(wantValidator),
    wouldPay: wouldPayValidator,
    source: sourceValidator,
    // The school platform the visit came from, when it came from one.
    schoolSite: v.optional(schoolSiteValidator),
    // When this row was sent.
    sentAt: v.number(),
  })
    .index("by_email", ["email", "sentAt"])
    .index("by_sentAt", ["sentAt"]),

  // What a page shows of each `memberAccounts` row: `officialAccounts`'
  // answer, written by a trigger whenever the row is (convex/functions.ts).
  // `shown` is null for a member out of office. ~0.3 KB where the full row,
  // with its fingerprint, site check and every suggested account, is ~1.8 KB;
  // a bill page reads one per sponsor and shown cosponsor.
  memberShownAccounts: defineTable({
    bioguideId: v.string(),
    shown: v.union(
      v.null(),
      v.object({
        accounts: v.array(
          v.object({
            platform: v.union(
              v.literal("x"),
              v.literal("facebook"),
              v.literal("instagram"),
              v.literal("youtube"),
            ),
            label: v.string(),
            url: v.string(),
            source: v.union(v.literal("congress-legislators"), v.literal("override")),
          }),
        ),
        officialWebsiteUrl: v.union(v.string(), v.null()),
      }),
    ),
  }).index("by_bioguideId", ["bioguideId"]),
});
