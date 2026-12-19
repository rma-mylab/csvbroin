// The real page script (built as the combined ZIP builds it) over a small fake page:
// where the marks are drawn, that they follow the element, and that none is left
// when the page is operated or the session ends. The ZIP browser test covers a real page.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { after, test } from 'node:test';
import { buildCombinedCheck } from './combined-check-kit.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-surface-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const code = await readFile(join(extension, 'combo-web-surface.js'), 'utf8');

class Node {
  constructor(tagName, attrs = {}) {
    Object.assign(this, { tagName, attrs: { ...attrs }, style: Object.assign({ setProperty(name, value) { this[name] = value; } }), children: [],
      dataset: {}, textContent: '', parent: null, isConnected: false, shadow: null, rect: { left: 10, top: 40, width: 100, height: 20 } });
  }
  get id() { return this.attrs.id ?? ''; }
  get firstChild() { return this.children[0] ?? null; }
  append(...kids) { for (const kid of kids) { kid.parent = this; kid.isConnected = this.isConnected; this.children.push(kid); this.reach(kid); } }
  reach(kid) { for (const child of kid.children) { child.isConnected = kid.isConnected; this.reach(child); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); this.parent = null; this.isConnected = false; }
  setAttribute(name, value) { this.attrs[name] = value; }
  getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; }
  hasAttribute(name) { return Object.hasOwn(this.attrs, name); }
  attachShadow() { this.shadow = new Node('#shadow'); this.shadow.isConnected = true; return this.shadow; }
  getBoundingClientRect() { const r = this.rect; return { ...r, right: r.left + r.width, bottom: r.top + r.height }; }
  getClientRects() { return [this.getBoundingClientRect()]; }
  getRootNode() { return document; }
  closest() { return null; }
  matches() { return false; }
}
// Text-like fields keep their value behind a prototype accessor, as in a browser.
class Field extends Node {
  constructor(tagName, type, attrs = {}, rect) {
    super(tagName, attrs);
    Object.assign(this, { type, form: null, labels: [], maxLength: -1, isConnected: true, current: '', events: [], effect: null, scrolls: 0 });
    if (rect) this.rect = rect;
  }
  getAttribute(name) { return super.getAttribute(name); }
  dispatchEvent(event) { this.events.push(event.type); this.effect?.(event.type); return true; }
  scrollIntoView() { this.scrolls++; const by = this.rect.top - 290; for (const field of onPage) field.rect = { ...field.rect, top: field.rect.top - by }; }
  closest(selector) { return this.hiddenBy && selector.includes(this.hiddenBy) ? this : null; }
}
const value = { get() { return this.current; }, set(next) { this.current = next; }, configurable: true };
class HTMLInputElement extends Field { constructor(...args) { super('INPUT', 'text', ...args); } }
class HTMLTextAreaElement extends Field { constructor(...args) { super('TEXTAREA', 'textarea', ...args); } }
class HTMLSelectElement extends Field {
  constructor(options, ...args) { super('SELECT', 'select-one', ...args); this.multiple = false;
    this.options = options.map(value => ({ value, matches: () => false })); }
}
for (const type of [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement]) Object.defineProperty(type.prototype, 'value', value);
let onPage = [];
const html = new Node('HTML');
html.isConnected = true;
const target = new Node('DIV', { id: 'deep' });
target.isConnected = true;
let frames = [], listeners = {}, onConnect, scrolled = [];
const document = {
  documentElement: html, visibilityState: 'visible',
  createElement: tag => new Node(tag.toUpperCase()),
  querySelectorAll: selector => selector === '#deep' ? [target] : onPage.filter(field => '#' + field.id === selector),
  querySelector: selector => document.querySelectorAll(selector)[0] ?? null,
  getElementById: id => onPage.find(field => field.id === id) ?? null,
  getElementsByName: name => onPage.filter(field => field.getAttribute('name') === name),
  elementFromPoint: () => target,
  addEventListener: (type, fn, options) => { (listeners[type] ??= []).push({ fn, signal: options?.signal }); },
};
const fire = (type, event) => { for (const { fn, signal } of listeners[type] ?? []) if (!signal?.aborted) fn(event); };
target.scrollIntoView = () => scrolled.push(marksOnPage().length);
const marksOnPage = () => html.children.filter(node => node.hasAttribute('data-csvbroin-marks'));
const sandbox = {
  document, location: { href: 'https://a.invalid/p', protocol: 'https:' }, innerWidth: 800, innerHeight: 600,
  HTMLElement: Node, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, getComputedStyle: el => ({ visibility: 'visible', display: 'block', opacity: '1', ...el.computed }),
  CSS: { escape: x => x }, performance, crypto, setTimeout, clearTimeout, MessageChannel, Event, Error, AbortController, URL,
  requestAnimationFrame: fn => frames.push(fn), cancelAnimationFrame: id => { frames[id - 1] = null; },
  chrome: { runtime: { id: 'ext', onConnect: { addListener: fn => { onConnect = fn; } } } },
  addEventListener: (type, fn, options) => { (listeners[type] ??= []).push({ fn, signal: options?.signal }); },
  navigation: undefined,
};
sandbox.window = sandbox.top = sandbox.globalThis = sandbox;
// requestAnimationFrame returns an id the page can cancel with.
sandbox.requestAnimationFrame = fn => frames.push(fn);
const tick = () => { const run = frames.filter(Boolean); frames = []; for (const fn of run) fn(); };
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

