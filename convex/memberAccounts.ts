/**
 * Members' official social media accounts: suggested by a volunteer file,
 * confirmed by the member's own government website.
 *
 * No government source lists members' social media. So two steps, daily:
 *
 * 1. `sync` (07:40 UTC) copies the congress-legislators project's two YAML
 *    files (current members, and their social media) from its main branch
 *    (`SOURCE_BASE`), joins them in convex/memberAccountsParse.ts, applies our
 *    reviewed fixes (convex/memberAccountOverrides.ts), and writes the
 *    SUGGESTED accounts to `memberAccounts`, only the rows that changed.
 * 2. `checkSites` (08:10 UTC) fetches each member's official .house.gov or
 *    .senate.gov home page and marks an account confirmed only when that page
 *    links that exact account (convex/memberAccountsVerify.ts).
 *
 * A page shows an account only once it is confirmed (`officialAccounts`).
 * senate.gov refuses automated visits from some networks; a blocked or failed
 * check leaves the last result alone, and a confirmation not renewed by a
 * successful check for 30 days lapses.
 *
 * A download that looks broken is not written at all (`safetyProblem`), so a
 * truncated or reshaped file can never wipe the table; the run logs a warning
 * and yesterday's copy stays. When a person has looked and the change is
 * real, run it once with `force`:
 *
 *   pnpm exec convex run --prod memberAccounts:sync '{"force":true}'
 *
 * Accounts the member's site does not confirm, and the accounts it links
 * instead, are listed by `reviewList` for a person to check, with the
 * overrides the source has caught up with or moved past:
 *
 *   pnpm exec convex run --prod memberAccounts:reviewList '{}'
 *
 * One PostHog log line per run of each step, counts and bioguide ids only
 * (documentation/analytics.md, "PostHog Logs").
 */
import { v, type Infer } from "convex/values";
import { parse as parseYaml } from "yaml";
import { internalAction, internalQuery, type QueryCtx } from "./_generated/server";
// Wrapped, so every write to `memberAccounts` rewrites the row pages read
// (`memberShownAccounts`, convex/functions.ts) in the same transaction.
import { internalMutation } from "./functions";
import { shownAccountsOf } from "./memberShownAccounts";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { MAX_STRING_LENGTH, scheduleLog } from "./posthogLogs";
import { ACCOUNT_OVERRIDES } from "./memberAccountOverrides";
import {
  buildMemberRecords,
  idListAttribute,
  overrideReport,
  recordFingerprint,
  safetyProblem,
  type MemberAccount,
  type OverrideReport,
} from "./memberAccountsParse";
import { checkOfficialSite, confirmOnPage, type SiteCheck } from "./memberAccountsVerify";

/**
 * The congress-legislators project's own data files, as merged on its main
 * branch. Not its published copy (unitedstates.github.io): that is rebuilt by a
 * CI job which stopped on 2026-09-24 and still had not run on 2026-11-23, two
 * months and 13 merges later, ours (#1069) among them. Main is the same
 * maintainers' reviewed data, without waiting on that job.
 */
const SOURCE_BASE = "https://raw.githubusercontent.com/unitedstates/congress-legislators/main";
const FETCH_TIMEOUT_MS = 30_000;
/** Far above every member who has ever served since this table began. */
const MAX_ROWS = 5000;
/**
 * Official sites fetched at once by `checkSites`, each fetcher waiting
 * SITE_SPACING_MS between its sites: about two a second. At eight at a time
 * house.gov turned the checker away after about 400 sites on the first live
 * run (2 Nov 2026, every House member from Takano to Zinke), though each of
 * those sites answered normally one at a time.
 */
const SITE_CONCURRENCY = 2;
const SITE_SPACING_MS = 1000;
/**
 * Sites per `checkSites` run, written before the next run is scheduled. Two
 * at a time, a 20-second timeout and a second's spacing: 40 sites take at most
 * 7 minutes, inside an action's 10, even if every site hangs.
 */
const SITES_PER_RUN = 40;
/**
 * A site that turned the checker away is asked again this long after the
 * pass ends, at most SITE_RETRIES times: a refusal for asking too fast clears
 * when the asking stops.
 */
