// What a paste from Excel says, and how columns are named (#94). The texts are what Excel 16.0 gave for such cells.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DataError, parse } from '../src/table.mjs';
import { columnLetter, readPaste } from '../prototype/combined-check/web-table.mjs';

const read = text => readPaste(text, parse, () => new DataError('AMBIGUOUS'));

test('columns are named as in Excel', () => {
  assert.deepEqual([1, 2, 26, 27, 52, 53, 100, 702, 703].map(columnLetter), ['A', 'B', 'Z', 'AA', 'AZ', 'BA', 'CV', 'ZZ', 'AAA']);
});

test('quotes that are part of a cell stay; those that Excel puts around a line break or a tab go', () => {
  for (const [text, rows] of [
    ['A\t5"\tx\r\n', [['A', '5"', 'x']]],
    ['B\t"A" 型\tx\r\n', [['B', '"A" 型', 'x']]],
    ['C\t"A"\tx\r\n', [['C', '"A"', 'x']]],
    ['D\t"\tx\r\n', [['D', '"', 'x']]],
    ['E\t"1\n2"\tx\r\n', [['E', '1\n2', 'x']]],
    ['F\t"5""\n2"\tx\r\n', [['F', '5"\n2', 'x']]],
    ['G\t"a\tb"\tx\r\nG\tc\tx\r\n', [['G', 'a\tb', 'x'], ['G', 'c', 'x']]],
    ['H\ta,b\tx\r\n', [['H', 'a,b', 'x']]],
    ['"\r\n', [['"']]], ['"A"\r\n', [['"A"']]], ['"1\n2"\r\n', [['1\n2']]], ['""\t""\r\n', [['""', '""']]],
    ['\r\n', [['']]], ['a\t\r\n\t\r\n', [['a', ''], ['', '']]], ['a\tb', [['a', 'b']]], ['007\t 1 \r\n', [['007', ' 1 ']]],
  ]) assert.deepEqual(read(text), rows, JSON.stringify(text));
});

test('a quote in one row and another further down do not swallow what is between', () => {
  assert.deepEqual(read('品名\t長さ\r\n"\t1\r\nb\t2"\r\n'), [['品名', '長さ'], ['"', '1'], ['b', '2"']]);
  assert.deepEqual(read('品名\t長さ\t幅\r\n板\t"\t"\r\n'), [['品名', '長さ', '幅'], ['板', '"', '"']], 'ditto marks beside each other');
});

test('what can be read in two ways is refused, never guessed', () => {
  assert.throws(() => read('"\r\na\r\n"\r\n'), /AMBIGUOUS/); // Three cells, or one with line breaks.
  assert.throws(() => read('品名\t長さ\r\n"\t1\r\nb\t2\r\nc"\t3\r\n'), /AMBIGUOUS/);
  assert.throws(() => read('"a\tb"\r\n'), /AMBIGUOUS/); // Two cells, or one with a tab.
  assert.throws(() => read('"1\n2"'), /AMBIGUOUS/); // Not from Excel: its rows end with CR LF.
});

test('the limits and the other refusals are those of a file', () => {
  assert.throws(() => read(''), /データが空です/);
  assert.throws(() => read('a\tb\r\nc\r\n'), /2行目の列数が一致しません/);
  assert.throws(() => read('a\u0001\r\n'), /扱えない制御文字/);
  assert.throws(() => read('a\r\n'.repeat(2001)), /2,000行/);
  assert.equal(read('a\r\n'.repeat(2000)).length, 2000);
  const from = performance.now();
  assert.equal(read('a\t'.repeat(24) + 'a\r\n' + ('"\t'.repeat(24) + '"\r\n').repeat(1999)).length, 2000);
  assert(performance.now() - from < 6500, 'many quotes take too long');
});

test('nothing but quotes is read otherwise than by the reader of files', () => {
  let seed = 1;
  const random = n => (seed = seed * 48271 % 2147483647) % n;
  for (let i = 0; i < 300; i++) {
    const width = 1 + random(4), rows = Array.from({ length: 1 + random(5) }, () => Array.from({ length: width }, () => ['', 'a', ' b ', '架空', "'1", '1,2'][random(6)]));
    const text = rows.map(row => row.join('\t')).join('\r\n') + '\r\n';
    assert.deepEqual(read(text), parse(text, '\t'));
    assert.deepEqual(read(text), rows);
  }
});
