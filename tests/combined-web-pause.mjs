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
      windows: { get: async id => ({ type: 'normal', focused: w.front === undefined || w.front === id }), onFocusChanged: events.focus },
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

test('the four reasons for stopping are told apart', async () => {
  const reasons = {
    'tab-switched': w => w.fire('activated', { tabId: 9, windowId: 5 }),
    'window-switched': w => w.fire('focus', NONE),
    navigated: w => w.fire('updated', 1, { status: 'loading' }, { windowId: 5 }),
    timeout: w => w.pass(300000),
  };
  for (const [reason, leave] of Object.entries(reasons)) {
    const w = world(), kit = await ready(w);
    await leave(w);
    assert.deepEqual(kit.codes(), [reason]);
    assert.equal(w.router.active(), false);
  }
  const w = world(), choosing = await w.open();
  await w.pass(59999);
  assert.deepEqual(choosing.codes(), []);
  await w.pass(1);
  assert.deepEqual(choosing.codes(), ['timeout']);
});

test('without a certain reason the general one is given', async () => {
  const w = world(), kit = await mapping(w);
  await kit.page.drop(); // The connection broke before any notice of a navigation.
  await w.fire('updated', 1, { status: 'loading' }, { windowId: 5 });
  assert.deepEqual(kit.codes(), ['context']);
  const told = world(), other = await mapping(told);
  await other.page.say({ kind: 'end', code: 'navigated' });
  await other.page.drop();
  assert.deepEqual(other.codes(), ['navigated']);
  for (const args of [['detached', 1], ['removed', 1], ['updated', 1, { discarded: true }, {}]]) {
    const x = world(), y = await mapping(x);
    await x.fire(...args);
    assert.deepEqual(y.codes(), ['context'], args[0]);
  }
  for (const reason of ['window-switched', 'tab-switched', 'timeout', 'tab']) { // The page may not claim these.
    const x = world(), y = await mapping(x);
    await y.page.say({ kind: 'end', code: reason });
    assert.deepEqual(y.codes(), ['context']);
  }
});

test('after the page was written to, every reason stays an unknown result', async () => {
  for (const leave of [w => w.fire('activated', { tabId: 9, windowId: 5 }), w => w.fire('focus', NONE),
    w => w.fire('updated', 1, { status: 'loading' }, {}), w => w.pass(120000), (w, kit) => kit.page.say({ kind: 'hidden' }),
    (w, kit) => kit.page.say({ kind: 'end', code: 'hidden' }), (w, kit) => kit.page.say({ kind: 'end', code: 'navigated' })]) {
    for (const pending of [false, true]) {
      const w = world(), kit = await ready(w);
      await kit.panel.say({ action: 'fill', position: 1 });
      if (pending) await kit.page.say({ kind: 'pending-receipt', position: 1 });
      await leave(w, kit);
      assert.deepEqual(kit.codes(), ['unknown']);
    }
  }
});

const comeBack = async (kit, w) => {
  await w.fire('focus', 5);
  const asked = kit.page.sent.at(-1);
  assert.equal(asked.action, 'resume', JSON.stringify(kit.panel.sent));
  await kit.page.say({ kind: 'resumed', visit: asked.visit });
};

test('leaving the window while choosing or setting up pauses; the same page goes on', async () => {
  for (const start of [w => w.open(), w => mapping(w)]) for (const away of [NONE, 6, 77]) {
    const w = world(), kit = await start(w);
    await w.fire('focus', away);
    assert.deepEqual(kit.last(), { kind: 'paused' });
    assert.deepEqual(kit.page.sent.at(-1), { action: 'pause' });
    await w.fire('focus', 5);
    assert.deepEqual(kit.last(), { kind: 'paused' }, 'not before the page confirmed its targets');
    const { visit } = kit.page.sent.at(-1);
    await kit.page.say({ kind: 'resumed', visit: visit - 1 });
    assert.deepEqual(kit.last(), { kind: 'paused' }, 'an outdated confirmation counts for nothing');
    await kit.page.say({ kind: 'resumed', visit });
    assert.deepEqual(kit.last(), { kind: 'resumed' });
    assert.deepEqual(kit.codes(), []);
  }
});

test('a hidden page pauses only if its tab is still the active one', async () => {
  const w = world(), kit = await mapping(w);
  await kit.page.say({ kind: 'hidden' });
  assert.deepEqual(kit.last(), { kind: 'paused' });
  await w.fire('focus', 6);
  await kit.page.say({ kind: 'visible' });
  assert.equal(kit.page.sent.at(-1).action, 'pause', 'visible again but still another window: no return yet');
  await comeBack(kit, w);
  assert.deepEqual(kit.last(), { kind: 'resumed' });

  const unfocused = world(), other = await mapping(unfocused);
  await unfocused.fire('focus', NONE);
  await other.page.say({ kind: 'hidden' });
  await unfocused.fire('focus', 5);
  assert.equal(other.page.sent.at(-1).action, 'pause', 'focused but still hidden: no return yet');
  await other.page.say({ kind: 'visible' });
  assert.equal(other.page.sent.at(-1).action, 'resume');

  const switched = world(), third = await mapping(switched);
  switched.tabs.set(5, { id: 9, status: 'complete', url: 'https://a.invalid/p' });
  await third.page.say({ kind: 'hidden' }); // Arrives before Chrome's own tab event.
  await switched.fire('activated', { tabId: 9, windowId: 5 });
  assert.deepEqual(third.codes(), ['tab-switched']);
});