const SITE_RETRY_AFTER_MS = 20 * 60 * 1000;
const SITE_RETRIES = 2;
/** Links kept on a row for the review list; matching always uses every link. */
const MAX_STORED_LINKS = 200;
/** A confirmation lapses when no check has succeeded for this long. */
export const CONFIRMATION_LAPSES_MS = 30 * 24 * 60 * 60 * 1000;

const platformValidator = v.union(v.literal("x"), v.literal("facebook"), v.literal("instagram"), v.literal("youtube"));

const accountValidator = v.object({
  platform: platformValidator,
  label: v.string(),
  url: v.string(),
  source: v.union(v.literal("congress-legislators"), v.literal("override")),
  proofUrl: v.optional(v.string()),
});

const findingValidator = v.object({
  platform: platformValidator,
  status: v.union(v.literal("redundant"), v.literal("stale")),
  sourceUrl: v.string(),
});

const recordValidator = v.object({
  bioguideId: v.string(),
  name: v.string(),
  chamber: v.union(v.literal("house"), v.literal("senate")),
  state: v.string(),
  party: v.optional(v.string()),
  district: v.optional(v.number()),
  officialWebsiteUrl: v.optional(v.string()),
  accounts: v.array(accountValidator),
  overrideFindings: v.optional(v.array(findingValidator)),
});

const applyResult = v.object({
  written: v.boolean(),
  problem: v.optional(v.string()),
  members: v.number(),
  accounts: v.number(),
  added: v.number(),
  changed: v.number(),
  left: v.number(),
});

async function fetchYaml(file: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${SOURCE_BASE}/${file}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    // YAML 1.2's core schema: dates stay strings, as in the project's JSON.
    return parseYaml(await response.text());
  } finally {
    clearTimeout(timer);
  }
}

export const sync = internalAction({
  // checkSitesAfter: the first sync after a deploy (convex/afterDeploy.ts)
  // checks every site straight away instead of at the next 08:10 cron.
  args: { force: v.optional(v.boolean()), checkSitesAfter: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    let result: Infer<typeof applyResult>;
    let rejected = 0;
    let report: OverrideReport = { redundant: 0, stale: 0, redundantIds: [], staleIds: [] };
    try {
      const [current, social] = await Promise.all([
        fetchYaml("legislators-current.yaml"),
        fetchYaml("legislators-social-media.yaml"),
      ]);
      const built = buildMemberRecords(current, social, ACCOUNT_OVERRIDES);
      rejected = built.rejected;
      report = overrideReport(built.records);
      result = await ctx.runMutation(internal.memberAccounts.apply, {
        records: built.records,
        force: args.force ?? false,
        now: new Date().toISOString(),
      });
    } catch (error) {
      console.error("[member accounts] sync failed:", error);
      await scheduleLog(ctx, {
        level: "error",
        message: "member accounts sync failed",
        timestampMs: Date.now(),
        attributes: { error_kind: errorKind(error) },
      });
      return null;
    }

    if (!result.written) console.warn(`[member accounts] not written: ${result.problem}`);
    const redundantIds = idListAttribute(report.redundantIds, MAX_STRING_LENGTH);
    const staleIds = idListAttribute(report.staleIds, MAX_STRING_LENGTH);
    if (result.written && args.checkSitesAfter) {
      await ctx.scheduler.runAfter(0, internal.memberAccounts.checkSites, {});
    }
    await scheduleLog(ctx, {
      level: result.written ? "info" : "warn",
      message: result.written ? "member accounts synced" : "member accounts sync refused",
      timestampMs: Date.now(),
      attributes: {
        members: result.members,
        accounts: result.accounts,
        added: result.added,
        changed: result.changed,
        left: result.left,
        rejected,
        overrides: ACCOUNT_OVERRIDES.length,
        // Overrides to delete (the source now says the same) or to look at
        // (the source changed again), with their members' bioguide ids: as
        // many whole ids as a log attribute holds (`_truncated` when some
        // were left out; reviewList has them all).
        overrides_redundant: report.redundant,
        overrides_redundant_ids: redundantIds.text,
        overrides_redundant_ids_truncated: redundantIds.truncated,
        overrides_stale: report.stale,
        overrides_stale_ids: staleIds.text,
        overrides_stale_ids_truncated: staleIds.truncated,
        forced: args.force ?? false,
        ...(result.problem ? { problem: result.problem } : {}),
      },
    });
    return null;
  },
});

