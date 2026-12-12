/**
 * The answer model's reasoning setting. Run with: `pnpm test`.
 */
import assert from "node:assert/strict";
import { reasoningConfig } from "./reasoning";

let passed = 0;
const failures: string[] = [];
function it(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(`  ✗ ${name}\n    ${err instanceof Error ? err.message : String(err)}`);
  }
}

it("reasons at medium effort when nothing is set (gpt-oss cannot switch it off)", () => {
  assert.deepEqual(reasoningConfig(undefined), { effort: "medium" });
  assert.deepEqual(reasoningConfig(""), { effort: "medium" });
  assert.deepEqual(reasoningConfig("  "), { effort: "medium" });
});

it("turns off with any of the off words, in any case", () => {
  for (const v of ["off", "OFF", "false", "none", " Off ", "no", "0", "disabled"]) {
    assert.deepEqual(reasoningConfig(v), { enabled: false }, v);
  }
});

it("accepts the four documented efforts", () => {
  assert.deepEqual(reasoningConfig("minimal"), { effort: "minimal" });
  assert.deepEqual(reasoningConfig("low"), { effort: "low" });
  assert.deepEqual(reasoningConfig("Medium"), { effort: "medium" });
  assert.deepEqual(reasoningConfig("high"), { effort: "high" });
});

it("uses the default effort on a typo instead of sending one OpenRouter refuses", () => {
  const original = console.error;
  console.error = () => {};
  try {
    for (const v of ["lo", "disbled", "max", "yes"]) assert.deepEqual(reasoningConfig(v), { effort: "medium" }, v);
  } finally {
    console.error = original;
  }
});

if (failures.length > 0) {
  console.error(`convex/reasoning.test.ts — ${passed} passed, ${failures.length} failed`);
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`convex/reasoning.test.ts — ${passed} passed`);
