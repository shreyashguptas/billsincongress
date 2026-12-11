/**
 * Who a sponsor filter on /bills means, read through an index instead of by
 * reading every member.
 *
 * WHY. `bills.list` and `bills.listCount` both resolve a sponsor filter before
 * they read a single bill. They used to read every `congressSponsors` row of the
 * Congress (about 550 rows, 144 KB) and, for a name the Congress never uses,
 * every row of every Congress (about 2,200 rows, 489 KB). Crawlers request
 * `/bills?sponsor=<member>` about 3,000 times a day, so a former member's page
 * cost about 1 MB of database reads to show no bills at all (measured on
 * production, 2026-12-11). That was the largest share of the Convex bill.
 *
 * HOW. `congressSponsorNames` holds one row per name a member row answers to
 * (`nameKey` of its shown name and each spelling), written with the rows in
 * mutations.writeCongressSponsors. A filter reads the rows for the names it
 * holds, then the member rows they point at, and gives exactly those to
 * resolveSponsorRequest. That function only ever keeps rows whose names match
 * the request, or whose member id was matched in another Congress, so handing it
 * those rows alone gives the same answer as handing it all of them; the
 * equivalence test (sponsorLookup.test.ts) checks it against every member.
 *
 * Until every Congress's names are written (afterDeploy.run starts
 * writeMissingNames on the deploy that ships this), the filter reads the rows
 * the old way, so a sponsor page is never answered from a half-built lookup.
 */
import type { QueryCtx } from "./_generated/server";
import { internalMutation } from "./functions";
import type { Doc } from "./_generated/dataModel";
import { nameKey, resolveSponsorRequest, type SponsorRequest } from "./catalog/sponsorName";

type SponsorRowInput = Pick<Doc<"congressSponsors">, "sponsorName" | "sponsorBioguideId" | "spellings">;

/** The lookup rows for one Congress's member rows: one per distinct name of each row. */
export function sponsorNameRows(
  congress: number,
  rows: Iterable<SponsorRowInput>,
): Array<Omit<Doc<"congressSponsorNames">, "_id" | "_creationTime">> {
  const out: Array<Omit<Doc<"congressSponsorNames">, "_id" | "_creationTime">> = [];
  for (const row of rows) {
    const keys = new Set(
      [row.sponsorName, ...(row.spellings ?? [])].map(nameKey).filter((key) => key.length > 0),
    );
    for (const key of keys) {
      out.push({
        nameKey: key,
        congress,
        sponsorName: row.sponsorName,
        sponsorBioguideId: row.sponsorBioguideId,
      });
    }
  }
  return out;
}

/** Most rows one name can point at: two members sharing a name, in each Congress. */
const MAX_ROWS_PER_NAME = 200;
/** Most member rows read for one shown name in one Congress (two "Robert Menendez"). */
const MAX_ROWS_PER_SHOWN_NAME = 20;
/** The old reads' cap, kept for the fallback. */
const LEGACY_SCAN = 10000;

const namesOf = (row: SponsorRowInput) => [row.sponsorName, ...(row.spellings ?? [])];

/**
 * Who `names` mean in `congress`: the same answer the old full read gave
 * (`legacySponsorRequest`), from the rows those names point at.
 */
export async function sponsorRequestFor(
  ctx: QueryCtx,
  congress: number,
  names: string[] | undefined,
): Promise<SponsorRequest<Doc<"congressSponsors">> | null> {
  if (!names || names.length === 0) return null;

  if (!(await lookupComplete(ctx, congress))) return legacySponsorRequest(ctx, congress, names);

  const wanted = [...new Set(names.map(nameKey))];
  const hits = (
    await Promise.all(
      wanted.map((key) =>
        ctx.db
          .query("congressSponsorNames")
          .withIndex("by_name_key", (q) => q.eq("nameKey", key))
          .take(MAX_ROWS_PER_NAME),
      ),
    )
  ).flat();

  // This Congress's rows the names point at.
  const shownHere = [...new Set(hits.filter((h) => h.congress === congress).map((h) => h.sponsorName))];
  const rowsHere = new Map<string, Doc<"congressSponsors">>();
  for (const rows of await Promise.all(shownHere.map((shown) => rowsByShownName(ctx, congress, shown)))) {
    for (const row of rows) rowsHere.set(row._id, row);
  }

  // The old read asked the other Congresses only when this one left a name
  // unmatched; asked or not, they can only add members found by id.
  const covered = wanted.every((key) =>
    [...rowsHere.values()].some((row) => namesOf(row).some((n) => nameKey(n) === key)),
  );
  if (covered) return resolveSponsorRequest(inIndexOrder(rowsHere), names);

  const elsewhere = hits.filter((h) => h.congress !== congress);
  const ids = [...new Set(elsewhere.flatMap((h) => (h.sponsorBioguideId ? [h.sponsorBioguideId] : [])))];
  for (const rows of await Promise.all(ids.map((id) => rowsByBioguide(ctx, congress, id)))) {
    for (const row of rows) rowsHere.set(row._id, row);
  }
  // Each lookup row stands in for the other Congress's member row: it carries
  // the name that matched and the member id, which is all
  // resolveSponsorRequest reads from those rows.
  const otherCongresses = elsewhere.map((h) => ({
    sponsorName: h.nameKey,
    sponsorBioguideId: h.sponsorBioguideId,
  }));
  return resolveSponsorRequest(inIndexOrder(rowsHere), names, otherCongresses);
}