/** A fixed label, never the message: a fetch error can carry a long body. */
function errorKind(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "AbortError") return "timeout";
    if (/^legislators-[a-z-]+\.yaml: HTTP \d+$/.test(error.message)) return error.message;
    if (error.name === "YAMLParseError" || error instanceof SyntaxError) return "bad_yaml";
    if (/is not a list$/.test(error.message)) return "bad_shape";
    if (/^override for /.test(error.message)) return "bad_override";
  }
  return "other";
}

type StoredAccount = Doc<"memberAccounts">["accounts"][number];

/**
 * The suggested accounts, keeping a confirmation only for an account whose
 * link and label are unchanged, on an unchanged official website, confirmed
 * within the last 30 days. Anything else waits for the next site check.
 */
function carryConfirmations(
  next: MemberAccount[],
  previous: StoredAccount[],
  sameWebsite: boolean,
  nowMs: number,
): StoredAccount[] {
  if (!sameWebsite) return next;
  return next.map((a) => {
    const old = previous.find((p) => p.url === a.url && p.label === a.label);
    if (!old?.confirmedAt || !old.shown || nowMs - Date.parse(old.confirmedAt) > CONFIRMATION_LAPSES_MS) return a;
    return { ...a, confirmedAt: old.confirmedAt, shown: old.shown };
  });
}

/** An account with its confirmation removed. */
function unconfirmed({ confirmedAt: _c, shown: _s, ...account }: StoredAccount): StoredAccount {
  return account;
}

export const apply = internalMutation({
  args: { records: v.array(recordValidator), force: v.boolean(), now: v.string() },
  returns: applyResult,
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("memberAccounts").take(MAX_ROWS);
    const byId = new Map(existing.map((row) => [row.bioguideId, row]));
    const incomingIds = new Set(args.records.map((r) => r.bioguideId));

    // What a staying member loses is the signal of a broken file.
    let dropped = 0;
    for (const record of args.records) {
      const row = byId.get(record.bioguideId);
      if (!row?.inOffice) continue;
      const kept = new Set(record.accounts.map((a) => a.platform));
      dropped += row.accounts.filter((a) => !kept.has(a.platform)).length;
    }
    const accounts = args.records.reduce((sum, r) => sum + r.accounts.length, 0);
    const problem = safetyProblem({ members: args.records.length, accountsDroppedFromStayingMembers: dropped });
    const counts = { members: args.records.length, accounts, added: 0, changed: 0, left: 0 };
    if (problem && !args.force) return { written: false, problem, ...counts };

    for (const record of args.records) {
      const { bioguideId, ...rest } = record;
      const fingerprint = recordFingerprint(rest);
      const row = byId.get(bioguideId);
      if (!row) {
        await ctx.db.insert("memberAccounts", { bioguideId, ...rest, inOffice: true, fingerprint, changedAt: args.now });
        counts.added++;
      } else if (row.fingerprint !== fingerprint || !row.inOffice) {
        await ctx.db.replace("memberAccounts", row._id, {
          bioguideId,
          ...rest,
          accounts: carryConfirmations(
            rest.accounts,
            row.accounts,
            row.inOffice && row.officialWebsiteUrl === rest.officialWebsiteUrl,
            Date.parse(args.now),
          ),
          inOffice: true,
          ...(row.siteCheck ? { siteCheck: row.siteCheck } : {}),
          fingerprint,
          changedAt: args.now,
        });
        counts.changed++;
      }
    }
    for (const row of existing) {
      if (row.inOffice && !incomingIds.has(row.bioguideId)) {
        await ctx.db.patch("memberAccounts", row._id, { inOffice: false, changedAt: args.now });
        counts.left++;
      }
    }
    return { written: true, ...(problem ? { problem } : {}), ...counts };
  },
});