let latest = null;
function connect() {
  latest?.disconnects.forEach(fn => fn()); // The page serves one session at a time.
  const port = { name: 'combo-web-top', sender: { id: 'ext' }, sent: [], handlers: [], disconnects: [], disconnect() {} };
  port.postMessage = message => port.sent.push(structuredClone(message));
  port.onMessage = { addListener: fn => port.handlers.push(fn) };
  port.onDisconnect = { addListener: fn => port.disconnects.push(fn) };
  onConnect(port);
  latest = port;
  port.say = message => { for (const fn of port.handlers) fn(message); };
  return port;
}
const cover = () => html.children.find(node => ['crosshair', 'default'].includes(node.style.cursor));
const click = () => {
  const shield = html.children.find(node => node.style.cursor === 'crosshair' || node.style.cursor === 'default');
  const event = { isTrusted: true, button: 0, target: shield, clientX: 5, clientY: 5, preventDefault() {}, stopImmediatePropagation() {} };
  fire('click', event);
};
const boxes = () => marksOnPage().flatMap(host => host.shadow.children);

test('a chosen element is marked with its number, the mark follows it, and nothing else is touched', () => {
  const port = connect();
  const before = JSON.stringify(target.attrs) + JSON.stringify(target.style) + target.children.length;
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 4 });
  assert.equal(marksOnPage().length, 0, 'nothing is drawn before a target is accepted');
  click();
  assert.deepEqual(port.sent.at(-1), { kind: 'mapped', column: '1', field: 'scroll', shape: 'section' });
  assert.equal(marksOnPage().length, 1);
  const host = marksOnPage()[0];
  assert.equal(host.style['pointer-events'], 'none', 'the layer takes no clicks');
  assert.equal(boxes()[0].dataset.mark, '4');
  assert.equal(boxes()[0].firstChild.textContent, '印4');
  assert.equal(host.id, '', 'the layer has no id of its own');
  tick();
  assert.deepEqual([boxes()[0].style.left, boxes()[0].style.top, boxes()[0].style.width, boxes()[0].style.height], ['10px', '40px', '100px', '20px']);
  target.rect = { left: 30, top: 300, width: 60, height: 10 }; // The page scrolled or resized.
  tick();
  assert.deepEqual([boxes()[0].style.left, boxes()[0].style.top, boxes()[0].style.width], ['30px', '300px', '60px']);
  target.rect = { left: 30, top: 900, width: 60, height: 10 }; // Off screen: hidden, not misplaced.
  tick();
  assert.equal(boxes()[0].style.display, 'none');
  assert.equal(JSON.stringify(target.attrs) + JSON.stringify(target.style) + target.children.length, before, 'the target itself must not change');
  target.rect = { left: 10, top: 40, width: 100, height: 20 };
  tick();
  // The panel's review lists no step any more: the mark leaves the page.
  port.say({ action: 'keep', keep: { inputs: [], actions: [] } });
  assert.equal(marksOnPage().length, 0);
  port.disconnects.forEach(fn => fn());
});

