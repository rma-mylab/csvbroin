import test from 'node:test';
import assert from 'node:assert/strict';
import { createBatch } from '../src/batch-state.mjs';
import { serializeBatchResults } from '../src/batch-results.mjs';

const states = batch => batch.snapshot().rows.map(row => row.state);

test('input-only simulates one row at a time in selection order without any registration status', () => {
  const order = [83, 42, 94];
  const batch = createBatch(order);
  assert.equal(batch.next(), null);
  assert.equal(batch.start(), true);
  assert.equal(batch.start(), false);
  for (let i = 0; i < order.length; i++) {
    const { position, rowId, token } = batch.next();
    assert.equal(position, i + 1);
    assert.equal(rowId, order[i]);
    assert.equal(batch.next(), null);
    assert.equal(batch.checkedInput(token), false);
    assert.equal(batch.beforeDemoConfirmation(token), false);
    assert.equal(batch.beforeInput(token), true);
    assert.equal(batch.beforeInput(token), false);
    assert.equal(batch.checkedInput(token), true);
    assert.equal(batch.checkedDemoResult(token), false);
  }
  assert.equal(batch.snapshot().phase, 'complete');
  assert.deepEqual(states(batch), Array(3).fill('input-verified'));
  assert(!JSON.stringify(batch.snapshot()).includes('83'), 'no row identifier in result snapshot');
});

test('fixture confirmation does not prove itself; success needs a new attributable result', () => {
  const batch = createBatch([1, 2], 'demo-confirmation');
  batch.start();
  const first = batch.next();
  assert(!batch.checkedDemoResult(first.token));
  assert(!batch.beforeDemoConfirmation(first.token));
  batch.beforeInput(first.token);
  batch.checkedInput(first.token);
  assert.deepEqual(states(batch), ['awaiting-demo-confirmation', 'pending']);
  assert.equal(batch.next(), null);
  assert(!batch.checkedDemoResult(first.token));
  assert(batch.beforeDemoConfirmation(first.token));
  assert(!batch.beforeDemoConfirmation(first.token));
  assert.deepEqual(states(batch), ['demo-pending-result', 'pending']);
  assert(!batch.checkedDemoResult(Symbol()));
  assert(batch.checkedDemoResult(first.token));
  const second = batch.next();
  assert(!batch.checkedDemoResult(first.token));
  assert.equal(second.position, 2);
});

test('transport failure after issue is unknown; no stale result, next row, or retry accepted', () => {
  const batch = createBatch([1, 2], 'demo-confirmation');
  batch.start();
  const first = batch.next();
  batch.beforeInput(first.token);
  batch.checkedInput(first.token);
  batch.beforeDemoConfirmation(first.token);
  assert(batch.fail(first.token, 'connection'));
  assert.deepEqual(states(batch), ['unknown', 'pending']);
  assert.equal(batch.snapshot().rows[0].reason, 'connection');
  assert(!batch.checkedDemoResult(first.token));
  assert(!batch.retryFailed(1));
  assert(!batch.start());
  assert(!batch.resume());
  assert.equal(batch.next(), null);
});

test('failed preflight can be explicitly retried once at a time; completion does not release later rows', () => {
  const batch = createBatch([11, 13, 15]);
  batch.start();
  const first = batch.next();
  batch.beforeInput(first.token);
  batch.checkedInput(first.token);
  const second = batch.next();
  assert(batch.fail(second.token, 'preflight'));
  assert.deepEqual(states(batch), ['input-verified', 'failed-before-effect', 'pending']);
  assert(!batch.retryFailed(1));
  assert(!batch.retryFailed(3));
  assert(batch.retryFailed(2));
  assert(!batch.retryFailed(2));
  const retry = batch.next();
  assert.equal(retry.rowId, second.rowId);
  assert.notEqual(retry.token, second.token);
  assert(!batch.beforeInput(second.token));
  assert(batch.beforeInput(retry.token));
  assert(batch.checkedInput(retry.token));
  assert.equal(batch.snapshot().phase, 'paused');
  assert.equal(batch.next(), null);
  assert(batch.resume());
  assert.equal(batch.next().rowId, 15);
});

test('pause in flight settles current row but does not release another; revalidation after preflight pause', () => {
  const batch = createBatch([9, 8, 7], 'demo-confirmation');
  batch.start();
  const first = batch.next();
  assert(batch.pause());
  assert(!batch.beforeInput(first.token));
  assert.deepEqual(states(batch), ['pending', 'pending', 'pending']);
  batch.resume();
  const retry = batch.next();
  assert.notEqual(retry.token, first.token);
  batch.beforeInput(retry.token);
  assert(batch.pause());
  assert.equal(batch.snapshot().phase, 'pausing');
  assert.equal(batch.next(), null);
  assert(batch.checkedInput(retry.token));
  assert.equal(batch.snapshot().phase, 'paused');
  assert(!batch.beforeDemoConfirmation(retry.token));
  batch.resume();
  assert(batch.beforeDemoConfirmation(retry.token));
  assert(batch.pause());
  assert(batch.checkedDemoResult(retry.token));
  assert.equal(batch.snapshot().phase, 'paused');
  assert.equal(batch.next(), null);
});