/** One page of in-office members' official websites, in a fixed order, for `checkSites`. */
export const sitesToCheck = internalQuery({
  // ids: only these members (a retry of the sites that turned the checker away).
  args: { offset: v.number(), limit: v.number(), ids: v.optional(v.array(v.string())) },
  returns: v.object({
    // suggested: how many accounts we hold for the member, to tell an empty page from one that has nothing to confirm.
    sites: v.array(v.object({ bioguideId: v.string(), url: v.string(), suggested: v.number() })),
    total: v.number(),
  }),
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("memberAccounts").withIndex("by_bioguideId").take(MAX_ROWS);
    const only = args.ids ? new Set(args.ids) : null;
    // House first: senate.gov refuses every automated visit, and a run of
    // refusals should never come before the House sites that do answer.
    const all = rows
      .filter((r) => r.inOffice && r.officialWebsiteUrl && (!only || only.has(r.bioguideId)))
      .sort((a, b) => (a.chamber === b.chamber ? 0 : a.chamber === "house" ? -1 : 1))
      .map((r) => ({ bioguideId: r.bioguideId, url: r.officialWebsiteUrl as string, suggested: r.accounts.length }));
    return { sites: all.slice(args.offset, args.offset + args.limit), total: all.length };
  },
});

/**
 * The start of each daily check: a member whose site has not been read
 * successfully for 30 days, or who has no official website, loses every
 * confirmation. Without this, a member the check no longer reaches would keep
 * old confirmations for ever.
 */
export const lapseStale = internalMutation({
  args: { now: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const nowMs = Date.parse(args.now);
    let lapsed = 0;
    const rows = await ctx.db.query("memberAccounts").take(MAX_ROWS);
    for (const row of rows) {
      if (!row.inOffice || !row.accounts.some((a) => a.confirmedAt)) continue;
      const lastOkAt = row.siteCheck?.lastOkAt;
      const stale = !row.officialWebsiteUrl || !lastOkAt || nowMs - Date.parse(lastOkAt) > CONFIRMATION_LAPSES_MS;
      if (!stale) continue;
      await ctx.db.patch("memberAccounts", row._id, { accounts: row.accounts.map(unconfirmed) });
      lapsed++;
    }
    return lapsed;
  },
});

const siteResultValidator = v.object({
  bioguideId: v.string(),
  status: v.union(v.literal("ok"), v.literal("blocked"), v.literal("failed")),
  links: v.array(v.string()),
});

/** Run `fn` over `items`, at most `limit` at a time, each worker pausing `spacingMs` between items. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
  spacingMs = 0,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    let first = true;
    while (next < items.length) {
      const i = next++;
      if (!first && spacingMs > 0) await new Promise((r) => setTimeout(r, spacingMs));
      first = false;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const totalsValidator = v.object({
  ok: v.number(),
  blocked: v.number(),
  // Of `blocked`, those refused with 429 Too Many Requests.
  rateLimited: v.optional(v.number()),
  failed: v.number(),
  confirmed: v.number(),
  unconfirmed: v.number(),
});

/**
 * Check every member's official site, a page of `SITES_PER_RUN` at a time:
 * each run fetches its page, writes the results, and schedules the next, so
 * a slow day can never run past an action's time limit with nothing written.
 *
 * The sites that turned the checker away, or came back linking no account
 * though we hold some for the member, are carried along (`blockedIds`) and
 * asked again SITE_RETRY_AFTER_MS after the pass ends, up to SITE_RETRIES
 * times (`retry` counts them; a retry pass reads only `ids`).
 */
