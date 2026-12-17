import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { compileRecord, selectedRecord } from '../src/record-plan.mjs';

runInThisContext(readFileSync(new URL('../src/record-contract.js', import.meta.url), 'utf8'));
const fill = { type: 'fill', targetKey: 'item', value: '000123' };
const search = { type: 'click', targetKey: 'search', purpose: 'search' };
const result = { type: 'wait', conditionKey: 'demo-search-result', timeoutMs: 500 };
const table = { header: true, columns: [4], rows: [{ id: 2, values: ['品名'] }, { id: 3, values: ['000123'] }] };

test('snapshot one selected row, not header, and only mapped strings or fixed values', () => {
  const row = selectedRecord(table, 1);
  const s = { version: 1, scope: 'issue-3-demo', columns: [{ slot: 'c1', headingKey: 'item' }], steps: [
    search, result, { type: 'fill', targetKey: 'item', source: { kind: 'column', slot: 'c1' } },
    { type: 'select', targetKey: 'priority', source: { kind: 'constant', key: 'priorityUrgent' } },
  ] };
  const selection = { number: 1, columns: table.columns, values: row.values };
  for (const reason of ['MISSING', 'AMBIGUOUS', 'STALE']) {
    assert.throws(() => compileRecord(s, selection, new Map([['c1', { columnId: 4, reason }]])), /COLUMN_INVALID/);
  }
  const compiled = compileRecord(s, selection, new Map([['c1', { columnId: 4, reason: 'READY' }]]));
  assert.deepEqual(compiled, { number: 1, steps: [search, result, fill, { type: 'select', targetKey: 'priority', value: 'urgent' }] });
  assert.throws(() => { compiled.steps[2].value = 'changed'; }, TypeError);
  for (const index of [0, -1, 2, '1']) assert.throws(() => selectedRecord(table, index), /ROW_INVALID/);
  const duplicate = structuredClone(table);
  duplicate.rows.push(duplicate.rows[1]);
  assert.throws(() => selectedRecord(duplicate, 1), /ROW_INVALID/);
});

test('reject out-of-scope operations, values, or unconfirmed search before execution', () => {
  for (const bad of [
    [{ ...fill, value: 'x\r\n' }], [{ ...fill, value: 1 }], [{ ...fill, value: 'x'.repeat(81) }],
    [{ type: 'select', targetKey: 'enabled', value: 'true' }], [result], [search, fill],
    [search, { ...result, timeoutMs: 5001 }], [search], [fill, { ...search, purpose: 'register' }],
    [fill, { ...search, targetKey: 'register' }], [{ type: 'scroll', targetKey: 'register' }],
    [fill, { ...fill, source: 'do not preserve' }], new Array(2), [], Array(25).fill(fill),
  ]) assert.throws(() => csvbroinRun.plan(bad));
  assert.equal(csvbroinRun.plan([search, result, fill])[2].value, '000123');
});
