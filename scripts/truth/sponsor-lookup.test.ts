/**
 * The indexed sponsor lookup (convex/sponsorLookup.ts) against the old full
 * read, on every member of every Congress in the production copy.
 *
 * The lookup only pays off if it gives the SAME answer: the same member rows,
 * in the same order, and the same spellings in the same order (the list reads
 * the surname index in that order, so a different order can change a capped
 * page). This asks both for every name every member answers to, in every
 * Congress we hold, so a current member, a member found by a spelling, and a
 * former member found through another Congress's id are all covered by real
 * rows rather than three invented ones.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CACHE_MISSING_MESSAGE,
  FakeDb,
  TRUTH_CACHE_SKIP_EXIT,
  cacheAvailable,
  derivedSponsorNames,
  parseSchema,
  truthCacheRequired,
  type Row,
} from "./fakedb";
import { legacySponsorRequest, sponsorRequestFor } from "../../convex/sponsorLookup";

if (!cacheAvailable()) {
  console.log(`sponsor-lookup.test.ts — ${CACHE_MISSING_MESSAGE}`);
  process.exit(truthCacheRequired() ? 1 : TRUTH_CACHE_SKIP_EXIT);
}

const read = (name: string): Row[] =>
  readFileSync(join(".truth-cache", `${name}.jsonl`), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const sponsors = read("congressSponsors");
const stats = read("congressStats");
const congresses = [...new Set(sponsors.map((r) => r.congress as number))].sort();

const lookupRows = () => derivedSponsorNames(sponsors);

const schema = parseSchema(readFileSync("convex/schema.ts", "utf8"));
const ctx = { db: new FakeDb({ congressSponsors: sponsors, congressStats: stats, congressSponsorNames: lookupRows() }, schema) };
const emptyCtx = { db: new FakeDb({ congressSponsors: sponsors, congressStats: stats, congressSponsorNames: [] }, schema) };

const shape = (r: Awaited<ReturnType<typeof legacySponsorRequest>>) => ({
  rows: r.rows.map((row) => row._id),
  spellings: r.spellings,
  nameKeys: [...r.nameKeys].sort(),
  bioguides: [...r.bioguides].sort(),
});

async function main() {
  const names = new Set<string>();
  for (const row of sponsors) {
    names.add(row.sponsorName);
    for (const s of row.spellings ?? []) names.add(s);
  }
  // Names nobody answers to, and the same member twice in one filter.
  const requests: string[][] = [...names].map((n) => [n]);
  requests.push(["Nobody Atall"], [""], ["  jacky   ROSEN "], ["Jacky Rosen", "Jacklyn Rosen"], ["Patrick Leahy", "Nobody Atall"]);

  let compared = 0;
  let viaOtherCongress = 0;
  const failures: string[] = [];
  for (const congress of congresses) {
    for (const request of requests) {
      const legacy = shape(await legacySponsorRequest(ctx as never, congress, request));
      const indexed = await sponsorRequestFor(ctx as never, congress, request);
      assert.ok(indexed, "a non-empty request resolves");
      try {
        assert.deepEqual(shape(indexed), legacy);
      } catch {
        if (failures.length < 10) failures.push(`${congress} ${JSON.stringify(request)}`);
      }
      if (legacy.rows.length > 0 && !request.some((n) => sponsors.some((r) => r.congress === congress && r.sponsorName === n))) {
        viaOtherCongress++;
      }
      compared++;
    }
  }
  assert.deepEqual(failures, [], `indexed lookup differs from the full read for ${failures.length}+ requests`);

  // An unwritten lookup falls back to the full read, so it can never answer
  // from half a lookup.
  const fallback = await sponsorRequestFor(emptyCtx as never, congresses.at(-1)!, ["Jacky Rosen"]);
  assert.deepEqual(shape(fallback!), shape(await legacySponsorRequest(ctx as never, congresses.at(-1)!, ["Jacky Rosen"])));

  assert.ok(viaOtherCongress > 0, "sanity: some requests resolve through a spelling or another Congress");
  console.log(
    `sponsor-lookup.test.ts — ${compared} requests across ${congresses.length} Congresses identical to the full read ` +
      `(${viaOtherCongress} matched by a spelling or another Congress's id)`,
  );
}

main().catch((err) => {
  console.error(`sponsor-lookup.test.ts — FAILED\n${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
