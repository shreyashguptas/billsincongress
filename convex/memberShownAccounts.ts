/**
 * `memberShownAccounts`: what a page shows of each `memberAccounts` row, so a
 * page reads ~0.3 KB per member instead of the ~1.8 KB row (its fingerprint,
 * last site check and every suggested account, none of which a page shows).
 *
 * A bill page reads one for its sponsor and one for each cosponsor it shows:
 * 7.9 KB of the ~22 KB a bill page read (every bill in the production copy,
 * Dec 2026), the largest single part. "Show all" cosponsors and member pages
 * read the same helper.
 *
 * KEPT IN STEP by a trigger on `memberAccounts` (convex/functions.ts), so the
 * row is rewritten in the same transaction as the one it is read from. A
 * member with no row here (before the one-time `fill`, or a row written by a
 * mutation the trigger does not wrap) is read from `memberAccounts` as before:
 * the answer is the same either way, only its cost differs.
 */
import { v } from "convex/values";
import type { GenericMutationCtx, WithoutSystemFields } from "convex/server";
import { internalMutation } from "./_generated/server";
import type { DataModel, Doc } from "./_generated/dataModel";

/** The `backgroundJobs` row of the one-time fill; `done` once it has run. */
export const MEMBER_SHOWN_ACCOUNTS_FILL = "member-shown-accounts-fill";

/** Far above the ~540 members in office. */
const MAX_MEMBERS = 2000;

export type ShownAccounts = WithoutSystemFields<Doc<"memberShownAccounts">>["shown"];

/**
 * What a page shows for a `memberAccounts` row: null for a member out of
 * office (their official accounts are archived or handed on), else only the
 * accounts the latest successful look at the member's own site confirmed,
 * with the address it showed, plus the website.
 */
export function shownAccountsOf(row: Doc<"memberAccounts">): ShownAccounts {
  if (!row.inOffice) return null;
  // A confirmation from any earlier look is not shown, whatever else happened.
  const lastOkAt = row.siteCheck?.lastOkAt;
  return {
    accounts: row.accounts
      .filter((a) => a.confirmedAt && a.shown && lastOkAt && a.confirmedAt === lastOkAt)
      .map(({ platform, shown, source }) => ({ platform, label: shown!.label, url: shown!.url, source })),
    officialWebsiteUrl: row.officialWebsiteUrl ?? null,
  };
}

type WriterCtx = Pick<GenericMutationCtx<DataModel>, "db">;

/** Make the stored row match `row` (null: it was deleted). Writes only on a difference. */
export async function writeShownAccounts(
  ctx: WriterCtx,
  bioguideId: string,
  row: Doc<"memberAccounts"> | null,
) {
  const stored = await ctx.db
    .query("memberShownAccounts")
    .withIndex("by_bioguideId", (q) => q.eq("bioguideId", bioguideId))
    .unique();
  if (!row) {
    if (stored) await ctx.db.delete("memberShownAccounts", stored._id);
    return;
  }
  const shown = shownAccountsOf(row);
  if (!stored) await ctx.db.insert("memberShownAccounts", { bioguideId, shown });
  else if (!sameShown(stored.shown, shown)) await ctx.db.patch("memberShownAccounts", stored._id, { shown });
}

/**
 * Field by field: Convex stores an object's fields in its own order, not the
 * order they were written in, so comparing JSON strings would call every
 * stored row changed and rewrite it on each daily site check.
 */
export function sameShown(a: ShownAccounts, b: ShownAccounts): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.officialWebsiteUrl === b.officialWebsiteUrl &&
    a.accounts.length === b.accounts.length &&
    a.accounts.every(
      (x, i) =>
        x.platform === b.accounts[i].platform &&
        x.label === b.accounts[i].label &&
        x.url === b.accounts[i].url &&
        x.source === b.accounts[i].source,
    )
  );
}

/**
 * The one-time fill for the rows already stored: one mutation, ~1 MB read.
 * Started by `afterDeploy:run` until it has run once; safe to run again, and
 * run it by hand after changing `shownAccountsOf`, which rows already written
 * do not otherwise follow:
 *   pnpm exec convex run --deployment industrious-llama-331 memberShownAccounts:fill '{}'
 
 */
export const fill = internalMutation({
  args: {},
  returns: v.object({ members: v.number() }),
  handler: async (ctx) => {
    const rows = await ctx.db.query("memberAccounts").take(MAX_MEMBERS);
    for (const row of rows) await writeShownAccounts(ctx, row.bioguideId, row);
    const now = Date.now();
    const job = await ctx.db
      .query("backgroundJobs")
      .withIndex("by_name", (q) => q.eq("name", MEMBER_SHOWN_ACCOUNTS_FILL))
      .unique();
    const done = { state: "done" as const, heartbeatAt: now, finishedAt: now };
    if (job) await ctx.db.patch("backgroundJobs", job._id, done);
    else await ctx.db.insert("backgroundJobs", { name: MEMBER_SHOWN_ACCOUNTS_FILL, startedAt: now, ...done });
    return { members: rows.length };
  },
});
