// What a cell of the table means for each kind of field. Fictional values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choiceFinder, fitValue, switchValue, holdsValue, plainForm, valueForm } from '../prototype/combined-check/web-values.mjs';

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

test('the value of a row is found on the page as a whole, never as a part of another one (#121)', () => {
  const holds = (line, value) => holdsValue(plainForm(line), valueForm(value));
  for (const [value, ...lines] of [['山田', '山田太郎', '山田 太郎 様', '小山田 様', '山田君子', '山田・佐藤', '山田氏家'], ['林', '小林 様'], ['John', 'John Smith', 'Johnson'], ['Smith', 'Smith-Jones'],
    ['12', '123', '番号：123', '0012', '12-34', 'A12', '12.5', '2026/12/24', '12:30', '1 2 3', '検索結果 12件', '12月24日', '12%', '12+3'], ['1', '1 2 3', '1,234'], ['1001', '1001 件'], ['5', '5kg', '5 kg'],
    ['ノート', 'ノート A4', 'ノートA4', 'ノート-A4'], ['ノート A4', 'ノート A4 方眼', 'ノートA4 方眼', 'ノート A4 Plus'], ['架空市中央1-1', '架空市中央1-1 青葉ビル'], ['りんご', 'りんごジュース', '青りんご'], ['AB-100', 'AB-1000', 'AB-100-R', 'AB-100R'], ['iPhone 15', 'iPhone 15 Pro'], ['C', 'C++入門', 'C#'],
    ['山田商事', '山田商事株式会社'], ['山田商事(株)', '山田商事(株)大阪支店', '山田商事(株) 大阪支店'], ['(株)山田', '東京(株)山田'], ['架空市中央1-2', '架空市中央1-2-3'], ['2026-0012', '2026-0012-1']])
    for (const line of lines) assert.equal(holds(line, value), false, value + ' in ' + line);
  for (const [value, ...lines] of [['佐藤', '佐藤', '佐藤 様', '佐藤様の情報', '氏名：佐藤', '佐藤（営業）', '001 佐藤 様', '新規 佐藤', '【更新】佐藤 様'], ['佐藤 花子', '佐藤花子', '佐藤　花子 さん'], ['佐藤花子', '氏名: 佐藤 花子 様'],
    ['1001', '番号：1001', '番号1001', 'No.1001', 'No 1001', 'ID 1001', '1001 佐藤', '1001番', '#1001', '１００１'], ['A-12', 'A−12', '型番 A-12 / 在庫あり'],
    ['ノート A4', 'ノート A4', 'ノートA4', '更新 ノート A4', '「ノート A4」', 'ノート A4（方眼）'], ['架空ビル1', '架空ビル1 御中'], ['りんご', 'りんご 5個', 'りんご 1,000円', 'りんご（青森産）'], ['山田商事', '山田商事 御中'], ['㈱山田商事', '(株)山田商事 御中'],
    ['ヤマダ', 'ﾔﾏﾀﾞ 様'], ['1000', '1,000円'], ['1,000', '1000'], ['2026/1/5', '2026年1月5日（月）', '2026-01-05', '2026/01/05'], ['a@example.invalid', 'a@example.invalid']])
    for (const line of lines) assert.equal(holds(line, value), true, value + ' in ' + line);
  // Another way of writing is not guessed, and the row stops.
  for (const [line, value] of [['12月24日', '2026/12/24'], ['1,000.00', '1000'], ['髙橋 様', '高橋'], ['氏名 佐藤', '佐藤'], ['新規佐藤', '佐藤'], ['ノート A4 5冊', 'ノート A4']]) assert.equal(holds(line, value), false, value + ' in ' + line);
  for (const none of ['', ' 　', '-', '（）', null, undefined]) assert.equal(valueForm(none), '');
  assert.equal(holdsValue('佐藤 様', ''), false);
});

import { hintRule, hintChecker, numberOf, wordsNumber } from '../prototype/combined-check/web-values.mjs';

test('#94 hints distinguish unchecked constraints from invalid formats',()=>{
  for (const [type,text] of [['date','2025/2/29'],['number','五'],['checkbox','たぶん']]) {
    assert.ok(hintChecker(type,null).reason(text));
  }
  assert.equal(hintChecker('date',null).reason('2024/2/29'),'');
  assert.equal(hintChecker('select',null).unknown,true);
  assert.equal(hintChecker('text',null).reason('長い例'),'');
  const field=hintChecker('text',hintRule('text',{limit:2}));
  assert.equal(field.reason('甲乙'),'');
  assert.match(field.reason('甲乙丙'),/2文字/);
  assert.match(field.reason('甲\n乙'),/改行/);
});

test('#94 display-only choice numbers preserve ambiguity and reject malformed lists',()=>{
  const one={words:wordsNumber('新規'),value:numberOf('N')};
  const rule=items=>hintRule('select',{items});
  assert.equal(rule([{words:'原文',value:1}]),null);
  assert.equal(rule(Array(4097).fill(one)),null);
  const check=hintChecker('select',rule([one]));
  for (const value of ['新規','N',' 新規 ']) assert.equal(check.reason(value),'');
  assert.match(check.reason('通常'),/選択肢にありません/);
  assert.match(check.reason('新規\n'),/改行/);
  assert.match(hintChecker('checkbox',null).reason('1\n'),/改行/);
  assert.match(hintChecker('textarea',{limit:-1}).reason('a\u0001'),/制御文字/);
  assert.equal(hintChecker('textarea',{limit:-1}).reason('a\nb'),'');
  assert.ok(hintChecker('select',rule([one,one])).reason('N'));
  assert.match(hintChecker('select',rule([one,one])).reason('新規'),/複数/);
  const radio=hintChecker('radio',hintRule('radio',{items:[one]}));
  assert.equal(radio.reason('新規'),'');
  assert.ok(radio.reason('N'));
});

import { checkboxAction, checkboxGroups, initialCheckbox } from '../prototype/combined-check/web-values.mjs';
test('checkbox defaults apply only when enabled, never to new words (#122)',()=>{
  assert.deepEqual(['あり','なし','有','無','済','×','Yes',' はい ','',' '].map(initialCheckbox),
    ['on','off','on','off','','','','on','off','']);
  for (const n of [0,1,10,11,100,101]) assert.equal(checkboxGroups(Array.from({length:n},(_,i)=>String(i))).length,n);
  assert.deepEqual(checkboxGroups(['',' ','']).map(w=>[w.text,w.count]),[['',2],[' ',1]]);
  const map={entries:[{source:numberOf(''),action:'skip'}]};
  assert.equal(checkboxAction(map,'',true),'keep');
  assert.equal(checkboxAction(map,''),'skip');
  assert.equal(checkboxAction(map,'有'),'unset');
});