export const checkSites = internalAction({
  args: {
    offset: v.optional(v.number()),
    now: v.optional(v.string()),
    totals: v.optional(totalsValidator),
    retry: v.optional(v.number()),
    ids: v.optional(v.array(v.string())),
    blockedIds: v.optional(v.array(v.string())),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const offset = args.offset ?? 0;
    const retry = args.retry ?? 0;
    const now = args.now ?? new Date().toISOString();
    const totals = args.totals ?? { ok: 0, blocked: 0, rateLimited: 0, failed: 0, confirmed: 0, unconfirmed: 0 };
    const blockedIds = [...(args.blockedIds ?? [])];
    if (offset === 0 && retry === 0) await ctx.runMutation(internal.memberAccounts.lapseStale, { now });

    const { sites, total } = await ctx.runQuery(internal.memberAccounts.sitesToCheck, {
      offset,
      limit: SITES_PER_RUN,
      ...(args.ids ? { ids: args.ids } : {}),
    });
    const checks = await mapLimit(
      sites,
      SITE_CONCURRENCY,
      async (site) => {
        const check = await checkOfficialSite(site.url);
        // A page that links no account at all, for a member we hold accounts
        // for, is not trusted as the member's word: on the first live run
        // Rep. Stansbury's page came back without its links and hid both her
        // accounts, though it links them. Counted as failed (earlier
        // confirmations stand until they lapse) and asked again with the
        // refused sites. A member whose site truly links nothing is retried
        // for nothing, which costs two fetches a day.
        const empty = check.status === "ok" && check.links.length === 0 && site.suggested > 0;
        return { bioguideId: site.bioguideId, ...check, ...(empty ? { status: "failed" as const, empty: true } : {}) };
      },
      SITE_SPACING_MS,
    );
    const results = checks.map(({ bioguideId, status, links }) => ({ bioguideId, status, links }));
    if (results.length > 0) {
      const written = await ctx.runMutation(internal.memberAccounts.recordSiteChecks, { results, now });
      totals.confirmed += written.confirmed;
      totals.unconfirmed += written.unconfirmed;
    }
    for (const c of checks) {
      totals[c.status]++;
      if (c.status === "blocked" || ("empty" in c && c.empty)) blockedIds.push(c.bioguideId);
      if (c.rateLimited) totals.rateLimited = (totals.rateLimited ?? 0) + 1;
    }

    if (offset + SITES_PER_RUN < total) {
      await ctx.scheduler.runAfter(0, internal.memberAccounts.checkSites, {
        offset: offset + SITES_PER_RUN,
        now,
        totals,
        retry,
        blockedIds,
        ...(args.ids ? { ids: args.ids } : {}),
      });
      return null;
    }
    const sitesChecked = totals.ok + totals.blocked + totals.failed;
    await scheduleLog(ctx, {
      level: totals.failed > sitesChecked / 10 ? "warn" : "info",
      message: "member sites checked",
      timestampMs: Date.now(),
      attributes: {
        pass: retry === 0 ? "first" : `retry ${retry}`,
        sites: sitesChecked,
        ok: totals.ok,
        blocked: totals.blocked,
        rate_limited: totals.rateLimited ?? 0,
        failed: totals.failed,
        accounts_confirmed: totals.confirmed,
        accounts_unconfirmed: totals.unconfirmed,
      },
    });
    if (blockedIds.length > 0 && retry < SITE_RETRIES) {
      // A fresh `now`: a retry's results are dated when it ran.
      await ctx.scheduler.runAfter(SITE_RETRY_AFTER_MS, internal.memberAccounts.checkSites, {
        retry: retry + 1,
        ids: blockedIds,
      });
    }
    return null;
  },
});

export const recordSiteChecks = internalMutation({
  args: { results: v.array(siteResultValidator), now: v.string() },
  returns: v.object({ confirmed: v.number(), unconfirmed: v.number() }),
  handler: async (ctx, args) => {
    const totals = { confirmed: 0, unconfirmed: 0 };
    const nowMs = Date.parse(args.now);
    for (const result of args.results) {
      const row = await ctx.db
        .query("memberAccounts")
        .withIndex("by_bioguideId", (q) => q.eq("bioguideId", result.bioguideId))
        .unique();
      if (!row) continue;
      let accounts: StoredAccount[];
      let lastOkAt = row.siteCheck?.lastOkAt;
      if (result.status === "ok") {
        const page = new Set(result.links);
        accounts = row.accounts.map((stored) => {
          const a = unconfirmed(stored);
          const shown = confirmOnPage(page, a);
          return shown ? { ...a, confirmedAt: args.now, shown } : a;
        });
        lastOkAt = args.now;
      } else if (!lastOkAt || nowMs - Date.parse(lastOkAt) > CONFIRMATION_LAPSES_MS) {
        // No successful look at the site for a month: nothing stays confirmed.
        accounts = row.accounts.map(unconfirmed);
      } else {
        accounts = row.accounts;
      }
      for (const a of accounts) {
        if (a.confirmedAt) totals.confirmed++;
        else totals.unconfirmed++;
      }
      await ctx.db.patch("memberAccounts", row._id, {
        accounts,
        siteCheck: {
          status: result.status,
          checkedAt: args.now,
          ...(lastOkAt ? { lastOkAt } : {}),
          links: result.status === "ok" ? result.links.slice(0, MAX_STORED_LINKS) : (row.siteCheck?.links ?? []),
        },
      });
    }
    return totals;
  },
});

