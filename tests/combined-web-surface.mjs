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
import { virtualClock } from './virtual-clock.mjs';
import { numberOf, wordsNumber } from '../prototype/combined-check/web-values.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-surface-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const code = await readFile(join(extension, 'combo-web-surface.js'), 'utf8');
// From here on nobody waits for the clock: neither the page script nor the tests.
const { setTimeout, clearTimeout, performance, Date, MessageChannel } = virtualClock();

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
  get childNodes() { return this.nodes ?? this.children; }
  get nodeType() { return 1; }
  checkVisibility() { return !this.unseen; }
  closest() { return null; }
  matches() { return false; }
}
// Told by the tests what changed in the page.
const watchers = new Set();
class MutationObserver {
  constructor(fn) { this.fn = fn; }
  observe() { watchers.add(this); }
  disconnect() { watchers.delete(this); }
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
  matches(selector) {
    if (this.disabled && selector.includes(':disabled')) return true;
    return this.hasAttribute('readonly') && selector.split(',').some(part => part.trim() === '[readonly]');
  }
  scrollIntoView() { this.scrolls++; const by = this.rect.top - 290; for (const field of onPage) field.rect = { ...field.rect, top: field.rect.top - by }; }
  closest(selector) { return this.hiddenBy && selector.includes(this.hiddenBy) ? this : null; }
}
const value = { get() { return this.current; }, set(next) { this.current = next; }, configurable: true };
class HTMLInputElement extends Field {
  constructor(...args) { super('INPUT', 'text', ...args); }
  focus() {
    const previous = document.activeElement;
    document.activeElement = this;
    previous?.effect?.('blur');
    this.effect?.('focus');
  }
}
class Button extends Field {
  constructor(text, attrs, type = 'submit') { super('BUTTON', type, attrs); this.textContent = text; this.clicks = 0; }
  closest(selector) { return selector.startsWith('button') ? this : super.closest(selector); }
  click() { this.clicks++; this.pressed?.(); }
}
class HTMLTextAreaElement extends Field { constructor(...args) { super('TEXTAREA', 'textarea', ...args); } }
class HTMLSelectElement extends Field {
  constructor(options, ...args) { super('SELECT', 'select-one', ...args); this.multiple = false;
    this.options = options.map(value => ({ value, label: value, matches: () => false })); }
  get selectedIndex() { return this.options.findIndex(option => option.value === this.current); }
  set selectedIndex(at) { this.current = this.options[at].value; }
}
// A checkbox or radio button, pressed as a browser does it: the state changes and the page hears of it once.
class Press extends HTMLInputElement {
  constructor(type, attrs, form = null) { super(attrs); Object.assign(this, { type, form, checked: false, name: attrs.name ?? '' }); }
  click() {
    const former = onPage.filter(x => x.checked);
    if (this.type === 'radio') for (const x of onPage) if (x.type === 'radio' && x.name === this.name && x.form === this.form) x.checked = false;
    this.checked = this.type === 'radio' || !this.checked;
    this.dispatchEvent({ type: 'click' });
    if (this.prevented) { for (const x of onPage) if (x.checked !== undefined) x.checked = former.includes(x); return; }
    this.dispatchEvent({ type: 'input' });
    this.dispatchEvent({ type: 'change' });
  }
}
class Label extends Field {
  constructor(text, control) {
    super('LABEL', '');
    Object.assign(this, { control, nodes: [{ nodeType: 3, data: text }] });
    control.labels = [...control.labels, this];
  }
  closest(selector) { return selector === 'label' ? this : super.closest(selector); }
}
// What a browser makes of a text that is put into one of these fields.
class Sample {
  set value(text) {
    const number = /^-?(\d+(\.\d+)?|\.\d+)(e[-+]?\d+)?$/i;
    this.held = this.type === 'number' ? (number.test(text) && Number.isFinite(Number(text)) ? text : '') :
      this.type === 'date' ? (/^\d{4}-\d\d-\d\d$/.test(text) ? text : '') : text.trim();
  }
  get value() { return this.held; }
}
for (const type of [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement]) Object.defineProperty(type.prototype, 'value', value);
let onPage = [];
const html = new Node('HTML');
html.isConnected = true;
const target = new Node('DIV', { id: 'deep' });
target.isConnected = true;
let frames = [], listeners = {}, onConnect, scrolled = [], beats = new Set();
const document = {
  documentElement: html, visibilityState: 'visible',
  createElement: tag => tag === 'input' ? new Sample() : new Node(tag.toUpperCase()),
  querySelectorAll: selector => selector === '#deep' ? [target] : onPage.filter(field => '#' + field.id === selector || field.tagName.toLowerCase() === selector),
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
  document, location: { href: 'https://a.invalid/p', origin: 'https://a.invalid' }, innerWidth: 800, innerHeight: 600,
  HTMLElement: Node, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, getComputedStyle: el => ({ visibility: 'visible', display: 'block', opacity: '1', ...el.computed }),
  CSS: { escape: x => x }, MutationObserver, performance, crypto, setTimeout, clearTimeout, MessageChannel, Event, Error, AbortController, URL,
  requestAnimationFrame: fn => frames.push(fn), cancelAnimationFrame: id => { frames[id - 1] = null; },
  chrome: { runtime: { id: 'ext', onConnect: { addListener: fn => { onConnect = fn; } } } },
  addEventListener: (type, fn, options) => { (listeners[type] ??= []).push({ fn, signal: options?.signal }); },
  setInterval: fn => { beats.add(fn); return fn; }, clearInterval: fn => beats.delete(fn),
  navigation: { addEventListener: (type, fn, options) => { (listeners[type] ??= []).push({ fn, signal: options?.signal }); } },
};
sandbox.window = sandbox.top = sandbox.globalThis = sandbox;
// requestAnimationFrame returns an id the page can cancel with.
sandbox.requestAnimationFrame = fn => frames.push(fn);
const tick = () => { const run = frames.filter(Boolean); frames = []; for (const fn of run) fn(); };
// Every half second the page looks for its targets again.
const look = () => { for (const fn of [...beats]) fn(); };
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

// What the worker does for one session: it owns the targets, numbers every command and
// sends one at a time.
const told = ({ id, ...rest }) => rest;
let latest = null;
// numbers: what is written beside each target. Here each has its mark, unless a test tells others.
const sameNumbers = Array.from({ length: 24 }, (_, i) => [i + 1, i + 1]);
function connect({ marks = true, numbers = sameNumbers } = {}) {
  latest?.disconnects.forEach(fn => fn()); // The page serves one session at a time.
  const port = { name: 'combo-web-top', sender: { id: 'ext' }, sent: [], handlers: [], disconnects: [], targets: new Map(), id: 0, disconnect() { this.closed = true; } };
  port.postMessage = message => {
    if (message.kind === 'commit-request') return queueMicrotask(() => port.say({ action: 'commit', id: message.id }));
    port.sent.push(structuredClone(message));
  };
  port.onMessage = { addListener: fn => port.handlers.push(fn) };
  port.onDisconnect = { addListener: fn => port.disconnects.push(fn) };
  onConnect(port);
  latest = port;
  port.say = message => { for (const fn of port.handlers) fn(structuredClone(message)); return message.id; };
  port.share = () => port.say({ action: 'targets', targets: [...port.targets.values()] });
  port.last = () => port.sent.findLast(x => x.kind !== 'present');
  port.missing = () => port.sent.findLast(x => x.kind === 'present').missing;
  port.pick = (mark, role) => port.say({ action: 'select', id: ++port.id, role, mark });
  // The user clicks this element.
  port.choose = (mark, role, element = target) => {
    const { elementFromPoint } = document;
    document.elementFromPoint = () => element;
    port.pick(mark, role);
    gesture();
    document.elementFromPoint = elementFromPoint;
    const { clue, ...rest } = port.last();
    if (clue) { port.targets.set(mark, { ...clue, mark }); port.share(); }
    return told(rest);
  };
  port.check = (marks, rows = [[]]) => {
    const inputs = marks.filter(mark => port.targets.get(mark)?.role === 'input');
    port.say({ action: 'check', id: ++port.id, rows: rows.length, steps: marks.map(mark => {
      const step = port.targets.get(mark) ?? null;
      return { target: step, ...(step?.role === 'input' ? { values: rows.map(row => row[inputs.indexOf(mark)]) } : {}) };
    }) });
    return told(port.last());
  };
  port.ask = async (action, extra = {}) => {
    const id = port.say({ action, id: ++port.id, sent: Date.now(), row: 1, limit: 0, ...extra });
    for (let i = 0; i < 1000; i++) {
      const found = port.sent.find(x => x.id === id && !['waiting', 'clicked'].includes(x.kind));
      if (found) return told(found);
      await new Promise(done => setTimeout(done, 5));
    }
    return null;
  };
  // One row, step by step. Returns the answer it ended with.
  port.run = async (marks, values = [], row = 1) => {
    let changed = 0, inputs = 0;
    for (const mark of marks) {
      const step = port.targets.get(mark), value = step.role === 'input' ? values[inputs++] : undefined;
      for (const action of ['ready', 'act']) {
        const found = await port.ask(action, { target: step, value, row });
        if (!['ready', 'done'].includes(found?.kind)) return found;
        changed += found.reshaped ?? 0;
      }
    }
    return { kind: 'filled', changed };
  };
  port.say({ action: 'begin', targets: [], numbers, marks });
  return port;
}
const cover = () => html.children.find(node => ['crosshair', 'default'].includes(node.style.cursor));
const boxes = () => marksOnPage().flatMap(host => host.shadow.children);

// How a choice of a list is told: the value inside and the words, as one number.
const choiceNumber = (value, label) => wordsNumber(JSON.stringify([value, label]));
const close = port => port.disconnects.forEach(fn => fn());
const escape = () => fire('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
// One whole mouse click. Returns how many of its events would have reached the page.
function gesture(detail = 1) {
  let reached = 0, cancelled = false;
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    if (cancelled && type.startsWith('mouse')) continue; // As in Chrome, after a cancelled pointerdown.
    let stopped = false;
    fire(type, { isTrusted: true, button: 0, detail: type.startsWith('pointer') ? 0 : detail, target: cover(), clientX: 5, clientY: 5,
      preventDefault() { if (type === 'pointerdown') cancelled = true; }, stopImmediatePropagation() { stopped = true; } });
    if (!stopped) reached++;
  }
  return reached;
}

