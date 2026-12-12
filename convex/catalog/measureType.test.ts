/**
 * Measure-type classification (defect D14). The eight types are fixed by
 * congressional practice, so these tests are mostly a table: every type through
 * every predicate, because a single wrong cell here becomes a confident wrong
 * sentence about what became law.
 */
import assert from "node:assert/strict";
import { canBecomeLaw, isBill, measureClass, measureNoun } from "./measureType";

let passed = 0;
const failures: string[] = [];

function it(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(
      `  ✗ ${name}\n    ${err instanceof Error ? err.message.split("\n").join("\n    ") : String(err)}`,
    );
  }
}

/** type -> [class, isBill, canBecomeLaw, noun] */
const TABLE: Array<[string, string, boolean, boolean, string]> = [
  ["hr", "bill", true, true, "bill"],
  ["s", "bill", true, true, "bill"],
  ["hjres", "joint_resolution", false, true, "joint resolution"],
  ["sjres", "joint_resolution", false, true, "joint resolution"],
  ["hconres", "concurrent_resolution", false, false, "concurrent resolution"],
  ["sconres", "concurrent_resolution", false, false, "concurrent resolution"],
  ["hres", "simple_resolution", false, false, "simple resolution"],
  ["sres", "simple_resolution", false, false, "simple resolution"],
];

for (const [type, cls, bill, law, noun] of TABLE) {
  it(`classifies ${type}`, () => {
    assert.equal(measureClass(type), cls);
    assert.equal(isBill(type), bill, `isBill(${type})`);
    assert.equal(canBecomeLaw(type), law, `canBecomeLaw(${type})`);
    assert.equal(measureNoun(type), noun);
  });
}

it("is case-insensitive", () => {
  assert.equal(measureClass("HR"), "bill");
  assert.equal(measureClass("SConRes"), "concurrent_resolution");
  assert.equal(isBill("S"), true);
  assert.equal(canBecomeLaw("HJRES"), true);
  assert.equal(measureNoun("HRES"), "simple resolution");
});

it("accepts the printed label as well as the type code", () => {
  // billTypeLabel ("H.Con.Res.") sits next to billType ("hconres") on the same
  // row; a caller passing the wrong one should still get the right answer.
  assert.equal(measureClass("H.R."), "bill");
  assert.equal(measureClass("S.J.Res."), "joint_resolution");
  assert.equal(measureClass("H.Con.Res."), "concurrent_resolution");
  assert.equal(measureClass(" S.Res. "), "simple_resolution");
});

it("returns null for an unrecognised type and never throws", () => {
  assert.equal(measureClass("xyz"), null);
  assert.equal(isBill("xyz"), false);
  assert.equal(canBecomeLaw("xyz"), false);
  assert.equal(measureNoun("xyz"), "xyz");
  assert.equal(measureClass(""), null);
  assert.equal(measureNoun(""), "");
});

it("treats inherited Object properties as unrecognised types", () => {
  // A plain-object lookup table answered "constructor" with a function and
  // "__proto__" with an object, so measureClass returned a non-MeasureClass and
  // measureNoun returned undefined — the literal word "undefined" to a reader.
  for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    assert.equal(measureClass(key), null, `measureClass(${key})`);
    assert.equal(isBill(key), false, `isBill(${key})`);
    assert.equal(canBecomeLaw(key), false, `canBecomeLaw(${key})`);
    assert.equal(measureNoun(key), key, `measureNoun(${key})`);
  }
});

if (failures.length > 0) {
  console.error(`catalog/measureType — ${passed} passed, ${failures.length} failed`);
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`catalog/measureType — ${passed} passed`);
