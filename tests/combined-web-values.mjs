// What a cell of the table means for each kind of field. Fictional values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choiceFinder, fitValue, switchValue } from '../prototype/combined-check/web-values.mjs';

test('a date whose order is clear gets the form of the field; every other one is left out', () => {
  for (const text of ['2026-01-05', '2026/1/5', '2026/01/05', '2026.1.5', '2026年1月5日', '２０２６／１／５', '20260105', ' 2026/1/5 ', '2026/1/5 0:00', '2026/01/05 00:00:00', '2026年 1月 5日'])
    assert.equal(fitValue('date', text), '2026-01-05', text);
  assert.equal(fitValue('date', '2028/2/29'), '2028-02-29');
  for (const text of ['1/5/2026', '5-1-2026', '26/1/5', '2026/1', '1月5日', '2026/2/29', '2100/2/29', '2026/13/1', '2026/0/1', '2026/4/31', '0000/1/1', '2026-1/5',
    '2026/1/5 9:30', '令和8年1月5日', 'R8.1.5', '46027', ' ', '未定', '12312026'])
    assert.equal(fitValue('date', text), null, text);
  assert.equal(fitValue('date', ''), '');
});

test('a number loses only its grouping and its width; the rest must be a number already', () => {
  for (const [text, expected] of [['1,000', '1000'], ['-1,234,567.80', '-1234567.80'], ['１，０００', '1000'], ['１２．５', '12.5'], ['－3', '-3'], ['\u22123', '-3'], ['+5', '5'],
    ['007', '007'], ['1.50', '1.50'], ['.5', '.5'], [' 12 ', '12'], ['1e3', '1e3'], ['0', '0'], ['', '']]) assert.equal(fitValue('number', text), expected, text);
  for (const text of ['1,00', '1,0000', ',100', '0,123', '1.000,5', '1,000円', '¥100', '50%', '▲5', '(5)', '1 000', '1.', '--1', '十', ' ', '1,000,', 'Infinity', '0x10'])
    assert.equal(fitValue('number', text), null, text);
});

test('other fields take the text as it is; the judgement is left to the site', () => {
  for (const type of ['text', 'textarea', 'tel', 'search']) for (const text of [' a ', '1,000', '2026/1/5']) assert.equal(fitValue(type, text), text);
  for (const type of ['email', 'url']) assert.deepEqual([' x ', 'not one', ' '].map(text => fitValue(type, text)), ['x', 'not one', null]);
});

test('only the listed words turn a checkbox on or off', () => {
  for (const text of ['1', '１', 'はい', '○', '〇', '◯', ' 1 ', 'TRUE', 'true', 'True', 'ＴＲＵＥ', ' ｔｒｕｅ ']) assert.equal(switchValue(text), true, text);
  for (const text of ['0', '０', 'いいえ', '', 'FALSE', 'false', 'False', 'ＦＡＬＳＥ']) assert.equal(switchValue(text), false, text);
  for (const text of ['×', '✓', '●', 'ON', 'T', 'TRUE1', 'yes', 'ハイ', 'あり', '2', '01', ' ', '\u3000']) assert.equal(switchValue(text), null, text);
});

test('the value inside comes first, then the words; what is there twice is not chosen', () => {
  const find = choiceFinder([{ value: '1', words: '2' }, { value: '2', words: '甲' }, { value: '3', words: '乙' }, { value: '3', words: '丙' },
    { value: '4', words: '丁' }, { value: '5', words: '丁' }, { value: '6', words: '3' }]);
  assert.deepEqual(['1', '2', '甲', ' 乙\n', '3', '丁', '戊', ''].map(text => find(text) && [find(text).item.value, find(text).worded]),
    [['1', false], ['2', false], ['2', true], ['3', true], null, null, null, null]);
});