test('the mark is gone before the page is operated, and never comes back', async () => {
  const port = connect();
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 1 });
  click();
  assert.equal(marksOnPage().length, 1);
  port.say({ action: 'workflow', steps: [{ kind: 'scroll', target: '1' }], rows: [[]], registration: null });
  assert.equal(port.sent.at(-1).kind, 'checked', JSON.stringify(port.sent.at(-1)));
  assert.equal(marksOnPage().length, 1, 'checking does not operate the page');
  scrolled = [];
  port.say({ action: 'fill', position: 1 });
  assert.equal((await answer(port, 'filled')).kind, 'filled');
  assert.deepEqual(scrolled, [0], 'a mark was on the page when it was scrolled');
  assert.equal(marksOnPage().length, 0);
  tick();
  assert.equal(marksOnPage().length, 0, 'no frame may draw it again');
  port.say({ action: 'keep', keep: { inputs: [], actions: ['1'] } });
  assert.equal(marksOnPage().length, 0, 'no sync may draw it again after the run started');
  port.disconnects.forEach(fn => fn());
});

for (const how of ['cancel by Escape after the check', 'disconnect', 'page navigation', 'invalid command']) test((how === 'cancel by Escape after the check' ? 'what happens to the mark after ' : 'no mark remains after ') + how, () => {
  const port = connect();
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 2 });
  click();
  assert.equal(marksOnPage().length, 1);
  if (how === 'cancel by Escape after the check') {
    port.say({ action: 'workflow', steps: [{ kind: 'scroll', target: '1' }], rows: [[]], registration: null });
    fire('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
  }
  else if (how === 'disconnect') port.disconnects.forEach(fn => fn());
  else if (how === 'page navigation') fire('pagehide', {});
  else port.say({ action: 'nonsense' });
  // Escape after the check only drops what was checked; the target and its mark stay.
  if (how === 'cancel by Escape after the check') {
    assert.equal(port.sent.at(-1).kind, 'reset');
    assert.equal(marksOnPage().length, 1);
    return port.disconnects.forEach(fn => fn());
  }
  assert.equal(marksOnPage().length, 0);
  if (how !== 'disconnect') assert.equal(port.sent.at(-1).kind, 'end');
});

test('a mark number is required and belongs to one target', () => {
  for (const mark of [undefined, 0, 100, 1.5, '1']) {
    const port = connect();
    port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark });
    assert.equal(port.sent.at(-1)?.kind, 'end', String(mark));
  }
  const port = connect();
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 3 });
  click();
  assert.equal(port.sent.at(-1).kind, 'mapped');
  port.say({ action: 'select', column: '2', role: 'scroll', repick: false, mark: 3, keep: { inputs: [], actions: ['1'] } });
  assert.equal(port.sent.at(-1).kind, 'end', 'another target must not take mark 3');
});

// ---- Escape and cancel ----
const escape = () => fire('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
const begin = port => port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 1 });
const repick = { action: 'select', column: '1', role: 'scroll', repick: true, mark: 1, keep: { inputs: [], actions: ['1'] } };
const pickAgain = { ...repick, repick: false, keep: { inputs: [], actions: [] } };
const check = { action: 'workflow', steps: [{ kind: 'scroll', target: '1' }], rows: [[]], registration: null };
const close = port => port.disconnects.forEach(fn => fn());
// One whole mouse click. Returns how many of its events would have reached the page.
function gesture() {
  let reached = 0, cancelled = false;
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    if (cancelled && type.startsWith('mouse')) continue; // As in Chrome, after a cancelled pointerdown.
    let stopped = false;
    fire(type, { isTrusted: true, button: 0, target: cover(), clientX: 5, clientY: 5,
      preventDefault() { if (type === 'pointerdown') cancelled = true; }, stopImmediatePropagation() { stopped = true; } });
    if (!stopped) reached++;
  }
  return reached;
}

test('Escape while choosing cancels only that selection; the former target stays', () => {
  const port = connect();
  begin(port);
  escape();
  assert.deepEqual(port.sent, [{ kind: 'pick-cancelled' }]);
  assert.equal(cover(), undefined);
  port.say(pickAgain);
  gesture();
  port.say(repick);
  escape();
  assert.deepEqual(port.sent.at(-1), { kind: 'pick-cancelled' });
  assert.equal(marksOnPage().length, 1, 'the former target and its mark stay');
  port.say(check);
  assert.equal(port.sent.at(-1).kind, 'checked');
  close(port);
});

