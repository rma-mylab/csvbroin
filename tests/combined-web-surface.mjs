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
  CSS: { escape: x => x }, performance, crypto, setTimeout, clearTimeout, Event, Error, AbortController, URL,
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

function connect() {
  const port = { name: 'combo-web-top', sender: { id: 'ext' }, sent: [], handlers: [], disconnects: [], disconnect() {} };
  port.postMessage = message => port.sent.push(structuredClone(message));
  port.onMessage = { addListener: fn => port.handlers.push(fn) };
  port.onDisconnect = { addListener: fn => port.disconnects.push(fn) };
  onConnect(port);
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

test('the mark is gone before the page is operated, and never comes back', () => {
  const port = connect();
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 1 });
  click();
  assert.equal(marksOnPage().length, 1);
  port.say({ action: 'workflow', steps: [{ kind: 'scroll', target: '1' }], rows: [[]], registration: null });
  assert.equal(port.sent.at(-1).kind, 'checked', JSON.stringify(port.sent.at(-1)));
  assert.equal(marksOnPage().length, 1, 'checking does not operate the page');
  scrolled = [];
  port.say({ action: 'fill', position: 1 });
  return new Promise(done => setTimeout(() => {
    assert.deepEqual(scrolled, [0], 'a mark was on the page when it was scrolled');
    assert.equal(port.sent.at(-1).kind, 'filled');
    assert.equal(marksOnPage().length, 0);
    tick();
    assert.equal(marksOnPage().length, 0, 'no frame may draw it again');
    port.say({ action: 'keep', keep: { inputs: [], actions: ['1'] } });
    assert.equal(marksOnPage().length, 0, 'no sync may draw it again after the run started');
    port.disconnects.forEach(fn => fn());
    done();
  }, 20));
});

