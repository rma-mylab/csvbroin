// What came of each row. Pure module.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRowResults } from '../prototype/combined-check/web-results.mjs';

test('a result belongs to the id of its row; added and deleted rows never take it over', () => {
  const results = createRowResults();
  results.record(11, { state: 'done', at: 5, revision: 2 });
  results.record(12, { state: 'review', step: 3, code: 'missing', at: 6 });
  results.record(13, { state: 'skipped', step: 1, code: 'value', at: 7 });
  results.record(14, { state: 'pending', step: 1, code: 'missing', at: 8 });
  assert.deepEqual(results.get(11), { state: 'done', step: null, code: null, at: 5, revision: 2 });
  assert.deepEqual([11, 12, 13, 14, 15].map(results.settled), [true, true, false, false, false]);
  assert.deepEqual(results.count([11, 12, 13, 14, 15]), { done: 1, skipped: 1, review: 1, pending: 2 });
  results.keep([12, 16, 13]); // 11 and 14 were deleted, 16 was added in front.
  assert.equal(results.get(11), null);
  assert.deepEqual(results.count([12, 16, 13]), { done: 0, skipped: 1, review: 1, pending: 1 });
  results.keep([21, 22]); // Another table.
  assert.equal(results.size(), 0);
});

test('only numbers and fixed words are kept, never a value', () => {
  const results = createRowResults(), good = { state: 'review', step: 1, code: 'many', at: 1 };
  for (const bad of [{ state: 'ok' }, { code: '山田' }, { step: 0 }, { step: 'a' }, { at: undefined }, { at: 'now' }, { revision: -1 }])
    assert.throws(() => results.record(1, { ...good, ...bad }), /RESULT_INVALID/, JSON.stringify(bad));
  for (const id of [0, null, 'a']) assert.throws(() => results.record(id, good), /RESULT_INVALID/);
  results.record(1, { ...good, value: 'SECRET' });
  assert.deepEqual(Object.keys(results.get(1)), ['state', 'step', 'code', 'at', 'revision']);
});
