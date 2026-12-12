/**
 * What a congressional measure type actually is (defect D14).
 *
 * Congress numbers eight kinds of measure, and only two of them are bills. Our
 * totals count all eight: congressStats.totalCount for the 119th is 18,476,
 * of which 2,500 are simple and concurrent resolutions that can never become
 * law. Handing that number to the model under the word "bills" produced answers
 * that were wrong by ~3,000 with a citation attached.
 *
 * The single-measure half of this problem was fixed in 3fb72f4 ("Stop the
 * assistant calling resolutions bills"). This is the aggregate half.
 *
 * Pure module (no Convex imports) so it carries unit tests.
 */

export type MeasureClass = "bill" | "joint_resolution" | "concurrent_resolution" | "simple_resolution";

/**
 * Simple and concurrent resolutions are never presented to the President.
 * A concurrent resolution passes both chambers and still is not law — it is
 * how Congress talks to itself (budget resolutions, adjournment, sense-of-
 * Congress). A simple resolution binds one chamber only (rules, committee
 * assignments, honorifics).
 *
 * A Map, not an object literal: a plain object inherits Object.prototype, so
 * CLASSES["constructor"] returns a function and CLASSES["__proto__"] an object.
 * Both slipped past `?? null` and made measureClass return something that is
 * not a MeasureClass, and measureNoun return undefined — which reaches a reader
 * as the word "undefined". Every unrecognised string must take the null path.
 */
const CLASSES = new Map<string, MeasureClass>([
  ["hr", "bill"],
  ["s", "bill"],
  ["hjres", "joint_resolution"],
  ["sjres", "joint_resolution"],
  ["hconres", "concurrent_resolution"],
  ["sconres", "concurrent_resolution"],
  ["hres", "simple_resolution"],
  ["sres", "simple_resolution"],
]);

const NOUNS: Record<MeasureClass, string> = {
  bill: "bill",
  joint_resolution: "joint resolution",
  concurrent_resolution: "concurrent resolution",
  simple_resolution: "simple resolution",
};

/**
 * Callers pass either `billType` ("hconres") or `billTypeLabel` ("H.Con.Res.") —
 * both live on the same row and are easy to confuse. Stripping dots, spaces and
 * case means the printed form classifies correctly instead of returning null and
 * making the model say "unknown measure type" about an ordinary resolution.
 */
function normalise(billType: string): string {
  return billType.toLowerCase().replace(/[.\s]/g, "");
}

/** null for anything Congress does not number, so callers can say so rather than guess. */
export function measureClass(billType: string): MeasureClass | null {
  return CLASSES.get(normalise(billType)) ?? null;
}

/** True for hr and s only — what an ordinary reader means by "a bill". */
export function isBill(billType: string): boolean {
  return measureClass(billType) === "bill";
}

/**
 * True for anything that can be presented to the President.
 * Joint resolutions count: they carry the same force as a bill once signed, and
 * are the vehicle for continuing resolutions, CRA disapprovals and proposed
 * constitutional amendments (those go to the states, not the President, but
 * they are still the joint-resolution track).
 */
export function canBecomeLaw(billType: string): boolean {
  const cls = measureClass(billType);
  return cls === "bill" || cls === "joint_resolution";
}

/** Plain-English singular noun for the reader, e.g. "bill", "simple resolution". */
export function measureNoun(billType: string): string {
  const cls = measureClass(billType);
  return cls === null ? billType : NOUNS[cls];
}
