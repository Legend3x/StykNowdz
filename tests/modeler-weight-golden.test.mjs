import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {goldenResults, summaryOf, sameSummary, toleranceOf, FIXTURE} from './support/weight-golden.mjs';

// Weights, posed points, painting, saving, glTF export, merging and skeleton files give the
// same numbers as when the fixture was recorded (node tests/support/weight-golden.mjs write).
// A change here is a change in what people's models do: re-record only when that is intended,
// and say why in the commit.
// The fixture's `.stage` results (where the stage draws each point) came from StykNowdz's JavaScript stage, which
// the engine replaced. They stay recorded, unchanged: the engine's skinning must match them in Rust port
// milestone 4 (docs/RUST-PORT.md).
const ON_ENGINE_LATER = key => key.endsWith('.stage');
test('weight painting golden results are unchanged', async () => {
  const recorded = JSON.parse(readFileSync(FIXTURE, 'utf8')), results = await goldenResults();
  const expected = Object.fromEntries(Object.entries(recorded).filter(([key]) => !ON_ENGINE_LATER(key)));
  assert.deepEqual(Object.keys(results).sort(), Object.keys(expected).sort());
  const changed = Object.keys(expected).filter(k => !sameSummary(expected[k], summaryOf(results[k]), toleranceOf(k)));
  const detail = changed.map(k => { const a = expected[k], b = summaryOf(results[k]); return `${k} (n ${a.n} → ${b.n}, sum ${b.sum - a.sum}, size ${b.size - a.size}, placed ${b.placed - a.placed})`; });
  assert.deepEqual(changed, [], `changed: ${detail.join('; ')}`);
});
