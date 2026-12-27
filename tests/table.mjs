import assert from 'node:assert/strict';
import {
  DataError, limits, decode, parse, tableFrom, serialize, headerWarning, formulaRisk,
  addRow, addColumn, deleteRow, deleteColumn, setCell, replacement, selectedRecord,
} from '../src/table.mjs';

// Selecting a row needs only the table, including when the first row is data.
const first = { id: 3, values: ['000123', ''] };
const noHeader = { header: false, columns: [1, 2], rows: [first] };
assert.equal(selectedRecord(noHeader, 0), first);
for (const invalid of [
  { header: true }, { header: 0 }, { columns: [1, 1] }, { columns: [1, 0] },
  { columns: [], rows: [{ id: 3, values: [] }] },
  { rows: [first, { ...first }] }, { rows: [{ ...first, id: 0 }] },
  { rows: [{ ...first, values: ['only one'] }] },
  { rows: [{ ...first, values: ['x', 1] }] },
  { rows: [{ ...first, values: new Array(2) }] },
]) {
  assert.throws(() => selectedRecord({ ...noHeader, ...invalid }, 0), { message: 'ROW_INVALID' });
}

const sample = [
  ['識別', 'カンマ,と"引用"', '日付', '絵文字😀', '末尾'],
  ['00012', 'a\r\nb\nc\rd', '2026/01/02', '123456789012345678901', ''],
  ['', 'タブ\t区切り', '　空白 ', '<b>文字</b>', ''],
];
for (const sep of [',', '\t']) {
  for (const header of [true, false]) {
    const text = serialize(tableFrom(sample, header), sep, header);
    const bytes = new TextEncoder().encode(text);
    assert.deepEqual(parse(decode(bytes, 'utf-8'), sep), sample);
  }
}
assert.deepEqual(parse('""\n\n""', ','), [[''], [''], ['']]);
assert.deepEqual(parse('a,\rb,\r', ','), [['a', ''], ['b', '']]);
assert.equal(decode(Uint8Array.of(0x93, 0xfa, 0x96, 0x7b), 'shift_jis'), '日本');
for (const [bytes, encoding] of [[[0x81], 'shift_jis'], [[0xff], 'utf-8'], [[239,187,191,65], 'shift_jis']]) {
  assert.throws(() => decode(Uint8Array.from(bytes), encoding), DataError);
}
for (const text of ['', 'a,\nb', 'a"b', '"abc', '"a"b', 'bad\0', '\ud800',
  'a'.repeat(limits.cell + 1), ','.repeat(limits.columns), '\n'.repeat(limits.rows + 1),
  (','.repeat(99) + '\n').repeat(501), ('a'.repeat(32000) + '\n').repeat(32)]) {
  assert.throws(() => parse(text, ','), DataError);
}
const sheet = tableFrom([['名', '名'], ['X', 'X'], ['Y', 'YY']], true);
assert(headerWarning(sheet));
const original = structuredClone(sheet);
assert.throws(() => replacement(sheet, 'Y', 'Z'.repeat(limits.cell)), DataError);
assert.throws(() => setCell(sheet, 1, 0, 'A'.repeat(limits.cell + 1)), DataError);
assert.throws(() => deleteRow(sheet, 0), DataError);
assert.deepEqual(sheet, original);
const result = replacement(sheet, 'Y', '$&');
assert.equal(result.count, 3);
assert.equal(result.rows[2].values[1], '$&$&');
sheet.rows = result.rows;
deleteRow(sheet, 1);
deleteColumn(sheet, 0);
addRow(sheet);
addColumn(sheet);
assert.equal(sheet.rows[1].id, original.rows[2].id);
assert.equal(sheet.columns[0], original.columns[1]);
assert.notEqual(sheet.rows[2].id, original.rows[1].id);
assert.notEqual(sheet.columns[1], original.columns[0]);
assert.equal(sheet.rows[1].values[0], '$&$&');
for (const prefix of ['=', '+', '-', '@', '　＝', ' \u200b＠', '　\t', '\r', '\n']) {
  assert(formulaRisk(tableFrom([[prefix + '1'], ['文字']], true)));
}
assert(!formulaRisk(tableFrom(sample, true)));
console.log('TABLE_PASS: CSV/TSV strings, strict encoding/limits, stable IDs, bounded replacement, literal formula flags');