// ---- Marks ----
test('a chosen element is marked with its number, the mark follows it, and nothing else is touched', () => {
  const port = connect();
  const before = JSON.stringify(target.attrs) + JSON.stringify(target.style) + target.children.length;
  port.pick(4, 'scroll');
  assert.equal(marksOnPage().length, 0, 'nothing is drawn before a target is accepted');
  assert.deepEqual(port.choose(4, 'scroll'), { kind: 'mapped', field: 'scroll', shape: 'section' });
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
  port.targets.clear(); // No step uses it any more.
  port.share();
  assert.equal(marksOnPage().length, 0);
  close(port);
});

test('the mark is gone before the page is operated, stays away during the row, and returns with the settings', async () => {
  const port = connect();
  port.choose(1, 'scroll');
  assert.equal(port.check([1]).kind, 'checked');
  assert.equal(marksOnPage().length, 1, 'checking does not operate the page');
  for (const round of [1, 2]) {
    scrolled = [];
    assert.deepEqual(await port.run([1]), { kind: 'filled', changed: 0 }, 'round ' + round);
    assert.deepEqual(scrolled, [0], 'a mark was on the page when it was scrolled');
    look(); tick();
    port.share();
    assert.equal(marksOnPage().length, 0, 'nothing may draw it again during the run');
    port.say({ action: 'reset' });
    assert.equal(marksOnPage().length, 1, 'the chosen target is marked again');
    assert.equal(cover(), undefined, 'the page is not covered after a run');
  }
  // The same when the row goes on in a page that has just been loaded.
  const next = connect({ marks: false });
  next.targets = port.targets;
  next.share();
  assert.equal(marksOnPage().length, 0);
  close(next);
});

for (const how of ['disconnect', 'page navigation']) test('no mark, cover or timer remains after ' + how, () => {
  const port = connect();
  port.choose(2, 'scroll');
  assert.equal(marksOnPage().length, 1);
  if (how === 'disconnect') close(port); else fire('pagehide', {});
  assert.deepEqual([marksOnPage().length, cover(), beats.size], [0, undefined, 0]);
  if (how === 'page navigation') assert.equal(port.closed, true, 'the worker hears of it at once');
});

test('a change of the URL inside the page ends nothing', () => {
  const port = connect();
  port.choose(1, 'scroll');
  const sent = port.sent.length;
  sandbox.location.href = 'https://a.invalid/p#next';
  for (const type of ['popstate', 'hashchange', 'currententrychange']) fire(type, {});
  assert.equal(port.sent.length, sent);
  assert.equal(marksOnPage().length, 1);
  assert.equal(port.check([1]).kind, 'checked');
  sandbox.location.href = 'https://a.invalid/p';
  close(port);
});

test('a newer connection replaces the former one', () => {
  const port = connect(), { handlers } = port;
  port.choose(1, 'scroll');
  latest = null;
  const next = connect();
  assert.equal(marksOnPage().length, 0);
  const sent = port.sent.length;
  for (const fn of handlers) fn({ action: 'ready', id: 9, target: port.targets.get(1), limit: 0 });
  close(port); // Its late disconnect does not touch the new one.
  assert.equal(port.sent.length, sent);
  assert.equal(next.choose(1, 'scroll').kind, 'mapped');
  close(next);
});

// ---- Escape and cancel ----
test('Escape while choosing cancels only that selection; the former target stays', () => {
  const port = connect();
  port.pick(1, 'scroll');
  escape();
  assert.deepEqual(port.last(), { kind: 'pick-cancelled', id: 1 });
  assert.equal(cover(), undefined);
  port.choose(1, 'scroll');
  port.pick(1, 'scroll');
  escape();
  assert.equal(port.last().kind, 'pick-cancelled');
  assert.equal(marksOnPage().length, 1, 'the former target and its mark stay');
  assert.equal(port.check([1]).kind, 'checked');
  close(port);
});

const later = ms => new Promise(done => setTimeout(done, ms));
test('after a choice the cover takes the rest of a double click, then goes away by itself', async () => {
  for (const refused of [false, true]) {
    const port = connect();
    if (refused) { // Not an element of the page.
      const { elementFromPoint } = document;
      document.elementFromPoint = () => null;
      port.pick(1, 'scroll');
      gesture();
      document.elementFromPoint = elementFromPoint;
      assert.equal(port.last().kind, 'rejected');
    } else port.choose(1, 'scroll');
    const sent = port.sent.length;
    await later(500);
    assert.equal(gesture(2), 0, 'the second half of a slow double click');
    assert.equal(port.sent.length, sent);
    await later(600);
    assert.equal(cover(), undefined, 'a later click of that gesture does not hold it longer');
    assert.equal(gesture(), 5, 'the page can be used without Escape');
    assert.equal(port.sent.length, sent, 'nobody needs to hear of it');
    close(port);
  }
});

test('a press that is still down when the time is over is taken to its end', async () => {
  const port = connect();
  port.choose(1, 'scroll');
  let reached = 0;
  const part = type => { let stopped = false; fire(type, { isTrusted: true, button: 0, buttons: 1, detail: 2, target: cover(), clientX: 5, clientY: 5,
    preventDefault() {}, stopImmediatePropagation() { stopped = true; } }); if (!stopped) reached++; };
  await later(400);
  part('pointerdown');
  await later(700);
  assert(cover());
  for (const type of ['pointerup', 'click', 'dblclick']) part(type);
  assert.equal(reached, 0);
  await later(1000);
  assert.equal(cover(), undefined);
  close(port);
});

test('choosing one after another: the second half of a double click chooses nothing, and the cover stays for the next', async () => {
  const port = connect();
  port.choose(1, 'scroll');
  port.pick(2, 'click');
  const sent = port.sent.length;
  assert.equal(gesture(2), 0);
  assert.equal(port.sent.length, sent, 'it is neither taken nor refused');
  await later(1000);
  assert.equal(cover().style.cursor, 'crosshair', 'the time of the former choice does not end the next one');
  gesture();
  assert.equal(port.last().kind, 'rejected');
  close(port);
});

test('Escape right after a choice removes only the cover and tells nobody; after the check it does nothing', () => {
  const port = connect();
  port.choose(1, 'scroll');
  assert(cover(), 'the rest of the gesture is still taken');
  assert.equal(gesture(2), 0);
  const sent = port.sent.length;
  escape();
  assert.equal(cover(), undefined);
  assert.equal(port.sent.length, sent);
  assert.equal(marksOnPage().length, 1);
  assert.equal(gesture(), 5, 'the page can be used again');
  port.choose(1, 'scroll');
  port.check([1]);
  escape();
  assert.equal(port.last().kind, 'checked');
  assert.equal(marksOnPage().length, 1);
  close(port);
});

test('a cancel takes the cover away; a click that follows chooses nothing', () => {
  const port = connect();
  port.pick(1, 'scroll');
  port.say({ action: 'cancel-pick' });
  assert.equal(cover(), undefined);
  assert.equal(gesture(), 5);
  assert.equal(port.last(), undefined);
  close(port);
});

// ---- Fields and values ----
// Chooses each field for step 1, 2, ... and returns the port, ready to be checked.
function fields(...list) {
  onPage = list;
  const port = connect();
  list.forEach((field, index) => {
    const { rect } = field;
    field.rect = { ...rect, top: 40 }; // The user scrolled there to choose it, and back.
    const chosen = port.choose(index + 1, 'input', field);
    field.rect = rect;
    assert.equal(chosen.kind, 'mapped', 'field ' + (index + 1) + ': ' + JSON.stringify(chosen));
  });
  return port;
}
// The check, then one row with a value for every field.
async function run(port, ...values) {
  const marks = [...port.targets.keys()], found = port.check(marks, [values]);
  return found.kind === 'checked' ? port.run(marks, values) : found;
}
const below = { left: 10, top: 4000, width: 100, height: 20 };
const input = id => new HTMLInputElement({ id });

test('a long form is filled although its fields are never all on screen; each one is scrolled into view first', async () => {
  const first = input('first'), last = new HTMLTextAreaElement({ id: 'last' }, { ...below });
  const port = fields(first, last);
  last.effect = type => { if (type === 'input') assert(last.rect.top < 600 && last.rect.top >= 0, 'written while off screen'); };
  assert.deepEqual(await run(port, 'a', 'b'), { kind: 'filled', changed: 0 });
  assert.deepEqual([first.value, last.value, first.scrolls, last.scrolls], ['a', 'b', 0, 1]);
  close(port);
});

const hide = [x => { x.hiddenBy = 'hidden'; }, x => { x.hiddenBy = 'inert'; }, x => { x.computed = { display: 'none' }; },
  x => { x.computed = { visibility: 'hidden' }; }, x => { x.computed = { opacity: '0' }; }, x => { x.rect = { ...below, width: 0 }; },
  x => { x.getClientRects = () => []; }, x => { x.matches = () => true; }];
test('a field that is not shown is never written; a step waits for it and then says why', async () => {
  for (const change of hide) {
    const first = input('first'), other = new HTMLInputElement({ id: 'other' }, { ...below }), port = fields(first, other);
    change(other);
    assert.deepEqual(port.check([1, 2], [['a', 'b']]), { kind: 'checked', overwrite: 0, later: [], blocked: [2] }, 'an earlier step may show it');
    assert.deepEqual(await run(port, 'a', 'b'), { kind: 'stuck', why: 'blocked' }, String(change));
    assert.deepEqual([first.value, other.value], ['a', '']);
    assert.equal((await port.ask('act', { target: port.targets.get(2), value: 'b' })).kind, 'notyet');
    assert.equal(other.value, '');
  }
  // It can no longer be brought on screen, or is a password field now.
  for (const change of [x => { x.rect = { left: -5000, top: 40, width: 100, height: 20 }; }, x => { x.type = 'password'; }]) {
    const stuck = input('stuck'), port = fields(stuck);
    change(stuck);
    assert.notEqual((await run(port, 'a')).kind, 'filled');
    assert.equal(stuck.value, '');
  }
});

test('a field made read-only after selection is never written', async () => {
  const field = input('item'), port = fields(field);
  const step = { target: port.targets.get(1), value: '架空品' };
  field.value = '変更前';
  field.setAttribute('readonly', '');
  const ready = await port.ask('ready', step);
  const acted = await port.ask('act', step);
  assert.equal(field.value, '変更前');
  assert.deepEqual(field.events, []);
  assert.deepEqual(ready, { kind: 'stuck', why: 'blocked' });
  assert.equal(acted.kind, 'notyet');
  close(port);
});

