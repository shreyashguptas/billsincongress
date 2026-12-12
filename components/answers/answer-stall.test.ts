/**
 * The stall watchdog: the thing that decides a reader has waited long enough.
 *
 * Its one subtle rule is what resets the clock. Since the proxy keep-alive
 * landed, bytes arrive throughout a silence — roughly every ten seconds — so a
 * watchdog fed by bytes, or by frames, would be held open forever by comments
 * the reader never sees and would never fire at all. Only a `work` step or a
 * `delta` of text changes the screen, and only those may buy more time.
 *
 * Getting that wrong fails silently in the direction that looks fine: the timer
 * simply never fires and the spinner runs to the proxy's three-minute cap,
 * which is the behaviour this exists to end. Nothing else in the suite would
 * notice. Hence this test reads the provider to confirm it still wires that
 * policy up the same way.
 *
 * The provider cannot be imported: it is a client component pulling in React
 * and Convex, neither of which loads under `tsx`. So it is read as text, as
 * `answer-provider.test.ts` already does for the `done` frame.
 *
 * Run with: `pnpm test`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let passed = 0;
const failures: string[] = [];

function it(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(
      `  ✗ ${name}\n    ${err instanceof Error ? err.message.split('\n').join('\n    ') : String(err)}`,
    );
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'answer-provider.tsx'), 'utf8');

// ---------------------------------------------------------------------------
// The wiring: the provider still applies the policy described at the top.
// ---------------------------------------------------------------------------

it('arms the watchdog before the request, not after the first frame', () => {
  const armIndex = source.indexOf('armStall();');
  const fetchIndex = source.indexOf("await fetch('/api/answer'");
  assert.ok(armIndex !== -1, 'the provider no longer arms a stall timer');
  assert.ok(
    armIndex < fetchIndex,
    'the timer must be armed before the request, or a server that never answers at all is unbounded',
  );
});

it('resets only on the two frames the reader can see', () => {
  // The window from the first branch to the `done` branch covers work + delta.
  const start = source.indexOf("if (event === 'work')");
  const end = source.indexOf("} else if (event === 'done')");
  assert.ok(start !== -1 && end > start, 'the frame dispatch has been restructured');
  const visible = source.slice(start, end);
  assert.equal(
    (visible.match(/armStall\(\)/g) ?? []).length,
    2,
    'both the work and delta branches must reset the timer, and only those',
  );
});

it('stops the watchdog when the answer lands and when the turn ends', () => {
  const doneIndex = source.indexOf("} else if (event === 'done')");
  assert.ok(
    source.slice(doneIndex, doneIndex + 200).includes('clearStall()'),
    'a delivered answer must stop the timer',
  );
  assert.ok(
    /finally\s*\{[^}]*clearStall\(\)/.test(source),
    'the timer must be cleared on every exit, or it outlives the turn',
  );
});

it('stops the watchdog on every branch that settles the turn', () => {
  // `done` is not the only way a turn ends. `rate_limited` and `error` settle
  // it too, and the loop does not break on any of them — it waits for the
  // stream to close. A timer left armed past that point can fire on a turn
  // already decided and stack a false failure on top of the real one.
  for (const event of ['rate_limited', 'error']) {
    const start = source.indexOf(`} else if (event === '${event}')`);
    assert.ok(start !== -1, `the ${event} branch has moved`);
    const nextBranch = source.indexOf('} else if (event ===', start + 10);
    const branch = source.slice(start, nextBranch === -1 ? start + 600 : nextBranch);
    assert.ok(
      branch.includes('clearStall()'),
      `the ${event} branch settles the turn but leaves the watchdog armed`,
    );
  }
});

it('reports our own abort as a stall, never as a dropped connection', () => {
  const reasonStart = source.indexOf('const reason =');
  assert.ok(reasonStart !== -1, 'the failure-reason chain has moved');
  const chain = source.slice(reasonStart, reasonStart + 400);
  assert.ok(chain.includes('stalled_no_progress'), 'the stall has no reason of its own');
  assert.ok(
    chain.indexOf('stalledOut') < chain.indexOf('stream_dropped'),
    'the stall must be checked first, or aborting inflates the dropped-connection rate',
  );
});

console.log(`\nanswer-stall: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
