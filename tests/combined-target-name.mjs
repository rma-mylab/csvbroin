// The name and kind shown for a chosen element, over a minimal fake DOM.
// Nothing a user typed or chose, and no page text, may reach the name.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptTargetName, acceptTargetShape, cleanTargetName, describeTarget, targetNameAllowed, targetNameOf, targetShapeOf }
  from '../prototype/combined-check/web-target-name.mjs';

const text = data => ({ nodeType: 3, data });
function node(tagName, attrs = {}, ...children) {
  const { value, type, labels, ...rest } = attrs;
  return { nodeType: 1, tagName, value, type, labels, childNodes: children.map(x => typeof x === 'string' ? text(x) : x),
    getAttribute: name => Object.hasOwn(rest, name) ? String(rest[name]) : null,
    hasAttribute: name => Object.hasOwn(rest, name) };
}
const label = (...children) => node('LABEL', {}, ...children);
const field = (tag, attrs, ...labels) => Object.assign(node(tag, attrs), { labels });

test('a name is whitespace-folded, free of control and bidirectional characters, and cut to 30', () => {
  assert.equal(cleanTargetName('  次へ \n\t進む  '), '次へ 進む');
  assert.equal(cleanTargetName('a\u202eb\u2066c\u200bd\u0000e\u007f\u0085f'), 'abcdef');
  assert.equal(cleanTargetName('a\ufeffb'), 'a b');
  assert.equal(cleanTargetName('a\u2028b\u2029c'), 'a b c');
  assert.equal(cleanTargetName('x'.repeat(30)), 'x'.repeat(30));
  assert.equal(cleanTargetName('x'.repeat(31)), 'x'.repeat(29) + '…');
  assert.equal(Array.from(cleanTargetName('😀'.repeat(50))).length, 30);
  assert.equal(cleanTargetName('a\ud800b'), 'ab');
  for (const raw of [null, undefined, 5, {}, []]) assert.equal(cleanTargetName(raw), '');
  for (const raw of ['x'.repeat(500), 'あ \u202e い', '\u0000']) assert.equal(cleanTargetName(cleanTargetName(raw)), cleanTargetName(raw));
});

test('the router and the panel accept exactly a clean name and nothing else', () => {
  assert.equal(acceptTargetName('次へ'), '次へ');
  assert.equal(acceptTargetName('x'.repeat(29) + '…'), 'x'.repeat(29) + '…');
  for (const bad of ['', ' a', 'a ', 'a  b', 'a\nb', 'a\u202eb', 'a\u200bb', 'x'.repeat(31), 'x'.repeat(65), 5, null, undefined, {}, ['a']])
    assert.equal(acceptTargetName(bad), '', JSON.stringify(bad));
  assert.equal(acceptTargetShape('heading'), 'heading');
  for (const bad of ['', 'BUTTON', 'x', 5, null, {}]) assert.equal(acceptTargetShape(bad), 'other');
});

test('kinds of element', () => {
  assert.equal(targetShapeOf(node('BUTTON')), 'button');
  assert.equal(targetShapeOf(node('INPUT', { type: 'button' })), 'button');
  assert.equal(targetShapeOf(node('INPUT', { type: 'submit' })), 'button');
  assert.equal(targetShapeOf(node('DIV', { role: 'button' })), 'button');
  assert.equal(targetShapeOf(node('INPUT', { type: 'text' })), 'input');
  assert.equal(targetShapeOf(node('INPUT', {})), 'input');
  assert.equal(targetShapeOf(node('TEXTAREA')), 'textarea');
  assert.equal(targetShapeOf(node('SELECT')), 'select');
  assert.equal(targetShapeOf(node('H2')), 'heading');
  assert.equal(targetShapeOf(node('DIV', { role: 'heading' })), 'heading');
  assert.equal(targetShapeOf(node('SECTION')), 'section');
  assert.equal(targetShapeOf(node('DIV')), 'section');
  assert.equal(targetShapeOf(node('A')), 'link');
  assert.equal(targetShapeOf(node('SPAN')), 'other');
  assert.equal(targetShapeOf(null), 'other');
});

test('a group of radio buttons is named by its own frame, never by one of its choices', () => {
  const inside = (box, name = 'plan') => Object.assign(field('INPUT', { type: 'radio', 'aria-label': '急ぎ' }, label('急ぎ')), { name, closest: () => box });
  const frame = (children, elements) => Object.assign(node('FIELDSET', {}, ...children), { children, elements });
  const legend = node('LEGEND', {}, '配送 方法'), button = { type: 'radio', name: 'plan' };
  assert.equal(targetNameOf(inside(frame([legend], [button, button]))), '配送 方法');
  assert.equal(targetNameOf(inside(frame([legend], [button, { type: 'text', name: 'memo' }]))), '', 'the frame of a whole section');
  assert.equal(targetNameOf(inside(frame([], [button]))), '');
  assert.equal(targetNameOf(inside(node('DIV', { role: 'radiogroup', 'aria-label': '配送' }))), '配送');
  assert.equal(targetNameOf(inside(null)), '');
});