test('an element that was built again is found by its id or name, also with another heading; a second one is not', async () => {
  for (const attrs of [{ id: 'again' }, { name: 'again' }]) {
    const first = input('first'), old = new HTMLInputElement({ ...attrs, 'aria-label': '旧' }), port = fields(first, old);
    const fresh = new HTMLInputElement({ ...attrs, 'aria-label': '新' });
    first.effect = type => { if (type === 'change') { old.isConnected = false; onPage = [first, fresh]; } };
    assert.deepEqual(await run(port, 'a', 'b'), { kind: 'filled', changed: 0 });
    assert.deepEqual([old.value, fresh.value], ['', 'b']);
    port.say({ action: 'reset' });
    look();
    assert.equal(boxes().length, 2, 'the new element carries the mark');
    onPage = [first, fresh, new HTMLInputElement(attrs)];
    assert.deepEqual(port.check([1, 2], [['a', 'b']]), { kind: 'refused', code: 'target', step: 2, why: 'many' });
    assert.deepEqual(await port.ask('ready', { target: port.targets.get(2), value: 'c' }), { kind: 'stuck', why: 'many' });
    onPage = [first, new HTMLTextAreaElement(attrs)]; // Another kind of field under the same name.
    assert.deepEqual(await port.ask('ready', { target: port.targets.get(2), value: 'c' }), { kind: 'stuck', why: 'changed' });
    assert.equal(fresh.value, 'b');
    close(port);
  }
});

test('focus runs before input and a focus handler cannot redirect the write', async () => {
  for (const change of ['keep', 'remove', 'replace', 'duplicate']) {
    const search = input('query'), other = input('other'), replacement = input('query');
    const port = fields(search, other);
    search.value = 'guide';
    search.effect = type => {
      if (type !== 'focus') return;
      assert.equal(search.value, 'guide');
      search.value = '';
      if (change === 'duplicate') onPage.push(replacement);
      if (change === 'remove' || change === 'replace') {
        search.isConnected = false;
        onPage = change === 'remove' ? [other] : [replacement, other];
      }
    };
    const kept = change === 'keep';
    assert.equal((await run(port, 'pencil', 'later')).kind, kept ? 'filled' : 'reverted', change);
    assert.deepEqual([search.value, replacement.value, other.value], kept ? ['pencil', '', 'later'] : ['', '', ''], change);
    close(port);
  }
});

test('focusing the next field allows formatting but stops before writing if blur changes a transferred value', async () => {
  for (const [value, blurValue, expected] of [['1234', '1,234', 'filled'], ['1234.50', '1,234.50', 'filled'], ['1234', '1235', 'reverted'],
    ['12-34', '1234', 'reverted'], ['A B', 'AB', 'reverted']]) {
    const first = input('first'), second = input('second'), port = fields(first, second);
    first.effect = type => { if (type === 'blur') first.value = blurValue; };
    assert.equal((await run(port, value, 'later')).kind, expected);
    assert.deepEqual([first.value, second.value], [blurValue, expected === 'filled' ? 'later' : '']);
    close(port);
  }
});

test('the input length is checked again after synchronous and queued focus handlers', async () => {
  for (const schedule of [change => change(), queueMicrotask, change => setTimeout(change, 0)]) {
    const first = input('first'), port = fields(first);
    first.effect = type => { if (type === 'focus') schedule(() => { first.maxLength = 3; }); };
    assert.equal((await run(port, 'pencil')).kind, 'reverted');
    assert.deepEqual([first.value, first.events], ['', []]);
    close(port);
  }
  const field = input('first'), port = fields(field);
  field.effect = type => { if (type === 'input') queueMicrotask(() => { field.maxLength = 3; }); };
  assert.equal((await run(port, 'pencil')).kind, 'reverted');
  assert.deepEqual(field.events, ['input']);
  close(port);
});

test('a focus handler that moves focus elsewhere stops the input', async () => {
  const first = input('first'), other = input('other'), port = fields(first, other);
  first.effect = type => { if (type === 'focus') other.focus(); };
  assert.equal((await run(port, 'pencil', 'later')).kind, 'reverted');
  assert.deepEqual([first.value, other.value], ['', '']);
  close(port);
});

test('an overwrite of the last text field stops before the click, even if it was already focused', async () => {
  const now = change => change();
  for (const [alreadyFocused, schedule, requested, shown] of [[false, now, 'pencil', 'other'],
    [false, queueMicrotask, 'pencil', 'other'], [true, queueMicrotask, 'pencil', 'other'], [false, now, '1,234', '1234']]) {
    const field = input('query'), button = new Button('Search', { id: 'search' }, 'button'), port = fields(field);
    onPage.push(button);
    assert.equal(port.choose(2, 'click', button).kind, 'mapped');
    if (alreadyFocused) field.focus();
    field.effect = type => { if (type === 'input') schedule(() => { field.value = shown; }); };
    assert.equal((await run(port, requested)).kind, 'reverted', requested);
    assert.deepEqual([field.value, button.clicks], [shown, 0]);
    assert.deepEqual(field.events, ['input'], 'the rewritten value must not reach change');
    close(port);
  }
});

test('the numeric input mode for punctuation checks must still apply after focus', async () => {
  for (const trigger of ['focus', 'input', 'queued']) {
    const field = input('query'), button = new Button('Search', { id: 'search' }, 'button'), port = fields(field);
    field.inputMode = 'decimal';
    onPage.push(button);
    assert.equal(port.choose(2, 'click', button).kind, 'mapped');
    field.effect = type => {
      if (type === trigger) field.inputMode = 'text';
      if (type === 'input') {
        field.value = '1234';
        if (trigger === 'queued') queueMicrotask(() => { field.inputMode = 'text'; });
      }
    };
    assert.equal((await run(port, '1,234')).kind, 'reverted', trigger);
    assert.deepEqual([field.value, button.clicks], ['1234', 0]);
    assert.deepEqual(field.events, ['input'], 'the rewritten value must not reach change');
    close(port);
  }
});

test('typing that moves the page on is never reported as done; the next page has to tell', async () => {
  const first = input('first'), second = input('second'), port = fields(first, second);
  first.effect = type => { if (type === 'change') fire('navigate', { destination: { sameDocument: false } }); };
  assert.equal((await run(port, 'a', 'b')).kind, 'leaving');
  assert.equal(second.value, '');
  first.effect = type => { if (type === 'change') fire('navigate', { destination: { sameDocument: true } }); };
  assert.equal((await run(port, 'a', 'b')).kind, 'filled');
  close(port);
});

test('a field built again by its own input keeps its value and goes on; one that comes back empty, or not at all, stops', async () => {
  for (const [value, expected] of [['a', 'filled'], ['', 'reverted'], [null, 'reverted']]) {
    const first = input('first'), second = input('second'), port = fields(first, second), fresh = input('first');
    fresh.current = value ?? '';
    first.effect = type => { if (type === 'input') { first.isConnected = false; onPage = value === null ? [second] : [fresh, second]; } };
    assert.equal((await run(port, 'a', 'b')).kind, expected, String(value));
    assert.equal(second.value, expected === 'filled' ? 'b' : '');
    if (value === 'a') assert.deepEqual(fresh.events, ['change'], 'the element that is there now hears of the change');
    close(port);
  }
});

test('what is missing on this page is told by its number, and shown again when it is there', () => {
  const first = input('first'), second = input('second'), port = fields(first, second);
  assert.deepEqual(port.missing(), []);
  onPage = [first];
  look();
  assert.deepEqual(port.missing(), [2]);
  assert.equal(boxes().length, 1);
  const sent = port.sent.length;
  look();
  assert.equal(port.sent.length, sent, 'told once');
  onPage = [first, second];
  look();
  assert.deepEqual([port.missing(), boxes().length], [[], 2]);
  close(port);
});

test('the check passes over targets of later pages, but not over the one that is operated first', () => {
  const first = input('first'), second = input('second'), port = fields(first, second);
  onPage = [first];
  assert.deepEqual(port.check([1, 2], [['a', 'b']]), { kind: 'checked', overwrite: 0, later: [2], blocked: [] });
  assert.deepEqual(port.check([2, 1], [['b', 'a']]), { kind: 'refused', code: 'target', step: 1, why: 'missing' });
  // A wait step has no target and does not count as the first one.
  port.say({ action: 'check', id: 99, rows: 1, steps: [{ target: null }, { target: port.targets.get(2), values: ['b'] }] });
  assert.deepEqual(told(port.last()), { kind: 'refused', code: 'target', step: 2, why: 'missing' });
  close(port);
});

test('a step waits for a field that comes late, at most for its limit', async () => {
  const first = input('first'), late = input('late'), port = fields(first, late), step = { target: port.targets.get(2), value: 'x' };
  onPage = [first];
  const from = performance.now(), answer = port.ask('ready', { ...step, limit: 10000 });
  setTimeout(() => { onPage = [first, late, input('late')]; }, 120); // Not one yet.
  setTimeout(() => { onPage = [first, late]; }, 260);
  assert.deepEqual(await answer, { kind: 'ready' });
  assert(performance.now() - from >= 250);
  assert.equal(late.value, '', 'waiting writes nothing');
  assert.equal(port.sent.find(x => x.kind === 'waiting').why, 'missing');
  onPage = [first];
  assert.deepEqual(await port.ask('ready', { ...step, limit: 150 }), { kind: 'stuck', why: 'missing' });
  // Choices that arrive later are waited for; a text that is too long is not.
  const list = new HTMLSelectElement([''], { id: 'list' }), other = fields(list), want = { target: other.targets.get(1), value: 'N', limit: 10000 };
  setTimeout(() => { list.options.push({ value: 'N', label: 'N', matches: () => false }); }, 120);
  assert.equal((await other.ask('ready', want)).kind, 'ready');
  const short = input('short'), limited = fields(short);
  short.maxLength = 2;
  assert.deepEqual(await limited.ask('ready', { target: limited.targets.get(1), value: 'long', limit: 10000 }), { kind: 'stuck', why: 'value' });
  close(limited);
});

test('a suspended page consumes at most two seconds of the wait when it resumes', async t => {
  const late = input('late'), port = fields(late);
  const now = performance.now;
  let paused = 0;
  t.mock.method(performance, 'now', () => now() + paused);
  onPage = [];
  const { postMessage } = port;
  port.postMessage = message => {
    postMessage(message);
    if (message.kind === 'waiting' && message.left < 3000) onPage = [late];
  };
  const answer = port.ask('ready', { target: port.targets.get(1), value: '架空品', limit: 3000 });
  // Jump the reported time without advancing the queued work on the page.
  setTimeout(() => { paused = 10000; }, 1);
  assert.deepEqual(await answer, { kind: 'ready' });
  assert.deepEqual(port.sent.filter(x => x.kind === 'waiting').map(x => x.left), [3000, 1000]);
  close(port);
});

