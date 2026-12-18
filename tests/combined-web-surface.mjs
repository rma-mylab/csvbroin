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
const html = new Node('HTML');
html.isConnected = true;
const target = new Node('DIV', { id: 'deep' });
target.isConnected = true;
let frames = [], listeners = {}, onConnect, scrolled = [];
const document = {
  documentElement: html, visibilityState: 'visible',
  createElement: tag => new Node(tag.toUpperCase()),
  querySelectorAll: selector => selector === '#deep' ? [target] : [],
  querySelector: selector => selector === '#deep' ? target : null,
  elementFromPoint: () => target,
  addEventListener() {},
};
const fire = (type, event) => { for (const { fn, signal } of listeners[type] ?? []) if (!signal?.aborted) fn(event); };
target.scrollIntoView = () => scrolled.push(marksOnPage().length);
const marksOnPage = () => html.children.filter(node => node.hasAttribute('data-csvbroin-marks'));
const sandbox = {
  document, location: { href: 'https://a.invalid/p', protocol: 'https:' }, innerWidth: 800, innerHeight: 600,
  HTMLElement: Node, getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }),
  CSS: { escape: x => x }, performance, crypto, setTimeout, Event, Error, AbortController, URL,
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

for (const how of ['cancel by Escape', 'disconnect', 'page navigation', 'invalid command']) test('no mark remains after ' + how, () => {
  const port = connect();
  port.say({ action: 'begin', url: 'https://a.invalid/p', column: '1', role: 'scroll', mark: 2 });
  click();
  assert.equal(marksOnPage().length, 1);
  if (how === 'cancel by Escape') fire('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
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