test('a button is named by its caption, or the value of a button-type input', () => {
  assert.equal(targetNameOf(node('BUTTON', {}, '次へ')), '次へ');
  assert.equal(targetNameOf(node('BUTTON', {}, node('SPAN', {}, '詳細'), '　を表示')), '詳細 を表示');
  assert.equal(targetNameOf(node('INPUT', { type: 'button', value: '確認' })), '確認');
  assert.equal(targetNameOf(node('INPUT', { type: 'submit', value: '送信' })), '送信');
  assert.equal(targetNameOf(node('BUTTON', { 'aria-label': '閉じる' }, '×')), '閉じる');
  // A button with nothing safe to say has no name; it is shown as a number and a kind.
  assert.equal(targetNameOf(node('BUTTON', {}, node('INPUT', { value: 'SECRET' }), node('SELECT', {}, node('OPTION', {}, 'OPT')))), '');
  assert.equal(targetNameOf(node('BUTTON', {}, node('SCRIPT', {}, 'alert(1)'), node('STYLE', {}, 'x{}'), node('SPAN', { hidden: '' }, '隠し'))), '');
});

test('a field is named by its one label; what is typed or chosen never enters the name', () => {
  assert.equal(targetNameOf(field('INPUT', { type: 'text', value: 'LEAK-VALUE' }, label('品名 ', node('INPUT', { value: 'LEAK-INNER' })))), '品名');
  assert.equal(targetNameOf(field('TEXTAREA', { value: 'LEAK-TEXT' }, label('メモ', node('TEXTAREA', { value: 'LEAK-AREA' }, 'LEAK-CHILD')))), 'メモ');
  const select = node('SELECT', { value: 'S' }, node('OPTION', {}, '北'), node('OPTION', {}, '南'));
  assert.equal(targetNameOf(field('SELECT', { value: 'S' }, label('地区 ', select))), '地区');
  assert.equal(targetNameOf(field('SELECT', {}, label(select, node('OPTGROUP', {}, 'LEAK-GROUP'), node('DATALIST', {}, 'LEAK-LIST'), node('OUTPUT', {}, 'LEAK-OUT')))), '');
  assert.equal(targetNameOf(field('INPUT', { type: 'text' }, label('依頼', node('SPAN', { contenteditable: 'true' }, 'LEAK-EDIT'), '番号'))), '依頼番号');
  // Attributes other than aria-label are never read.
  assert.equal(targetNameOf(field('INPUT', { type: 'text', placeholder: 'LEAK-PLACEHOLDER', title: 'LEAK-TITLE', id: 'LEAK-ID', name: 'LEAK-NAME' })), '');
  assert.equal(targetNameOf(field('INPUT', { type: 'text', 'aria-label': '氏名', placeholder: 'LEAK' })), '氏名');
  // No label, or more than one label: unsure, so no name.
  assert.equal(targetNameOf(field('INPUT', { type: 'text' })), '');
  assert.equal(targetNameOf(field('INPUT', { type: 'text' }, label('一'), label('二'))), '');
  assert.equal(targetNameOf(field('INPUT', { type: 'text', value: 'LEAK-VALUE' }, label(node('INPUT', { value: 'LEAK-INNER' })))), '');
});

test('page text is never a name: headings, sections and links have none, unless the link is clicked', () => {
  const body = '受付番号 R-12345 と本文';
  for (const [tag, role, shape] of [['H1', 'scroll', 'heading'], ['DIV', 'scroll', 'section'], ['A', 'scroll', 'link'],
    ['SPAN', 'scroll', 'other']]) {
    const described = describeTarget(node(tag, { 'aria-label': '見出しの案内' }, body), role);
    assert.deepEqual(described, { shape, name: '' }, tag + '/' + role);
  }
  assert.deepEqual(describeTarget(node('BUTTON', {}, '次へ'), 'scroll'), { shape: 'button', name: '次へ' });
  assert.deepEqual(describeTarget(node('BUTTON', {}, '次へ'), 'click'), { shape: 'button', name: '次へ' });
  // A link that is to be clicked is a control like a button.
  assert.deepEqual(describeTarget(node('A', {}, '続けて登録'), 'click'), { shape: 'link', name: '続けて登録' });
  assert.deepEqual([targetNameAllowed('link'), targetNameAllowed('link', 'click')], [false, true]);
  assert.equal(targetNameAllowed('input'), true);
  assert.equal(targetNameAllowed('heading'), false);
});

test('a throwing page element yields no name instead of an error', () => {
  const hostile = new Proxy({}, { get() { throw Error('x'); } });
  assert.equal(targetNameOf(hostile), '');
  const broken = node('INPUT', { type: 'text' });
  Object.defineProperty(broken, 'labels', { get() { throw Error('x'); } });
  assert.equal(targetNameOf(broken), '');
});