test('a stop while waiting, or one that overtakes a command, gets no further input', async () => {
  const field = input('field'), port = fields(field), step = { target: port.targets.get(1), value: 'x' };
  onPage = [];
  const id = port.say({ action: 'ready', id: ++port.id, row: 1, limit: 10000, ...step });
  port.say({ action: 'reset' });
  onPage = [field];
  await new Promise(done => setTimeout(done, 250));
  assert(!port.sent.some(x => x.id === id && x.kind === 'ready'), 'a stopped wait answers nothing');
  // Both were held up by a dialog: the stop counts although the command came first.
  port.say({ action: 'act', id: ++port.id, row: 1, sent: Date.now() - 5000, ...step });
  port.say({ action: 'reset' });
  await new Promise(done => setTimeout(done, 50));
  assert.equal(field.value, '');
  close(port);
});

test('fields that hold something are overwritten, an empty cell empties the field, and only their number is told', async () => {
  const text = input('text'), area = new HTMLTextAreaElement({ id: 'area' }),
    choice = new HTMLSelectElement(['', 'N', 'S'], { id: 'choice' }), empty = input('empty');
  text.current = 'SECRET-OLD'; area.current = 'former row'; choice.current = 'S';
  const port = fields(text, area, choice, empty), marks = [1, 2, 3, 4], rows = [['new', '', '', 'x'], ['next', 'y', 'N', '']];
  assert.deepEqual(port.check(marks, rows), { kind: 'checked', overwrite: 3, holds: [1, 2, 3], later: [], blocked: [],
    choices: [{ step: 3, choices: [[1, choiceNumber('', '')], [2, choiceNumber('N', 'N')]] }] });
  assert.deepEqual(await port.run(marks, rows[0], 1), { kind: 'filled', changed: 0 });
  assert.deepEqual([text, area, choice, empty].map(x => x.value), ['new', '', '', 'x']);
  assert.deepEqual(await port.run(marks, rows[1], 2), { kind: 'filled', changed: 0 }, 'the next row simply replaces it');
  assert.deepEqual([text, area, choice, empty].map(x => x.value), ['next', 'y', 'N', '']);
  assert(!JSON.stringify(port.sent).includes('SECRET-OLD'));
  close(port);
  // A list without an empty choice cannot take an empty cell.
  const strict = new HTMLSelectElement(['N'], { id: 'strict' });
  strict.current = 'N';
  const refuses = fields(strict);
  assert.deepEqual(refuses.check([1], [['']]).bad, [{ position: 1, step: 1, filled: 0 }]);
  assert.deepEqual(await refuses.run([1], ['']), { kind: 'stuck', why: 'value' });
  assert.equal(strict.value, 'N');
});

test('only the field itself limits the length, and no word in its name refuses it', async () => {
  const long = 'あ'.repeat(5000), words = new HTMLInputElement({ id: 'card-token', name: 'auth_code', 'aria-label': '認証カード番号' });
  words.labels = [{ textContent: 'パスワード', childNodes: [] }];
  const port = fields(words);
  assert.equal((await run(port, long)).kind, 'filled');
  assert.equal(words.value, long);
  for (const [text, code] of [['x'.repeat(200), undefined], ['x'.repeat(201), 'value']]) {
    const field = new HTMLTextAreaElement({ id: 'limited' });
    field.maxLength = 200;
    assert.equal((await run(fields(field), text)).code, code);
  }
});

test('a hidden page, or one that loses the focus, goes on: choosing, checking and filling', async () => {
  document.visibilityState = 'hidden';
  const field = input('first'), port = fields(field);
  for (const [type, event] of [['visibilitychange', {}], ['blur', { target: vm.runInContext('window', sandbox) }]]) fire(type, event);
  assert.equal((await run(port, 'a')).kind, 'filled');
  document.visibilityState = 'visible';
  assert.equal(field.value, 'a');
  close(port);
});

test('a value problem is found for every row before anything is written; it is a refusal only when no row is left', () => {
  const field = input('first');
  field.maxLength = 3;
  const port = fields(field);
  assert.deepEqual(port.check([1], [['ok'], ['long']]), { kind: 'checked', overwrite: 0, later: [], blocked: [], bad: [{ position: 2, step: 1 }] });
  assert.deepEqual(port.check([1], [['long'], ['longer']]), { kind: 'refused', code: 'value', step: 1, position: 1 });
  assert.equal(marksOnPage().length, 1);
  assert.equal(field.value, '');
  close(port);
});

test('a value the page reshapes is accepted and counted; an emptied or restored field still stops', async () => {
  for (const [name, reshape, former, expected] of [['reshaped', '1,000', '', 1], ['reshaped over an old value', '1,000', '5', 1],
    ['emptied', '', '', 'reverted'], ['back to the old value', '5', '5', 'reverted']]) {
    const first = input('first'), second = input('second');
    first.current = former;
    const port = fields(first, second);
    let done = false;
    first.effect = type => { if (type === 'input' && !done) { done = true; first.current = reshape; } };
    const answered = await run(port, '1000', 'b');
    if (expected === 'reverted') assert.deepEqual([answered.kind, second.value], [expected, ''], name);
    else assert.deepEqual([answered, first.value, second.value], [{ kind: 'filled', changed: 1 }, '1,000', 'b'], name);
    close(port);
  }
});

test('a site that writes back the old formatting of the same value continues; a real revert or another number stops', async () => {
  for (const [former, data, shown] of [['1,000', '1000', '1,000'], ['2026/01/05', '2026-1-5', '2026/01/05'], ['03-1234-5678', '0312345678', '03-1234-5678'],
    ['１２３', '123', '１２３'], ['1,234.50', '1234.5', '1,234.50'], ['-1234.50', '−1234.50', '-1234.50']]) {
    const first = input('first'), second = input('second');
    first.current = former;
    const port = fields(first, second);
    first.effect = type => { if (type === 'input') first.current = shown; };
    assert.deepEqual([await run(port, data, 'b'), second.value], [{ kind: 'filled', changed: 1 }, 'b'], former);
    close(port);
  }
  for (const [former, data] of [['山田', '佐藤'], ['1.5', '15'], ['-5', '5'], ['15', '1.5'], ['5', '-5'], ['1-000', '-1000']]) {
    const first = input('first'), second = input('second');
    first.current = former;
    const port = fields(first, second);
    first.effect = type => { if (type === 'input') first.current = former; };
    assert.deepEqual([(await run(port, data, 'b')).kind, second.value], ['reverted', ''], former + ' / ' + data);
    close(port);
  }
});

test('date, telephone and numeric formatting works when the text field starts empty', async () => {
  for (const [data, shown, inputMode] of [['2026-1-5', '2026/01/05'], ['0312345678', '03-1234-5678'],
    ['２０２６／１／５', '2026/01/05'], ['１，２３４．５０', '1234.50', 'decimal'],
    ['1,234.50', '1234.50', 'decimal'], ['１２３４．５０', '1234.50', 'decimal'],
    ['−1234.50', '-1234.50'], ['1234.5', '1,234.50']]) {
    const field = input('first'), port = fields(field);
    field.inputMode = inputMode;
    field.effect = event => { if (event === 'input') field.value = shown; };
    assert.deepEqual(await run(port, data), { kind: 'filled', changed: 1 });
    assert.equal(field.value, shown);
    close(port);
  }
});

test('two thousand rows with a long list are checked without holding up the page', () => {
  const list = new HTMLSelectElement(Array.from({ length: 1000 }, (_, i) => 'v' + i), { id: 'list' });
  let looked = 0;
  for (const option of list.options) option.matches = () => { looked++; return false; };
  const port = fields(list), rows = Array.from({ length: 2000 }, (_, i) => [i === 5 ? 'none' : 'v' + i % 1000]);
  assert.deepEqual(port.check([1], rows).bad, [{ position: 6, step: 1 }]);
  assert.equal(looked, 1000, 'the list is read once, not once for every row');
  close(port);
});

// ---- The number beside a target is the place of its step, not its mark (#94) ----
test('the numbers can change at any time and change nothing but the words of the marks', async () => {
  const add = new Button('追加', { id: 'add' }), name = new HTMLInputElement({ id: 'name' });
  onPage = [add, name];
  const port = connect({ numbers: [] }), texts = () => boxes().map(box => box.firstChild.textContent).sort();
  port.choose(1, 'click', add); port.choose(2, 'input', name); port.choose(3, 'click', add);
  assert.deepEqual(texts(), [], 'without a number there is no mark');
  const say = numbers => port.say({ action: 'numbers', numbers });
  say([[2, 1], [3, 2], [1, 4]]);
  assert.deepEqual(texts(), ['印1', '印2・4']);
  say([[2, 1], [3, 2]]); // The step of mark 1 was deleted.
  assert.deepEqual(texts(), ['印1', '印2']);
  say([[2, 1], [3, 0], [1, 2]]);
  assert.deepEqual(texts(), ['印1', '印2・戻り方']);
  say([[2, 1], [3, 0]]);
  assert.deepEqual(texts(), ['印1', '戻り方']);
  // The numbers are told the other way round right before and while the row runs: still by the marks.
  say([[1, 2], [2, 1]]);
  assert.deepEqual(await port.run([1], []), { kind: 'filled', changed: 0 });
  say([[1, 1], [2, 2]]);
  assert.equal(marksOnPage().length, 0, 'no mark comes back during a run');
  assert.deepEqual(await port.ask('ready', { target: port.targets.get(2), value: 'A' }), { kind: 'ready' });
  assert.deepEqual([add.clicks, name.current], [1, '']);
  port.say({ action: 'reset' });
  assert.deepEqual(texts(), ['印1', '印2']);
  close(port);
});