test('Escape after a choice removes only the cover and tells nobody', () => {
  const port = connect();
  begin(port);
  gesture();
  assert(cover(), 'the page stays covered after a choice');
  assert.equal(gesture(), 0);
  const sent = port.sent.length;
  escape();
  assert.equal(cover(), undefined);
  assert.equal(port.sent.length, sent);
  assert.equal(marksOnPage().length, 1);
  assert.equal(gesture(), 5, 'the page can be used again');
  port.say(check);
  assert.equal(port.sent.at(-1).kind, 'checked');
  close(port);
});

test('a cancel that arrives after the choice puts the former state back', () => {
  const port = connect();
  begin(port);
  gesture();
  port.say({ action: 'cancel-pick', id: 7 });
  assert.deepEqual(port.sent.at(-1), { kind: 'pick-cancelled', id: 7 });
  assert.equal(marksOnPage().length, 0, 'a cancelled first choice must not remain');
  assert.equal(cover(), undefined);
  port.say(pickAgain);
  gesture();
  port.say(repick);
  const other = new Node('DIV', { id: 'deep' }), { querySelector, querySelectorAll, elementFromPoint } = document;
  other.isConnected = true;
  Object.assign(document, { querySelector: () => other, querySelectorAll: () => [other], elementFromPoint: () => other });
  gesture();
  assert.equal(port.sent.at(-1).kind, 'mapped');
  port.say({ action: 'cancel-pick', id: 8 });
  Object.assign(document, { querySelector, querySelectorAll, elementFromPoint });
  port.say(check);
  assert.equal(port.sent.at(-1).kind, 'checked', 'the former element must be the target again');
  close(port);
});


// ---- Fields and values ----
// Chooses each field for column 1, 2, ... and returns the port, ready to be checked.
async function fields(...list) {
  onPage = list;
  const port = connect(), { elementFromPoint } = document;
  list.forEach((field, index) => {
    const column = index + 1, keep = { inputs: list.slice(0, index).map((_, i) => i + 1), actions: [] };
    const { rect } = field;
    field.rect = { ...rect, top: 40 }; // The user scrolled there to choose it, and back.
    document.elementFromPoint = () => field;
    port.say(index ? { action: 'select', column, role: 'input', repick: false, mark: column, keep } :
      { action: 'begin', url: 'https://a.invalid/p', column, role: 'input', mark: column });
    gesture();
    field.rect = rect;
    assert.equal(port.sent.at(-1).kind, 'mapped', 'field ' + column + ': ' + JSON.stringify(port.sent.at(-1)));
  });
  document.elementFromPoint = elementFromPoint;
  return port;
}
const row = (...values) => values.map((text, index) => [index + 1, text]);
const answer = async (port, kind) => {
  for (let i = 0; i < 200 && ![kind, 'end', 'refused'].includes(port.sent.at(-1)?.kind); i++) await new Promise(done => setTimeout(done, 5));
  return port.sent.at(-1);
};
async function run(port, ...rows) {
  port.say({ action: 'preflight', rows });
  if (port.sent.at(-1).kind !== 'checked') return port.sent.at(-1);
  port.say({ action: 'fill', position: 1 });
  return answer(port, 'filled');
}
const below = { left: 10, top: 4000, width: 100, height: 20 };

test('a long form is filled although its fields are never all on screen; each one is scrolled into view first', async () => {
  const first = new HTMLInputElement({ id: 'first' }), last = new HTMLTextAreaElement({ id: 'last' }, { ...below });
  const port = await fields(first, last);
  last.effect = type => { if (type === 'input') assert(last.rect.top < 600 && last.rect.top >= 0, 'written while off screen'); };
  assert.deepEqual(await run(port, row('a', 'b')), { kind: 'filled', position: 1, changed: 0 });
  assert.deepEqual([first.value, last.value, first.scrolls, last.scrolls], ['a', 'b', 0, 1]);
  close(port);
});

test('a field that is not shown on the page is still no target', async () => {
  for (const change of [x => { x.hiddenBy = 'hidden'; }, x => { x.hiddenBy = 'inert'; }, x => { x.computed = { display: 'none' }; },
    x => { x.computed = { visibility: 'hidden' }; }, x => { x.computed = { opacity: '0' }; }, x => { x.rect = { ...below, width: 0 }; },
    x => { x.getClientRects = () => []; }, x => { x.matches = () => true; }, x => { x.type = 'password'; }]) {
    const first = new HTMLInputElement({ id: 'first' }), other = new HTMLInputElement({ id: 'other' }, { ...below });
    const port = await fields(first, other);
    change(other);
    assert.deepEqual([(await run(port, row('a', 'b'))).code, first.value, other.value], ['target', '', ''], String(change));
  }
  // It can no longer be brought on screen: nothing is written there either.
  const stuck = new HTMLInputElement({ id: 'stuck' });
  const port = await fields(stuck);
  stuck.rect = { left: -5000, top: 40, width: 100, height: 20 };
  assert.deepEqual([(await run(port, row('a'))).code, stuck.value], ['target', '']);
});