/**
 * For a person: every in-office member whose site check did not confirm an
 * account, with what their site links on that platform instead, and every
 * member with an override the source file has caught up with ("redundant":
 * delete it) or moved past ("stale": the source carries a different account
 * from both ours and the one ours replaced), with the source's account and what
 * the member's site links. A fix goes in convex/memberAccountOverrides.ts,
 * citing the member's site.
 */
export const reviewList = internalQuery({
  args: {},
  returns: v.array(
    v.object({
      bioguideId: v.string(),
      name: v.string(),
      chamber: v.string(),
      site: v.string(),
      siteStatus: v.string(),
      unconfirmed: v.array(v.object({ platform: v.string(), url: v.string(), siteLinks: v.array(v.string()) })),
      overrides: v.array(
        v.object({ platform: v.string(), status: v.string(), sourceUrl: v.string(), siteLinks: v.array(v.string()) }),
      ),
    }),
  ),
  handler: async (ctx) => {
    const rows = await ctx.db.query("memberAccounts").take(MAX_ROWS);
    const siteLinks = (r: (typeof rows)[number], platform: string) =>
      (r.siteCheck?.links ?? []).filter((key) => key.startsWith(`${platform}:`));
    return rows
      .filter((r) => r.inOffice && (r.accounts.some((a) => !a.confirmedAt) || (r.overrideFindings ?? []).length > 0))
      .map((r) => ({
        bioguideId: r.bioguideId,
        name: r.name,
        chamber: r.chamber,
        site: r.officialWebsiteUrl ?? "",
        siteStatus: r.siteCheck?.status ?? "never checked",
        unconfirmed: r.accounts
          .filter((a) => !a.confirmedAt)
          .map((a) => ({ platform: a.platform, url: a.url, siteLinks: siteLinks(r, a.platform) })),
        overrides: (r.overrideFindings ?? []).map((f) => ({
          platform: f.platform,
          status: f.status,
          sourceUrl: f.sourceUrl,
          siteLinks: siteLinks(r, f.platform),
        })),
      }));
  },
});

export interface OfficialAccounts {
  bioguideId: string;
  /** Only the accounts the member's own official website links. */
  accounts: MemberAccount[];
  officialWebsiteUrl: string | null;
}

/**
 * A member's confirmed accounts for a page, or null when we have no row or
 * they are no longer in office (their official accounts are archived or
 * handed on).
 */
export async function officialAccounts(
  ctx: QueryCtx,
  bioguideId: string | undefined,
): Promise<OfficialAccounts | null> {
  if (!bioguideId) return null;
  // The slim copy of what a page shows (~0.3 KB), written with the row; the
  // full row (~1.8 KB) only for a member it has not been written for yet.
  const slim = await ctx.db
    .query("memberShownAccounts")
    .withIndex("by_bioguideId", (q) => q.eq("bioguideId", bioguideId))
    .unique();
  const shown = slim
    ? slim.shown
    : await ctx.db
        .query("memberAccounts")
        .withIndex("by_bioguideId", (q) => q.eq("bioguideId", bioguideId))
        .unique()
        .then((row) => (row ? shownAccountsOf(row) : null));
  if (!shown) return null;
  // Fields named in page order: a stored row's come back in Convex's order.
  return {
    bioguideId,
    accounts: shown.accounts.map((a) => ({ platform: a.platform, label: a.label, url: a.url, source: a.source })),
    officialWebsiteUrl: shown.officialWebsiteUrl,
  };
}