// ---- One element in several click steps (#92) ----
test('several click steps may choose one element and each clicks it in turn; two inputs and the way back may not', async () => {
  const add = new Button('行を追加', { id: 'add' }), name = new HTMLInputElement({ id: 'name' });
  onPage = [add, name];
  const port = connect(), order = [];
  add.pressed = () => order.push('click');
  name.effect = type => { if (type === 'input') order.push(type); };
  assert.equal(port.choose(1, 'click', add).kind, 'mapped');
  assert.equal(port.choose(2, 'input', name).kind, 'mapped');
  assert.equal(port.choose(3, 'click', add).kind, 'mapped');
  assert.equal(port.choose(4, 'click', add).kind, 'mapped');
  assert.equal(port.choose(5, 'input', name).kind, 'rejected', 'one field is still one input step');
  const { elementFromPoint } = document;
  document.elementFromPoint = () => add;
  port.say({ action: 'select', id: ++port.id, role: 'click', mark: 6, alone: true });
  gesture();
  document.elementFromPoint = elementFromPoint;
  assert.equal(port.last().kind, 'rejected', 'the way back is not a button of a step');
  // The other order: the way back is chosen first, then a step.
  const home = new Button('戻る', { id: 'home' });
  onPage = [add, name, home];
  assert.equal(port.choose(9, 'click', home).kind, 'mapped');
  for (const [element, kind] of [[home, 'rejected'], [add, 'mapped']]) {
    document.elementFromPoint = () => element;
    port.say({ action: 'select', id: ++port.id, role: 'click', mark: 7, back: 9 });
    gesture();
    document.elementFromPoint = elementFromPoint;
    assert.equal(port.last().kind, kind);
  }
  port.say({ action: 'targets', targets: [1, 2, 3, 4].map(mark => port.targets.get(mark)) });
  onPage = [add, name];
  assert.deepEqual(boxes().map(box => [box.dataset.mark, box.firstChild.textContent]), [['1,3,4', '印1・3・4'], ['2', '印2']]);
  assert.deepEqual(await port.run([1, 3, 2, 4], ['A']), { kind: 'filled', changed: 0 });
  assert.deepEqual([order, add.clicks], [['click', 'click', 'input', 'click'], 3]);
  const step = { target: port.targets.get(3) };
  onPage = [add, new Button('行を追加', { id: 'add' }), name];
  assert.deepEqual(await port.ask('ready', step), { kind: 'stuck', why: 'many' });
  assert.deepEqual(await port.ask('act', step), { kind: 'notyet' });
  onPage = [name];
  assert.deepEqual(await port.ask('ready', step), { kind: 'stuck', why: 'missing' });
  assert.equal(add.clicks, 3);
  close(port);
});

// The way back and a click step never say the same (#98), and only they are told apart by their words.
test('the way back and a click step are never of the same words, with other ids too, in either order; a scroll may take the button (#99)', () => {
  const button = (text, id) => new Button(text, { id });
  const port = connect();
  const choose = (mark, element, role = 'click', extra = {}) => {
    onPage = [element];
    const { elementFromPoint } = document;
    document.elementFromPoint = () => element;
    port.say({ action: 'select', id: ++port.id, role, mark, ...extra });
    gesture();
    document.elementFromPoint = elementFromPoint;
    const { clue, id, ...rest } = port.last();
    if (clue) { port.targets.set(mark, { ...clue, mark }); port.share(); }
    return rest.kind === 'rejected' ? rest : { kind: rest.kind };
  };
  const forget = () => { port.targets.clear(); port.share(); };
  const taken = { kind: 'mapped' }, words = { kind: 'rejected', why: 'words' };
  for (const [name, back, step, expected] of [
    ['built again, with another id', button('登録', 'send1'), button('登録', 'send2'), words],
    ['the very same button', button('登録', 'send'), null, words],
    ['another screen, the same words', button('次へ', 'a'), button(' 次へ\n', 'b'), words],
    ['a link and a button', new Link('登録'), button('登録', 'c'), words],
    ['other words', button('続けて登録', 'more'), button('登録', 'd'), taken],
    // Without words only the same element counts.
    ['no words, another button', button('', 'icon1'), button('', 'icon2'), taken],
    ['no words, the same button', button('', 'icon'), null, { kind: 'rejected' }],
  ]) {
    for (const first of ['way back', 'step']) {
      forget();
      const [one, two] = first === 'way back' ? [back, step ?? back] : [step ?? back, back];
      const [alone, numbered] = [{ alone: true }, { back: 9 }];
      assert.deepEqual(choose(first === 'way back' ? 9 : 3, one, 'click', first === 'way back' ? alone : {}), taken, name);
      assert.deepEqual(choose(first === 'way back' ? 3 : 9, two, 'click', first === 'way back' ? numbered : alone), expected, name + ', ' + first + ' first');
    }
  }
  // Click steps among themselves stay free, also while there is a way back with other words.
  forget();
  assert.deepEqual(choose(9, button('戻る', 'home'), 'click', { alone: true }), taken);
  assert.deepEqual(choose(1, button('次へ', 'one'), 'click', { back: 9 }), taken);
  assert.deepEqual(choose(2, button('次へ', 'two'), 'click', { back: 9 }), taken);
  // A scroll presses nothing: it may have the button back, chosen before or after it.
  forget();
  const home = button('戻る', 'home');
  assert.deepEqual(choose(9, home, 'click', { alone: true }), taken);
  assert.deepEqual(choose(4, home, 'scroll', { back: 9 }), taken);
  forget();
  assert.deepEqual(choose(4, home, 'scroll'), taken);
  assert.deepEqual(choose(9, home, 'click', { alone: true }), taken);
  // A button that is free, since it is not the way back, is checked again when it is chosen as that.
  forget();
  assert.deepEqual(choose(9, button('登録', 'send1'), 'click', { alone: true }), taken);
  const step = button('登録', 'send2');
  assert.deepEqual(choose(3, step), taken, 'not told of a way back: it is not used');
  assert.deepEqual(choose(9, button('登録', 'send3'), 'click', { alone: true }), words);
  assert.deepEqual(choose(9, step, 'click', { alone: true }), words);
  close(port);
});

// The badge of a mark may lie over a field, such as the one above its own.
test('a mark lets what is under it show through, at the right end of its element and on screen', () => {
  const port = connect();
  port.choose(1, 'scroll');
  const badge = () => boxes()[0].firstChild;
  assert.match(badge().style.background, /^rgba\(.+, 0\.4\)$/);
  badge().offsetWidth = 40;
  const at = rect => { target.rect = rect; tick(); return [badge().style.left, badge().style.top]; };
  assert.deepEqual(at({ left: 10, top: 60, width: 100, height: 20 }), ['58px', '-18px']);
  assert.deepEqual(at({ left: 10, top: 5, width: 100, height: 20 }), ['58px', '0px'], 'inside at the top edge');
  assert.deepEqual(at({ left: 0, top: 60, width: 16, height: 16 }), ['-2px', '-18px'], 'never left of the screen');
  assert.deepEqual(at({ left: 760, top: 60, width: 100, height: 20 }), ['-2px', '-18px'], 'never right of it');
  target.rect = { left: 10, top: 40, width: 100, height: 20 };
  close(port);
});

// ---- Buttons and links ----
class Link extends Button {
  constructor(text, attrs = {}) { super(text, attrs); this.tagName = 'A'; this.type = ''; this.nodes = [{ nodeType: 3, data: text }]; }
}
test('links, and buttons without an id, are found by kind and words; never when there are two', async () => {
  for (const make of [text => new Link(text), text => new Button(text, {}), text => new Button(text, { name: 'go' }, 'button')]) {
    const one = make(' 続けて\n登録 '), other = make('一覧へ戻る');
    onPage = [one, other];
    const port = connect();
    assert.equal(port.choose(1, 'click', one).kind, 'mapped');
    assert.deepEqual(port.targets.get(1), { role: 'click', type: one.tagName === 'A' ? 'A' : 'BUTTON:' + one.type, id: '', name: '', label: wordsNumber('続けて 登録'), mark: 1, screen: [numberOf('title\n')] });
    const step = { target: port.targets.get(1) }, again = make('続けて 登録');
    onPage = [other, again]; // Another document.
    assert.deepEqual(await port.run([1]), { kind: 'filled', changed: 0 });
    assert.equal(again.clicks, 1);
    const twin = make('続けて 登録');
    onPage = [again, twin];
    assert.deepEqual(await port.ask('ready', step), { kind: 'stuck', why: 'many' });
    assert.deepEqual(await port.ask('act', step), { kind: 'notyet' });
    twin.getClientRects = () => []; // Not shown, but it might be the one that was chosen.
    assert.deepEqual(await port.ask('ready', step), { kind: 'stuck', why: 'many' });
    assert.equal(port.choose(2, 'click', again).kind, 'rejected', 'it cannot be chosen either');
    onPage = [other];
    assert.deepEqual(await port.ask('ready', step), { kind: 'stuck', why: 'missing' });
    assert.deepEqual([again.clicks, twin.clicks, other.clicks], [1, 0, 0]);
    close(port);
  }
  // Without words there is nothing to find it by. With an id, the id alone counts, as before.
  const bare = new Link(''), port = connect(), known = new Link('開く', { id: 'a' });
  onPage = [bare, known, new Link('開く')];
  assert.equal(port.choose(1, 'click', bare).kind, 'rejected');
  assert.deepEqual(port.choose(1, 'click', known), { kind: 'mapped', field: 'click', shape: 'link', name: '開く' });
  close(port);
});

test('between two rows the first target counts, then the button back; the old page may take a moment to go', async () => {
  const first = input('first'), back = new Link('続けて登録'), port = fields(first);
  onPage = [first, back];
  port.choose(2, 'click', back);
  const home = extra => port.ask('home', { first: port.targets.get(1), back: port.targets.get(2), stay: 0, patience: 10000, limit: 10000, ...extra });
  assert.deepEqual(await home(), { kind: 'ready', at: 'first' });
  // The first field is still there, because the page has not moved on yet.
  let from = performance.now();
  setTimeout(() => { onPage = [back]; }, 150);
  assert.deepEqual(await home({ stay: 1500 }), { kind: 'ready', at: 'back' });
  assert(performance.now() - from >= 140);
  onPage = [first, back];
  from = performance.now();
  assert.deepEqual(await home({ stay: 300 }), { kind: 'ready', at: 'first' });
  assert(performance.now() - from >= 290);
  onPage = [];
  from = performance.now();
  assert.deepEqual(await home({ back: null, patience: 200 }), { kind: 'stuck', why: 'missing' });
  assert(performance.now() - from < 5000);
  assert.deepEqual([first.value, back.clicks], ['', 0], 'looking does nothing');
  close(port);
});

test('the first target may be on another page only when the way back is known', () => {
  const first = input('first'), second = input('second'), port = fields(first, second);
  onPage = [second];
  const ask = home => { port.say({ action: 'check', id: ++port.id, rows: 2, home, steps: [1, 2].map(mark => ({ target: port.targets.get(mark), values: ['a', 'b'] })) }); return told(port.last()); };
  assert.equal(ask(false).kind, 'refused');
  assert.deepEqual(ask(true), { kind: 'checked', overwrite: 0, later: [1], blocked: [], away: true });
  onPage = [first, input('first'), second];
  assert.deepEqual(ask(true), { kind: 'refused', code: 'target', step: 1, why: 'many' });
  close(port);
});