/**
 * The rows in the order the old `by_congress` read returned them (one Congress,
 * then creation time). resolveSponsorRequest keeps that order in `rows` and
 * `spellings`, and the list reads the surname index in spelling order, so a
 * different order could change which bills fill a capped page.
 */
function inIndexOrder(rows: Map<string, Doc<"congressSponsors">>): Doc<"congressSponsors">[] {
  return [...rows.values()].sort((a, b) => a._creationTime - b._creationTime);
}

/**
 * Whether every Congress that has member rows has its names written. A former
 * member is found through the other Congresses' names, so one Congress without
 * them would answer differently from the old read; until all are written the
 * filter reads the old way. About a dozen tiny index reads.
 */
async function lookupComplete(ctx: QueryCtx, asked: number): Promise<boolean> {
  const stats = await ctx.db.query("congressStats").take(100);
  // The asked Congress too: its stats row may not be written yet.
  const congresses = [...new Set([asked, ...stats.map((s) => s.congress)])];
  const states = await Promise.all(
    congresses.map(async (congress) => {
      const [member, name] = await Promise.all([
        ctx.db
          .query("congressSponsors")
          .withIndex("by_congress", (q) => q.eq("congress", congress))
          .first(),
        ctx.db
          .query("congressSponsorNames")
          .withIndex("by_congress", (q) => q.eq("congress", congress))
          .first(),
      ]);
      return member === null || name !== null;
    }),
  );
  return states.every(Boolean);
}

/**
 * Writes the names of every Congress whose member rows have none: the one-time
 * fill after this ships (afterDeploy.run starts it on every deploy, and it does
 * nothing once they are written). Reads each such Congress's member rows once;
 * from then on writeCongressSponsors keeps the names with the rows.
 */
export const writeMissingNames = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ congresses: number[] }> => {
    const stats = await ctx.db.query("congressStats").take(100);
    const written: number[] = [];
    for (const congress of [...new Set(stats.map((s) => s.congress))]) {
      const hasNames = await ctx.db
        .query("congressSponsorNames")
        .withIndex("by_congress", (q) => q.eq("congress", congress))
        .first();
      if (hasNames) continue;
      const rows = await ctx.db
        .query("congressSponsors")
        .withIndex("by_congress", (q) => q.eq("congress", congress))
        .take(LEGACY_SCAN);
      if (rows.length === 0) continue;
      for (const row of sponsorNameRows(congress, rows)) {
        await ctx.db.insert("congressSponsorNames", row);
      }
      written.push(congress);
    }
    return { congresses: written };
  },
});

function rowsByShownName(ctx: QueryCtx, congress: number, sponsorName: string) {
  return ctx.db
    .query("congressSponsors")
    .withIndex("by_congress_and_name", (q) => q.eq("congress", congress).eq("sponsorName", sponsorName))
    .take(MAX_ROWS_PER_SHOWN_NAME);
}

function rowsByBioguide(ctx: QueryCtx, congress: number, id: string) {
  return ctx.db
    .query("congressSponsors")
    .withIndex("by_congress_and_bioguide", (q) => q.eq("congress", congress).eq("sponsorBioguideId", id))
    .take(MAX_ROWS_PER_SHOWN_NAME);
}

/**
 * The old read: every member row of the Congress, and of every Congress when a
 * name is not used here. Kept for a Congress whose lookup is not written yet,
 * and as the reference the equivalence test compares against.
 */
export async function legacySponsorRequest(
  ctx: QueryCtx,
  congress: number,
  names: string[],
): Promise<SponsorRequest<Doc<"congressSponsors">>> {
  const rows = await ctx.db
    .query("congressSponsors")
    .withIndex("by_congress", (q) => q.eq("congress", congress))
    .take(LEGACY_SCAN);
  const request = resolveSponsorRequest(rows, names);
  const covered = names.every((name) =>
    request.rows.some((row) => namesOf(row).some((n) => nameKey(n) === nameKey(name))),
  );
  if (covered) return request;
  const everywhere = await ctx.db.query("congressSponsors").take(LEGACY_SCAN);
  return resolveSponsorRequest(
    rows,
    names,
    everywhere.filter((row) => row.congress !== congress),
  );
}