for (const how of ['cancel by Escape after the check', 'disconnect', 'page navigation', 'invalid command']) test('no mark remains after ' + how, () => {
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

// ---- Escape, cancel, and leaving the window ----
const escape = () => fire('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
const begin = port => port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 1 });
const repick = { action: 'select', column: '1', role: 'scroll', repick: true, mark: 1, keep: { inputs: [], actions: ['1'] } };
const pickAgain = { ...repick, repick: false, keep: { inputs: [], actions: [] } };
const check = { action: 'workflow', steps: [{ kind: 'scroll', target: '1' }], rows: [[]], registration: null };
const close = port => port.disconnects.forEach(fn => fn());
const kinds = port => port.sent.map(x => x.kind);
const show = shown => { document.visibilityState = shown ? 'visible' : 'hidden'; fire('visibilitychange', {}); };
// One whole mouse click. Returns how many of its events would have reached the page.
function gesture({ at = performance.now(), detail = 1, between } = {}) {
  let reached = 0, cancelled = false;
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    if (type === 'pointerup') between?.();
    if (cancelled && type.startsWith('mouse')) continue; // As in Chrome, after a cancelled pointerdown.
    let stopped = false;
    fire(type, { isTrusted: true, button: 0, target: cover(), clientX: 5, clientY: 5, detail: type.startsWith('pointer') ? 0 : detail,
      timeStamp: at, preventDefault() { if (type === 'pointerdown') cancelled = true; }, stopImmediatePropagation() { stopped = true; } });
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

test('the click that brings the user back chooses nothing and never reaches the page', () => {
  const port = connect();
  begin(port);
  port.say({ action: 'pause' });
  assert.equal(cover().style.cursor, 'default');
  assert.equal(gesture(), 0);
  assert.deepEqual(port.sent, []);
  // The confirmation arrives in the middle of the returning click.
  assert.equal(gesture({ between: () => port.say({ action: 'resume', visit: 3 }) }), 0);
  assert.deepEqual(port.sent, [{ kind: 'resumed', visit: 3 }]);
  assert.equal(cover().style.cursor, 'crosshair');
  gesture({ at: performance.now() - 50 }); // Pressed before, delivered after the confirmation.
  gesture({ detail: 2 }); // The second half of a double click.
  assert.deepEqual(kinds(port), ['resumed']);
  gesture();
  assert.deepEqual(kinds(port), ['resumed', 'mapped'], 'a new click chooses as usual');
  close(port);
});

test('a page without a cover is covered from the pause until the returning gesture is over', async () => {
  const port = connect();
  begin(port);
  gesture();
  escape();
  port.say({ action: 'pause' });
  assert(cover());
  assert.equal(gesture({ between: () => port.say({ action: 'resume', visit: 1 }) }), 0);
  escape();
  assert.equal(port.sent.at(-1).kind, 'resumed', 'Escape changes nothing here');
  await new Promise(done => setTimeout(done, 450));
  assert.equal(cover(), undefined);
  assert.equal(gesture(), 5);
  close(port);
});

test('hiding the page pauses while choosing or setting up, and stops once it was checked', () => {
  const port = connect();
  begin(port);
  show(false);
  show(true);
  assert.deepEqual(port.sent, [{ kind: 'hidden' }, { kind: 'visible' }]);
  gesture();
  assert.equal(port.sent.length, 2, 'visible alone is not enough to go on');
  show(false);
  port.say({ action: 'resume', visit: 1 });
  assert.equal(port.sent.at(-1).kind, 'hidden', 'a hidden page never goes on');
  show(true);
  port.say({ action: 'resume', visit: 2 });
  gesture();
  assert.equal(port.sent.at(-1).kind, 'mapped');
  port.say(check);
  assert.equal(port.sent.at(-1).kind, 'checked');
  show(false);
  assert.deepEqual(port.sent.at(-1), { kind: 'end', code: 'hidden' });
  assert.equal(marksOnPage().length, 0);
  show(true);
});

test('on return the page and every chosen element must be the same, and nothing is checked while paused', () => {
  const port = connect();
  begin(port);
  gesture();
  port.say({ action: 'pause' });
  const { querySelector } = document;
  document.querySelector = () => new Node('DIV', { id: 'deep' });
  port.say({ action: 'resume', visit: 1 });
  document.querySelector = querySelector;
  assert.deepEqual(port.sent.at(-1), { kind: 'end', code: 'target' });
  assert.equal(cover(), undefined);
  assert.equal(marksOnPage().length, 0);

  const moved = connect();
  begin(moved);
  moved.say({ action: 'pause' });
  sandbox.location.href = 'https://a.invalid/other';
  moved.say({ action: 'resume', visit: 1 });
  sandbox.location.href = 'https://a.invalid/p';
  assert.deepEqual(moved.sent.at(-1), { kind: 'end', code: 'navigated' });

  const early = connect();
  begin(early);
  gesture();
  early.say({ action: 'pause' });
  early.say(check);
  assert.deepEqual(early.sent.at(-1), { kind: 'end', code: 'context' });
});

test('the page asks for a look when it gains or loses the focus, only while choosing or setting up', () => {
  const port = connect(), self = vm.runInContext('window', sandbox);
  fire('blur', { target: self });
  assert.deepEqual(port.sent, []);
  begin(port);
  fire('blur', { target: self });
  fire('focus', { target: self });
  fire('focus', { target }); // An element of the page, not the window.
  assert.deepEqual(port.sent, [{ kind: 'look' }, { kind: 'look' }]);
  gesture();
  port.say(check);
  const sent = port.sent.length;
  fire('blur', { target: self });
  assert.equal(port.sent.length, sent);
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
  for (let i = 0; i < 200 && !port.sent.some(x => x.kind === kind || x.kind === 'end'); i++) await new Promise(done => setTimeout(done, 5));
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
  assert.deepEqual(await run(port, row('a', 'b')), { kind: 'filled', position: 1 });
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
  assert.deepEqual(await answer(port, 'filled'), { kind: 'filled', position: 1 });
  assert.deepEqual([text, area, choice, empty].map(x => x.value), ['new', '', '', 'x']);
  port.sent = [];
  port.say({ action: 'fill', position: 2 }); // No emptying in between: the next row simply replaces it.
  assert.deepEqual(await answer(port, 'filled'), { kind: 'filled', position: 2 });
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