test('a button is pressed once, and only with the same kind and caption', async () => {
  const button = new Button(' 次へ\n', { id: 'go' });
  onPage = [button];
  const port = connect();
  assert.equal(port.choose(1, 'click', button).kind, 'mapped');
  const step = { target: port.targets.get(1) };
  button.textContent = '登録';
  assert.deepEqual(await port.ask('ready', step), { kind: 'stuck', why: 'changed' });
  assert.deepEqual(await port.ask('act', step), { kind: 'notyet' });
  onPage = [new Button('次へ', { id: 'go' }, 'button')]; // Same words, but it does not send the form.
  assert.deepEqual(await port.ask('ready', step), { kind: 'stuck', why: 'changed' });
  assert.equal(button.clicks + onPage[0].clicks, 0);
  const again = new Button('次へ', { id: 'go' }); // Built again.
  onPage = [again];
  assert.deepEqual(await port.run([1]), { kind: 'filled', changed: 0 });
  assert.equal(again.clicks, 1);
  close(port);
});

test('what was written is checked up to the click; the click may empty the form', async () => {
  for (const early of [true, false]) {
    const field = input('field'), button = new Button('追加', { id: 'go' }), other = new Button('閉じる', { id: 'end' }), port = fields(field);
    onPage = [field, button, other];
    port.choose(2, 'click', button);
    port.choose(3, 'click', other);
    button.pressed = () => { field.current = ''; };
    assert.equal((await port.run([1], ['a'])).kind, 'filled');
    if (early) field.current = ''; // The page emptied it before the button was pressed.
    assert.equal((await port.run([2, 3])).kind, early ? 'reverted' : 'filled');
    assert.deepEqual([button.clicks, other.clicks], early ? [0, 0] : [1, 1]);
    close(port);
  }
});

test('submission stops if an input already written disappears or becomes ambiguous', async () => {
  for (const replacement of [[], [input('item'), input('item')]]) {
    const item = input('item'), send = new Button('登録', { id: 'send' }), port = fields(item);
    onPage.push(send);
    assert.equal(port.choose(2, 'click', send).kind, 'mapped');
    assert.equal((await port.run([1], ['架空品'])).kind, 'filled');
    item.isConnected = false;
    onPage = [...replacement, send];
    assert.deepEqual(await port.run([2]), { kind: 'reverted' });
    assert.equal(send.clicks, 0);
    close(port);
  }
});

test('a queued reset prevents the click even when act was sent less than a second ago', async () => {
  const button = new Button('登録', { id: 'send' }), port = connect();
  onPage = [button];
  port.choose(1, 'click', button);
  const target = port.targets.get(1);
  assert.equal((await port.ask('ready', { target })).kind, 'ready');
  const id = port.say({ action: 'act', id: ++port.id, row: 1, target, sent: Date.now() - 500 });
  port.say({ action: 'reset' });
  await new Promise(done => setTimeout(done, 100));
  assert.equal(button.clicks, 0);
  assert(!port.sent.some(message => message.id === id));
  close(port);
});

test('after a click that moves the page on, the answer waits, so that the next step is not done on the old page', async () => {
  for (const [destination, slow] of [[{ sameDocument: false }, true], [{ sameDocument: true }, false]]) {
    const button = new Button('次へ', { id: 'go' });
    onPage = [button];
    const port = connect();
    port.choose(1, 'click', button);
    button.pressed = () => setTimeout(() => fire('navigate', { destination }), 5);
    const from = performance.now();
    await port.ask('act', { target: port.targets.get(1) });
    assert.equal(performance.now() - from >= 500, slow);
    close(port);
  }
});

// ---- Waiting for a text ----
const textNode = data => ({ nodeType: 3, data });
const allText = node => node.nodeType === 3 ? node.data : node.childNodes.map(allText).join('');
function pageText(...nodes) {
  document.body = new Node('BODY');
  document.body.nodes = nodes;
  document.body.textContent = allText(document.body);
}
const box = (tag, display, ...nodes) => Object.assign(new Node(tag), { nodes, computed: { display } });

test('only text that is shown counts; white space does not, and separate blocks are not one text', async () => {
  const port = connect(), shown = async text => (await port.ask('watch', { mode: 'appear', text })).kind === 'ready';
  pageText(textNode('登録 '), box('B', 'inline', textNode('しま\n')), textNode('した　番号'));
  assert.equal(await shown('登録しました番号'), true);
  for (const tag of ['TEXTAREA', 'SELECT', 'SCRIPT', 'INPUT']) {
    pageText(box(tag, 'inline-block', textNode('登録しました')));
    assert.equal(await shown('登録しました'), false, tag);
  }
  const unseen = box('P', 'block', textNode('登録しました'));
  pageText(unseen);
  assert.equal(await shown('登録しました'), true);
  unseen.unseen = true;
  assert.equal(await shown('登録しました'), false);
  pageText(box('TD', 'none', textNode('登録しました')));
  assert.equal(await shown('登録しました'), false);
  pageText(box('TD', 'table-cell', textNode('登録')), box('TD', 'table-cell', textNode('しました')));
  assert.equal(await shown('登録しました'), false);
  close(port);
});

test('until it appears, until it is gone: the second gives the text a moment to appear first', async () => {
  const port = connect(), watch = (mode, limit) => port.ask('watch', { mode, text: '処理中', limit }), words = () => pageText(textNode('処理中'));
  pageText();
  assert.deepEqual(await watch('appear', 300), { kind: 'stuck', why: 'text' });
  setTimeout(words, 250);
  assert.equal((await watch('appear', 5000)).kind, 'ready');
  assert.deepEqual(await watch('vanish', 300), { kind: 'stuck', why: 'text' });
  // Pressed just now: it appears after a moment and goes later.
  pageText();
  let gone = false;
  setTimeout(words, 300);
  setTimeout(() => { gone = true; pageText(); }, 1200);
  assert.equal((await watch('vanish', 5000)).kind, 'ready');
  assert.equal(gone, true);
  const from = performance.now();
  assert.equal((await watch('vanish', 5000)).kind, 'ready', 'it never appears');
  assert(performance.now() - from >= 750);
  close(port);
});

// ---- The text that tells a success (#51 B-2b) ----
// A block of the page. write: the page puts this text in it, in one go, as textContent = does.
function block(text) {
  const node = box('P', 'block');
  node.isConnected = true;
  const fill = next => { node.nodes = next ? [{ ...textNode(next), textContent: next, parentNode: node }] : []; };
  node.write = next => {
    fill(next);
    document.body.textContent = allText(document.body);
    for (const { fn } of [...watchers]) fn([{ type: 'childList', target: node, addedNodes: node.nodes }]);
  };
  fill(text);
  return node;
}
// Presses the button, then waits for the text as the worker does.
async function send(port, button, work = () => {}, { row = 1, limit = 400 } = {}) {
  const step = { target: port.targets.get(1), mark: '受付しました', row };
  const before = await port.ask('ready', step);
  button.pressed = work;
  assert.equal((await port.ask('act', step)).kind, 'done');
  return port.ask('mark', { mark: '受付しました', lines: before.lines, row, limit });
}
function sender(...nodes) {
  const button = new Button('登録', { id: 'go' });
  onPage = [button];
  pageText(...nodes);
  const port = connect();
  port.choose(1, 'click', button);
  return { port, button };
}
const came = { kind: 'ready' }, no = why => ({ kind: 'stuck', why });

test('on a page that stays, the message counts when it comes, at once or later, and when it is written again', async () => {
  const message = block(''), { port, button } = sender(message);
  assert.deepEqual(await send(port, button), no('mark'), 'it never comes');
  assert.deepEqual(await send(port, button, () => message.write('受付 しました')), came, 'at once');
  const later = (text, ms = 100) => () => setTimeout(() => message.write(text), ms);
  assert.deepEqual(await send(port, button, later('受付しました'), { row: 2, limit: 3000 }), came, 'the same words again for the next row');
  assert.deepEqual(await send(port, button, later('受付しました 番号 3'), { row: 3, limit: 3000 }), came, 'a new line with it');
  assert.deepEqual(await send(port, button, () => { message.write(''); later('受付しました 番号 3')(); }, { row: 4, limit: 3000 }), came, 'taken away, then shown again');
  // Gone again before anybody asked.
  message.write('');
  assert.deepEqual(await send(port, button, () => { setTimeout(() => message.write('受付しました'), 20); setTimeout(() => message.write(''), 40); }, { row: 5 }), came);
  close(port);
  assert.equal(watchers.size, 0);
});

test('what only stayed from the row before never counts', async () => {
  const message = block('受付しました'), clock = block('10:00'), { port, button } = sender(message, clock);
  assert.deepEqual(await send(port, button), no('stale'));
  assert.deepEqual(await send(port, button, () => setTimeout(() => clock.write('10:01'), 50)), no('stale'), 'something else changed');
  assert.deepEqual(await send(port, button, () => message.write('受付しました')), no('stale'), 'drawn again by the press itself, before any answer');
  assert.deepEqual(await send(port, button, () => setTimeout(() => message.write('受付できません'), 50)), no('mark'));
  message.write('受付しました');
  const hidden = block('');
  hidden.unseen = true;
  document.body.nodes.push(hidden);
  assert.deepEqual(await send(port, button, () => setTimeout(() => hidden.write('受付しました'), 50)), no('stale'), 'written where nobody sees it');
  close(port);
});

test('on the page that follows, a message that was not there before counts; the same as before does not', async () => {
  const { port, button } = sender(block('受付しました'));
  const { lines } = await port.ask('ready', { target: port.targets.get(1), mark: '受付しました' });
  assert.deepEqual([lines.length, Number.isSafeInteger(lines[0])], [1, true], 'only a number is told, not the text');
  close(port);
  const next = async (former, ...nodes) => {
    const other = connect({ marks: false });
    pageText(...nodes);
    const found = await other.ask('mark', { mark: '受付しました', lines: former, limit: 250 });
    close(other);
    return found;
  };
  assert.deepEqual(await next([], block('受付しました')), came);
  assert.deepEqual(await next(lines, block('受付しました')), no('stale'), 'a page that shows the old message with an error');
  assert.deepEqual(await next(lines, block('受付しました'), block('受付しました')), came, 'one more in the list');
  assert.deepEqual(await next(lines, block('番号 2 受付しました')), came);
  assert.deepEqual(await next(lines, block('入力に誤りがあります')), no('mark'));
  // A page in between without the message is told to the worker.
  const between = connect({ marks: false });
  pageText(block('処理中'));
  await between.ask('mark', { mark: '受付しました', lines, limit: 50 });
  assert.deepEqual(between.sent.find(x => x.kind === 'waiting').lines, []);
  close(between);
  assert(!JSON.stringify(between.sent).includes('受付'));
  assert.equal(button.clicks, 0);
});

