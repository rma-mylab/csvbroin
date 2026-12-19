// The real worker-side router over stubbed Chrome APIs with events and a clock that the
// test controls: why a session stops, what does not stop it, and what a cancel undoes.
// The page side is simulated here; combined-web-surface.mjs covers the real page script.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { after, test } from 'node:test';
import { buildCombinedCheck } from './combined-check-kit.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-session-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const code = await readFile(join(extension, 'combo-web-router.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(done => setImmediate(done)); };

function world() {
  const event = () => { const list = []; return { list, addListener: fn => list.push(fn) }; };
  const events = { updated: event(), detached: event(), removed: event(), permission: event() };
  // What Chrome reports, by tab. Each session belongs to one tab. Asking for the active
  // tab or the focused window is not possible here: nothing may depend on either.
  const tabs = new Map([1, 2].map(id => [id, { id, status: 'complete', url: 'https://a.invalid/p', active: true }]));
  const docs = new Map([[1, 'doc-1'], [2, 'doc-2']]);
  const panels = new Map([[1, { windowId: 5, documentId: 'panel-1', tabId: 1 }], [2, { windowId: 6, documentId: 'panel-2', tabId: 2 }]]);
  const timers = new Map(), pages = new Map();
  const beats = new Map();
  const w = { tabs, docs, panels, pages, beats, awake: 0, asked: [], demo: false, allowed: true, now: 0, gate: null };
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
    setInterval: (fn, ms) => { beats.set(++serial, { fn, ms }); return serial; }, clearInterval: id => beats.delete(id),
    chrome: {
      runtime: { id: 'ext', getPlatformInfo: async () => { w.awake++; } },
      tabs: { get: async id => { w.asked.push(id); return { ...tabs.get(id) }; }, onUpdated: events.updated,
        onDetached: events.detached, onRemoved: events.removed,
        connect: id => { const page = port('combo-web-top'); pages.set(id, page); return page; } },
      scripting: { executeScript: async ({ target, files }) => [{ frameId: 0, documentId: docs.get(target.tabId),
        ...(files ? {} : { result: tabs.get(target.tabId)?.url }) }] },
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

test('whatever the page sent before it heard of the cancel stays void, and each cancel is answered once', async () => {
  for (const crossing of [mapped('2'), { kind: 'rejected', column: '2' }, { kind: 'pick-cancelled' }]) {
    const w = world(), kit = await mapping(w);
    await kit.panel.say(second);
    await kit.panel.say({ action: 'cancel-pick' });
    const before = kit.panel.sent.length, { id } = kit.page.sent.at(-1);
    await kit.page.say(crossing);
    assert.equal(kit.panel.sent.length, before, 'passed on after the cancel: ' + crossing.kind);
    await kit.page.say({ kind: 'pick-cancelled', id });
    assert.deepEqual(kit.panel.sent.slice(before), [{ kind: 'pick-cancelled' }]);
  }
  // The other way round: the page's own end reached the router first. The panel has its answer already.
  for (const ended of [{ kind: 'rejected', column: '2' }, { kind: 'pick-cancelled' }]) {
    const w = world(), kit = await mapping(w);
    await kit.panel.say(second);
    await kit.page.say(ended);
    const before = kit.panel.sent.length;
    await kit.panel.say({ action: 'cancel-pick' });
    assert.equal(kit.panel.sent.length, before);
    await kit.panel.say(second);
    assert.equal(kit.page.sent.at(-1).action, 'select');
  }
});

const ready = async w => {
  const kit = await mapping(w);
  await kit.panel.say({ action: 'preflight', rows: [[[1, 'x']]] });
  await kit.page.say({ kind: 'checked' });
  assert.equal(kit.last().kind, 'checked');
  return kit;
};

test('without a certain reason the general one is given', async () => {
  const w = world(), kit = await mapping(w);
  await kit.page.drop(); // The connection broke before any notice of a navigation.
  await w.fire('updated', 1, { status: 'loading' });
  assert.deepEqual(kit.codes(), ['context']);
  const told = world(), other = await mapping(told);
  await other.page.say({ kind: 'end', code: 'navigated' });
  await other.page.drop();
  assert.deepEqual(other.codes(), ['navigated']);
  for (const args of [['detached', 1], ['removed', 1], ['updated', 1, { discarded: true }]]) {
    const x = world(), y = await mapping(x);
    await x.fire(...args);
    assert.deepEqual(y.codes(), ['context'], args[0]);
  }
  for (const reason of ['timeout', 'tab', 'permission']) { // The page may not claim these.
    const x = world(), y = await mapping(x);
    await y.page.say({ kind: 'end', code: reason });
    assert.deepEqual(y.codes(), ['context']);
  }
});

test('after the page was written to, every reason stays an unknown result', async () => {
  for (const leave of [w => w.fire('updated', 1, { status: 'loading' }), w => w.fire('removed', 1), w => w.fire('detached', 1), w => w.pass(120000),
    (w, kit) => kit.page.drop(), (w, kit) => kit.page.say({ kind: 'end', code: 'navigated' })]) {
    for (const pending of [false, true]) {
      const w = world(), kit = await ready(w);
      await kit.panel.say({ action: 'fill', position: 1 });
      if (pending) await kit.page.say({ kind: 'pending-receipt', position: 1 });
      await leave(w, kit);
      assert.deepEqual(kit.codes(), ['unknown']);
      await kit.panel.say({ action: 'fill', position: 1 });
      assert.equal(kit.page.sent.filter(m => m.action === 'fill').length, 1, 'never sent again');
    }
  }
});

test('waiting for the user has no time limit, and the worker is kept awake until the session ends', async () => {
  const hour = 3600000;
  for (const start of [w => w.open(), w => mapping(w), w => ready(w), async w => {
    const kit = await ready(w);
    await kit.panel.say({ action: 'fill', position: 1 });
    await kit.page.say({ kind: 'filled', position: 1 });
    return kit;
  }]) {
    const w = world(), kit = await start(w);
    await w.pass(3 * hour);
    assert.deepEqual(kit.codes(), []);
    assert(w.router.active());
    assert.equal(w.beats.size, 1);
    const [{ fn, ms }] = w.beats.values(), before = w.awake;
    assert(ms < 30000, 'Chrome stops a worker after 30 idle seconds');
    fn();
    assert.equal(w.awake, before + 1);
    await kit.panel.drop();
    assert.equal(w.router.active(), false);
    assert.equal(w.beats.size, 0, 'nothing keeps the worker without a session');
  }
});

test('a page that does not answer is still noticed', async () => {
  const silent = {
    check: kit => kit.panel.say({ action: 'preflight', rows: [[[1, 'x']]] }),
    cancel: async kit => { await kit.panel.say(second); await kit.panel.say({ action: 'cancel-pick' }); },
  };
  for (const [name, ask] of Object.entries(silent)) {
    const w = world(), kit = await mapping(w);
    await ask(kit);
    await w.pass(9999);
    assert.deepEqual(kit.codes(), [], name);
    await w.pass(1);
    assert.deepEqual(kit.codes(), ['timeout'], name);
  }
  const w = world(), kit = await ready(w);
  await kit.panel.say({ action: 'fill', position: 1 });
  await w.pass(16499);
  assert.deepEqual(kit.codes(), []);
  await w.pass(1);
  assert.deepEqual(kit.codes(), ['unknown']);
});

test('another tab in front changes nothing: everything still goes to the tab where it started', async () => {
  const w = world();
  w.tabs.get(1).active = false;
  w.tabs.set(9, { id: 9, status: 'complete', url: 'https://a.invalid/p', active: true });
  const kit = await ready(w);
  await w.fire('updated', 9, { status: 'loading', url: 'https://a.invalid/x' });
  await w.fire('removed', 9);
  await kit.panel.say({ action: 'fill', position: 1 });
  assert.deepEqual(kit.page.sent.at(-1), { action: 'fill', position: 1 });
  await kit.page.say({ kind: 'filled', position: 1 });
  assert.deepEqual(kit.last(), { kind: 'filled', position: 1, changed: 0 });
  assert.deepEqual([...w.pages.keys()], [1], 'no other tab was ever connected');
  assert.deepEqual([...new Set(w.asked)], [1], 'no other tab was ever looked at');
});

test('a page, tab or panel that is not the same any more stops before anything is sent', async () => {
  const changes = {
    url: w => { w.tabs.get(1).url = 'https://a.invalid/other'; },
    loading: w => { w.tabs.get(1).status = 'loading'; },
    'on its way': w => { w.tabs.get(1).pendingUrl = 'https://a.invalid/next'; },
    discarded: w => { w.tabs.get(1).discarded = true; },
    'panel document': w => w.panels.set(1, { ...w.panels.get(1), documentId: 'panel-new' }),
    'panel of another tab': w => w.panels.set(1, { ...w.panels.get(1), tabId: 2 }),
    window: w => w.panels.set(1, { ...w.panels.get(1), windowId: 6 }),
    demo: w => { w.demo = true; },
    permission: w => { w.allowed = false; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const w = world(), kit = await ready(w);
    change(w);
    await kit.panel.say({ action: 'fill', position: 1 });
    assert.deepEqual(kit.codes(), [name === 'permission' ? 'permission' : 'context'], name);
    assert(!kit.page.sent.some(x => x.action === 'fill'), name);
  }
  for (const [event, reason, ...args] of [['removed', 'context', 1], ['detached', 'context', 1], ['updated', 'navigated', 1, { url: 'https://a.invalid/x' }],
    ['updated', 'navigated', 1, { status: 'loading' }], ['permission', 'permission']]) for (const start of [w => w.open(), w => mapping(w), w => ready(w)]) {
    const w = world(), kit = await start(w);
    await w.fire(event, ...args);
    assert.deepEqual(kit.codes(), [reason], event);
    assert.equal(w.router.active(), false);
  }
});

test('two tabs work independently; one tab takes one session, and the demo stays out meanwhile', async () => {
  const w = world(), one = await mapping(w, 1), two = await mapping(w, 2);
  await one.panel.say(second);
  assert.equal(one.page.sent.at(-1).action, 'select');
  assert.notEqual(two.page.sent.at(-1).action, 'select');
  await one.page.say(mapped('2'));
  assert.deepEqual([one.last(), two.last()], [mapped('2'), mapped()]);
  await assert.rejects(w.open(1)); // Never bound.
  assert.deepEqual([one.codes(), two.codes()], [[], []]);
  await two.panel.drop();
  assert.equal(w.router.active(), true); // worker.js refuses every demo connection while this is true.
});