test('a replaced, duplicated or added second match stops before anything is written', async () => {
  for (const change of [x => { x.isConnected = false; }, () => { onPage = [...onPage, new HTMLInputElement({ id: 'second' })]; },
    () => { onPage = [onPage[0], new HTMLInputElement({ id: 'second' })]; }, x => { x.form = {}; }]) for (const late of [false, true]) {
    const first = new HTMLInputElement({ id: 'first' }), second = new HTMLInputElement({ id: 'second' });
    const port = await fields(first, second);
    if (late) port.say({ action: 'preflight', rows: [row('a', 'b')] });
    change(second);
    port.say(late ? { action: 'fill', position: 1 } : { action: 'preflight', rows: [row('a', 'b')] });
    assert.equal((await answer(port, 'end')).code, 'target');
    assert.deepEqual([first.value, second.value], ['', '']);
  }
  // The same, caused by the first write: later fields stay as they were.
  const first = new HTMLInputElement({ id: 'first' }), second = new HTMLInputElement({ id: 'second' });
  const port = await fields(first, second);
  first.effect = () => { second.isConnected = false; };
  assert.equal((await run(port, row('a', 'b'))).code, 'partial');
  assert.deepEqual([first.value, second.value], ['a', '']);
});

test('fields that hold something are overwritten, an empty cell empties the field, and only their number is told', async () => {
  const text = new HTMLInputElement({ id: 'text' }), area = new HTMLTextAreaElement({ id: 'area' }),
    choice = new HTMLSelectElement(['', 'N', 'S'], { id: 'choice' }), empty = new HTMLInputElement({ id: 'empty' });
  Object.assign(text, { current: 'SECRET-OLD' });
  Object.assign(area, { current: 'former row' });
  Object.assign(choice, { current: 'S' });
  const port = await fields(text, area, choice, empty);
  port.say({ action: 'preflight', rows: [row('new', '', '', 'x'), row('next', 'y', 'N', '')] });
  assert.deepEqual(port.sent.at(-1), { kind: 'checked', overwrite: 3 });
  port.say({ action: 'fill', position: 1 });
  assert.deepEqual(await answer(port, 'filled'), { kind: 'filled', position: 1, changed: 0 });
  assert.deepEqual([text, area, choice, empty].map(x => x.value), ['new', '', '', 'x']);
  port.sent = [];
  port.say({ action: 'fill', position: 2 }); // No emptying in between: the next row simply replaces it.
  assert.deepEqual(await answer(port, 'filled'), { kind: 'filled', position: 2, changed: 0 });
  assert.deepEqual([text, area, choice, empty].map(x => x.value), ['next', 'y', 'N', '']);
  close(port);
  // A list without an empty choice cannot take an empty cell.
  const strict = new HTMLSelectElement(['N'], { id: 'strict' });
  strict.current = 'N';
  assert.equal((await run(await fields(strict), row(''))).code, 'value');
  assert.equal(strict.value, 'N');
});

test('only the field itself limits the length, and no word in its name refuses it', async () => {
  const long = 'あ'.repeat(5000), words = new HTMLInputElement({ id: 'card-token', name: 'auth_code', 'aria-label': '認証カード番号' });
  words.labels = [{ textContent: 'パスワード', childNodes: [] }];
  const port = await fields(words);
  assert.equal((await run(port, row(long))).kind, 'filled');
  assert.equal(words.value, long);
  close(port);
  for (const [text, code] of [['x'.repeat(200), undefined], ['x'.repeat(201), 'value']]) {
    const field = new HTMLTextAreaElement({ id: 'limited' });
    field.maxLength = 200;
    const limited = await fields(field);
    assert.equal((await run(limited, row(text))).code, code);
    close(limited);
  }
  // The same through the path that clicks or scrolls as well.
  const field = new HTMLInputElement({ id: 'first' }), both = await fields(field), { elementFromPoint } = document;
  document.elementFromPoint = () => target;
  both.say({ action: 'select', column: '2', role: 'scroll', repick: false, mark: 2, keep: { inputs: [1], actions: [] } });
  gesture();
  document.elementFromPoint = elementFromPoint;
  both.say({ action: 'workflow', steps: [{ kind: 'input', column: 1 }, { kind: 'scroll', target: '2' }], rows: [row(long)], registration: null });
  assert.equal(both.sent.at(-1).kind, 'checked');
  both.say({ action: 'fill', position: 1 });
  assert.equal((await answer(both, 'filled')).kind, 'filled');
  assert.equal(field.value, long);
  close(both);
});