test('the check before the run tells whether the text is on the page already', () => {
  const { port } = sender(block('受付しました'));
  const ask = mark => { port.say({ action: 'check', id: ++port.id, rows: 1, mark, steps: [{ target: port.targets.get(1) }] }); return port.last().shown; };
  assert.deepEqual([ask('受付しました'), ask('完了'), ask(undefined)], [true, undefined, undefined]);
  close(port);
});

// ---- A page that was loaded again in the middle of a row ----
test('after the page was loaded again the typed values must still be there; they are only read', async () => {
  const first = input('first'), second = input('second'), port = fields(first, second);
  const typed = [1, 2].map(mark => ({ target: port.targets.get(mark), value: ['1,200', 'S'][mark - 1] }));
  const held = (extra = {}) => port.ask('held', { fields: typed, must: 2, limit: 200, ...extra });
  first.current = '1200';
  second.current = 'S';
  assert.deepEqual(await held(), came, 'only written differently');
  first.current = ''; // Emptied later: what is kept is still looked after.
  assert.equal((await port.ask('act', { target: port.targets.get(2), value: 'S' })).kind, 'reverted');
  assert.deepEqual(await held(), no('reload'));
  first.current = '1200';
  onPage = [second];
  assert.deepEqual(await held(), came, 'a field of the former page is not asked for');
  onPage = [first];
  assert.deepEqual(await held(), no('reload'), 'the field that caused it must be there');
  assert.deepEqual(await held({ must: null }), came);
  setTimeout(() => { onPage = [first, second]; }, 150);
  assert.deepEqual(await held({ limit: 5000 }), came, 'it may come late');
  assert.deepEqual([first.events, second.events], [[], []], 'nothing is typed or told to the page');
  close(port);
});

// ---- Empty cells that are left alone ----
test('an empty cell that is left alone waits for its field, and neither writes nor tells the page anything', async () => {
  const first = input('first'), port = fields(first);
  first.current = 'former';
  const ask = extra => port.ask('ready', { target: port.targets.get(1), value: '', blank: true, limit: 200, ...extra });
  first.rect = { ...below };
  assert.deepEqual(await ask(), came);
  first.hiddenBy = 'hidden'; // It need not be usable.
  assert.deepEqual(await ask(), came);
  assert.deepEqual([first.value, first.events, first.scrolls], ['former', [], 0]);
  onPage = [];
  assert.deepEqual(await ask(), no('missing'));
  close(port);
});

test('the check tells at once which rows fit with and without writing empty cells', () => {
  const list = new HTMLSelectElement(['N', 'S'], { id: 'list' }), text = input('text'), port = fields(text, list);
  list.current = 'S';
  text.maxLength = 3;
  assert.deepEqual(port.check([1, 2], [['a', ''], ['long', ''], ['a', 'X'], ['', 'N']]), { kind: 'checked', overwrite: 1, holds: [2], later: [], blocked: [],
    bad: [{ position: 1, step: 2, filled: 0 }, { position: 2, step: 1 }, { position: 3, step: 2 }],
    choices: [{ step: 2, choices: [[4, choiceNumber('N', 'N')]] }] });
  assert.equal(port.check([1, 2], [['a', '']]).kind, 'checked', 'the user can still choose to leave it alone');
  assert.equal(port.check([1, 2], [['a', 'X']]).kind, 'refused');
  close(port);
});

// ---- More kinds of fields (#51 C-1a) ----
const kind = (type, id, current = '') => Object.assign(new HTMLInputElement({ id }), { type, current });
const first1 = port => ({ target: port.targets.get(1) });
test('mail, phone, number, date, search and URL fields are chosen, written over and emptied like text', async () => {
  const cases = [['email', 'a@example.invalid', 'a@example.invalid'], ['email', ' b@example.invalid ', 'b@example.invalid'], ['email', 'no mail', 'no mail'],
    ['tel', '03-0000-0000', '03-0000-0000'], ['number', '1,000', '1000'], ['number', '－１２．５', '-12.5'], ['date', '2026/1/5', '2026-01-05'],
    ['search', ' x ', ' x '], ['url', 'anything', 'anything']];
  for (const [type, data, expected] of cases) {
    const field = kind(type, 'f', 'former'), port = fields(field);
    assert.equal(port.sent.find(x => x.kind === 'mapped').field, type);
    assert.deepEqual(port.check([1], [[data], ['']]), { kind: 'checked', overwrite: 1, holds: [1], later: [], blocked: [] }, type);
    assert.deepEqual(await port.run([1], [data]), { kind: 'filled', changed: 0 }, type);
    assert.deepEqual([field.value, field.events], [expected, ['input', 'change']], type);
    assert.deepEqual(await port.run([1], [''], 2), { kind: 'filled', changed: 0 });
    assert.equal(field.value, '');
    close(port);
  }
});

test('only a value the field cannot hold is passed over; limits of the site are left to the site', async () => {
  for (const [type, data] of [['number', '千円'], ['number', '1e999'], ['date', '1/5/2026'], ['date', '2026/2/30'], ['email', '  ']]) {
    const field = kind(type, 'f'), port = fields(field);
    assert.deepEqual(port.check([1], [[data]]), { kind: 'refused', code: 'value', step: 1, position: 1 }, type + ' ' + data);
    assert.deepEqual(await port.ask('ready', { ...first1(port), value: data, limit: 5000 }), { kind: 'stuck', why: 'value' });
    assert.deepEqual([field.value, field.events], ['', []]);
    close(port);
  }
  const limits = Object.assign(kind('number', 'f'), { max: '5', step: '1', pattern: '[a-z]', maxLength: 2 }), port = fields(limits);
  assert.equal((await run(port, '1234.5')).kind, 'filled');
  close(port);
});

test('a date and a checkbox are still there after the page was loaded again, in the form of the field', async () => {
  const day = kind('date', 'day'), box = new Press('checkbox', { id: 'box' }), port = fields(day, box);
  const held = value => port.ask('held', { fields: [{ target: port.targets.get(1), value }, { target: port.targets.get(2), value: '1' }], must: null, limit: 100 });
  day.current = '2026-01-05';
  assert.deepEqual(await held('2026/1/5'), no('reload'), 'the box is off');
  box.checked = true;
  assert.deepEqual(await held('2026/1/5'), came);
  assert.deepEqual(await held('2026/1/6'), no('reload'));
  // The box comes a moment later: it is looked after as well.
  onPage = [day];
  assert.deepEqual(await held('2026/1/5'), came);
  onPage = [day, box];
  assert.equal((await port.ask('act', { ...first1(port), value: '2026/1/5' })).kind, 'done');
  box.checked = false;
  assert.equal((await port.ask('act', { ...first1(port), value: '2026/1/5' })).kind, 'reverted');
  assert.deepEqual(box.events, []);
  close(port);
});

const tick1 = (id, checked) => Object.assign(new Press('checkbox', { id }), { checked });
test('a checkbox is pressed once, and only when it is not so already', async () => {
  for (const [data, on] of [['1', true], ['１', true], ['はい', true], ['○', true], ['〇', true], ['◯', true], ['0', false], ['０', false], ['いいえ', false], ['', false]])
    for (const before of [true, false]) {
      const field = tick1('b', before), port = fields(field), over = before && !on;
      assert.deepEqual(port.check([1], [[data]]), { kind: 'checked', overwrite: over ? 1 : 0, ...(over ? { holds: [1] } : {}), later: [], blocked: [] });
      assert.deepEqual(await port.run([1], [data]), { kind: 'filled', changed: 0 }, data);
      assert.deepEqual([field.checked, field.events], [on, on === before ? [] : ['click', 'input', 'change']], data + ' from ' + before);
      close(port);
    }
  for (const data of ['×', 'T', 'on', 'yes', '2', '済', ' ']) {
    const field = tick1('b', true), port = fields(field);
    assert.equal(port.check([1], [[data]]).code, 'value', data);
    assert.equal((await port.ask('act', { ...first1(port), value: data })).kind, 'notyet');
    assert.deepEqual([field.checked, field.events], [true, []]);
    close(port);
  }
});

test('a checkbox that the page does not let change, or changes back, stops the row; it is not pressed again', async () => {
  for (const later of [false, true]) {
    const field = tick1('b', false), port = fields(field);
    if (later) field.effect = type => { if (type === 'change') setTimeout(() => { field.checked = false; }, 1); };
    else field.prevented = true;
    assert.equal((await port.run([1], ['1'])).kind, 'reverted');
    assert.equal(field.events.filter(type => type === 'click').length, 1);
    close(port);
  }
});

test('a checkbox with a hidden field of the same name is found; two checkboxes with one name are not told apart', () => {
  const hidden = Object.assign(new HTMLInputElement({ name: 'agree' }), { type: 'hidden' }), own = new Press('checkbox', { name: 'agree' });
  const port = connect();
  onPage = [hidden, own];
  assert.equal(port.choose(1, 'input', own).kind, 'mapped');
  onPage = [hidden, own, new Press('checkbox', { name: 'agree' })];
  assert.equal(port.check([1], [['1']]).why, 'many');
  assert.equal(port.choose(2, 'input', own).kind, 'rejected');
  close(port);
});

test('a box that is hidden behind its label is chosen, marked, scrolled to and pressed through it', async () => {
  for (const cover of [x => { x.computed = { display: 'none' }; x.getClientRects = () => []; }, x => { x.computed = { opacity: '0' }; },
    x => { x.rect = { left: 10, top: 40, width: 1, height: 1 }; }, x => { x.rect = { left: -9999, top: 40, width: 16, height: 16 }; }, x => { x.hiddenBy = 'hidden'; }]) {
    const field = tick1('b', false), label = new Label('同意する', field), port = connect();
    cover(field);
    label.rect = { left: 200, top: 100, width: 90, height: 30 };
    onPage = [field, label];
    assert.deepEqual(port.choose(1, 'input', label), { kind: 'mapped', field: 'checkbox', shape: 'input', name: '同意する' });
    assert.equal(field.checked, false, 'choosing does not press it');
    tick();
    assert.equal(boxes()[0].style.left, '200px', 'the mark is where it is seen');
    label.rect = { ...label.rect, top: 4000 };
    assert.equal((await port.run([1], ['1'])).kind, 'filled');
    assert.deepEqual([field.checked, label.scrolls, field.events.length], [true, 1, 3]);
    label.computed = { display: 'none' }; // Nothing of it is shown any more.
    assert.deepEqual(await port.ask('ready', { ...first1(port), value: '' }), no('blocked'));
    close(port);
  }
  // A label of a text field, or no label at all: not chosen.
  const text = input('t'), bare = tick1('c', false), port = connect();
  onPage = [text, bare];
  assert.equal(port.choose(1, 'input', new Label('氏名', text)).kind, 'rejected');
  bare.computed = { opacity: '0' };
  assert.equal(port.choose(1, 'input', bare).kind, 'rejected');
  close(port);
});