test('stop boundaries distinguish pending, input-only result and unknown; cannot restart', () => {
  for (const [boundary, expected] of [
    ['before', 'pending'], ['input-issued', 'unknown'],
    ['input-checked', 'input-verified'], ['demo-issued', 'unknown'],
  ]) {
    const batch = createBatch([1, 2], 'demo-confirmation');
    batch.start();
    const row = batch.next();
    if (boundary !== 'before') batch.beforeInput(row.token);
    if (boundary === 'input-checked' || boundary === 'demo-issued') batch.checkedInput(row.token);
    if (boundary === 'demo-issued') batch.beforeDemoConfirmation(row.token);
    assert(batch.stop());
    assert.deepEqual(states(batch), [expected, 'pending']);
    assert.equal(batch.snapshot().phase, 'stopped');
    assert(!batch.checkedInput(row.token) && !batch.checkedDemoResult(row.token));
    assert(!batch.start() && !batch.resume() && !batch.retryFailed(1));
    assert.equal(batch.next(), null);
  }
});

test('scope cancellation is fail-closed; handles from another batch cannot commit', () => {
  const a = createBatch([1, 2]);
  const b = createBatch([1, 2]);
  a.start();
  b.start();
  const old = a.next();
  const current = b.next();
  assert(!b.beforeInput(old.token));
  assert(b.beforeInput(current.token));
  assert(b.stop('scope'));
  assert.deepEqual(states(b), ['unknown', 'pending']);
  assert(!b.fail(current.token, 'preflight'));
  assert.equal(b.next(), null);
});

test('reject malformed row plans and unsupported execution modes', () => {
  for (const input of [[], null, [0], [1, 1], [1, -2], [1, '2'], Array(2), new Array(2001).fill(1)]) {
    assert.throws(() => createBatch(input), /BATCH_/);
  }
  assert.throws(() => createBatch([1], 'real'), /BATCH_SHAPE/);
  const ids = [5, 6];
  const immutable = createBatch(ids);
  ids.reverse();
  immutable.start();
  assert.equal(immutable.next().rowId, 5);
  assert(Object.isFrozen(immutable.snapshot().rows[0]));
});

test('trusted zero-effect report permits explicit retry; an incomplete row does not', () => {
  const run = createBatch([1, 2]); run.start();
  const row = run.next();
  assert(run.beforeInput(row.token));
  assert(run.workerNotRun(row.token, 'preflight'));
  assert(run.retryFailed(1));
  const retry = run.next();
  run.beforeInput(retry.token);
  assert(run.workerPartial(retry.token, 'scope'));
  assert.deepEqual(states(run), ['partial', 'pending']);
  assert(!run.retryFailed(1) && !run.resume());
});

test('finished result CSV is exactly two fields, with displayed row numbers and fixed labels', () => {
  assert.equal(serializeBatchResults([2, 3, 4, 5, 21],
    ['input-verified', 'failed-before-effect', 'partial', 'unknown', 'pending']),
  '\uFEFF行番号,結果\r\n2,照合済み（登録なし）\r\n3,未実行のまま停止\r\n4,一部照合済み・再送不可\r\n' +
  '5,結果不明・再送不可\r\n21,未処理\r\n');
  assert.equal(serializeBatchResults([21], ['input-verified']), '\uFEFF行番号,結果\r\n21,照合済み（登録なし）\r\n');
});

test('result CSV rejects transient, unrecognized or untrusted fields without partial output', () => {
  for (const state of ['input-pending-result', 'preflight', 'awaiting-demo-confirmation', 'demo-verified',
    'https://example.invalid/CANARY', '=CANARY()', '__proto__', 'constructor', { state: 'pending' }, null]) {
    assert.equal(serializeBatchResults([1, 2], ['input-verified', state]), null);
  }
  for (const numbers of [[], ['=CANARY()'], ['21'], [0], [-1], [1.5], [1, 1], [2, 1]]) {
    assert.equal(serializeBatchResults(numbers, numbers.map(() => 'pending')), null);
  }
  assert.equal(serializeBatchResults([1], []), null);
  assert.equal(serializeBatchResults(Array.from({ length: 21 }, (_, i) => i + 1), Array(21).fill('pending')), null);
});