test('a hidden page, or one that loses the focus, goes on: choosing, checking and filling', async () => {
  document.visibilityState = 'hidden';
  const field = new HTMLInputElement({ id: 'first' }), port = await fields(field);
  for (const [type, event] of [['visibilitychange', {}], ['blur', { target: vm.runInContext('window', sandbox) }]]) fire(type, event);
  assert.equal((await run(port, row('a'))).kind, 'filled');
  document.visibilityState = 'visible';
  assert.equal(field.value, 'a');
  close(port);
});

test('a page that moved on, or a stop in the middle of a row, gets no further input', async () => {
  for (const [stop, code] of [[() => { sandbox.location.href = 'https://a.invalid/other'; }, 'unknown'], [port => close(port), undefined]]) {
    const first = new HTMLInputElement({ id: 'first' }), second = new HTMLInputElement({ id: 'second' });
    const port = await fields(first, second);
    first.effect = type => { if (type === 'change') stop(port); };
    port.say({ action: 'preflight', rows: [row('a', 'b')] });
    port.say({ action: 'fill', position: 1 });
    await new Promise(done => setTimeout(done, 60));
    sandbox.location.href = 'https://a.invalid/p';
    assert.deepEqual([first.value, second.value], ['a', '']);
    if (code) assert.equal(port.sent.at(-1).code, code);
  }
  const field = new HTMLInputElement({ id: 'first' }), port = await fields(field);
  port.say({ action: 'preflight', rows: [row('a')] });
  sandbox.location.href = 'https://a.invalid/other';
  port.say({ action: 'fill', position: 1 });
  sandbox.location.href = 'https://a.invalid/p';
  assert.deepEqual([port.sent.at(-1).kind, field.value], ['end', '']);
});

test('a problem found by the check, or going back after it, keeps the chosen targets', async () => {
  const field = new HTMLInputElement({ id: 'first' });
  field.maxLength = 3;
  const port = await fields(field), fill = { action: 'fill', position: 1 };
  port.say({ action: 'preflight', rows: [row('ok'), row('long')] });
  assert.deepEqual(port.sent.at(-1), { kind: 'refused', code: 'value', position: 2, columnId: 1 });
  assert.equal(marksOnPage().length, 1);
  port.say({ action: 'preflight', rows: [row('old')] });
  port.say({ action: 'edit' });
  assert.equal(marksOnPage().length, 1);
  port.say({ action: 'preflight', rows: [row('new')] });
  assert.equal(port.sent.at(-1).kind, 'checked');
  port.say(fill);
  await answer(port, 'filled');
  assert.equal(field.value, 'new', 'only what was checked last is written');
  close(port);
  const early = await fields(new HTMLInputElement({ id: 'first' }));
  early.say({ action: 'preflight', rows: [row('a')] });
  early.say({ action: 'edit' });
  early.say(fill);
  assert.deepEqual([early.sent.at(-1).kind, onPage[0].value], ['end', ''], 'nothing runs without a new check');
});

test('a changed click or scroll target is refused with the number of its step', () => {
  const port = connect();
  begin(port);
  gesture();
  const { querySelector } = document;
  document.querySelector = () => new Node('DIV', { id: 'deep' });
  port.say(check);
  document.querySelector = querySelector;
  assert.deepEqual(port.sent.at(-1), { kind: 'refused', code: 'target', step: 1 });
  port.say(check);
  assert.equal(port.sent.at(-1).kind, 'checked');
  close(port);
});

