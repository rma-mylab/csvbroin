import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { compileRecord, inspectRecordCells } from '../src/record-plan.mjs';
import { selectedRecord } from '../src/table.mjs';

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

test('preparation reports all resolved bad cells without values or headings', () => {
  const item = { type: 'fill', targetKey: 'item', source: { kind: 'column', slot: 'c1' } };
  const region = { type: 'select', targetKey: 'region', source: { kind: 'column', slot: 'c2' } };
  const s = { version: 1, scope: 'issue-3-demo',
    columns: [{ slot: 'c1', headingKey: 'item' }, { slot: 'c2', headingKey: 'region' }],
    steps: [search, result, item, region, region] };
  const routes = new Map([['c1', { columnId: 4, reason: 'READY' }], ['c2', { columnId: 6, reason: 'READY' }]]);
  const rows = [
    { id: 40, number: 1, columns: [4, 6], values: ['架空データA\n改行', 'N'] },
    { id: 41, number: 13, columns: [4, 6], values: ['架空データB', '架空の不正選択肢'] },
  ];
  assert.deepEqual(inspectRecordCells(s, rows, routes), [
    { row: 1, column: 1, code: 'VALUE_INVALID' },
    { row: 13, column: 2, code: 'OPTION_INVALID' },
  ]);
  assert.throws(() => compileRecord(s, rows[0], routes), /VALUE_INVALID/);
  assert.throws(() => compileRecord(s, rows[1], routes), /OPTION_INVALID/);
  routes.set('c2', { columnId: null, reason: 'AMBIGUOUS' });
  assert.deepEqual(inspectRecordCells(s, rows, routes), [{ row: 1, column: 1, code: 'VALUE_INVALID' }]);
  assert.throws(() => compileRecord(s, rows[0], routes), /COLUMN_INVALID/);
});
