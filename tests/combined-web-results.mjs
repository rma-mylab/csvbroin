// What came of each row. Pure module.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRowResults, resultsFile } from '../prototype/combined-check/web-results.mjs';

test('a result belongs to the id of its row; added and deleted rows never take it over', () => {
  const results = createRowResults();
  results.record(11, { state: 'done', at: 5, revision: 2 });
  results.record(12, { state: 'review', step: 3, code: 'missing', at: 6 });
  results.record(13, { state: 'skipped', step: 1, code: 'value', at: 7 });
  results.record(14, { state: 'pending', step: 1, code: 'missing', at: 8 });
  assert.deepEqual(results.get(11), { state: 'done', step: null, code: null, at: 5, revision: 2 });
  assert.deepEqual([11, 12, 13, 14, 15].map(results.settled), [true, true, false, false, false]);
  assert.deepEqual(results.count([11, 12, 13, 14, 15]), { success: 0, done: 1, skipped: 1, review: 1, pending: 2 });
  results.keep([12, 16, 13]); // 11 and 14 were deleted, 16 was added in front.
  assert.equal(results.get(11), null);
  assert.deepEqual(results.count([12, 16, 13]), { success: 0, done: 0, skipped: 1, review: 1, pending: 1 });
  results.keep([21, 22]); // Another table.
  assert.equal(results.size(), 0);
});

test('only numbers and fixed words are kept, never a value', () => {
  const results = createRowResults(), good = { state: 'review', step: 1, code: 'many', at: 1 };
  for (const bad of [{ state: 'ok' }, { code: '山田' }, { step: 0 }, { step: 'a' }, { at: undefined }, { at: 'now' }, { revision: -1 }])
    assert.throws(() => results.record(1, { ...good, ...bad }), /RESULT_INVALID/, JSON.stringify(bad));
  for (const id of [0, null, 'a']) assert.throws(() => results.record(id, good), /RESULT_INVALID/);
  for (const code of ['former-click', 'former-input', 'former-last-click', 'former-last-input', 'shifted']) results.record(2, { ...good, code });
  results.record(1, { ...good, value: 'SECRET' });
  assert.deepEqual(Object.keys(results.get(1)), ['state', 'step', 'code', 'at', 'revision']);
});

test('a row that succeeded is settled, and the file counts the rows by their place now', () => {
  const results = createRowResults(), at = new Date(2026, 0, 2, 3, 4, 5).getTime();
  results.record(5, { state: 'success', at });
  results.record(9, { state: 'review', step: 3, code: 'stale', at });
  assert.equal(results.settled(5), true);
  const file = resultsFile([9, 7, 5], results.get, { success: 'S', review: 'R', pending: 'P' }, { stale: 'why', unknown: '?' });
  assert.equal(file, '\uFEFF行番号,結果,止まった手順,理由,時刻\r\n1,R,3,why,2026-01-02 03:04:05\r\n2,P,,,\r\n3,S,,,2026-01-02 03:04:05\r\n');
});

test('a long reason is told in short, and nothing of it is lost: the rest is folded in, and the file has all (#94)', async () => {
  const { briefOf, fixOf, formerRow, homeProblems, reasons, reasonTexts, wholeOf } = await import('../prototype/combined-check/web-reasons.mjs');
  const all = [...Object.values(reasons), ...Object.values(homeProblems), formerRow], long = all.filter(reason => fixOf(reason).length);
  assert.equal(long.length, 7);
  for (const reason of all) {
    assert.equal(wholeOf(reason), [briefOf(reason), ...fixOf(reason)].join('。'));
    assert.doesNotMatch(wholeOf(reason), /[,"\r\n]|。。|。$/, 'the file puts it into one cell as it is');
  }
  for (const reason of long) assert(briefOf(reason).includes('ページ') && briefOf(reason).endsWith('確認してください'), 'what to look at first is always seen');
  assert.deepEqual(Object.keys(reasonTexts), Object.keys(reasons));
  assert(Object.values(reasonTexts).every(text => typeof text === 'string'));
  // The conditions that keep a row from being sent twice, or for somebody else.
  for (const code of ['former-last-click', 'former-last-input']) assert.match(reasonTexts[code], /登録などが済んでいないか.*選び直さず、その行だけ手作業で処理.*同じ状態の画面/);
  for (const code of ['former-click', 'former-input']) assert.match(reasonTexts[code], /ページを確認してください.*「待機」.*0.9.4以前/);
  assert.match(wholeOf(homeProblems['former-back']), /登録できていないおそれ.*登録できていれば.*どちらも使えず/);
});