test('a page hidden after the check stops with the reason Chrome confirms, even against a start in the same moment', async () => {
  for (const [change, reason] of [[() => {}, 'window-switched'], [w => w.tabs.set(5, { id: 9 }), 'tab-switched']]) {
    const w = world(), kit = await ready(w);
    change(w);
    await kit.page.say({ kind: 'end', code: 'hidden' });
    assert.deepEqual(kit.codes(), [reason]);
    const x = world(), y = await ready(x);
    change(x);
    y.page.post({ kind: 'end', code: 'hidden' });
    y.panel.post({ action: 'fill', position: 1 });
    await settle();
    assert.equal(y.codes().length, 1);
    assert(!y.page.sent.some(m => m.action === 'fill'));
  }
});

test('anything different on return stops instead of going on', async () => {
  const changes = {
    tab: w => w.tabs.set(5, { id: 9, status: 'complete', url: 'https://a.invalid/p' }),
    url: w => w.tabs.set(5, { id: 1, status: 'complete', url: 'https://a.invalid/other' }),
    loading: w => w.tabs.set(5, { id: 1, status: 'loading', url: 'https://a.invalid/p' }),
    document: w => w.docs.set(1, 'doc-new'),
    'panel document': w => w.panels.set(1, { ...w.panels.get(1), documentId: 'panel-new' }),
    'panel record': w => w.panels.set(1, { ...w.panels.get(1), binding: {} }),
    window: w => w.panels.set(1, { ...w.panels.get(1), windowId: 6 }),
    demo: w => { w.demo = true; },
    permission: w => { w.allowed = false; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const w = world(), kit = await mapping(w);
    await w.fire('focus', NONE);
    change(w);
    await w.fire('focus', 5);
    assert.deepEqual(kit.codes(), [name === 'permission' ? 'permission' : 'context'], name);
    assert(!kit.page.sent.some(x => x.action === 'resume'), name);
  }
  const w = world(), kit = await mapping(w); // The page found another element.
  await w.fire('focus', NONE);
  await w.fire('focus', 5);
  await kit.page.say({ kind: 'end', code: 'target' });
  assert.deepEqual(kit.codes(), ['target']);
});

test('tab switch, detaching, navigation and a revoked permission stop a paused session; time keeps running', async () => {
  for (const [event, reason, ...args] of [['activated', 'tab-switched', { tabId: 9, windowId: 5 }], ['detached', 'context', 1],
    ['updated', 'navigated', 1, { url: 'https://a.invalid/x' }, {}], ['permission', 'permission']]) {
    const w = world(), kit = await mapping(w);
    await w.fire('focus', NONE);
    await w.fire(event, ...args);
    assert.deepEqual(kit.codes(), [reason]);
  }
  for (const [start, limit] of [[w => w.open(), 60000], [w => mapping(w), 300000]]) {
    const w = world(), kit = await start(w);
    await w.pass(limit - 20);
    await w.fire('focus', NONE);
    await w.pass(10);
    await comeBack(kit, w);
    assert.deepEqual(kit.codes(), []);
    await w.fire('focus', NONE);
    await w.pass(10);
    assert.deepEqual(kit.codes(), ['timeout'], 'pausing must not extend the limit');
  }
});

test('while paused nothing can be chosen, checked or run; a refused choice loses no setting and gains no time', async () => {
  const w = world(), kit = await mapping(w);
  await w.fire('focus', NONE);
  await w.pass(299000);
  await kit.panel.say(second);
  assert.deepEqual(kit.last(), { kind: 'pick-cancelled' });
  assert(!kit.page.sent.some(x => x.action === 'select'));
  await w.pass(1000);
  assert.deepEqual(kit.codes(), ['timeout']);
  for (const command of [{ action: 'preflight', rows: [[[1, 'x']]] }, { action: 'workflow', steps: [{ kind: 'click', target: '1' }], rows: [[]] },
    { action: 'fill', position: 1 }]) for (const returning of [false, true]) {
    const x = world(), y = await mapping(x);
    await x.fire('focus', NONE);
    if (returning) await x.fire('focus', 5); // Back, but not confirmed by the page yet.
    await y.panel.say(command);
    assert.equal(y.codes().length, 1);
    assert(!y.page.sent.some(m => ['preflight', 'workflow', 'fill'].includes(m.action)));
  }
});

test('from the check onwards, and while the tab is being checked, leaving stops as before', async () => {
  const first = world();
  first.gate = new Promise(() => {});
  await assert.rejects(first.open()); // Never bound.
  await first.fire('focus', NONE);
  assert.equal(first.router.active(), false);
  for (const stage of ['checking', 'preflight', 'ready']) {
    const w = world(), kit = stage === 'ready' ? await ready(w) : await mapping(w);
    if (stage === 'checking') { w.gate = new Promise(() => {}); await kit.panel.say(second); }
    if (stage === 'preflight') await kit.panel.say({ action: 'preflight', rows: [[[1, 'x']]] });
    await w.fire('focus', 6);
    assert.deepEqual(kit.codes(), ['window-switched'], stage);
    assert.equal(w.router.active(), false);
  }
});

test('two windows: only the one in front goes on, and a paused one still keeps the demo out', async () => {
  const w = world(), one = await mapping(w, 1);
  await w.fire('focus', 6);
  const two = await w.open(2);
  assert.equal(one.last().kind, 'paused');
  await two.page.say(mapped());
  assert.deepEqual(two.last(), mapped());
  assert.equal(one.last().kind, 'paused', 'a choice in the other window must not reach this one');
  assert.equal(one.page.sent.at(-1).action, 'pause');
  await comeBack(one, w);
  assert.equal(one.last().kind, 'resumed');
  assert.equal(two.last().kind, 'paused');
  assert.equal(two.page.sent.at(-1).action, 'pause');
  await w.fire('focus', NONE);
  assert.equal(w.router.active(), true); // worker.js refuses every demo connection while this is true.
});

test('leaving again before the page confirmed needs a new confirmation', async () => {
  const w = world(), kit = await mapping(w);
  await w.fire('focus', NONE);
  await w.fire('focus', 5);
  const first = kit.page.sent.at(-1);
  await w.fire('focus', NONE);
  await kit.page.say({ kind: 'resumed', visit: first.visit });
  assert.deepEqual(kit.last(), { kind: 'paused' });
  assert.equal(kit.page.sent.at(-1).action, 'pause', 'the page is paused again as well');
  await comeBack(kit, w);
  assert.deepEqual(kit.last(), { kind: 'resumed' });
});

test('the panel\'s regular question extends no limit and says nothing while the window is in front', async () => {
  for (const [start, limit] of [[w => w.open(), 60000], [w => mapping(w), 300000], [w => ready(w), 300000]]) {
    const w = world(), kit = await start(w), sent = [kit.panel.sent.length, kit.page.sent.length];
    for (let passed = 20000; passed < limit; passed += 20000) { await w.pass(20000); await kit.panel.say({ action: 'look' }); }
    assert.deepEqual([kit.panel.sent.length, kit.page.sent.length], sent);
    await w.pass(20000);
    assert.deepEqual(kit.codes(), ['timeout'], 'the limit must not be extended');
  }
  const w = world(), kit = await mapping(w);
  await w.fire('focus', NONE);
  await kit.panel.say({ action: 'look' });
  assert.deepEqual(kit.last(), { kind: 'paused' }, 'a pause Chrome reported ends only with its own return');
});

test('another application in front pauses even though Chrome reports no focus change, and coming back goes on', async () => {
  for (const ask of [kit => kit.panel.say({ action: 'look' }), kit => kit.page.say({ kind: 'look' })]) for (const start of [w => w.open(), w => mapping(w)]) {
    const w = world(), kit = await start(w);
    w.front = 5;
    await ask(kit); // The focus only moved between the page and the panel.
    assert.notEqual(kit.last().kind, 'paused');
    w.front = null;
    await ask(kit);
    await ask(kit);
    assert.equal(kit.panel.sent.filter(x => x.kind === 'paused').length, 1);
    assert.equal(kit.page.sent.at(-1).action, 'pause');
    w.front = 5;
    await ask(kit);
    assert.deepEqual(kit.last(), { kind: 'paused' }, 'not before the page confirmed its targets');
    await kit.page.say({ kind: 'resumed', visit: kit.page.sent.at(-1).visit });
    assert.deepEqual(kit.last(), { kind: 'resumed' });
  }
  const hidden = world(), kit = await mapping(hidden); // Every reason must be over.
  hidden.front = null;
  await kit.panel.say({ action: 'look' });
  await kit.page.say({ kind: 'hidden' });
  hidden.front = 5;
  await kit.panel.say({ action: 'look' });
  assert.equal(kit.page.sent.at(-1).action, 'pause');
  await kit.page.say({ kind: 'visible' });
  assert.equal(kit.page.sent.at(-1).action, 'resume');
});

test('an outdated answer about the window never pauses, and nothing is asked from the check onwards', async () => {
  const w = world(), kit = await mapping(w);
  w.front = null;
  kit.panel.post({ action: 'look' });
  w.front = 5;
  kit.panel.post({ action: 'look' });
  await settle();
  assert.notEqual(kit.last().kind, 'paused');
  const checked = world(), other = await ready(checked), sent = other.panel.sent.length;
  checked.front = null;
  await other.panel.say({ action: 'look' });
  await other.page.say({ kind: 'look' });
  assert.equal(other.panel.sent.length, sent);
});
