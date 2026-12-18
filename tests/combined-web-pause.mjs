// The real worker-side router over stubbed Chrome APIs with events and a clock that the
// test controls: why a session stops, when it only pauses, and what a cancel undoes.
// The page side is simulated here; combined-web-surface.mjs covers the real page script.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { after, test } from 'node:test';
import { buildCombinedCheck } from './combined-check-kit.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-pause-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const code = await readFile(join(extension, 'combo-web-router.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(done => setImmediate(done)); };
const NONE = -1;

function world() {
  const event = () => { const list = []; return { list, addListener: fn => list.push(fn) }; };
  const events = { focus: event(), activated: event(), updated: event(), detached: event(), removed: event(), permission: event() };
  // What Chrome reports, by window. Each session belongs to one window and one tab.
  const tabs = new Map([[5, { id: 1, status: 'complete', url: 'https://a.invalid/p' }], [6, { id: 2, status: 'complete', url: 'https://a.invalid/p' }]]);
  const docs = new Map([[1, 'doc-1'], [2, 'doc-2']]);
  const panels = new Map([[1, { windowId: 5, documentId: 'panel-1', tabId: 1, binding: {} }], [2, { windowId: 6, documentId: 'panel-2', tabId: 2, binding: {} }]]);
  const timers = new Map(), pages = new Map();
  const w = { tabs, docs, panels, pages, demo: false, allowed: true, now: 0, gate: null };
  let serial = 0;
  const port = (name, sender) => {
    const p = { name, sender, sent: [], handlers: [], gone: [], closed: false };
    p.postMessage = message => { p.sent.push(structuredClone(message)); };
    p.onMessage = { addListener: fn => p.handlers.push(fn) };
    p.onDisconnect = { addListener: fn => p.gone.push(fn) };
    p.disconnect = () => { p.closed = true; };
    p.post = message => { for (const fn of p.handlers) void fn(message); }; // In flight: nothing has settled yet.
    p.say = async message => { p.post(message); await settle(); };
    p.drop = async () => { for (const fn of p.gone) fn(); await settle(); };
    return p;
  };
  const sandbox = {
    structuredClone, Error, Array, Object, Number, Set, Map, URL, Promise,
    setTimeout: (fn, ms) => { timers.set(++serial, { fn, at: w.now + ms }); return serial; },
    clearTimeout: id => timers.delete(id),
    chrome: {
      runtime: { id: 'ext' },
      windows: { get: async () => ({ type: 'normal' }), onFocusChanged: events.focus },
      tabs: { query: async ({ windowId }) => [{ ...tabs.get(windowId) }], onActivated: events.activated, onUpdated: events.updated,
        onDetached: events.detached, onRemoved: events.removed,
        connect: id => { const page = port('combo-web-top'); pages.set(id, page); return page; } },
      scripting: { executeScript: async ({ target, files }) => [{ frameId: 0, documentId: docs.get(target.tabId),
        ...(files ? {} : { result: [...tabs.values()].find(tab => tab.id === target.tabId)?.url }) }] },
      permissions: { contains: async () => w.allowed, onRemoved: events.permission },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const panelScope = { isScopedUrl: () => true, verify: async sender => { await w.gate; return panels.get(sender.tab1); } };
  const router = vm.runInContext('createComboWebRouter', sandbox)({ panelScope, isDemoBusy: () => w.demo });
  Object.assign(w, {
    router,
    fire: async (name, ...args) => { for (const fn of events[name].list) fn(...args); await settle(); },
    pass: async ms => {
      w.now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= w.now && timers.delete(id)) timer.fn();
      await settle();
    },
    async open(tab = 1, role = 'click') {
      const panel = port('combo-web-panel', { id: 'ext', url: 'chrome-extension://ext/panel-tab.html', tab1: tab });
      assert.equal(router.connect(panel), true);
      await panel.say({ action: 'bind', column: '1', role, mark: 1 });
      assert.equal(panel.sent[0]?.kind, 'bound', JSON.stringify(panel.sent));
      return { panel, page: pages.get(tab), last: () => panel.sent.at(-1), codes: () => panel.sent.filter(x => x.kind === 'end').map(x => x.code) };
    },
  });
  return w;
}
const mapped = (column = '1') => ({ kind: 'mapped', column, field: 'click', shape: 'button' });
const keep = { inputs: [], actions: ['1'] };
const second = { action: 'select', column: '2', role: 'click', repick: false, keep, mark: 2 };
async function mapping(w, tab) {
  const kit = await w.open(tab);
  await kit.page.say(mapped());
  assert.equal(kit.last().kind, 'mapped');
  return kit;
}
// The panel's cancel reaches the router while it still checks the tab for the second selection.
async function cancelWhileChecking() {
  const w = world(), kit = await mapping(w);
  let open;
  w.gate = new Promise(done => { open = done; });
  await kit.panel.say(second);
  await kit.panel.say({ action: 'cancel-pick' });
  w.gate = null; open();
  await settle();
  return { w, ...kit };
}

test('cancelling a later selection while the tab is being checked cancels only that selection', async () => {
  const { w, panel, page, codes, last } = await cancelWhileChecking();
  assert.deepEqual(codes(), [], 'the whole session was stopped: ' + JSON.stringify(panel.sent));
  assert.deepEqual(last(), { kind: 'pick-cancelled' });
  assert(!page.sent.some(x => x.action === 'select'), 'a cancelled selection must never start later');
  await panel.say(second); // And the next one works.
  assert.equal(page.sent.at(-1).action, 'select');
  await page.say(mapped('2'));
  assert.deepEqual(last(), mapped('2'));
  assert(w.router.active());
});

test('a cancel that crosses a finished selection undoes that selection', async () => {
  const w = world(), kit = await mapping(w);
  await kit.panel.say(second);
  await kit.page.say(mapped('2'));
  await kit.panel.say({ action: 'cancel-pick' }); // Sent before the panel saw "mapped".
  assert.deepEqual(kit.codes(), []);
  const asked = kit.page.sent.at(-1);
  assert.equal(asked.action, 'cancel-pick');
  await kit.page.say({ kind: 'pick-cancelled', id: asked.id });
  assert.deepEqual(kit.last(), { kind: 'pick-cancelled' });
  assert.deepEqual(kit.codes(), []);
});