// ---- The targets stay on the same page ----
test('after a run the page goes back to the settings: the mark returns and the same target runs again', async () => {
  const port = connect();
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 1 });
  click();
  for (const round of [1, 2]) {
    port.say({ action: 'workflow', steps: [{ kind: 'scroll', target: '1' }], rows: [[]], registration: null });
    assert.equal(port.sent.at(-1).kind, 'checked', 'round ' + round + ' ' + JSON.stringify(port.sent.at(-1)));
    port.say({ action: 'fill', position: 1 });
    assert.equal((await answer(port, 'filled')).kind, 'filled');
    port.sent.length = 0;
    port.say({ action: 'reset' });
    assert.deepEqual(port.sent, [{ kind: 'reset' }]);
    assert.equal(marksOnPage().length, 1, 'the chosen target is marked again');
    assert.equal(cover(), undefined, 'the page is not covered after a run');
  }
  port.disconnects.forEach(fn => fn());
});

test('which column goes into a chosen field can be changed without choosing it again', async () => {
  onPage = [new HTMLInputElement({ id: 'x' }), new HTMLInputElement({ id: 'y' })];
  const port = connect(), previous = document.elementFromPoint;
  document.elementFromPoint = () => onPage[0];
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: 1, role: 'input', mark: 1 });
  click();
  document.elementFromPoint = () => onPage[1];
  port.say({ action: 'select', column: 2, role: 'input', repick: false, mark: 2, keep: { inputs: [1], actions: [] } });
  click();
  port.say({ action: 'move', from: 1, to: 2 }); // Both chosen: they swap.
  port.say({ action: 'preflight', rows: [[[1, 'one'], [2, 'two']]] });
  assert.equal(port.sent.at(-1).kind, 'checked', JSON.stringify(port.sent.at(-1)));
  port.say({ action: 'fill', position: 1 });
  assert.equal((await answer(port, 'filled')).kind, 'filled');
  assert.deepEqual(onPage.map(field => field.current), ['two', 'one']);
  port.say({ action: 'reset' });
  port.say({ action: 'move', from: 1, to: 3 }); // To a column without a field.
  port.say({ action: 'keep', keep: { inputs: [2, 3], actions: [] } });
  assert.notEqual(port.sent.at(-1).kind, 'end');
  port.disconnects.forEach(fn => fn());
  document.elementFromPoint = previous;
  onPage = [];
});

test('a value the page reshapes is accepted and counted; an emptied or restored field still stops', async () => {
  for (const [name, reshape, former, expected] of [
    ['reshaped', () => '1,000', '', { kind: 'filled', position: 1, changed: 1 }],
    ['reshaped over an old value', () => '1,000', '5', { kind: 'filled', position: 1, changed: 1 }],
    ['emptied', () => '', '', 'partial'],
    ['back to the old value', () => '5', '5', 'partial']]) {
    const first = new HTMLInputElement({ id: 'first' }), second = new HTMLInputElement({ id: 'second' });
    first.current = former;
    const port = await fields(first, second);
    let done = false;
    first.effect = type => { if (type === 'input' && !done) { done = true; first.current = reshape(); } };
    const answered = await run(port, row('1000', 'b'));
    if (typeof expected === 'string') {
      assert.deepEqual([answered.code, second.value], [expected, ''], name);
    } else {
      assert.deepEqual([answered, first.value, second.value], [expected, '1,000', 'b'], name);
      close(port);
    }
  }
});

test('a site that writes back the old formatting of the same value continues; a real revert or another number stops', async () => {
  for (const [former, data, shown] of [['1,000', '1000', '1,000'], ['2026/01/05', '2026-1-5', '2026/01/05'], ['03-1234-5678', '0312345678', '03-1234-5678'],
    ['１２３', '123', '１２３']]) {
    const first = new HTMLInputElement({ id: 'first' }), second = new HTMLInputElement({ id: 'second' });
    first.current = former;
    const port = await fields(first, second);
    first.effect = type => { if (type === 'input') first.current = shown; };
    assert.deepEqual([await run(port, row(data, 'b')), second.value], [{ kind: 'filled', position: 1, changed: 1 }, 'b'], former);
    close(port);
  }
  for (const [former, data] of [['山田', '佐藤'], ['1.5', '15'], ['-5', '5'], ['15', '1.5'], ['5', '-5'], ['1-000', '-1000']]) {
    const first = new HTMLInputElement({ id: 'first' }), second = new HTMLInputElement({ id: 'second' });
    first.current = former;
    const port = await fields(first, second);
    first.effect = type => { if (type === 'input') first.current = former; };
    assert.deepEqual([(await run(port, row(data, 'b'))).code, second.value], ['partial', ''], former + ' / ' + data);
  }
});