// Radio buttons, each with its own id and label.
const group = (name, words, form = null) => words.map((text, i) => {
  const el = new Press('radio', { name, id: name + i }, form);
  if (text) new Label(text, el);
  return el;
});
test('radio buttons of one name are one target, chosen by the words beside them', async () => {
  const options = group('plan', ['標準', '急ぎ\n 便', '保留']), port = connect();
  onPage = options;
  const chosen = port.choose(1, 'input', options[2]);
  assert.deepEqual([chosen.kind, chosen.field, options[2].checked], ['mapped', 'radio', false]);
  assert.deepEqual(port.targets.get(1), { role: 'input', type: 'radio', id: '', name: 'plan', label: 0, form: '', buttons: 0, mark: 1, screen: [numberOf('title\n')] });
  for (const other of [options[0], options[1].labels[0]]) assert.equal(port.choose(2, 'input', other).kind, 'rejected', 'the same group for another step');
  assert.deepEqual(port.check([1], [['標準'], ['なし'], [''], ['急ぎ 便']]), { kind: 'checked', overwrite: 0, later: [], blocked: [],
    bad: [{ position: 2, step: 1 }, { position: 3, step: 1, filled: 0 }] });
  assert.deepEqual(await port.run([1], ['急ぎ 便']), { kind: 'filled', changed: 0 });
  assert.deepEqual([options.map(x => x.checked), options.map(x => x.events.length)], [[false, true, false], [0, 3, 0]]);
  assert.equal((await port.run([1], ['急ぎ 便'], 2)).kind, 'filled');
  assert.equal(options[1].events.length, 3, 'it is so already');
  assert.equal(port.check([1], [['標準']]).overwrite, 1);
  assert.equal((await port.run([1], ['標準'], 3)).kind, 'filled');
  assert.deepEqual(options.map(x => x.checked), [true, false, false]);
  // The same after the page was loaded again.
  const held = value => port.ask('held', { fields: [{ ...first1(port), value }], must: 1, limit: 100 });
  assert.deepEqual([await held('標準'), await held('保留')], [came, no('reload')]);
  close(port);
});

test('a radio choice changed by the page after input stops the following click', async () => {
  const options = group('plan', ['標準', '急ぎ', '保留']);
  const send = new Button('登録', { id: 'send' }), port = connect();
  onPage = [...options, send];
  options[0].checked = true;
  assert.equal(port.choose(1, 'input', options[0]).kind, 'mapped');
  assert.equal(port.choose(2, 'click', send).kind, 'mapped');
  assert.deepEqual(await port.run([1], ['急ぎ']), { kind: 'filled', changed: 0 });
  assert.deepEqual(options.map(option => option.checked), [false, true, false]);
  options[1].checked = false;
  options[2].checked = true;
  assert.deepEqual(await port.run([2]), { kind: 'reverted' });
  assert.equal(send.clicks, 0);
  close(port);
});

test('words that are missing, double or only near a radio button are never guessed', async () => {
  const options = group('plan', ['標準', '標準', '急ぎ', '']), port = connect();
  onPage = options;
  port.choose(1, 'input', options[0]);
  for (const data of ['標準', '急', 'なし']) assert.equal(port.check([1], [[data]]).code, 'value', data);
  options[2].matches = () => true; // Cannot be used now.
  assert.deepEqual(await port.ask('ready', { ...first1(port), value: '急ぎ' }), no('value'));
  assert(options.every(x => !x.checked && !x.events.length));
  onPage = group('bare', ['', '']);
  assert.equal(port.choose(2, 'input', onPage[0]).kind, 'rejected', 'without words no row could ever fit');
  close(port);
});

test('the same name in another form is another group; two that cannot be told apart stop', async () => {
  const formOf = attrs => new Node('FORM', attrs), words = ['新規', '変更'], port = connect();
  const one = group('kind', words, formOf({ id: 'a' })), two = group('kind', words, formOf({ name: 'b' }));
  onPage = [...one, ...two];
  port.choose(1, 'input', one[0]);
  assert.equal(port.choose(2, 'input', two[1]).kind, 'mapped');
  assert.deepEqual([port.targets.get(1).form, port.targets.get(2).form], ['#a', '@b']);
  assert.equal((await port.run([1, 2], ['変更', '新規'])).kind, 'filled');
  assert.deepEqual([...one, ...two].map(x => x.checked), [false, true, true, false]);
  onPage = two; // The first form is gone: the other one is not taken for it.
  assert.deepEqual(await port.ask('ready', { ...first1(port), value: '新規' }), no('missing'));
  onPage = [...group('x', words, formOf({})), ...group('x', words, formOf({}))];
  assert.equal(port.choose(3, 'input', onPage[0]).kind, 'rejected');
  close(port);
});

function listOf(...options) {
  const el = new HTMLSelectElement([], { id: 'list' });
  el.options = options.map(([value, label, off]) => ({ value, label, matches: () => Boolean(off) }));
  return el;
}

// What the page tells about the choices of one row now, next to what the check told.
const choicesOf = (port, value) => port.check([1], [[value]]).choices[0].choices[0][1];
const choicesNow = async (port, value) => (await port.ask('choices', { fields: [{ step: 1, target: port.targets.get(1), value }] })).choices;
test('a choice that is another one now has another number; one that is not there yet is left out', async () => {
  const list = listOf(['A', '標準']), port = fields(list), number = choicesOf(port, '標準');
  assert(Number.isSafeInteger(number));
  assert.deepEqual(await choicesNow(port, '標準'), [[1, number]]);
  list.options.push({ value: '標準', label: '特急', matches: () => false }); // The value inside counts first.
  const [[, other]] = await choicesNow(port, '標準');
  assert.notEqual(other, number);
  list.options = [];
  assert.deepEqual(await choicesNow(port, '標準'), []);
  assert.deepEqual([list.value, list.events], ['', []]);
  assert(!/標準|特急/.test(JSON.stringify(port.sent)), 'the words stay on the page');
  close(port);
});
test('a list that another field fills again is waited for, also when the same words have another value inside', async () => {
  for (const value of ['19', '29']) {
    const list = listOf(['19', 'その他']), port = fields(list);
    port.check([1], [['その他']]);
    list.options = [];
    setTimeout(() => { list.options = [{ value, label: 'その他', matches: () => false }]; }, 300);
    assert.deepEqual(await port.ask('ready', { target: port.targets.get(1), value: 'その他', limit: 3000 }), { kind: 'ready' });
    assert.deepEqual(await port.run([1], ['その他']), { kind: 'filled', changed: 0 });
    assert.equal(list.value, value);
    close(port);
  }
});

test('a list emptied by its input handler receives no change event', async () => {
  const list = listOf(['', '選択してください'], ['standard', '標準'], ['priority', '急ぎ']), port = fields(list);
  list.value = 'standard';
  list.effect = type => { if (type === 'input') list.value = ''; };
  const result = await port.run([1], ['急ぎ']);
  assert.deepEqual(list.events, ['input']);
  assert.equal(list.value, '');
  assert.deepEqual(result, { kind: 'reverted' });
  close(port);
});

test('a list is chosen from by the value inside, then by the words shown; two that are the same are none', async () => {
  const list = listOf(['', '選択してください'], ['10', '営業'], ['20', '総務\u3000部'], ['30', '10'], ['40', '経理'], ['41', '経理'], ['50', '休止', true]), port = fields(list);
  assert.deepEqual(port.check([1], [['10'], ['営業'], ['総務 部'], ['経理'], ['休止'], ['なし'], ['']]), { kind: 'checked', overwrite: 0, later: [], blocked: [],
    bad: [4, 5, 6].map(position => ({ position, step: 1 })), worded: [{ step: 1, rows: [2, 3] }],
    choices: [{ step: 1, choices: [[1, choiceNumber('10', '営業')], [2, choiceNumber('10', '営業')], [3, choiceNumber('20', '総務 部')], [7, choiceNumber('', '選択してください')]] }] });
  for (const [data, value] of [['10', '10'], ['営業', '10'], ['総務 部', '20'], ['', '']]) {
    assert.deepEqual(await port.run([1], [data]), { kind: 'filled', changed: 0 });
    assert.equal(list.value, value, data);
  }
  list.current = '20';
  assert.deepEqual(await port.ask('held', { fields: [{ ...first1(port), value: '総務 部' }], must: 1, limit: 100 }), came);
  assert(!JSON.stringify(port.sent).includes('総務'), 'the words stay on the page');
  close(port);
});

test('while a text is waited for, the time that is left is told', async () => {
  const port = connect();
  pageText();
  await port.ask('mark', { mark: '受付', lines: [], limit: 1300 });
  const left = port.sent.filter(x => x.kind === 'waiting').map(x => x.left);
  assert.equal(left[0], 1300);
  assert(left.length === 2 && left[1] >= 0 && left[1] <= 300, String(left));
  close(port);
});

test('mapped radios select by unique enabled words even with a checked disabled namesake (#122)',async()=>{
  const options=group('plan',['標準','急ぎ 便','急ぎ\n 便']),port=connect();
  onPage=options;
  port.choose(1,'input',options[0]);
  const value={option:numberOf('急ぎ 便')};
  assert.equal(port.check([1],[[value]]).kind,'refused');
  options[1].disabled=true;
  options[1].checked=true;
  const checked=await port.ask('check',{steps:[{target:port.targets.get(1),mappedRadio:true,values:[value]}],rows:1});
  assert.deepEqual(checked.holds,[1]);
  assert.equal((await port.run([1],[value])).kind,'filled');
  assert.deepEqual(options.map(x=>x.checked),[false,false,true]);
  options[2].disabled=true;
  assert.equal(port.check([1],[[value]]).kind,'refused');
  close(port);
});
