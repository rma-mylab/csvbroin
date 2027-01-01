// The real worker-side router over stubbed Chrome APIs with events and a clock that the
// test controls: one row step by step, pages that move on in between, why a row or a
// session stops, what does not stop it, and what a cancel undoes.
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
const worker = await readFile(join(extension, 'worker.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(done => setImmediate(done)); };

function world(useWorker = false) {
  const event = () => { const list = []; return { list, addListener: fn => list.push(fn) }; };
  const events = { updated: event(), detached: event(), removed: event(), permission: event() };
  // What Chrome reports, by tab. Each session belongs to one tab. Asking for the active
  // tab or the focused window is not possible here: nothing may depend on either.
  const tabs = new Map([1, 2].map(id => [id, { id, status: 'complete', url: 'https://a.invalid/p', active: true }]));
  const docs = new Map([[1, 'doc-1'], [2, 'doc-2']]);
  const panels = new Map([[1, { windowId: 5, documentId: 'panel-1', tabId: 1 }], [2, { windowId: 6, documentId: 'panel-2', tabId: 2 }]]);
  const timers = new Map(), pages = new Map();
  const beats = new Map();
  const w = { tabs, docs, panels, pages, beats, opened: [], everyPage: [], awake: 0, asked: [], contexts: [], shown: [], scripts: 0, injected: [], linked: [], monitors: [], autoMonitor: true, allowed: true, now: 0, gate: null };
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
    structuredClone, Error, Array, Object, Number, Set, Map, URL, Promise, Date: { now: () => w.now },
    setTimeout: (fn, ms) => { timers.set(++serial, { fn, at: w.now + ms }); return serial; },
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, ms) => { beats.set(++serial, { fn, ms }); return serial; }, clearInterval: id => beats.delete(id),
    chrome: {
      runtime: { id: 'ext', getURL: path => 'chrome-extension://ext/' + path,
        connect: ({ name }) => {
          const monitor = port(name);
          w.monitors.push(monitor);
          if (w.autoMonitor) queueMicrotask(() => monitor.post('ready'));
          return monitor;
        },
        // What the tabs of the extension's own pages show; Chrome does not tell their address otherwise.
        getContexts: async query => { w.contexts.push(query); return w.shown.filter(x => query.tabIds.includes(x.tabId) && query.documentUrls.includes(x.documentUrl)); },
        getPlatformInfo: async () => { w.awake++; } },
      tabs: { get: async id => { w.asked.push(id); return { ...tabs.get(id) }; }, onUpdated: events.updated,
        update: async (id, { url }) => { w.opened.push([id, url]); },
        onDetached: events.detached, onRemoved: events.removed,
        connect: (id, options) => { w.linked.push([id, options.documentId]); const page = port('combo-web-top'); pages.set(id, page); w.everyPage.push(page); return page; } },
      scripting: { executeScript: async ({ target: { tabId, frameIds }, files, func, args = [] }) => {
        w.scripts++;
        let result;
        if (frameIds) {
          w.beforeProbe?.(tabId);
          const location = new URL(tabs.get(tabId).url);
          const probe = vm.runInNewContext('(' + func + ')', { location });
          result = probe(...args);
        }
        if (files) w.injected.push(...files);
        return [{ frameId: 0, documentId: docs.get(tabId), ...(files ? {} : { result }) }];
      } },
      permissions: { contains: async () => w.allowed, onRemoved: events.permission },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const panelScope = { isScopedUrl: () => true, verify: async sender => { await w.gate; return panels.get(sender.tab1); } };
  let router;
  if (useWorker) {
    // Exercise the packaged entry with the same controlled panel identities as the router tests.
    sandbox.chrome.runtime.onConnect = { addListener: fn => { w.accept = fn; } };
    sandbox.importScripts = (...names) => assert.deepEqual(names, ['combo-panel-scope.js', 'combo-web-router.js']);
    sandbox.createComboPanelScope = () => ({ ...panelScope, install() {} });
    vm.runInContext(worker, sandbox);
    router = vm.runInContext('webRouter', sandbox);
    w.rejectLegacy = () => {
      const foreign = port('combo-web-panel', { id: 'other', url: 'chrome-extension://ext/panel-tab.html' });
      w.accept(foreign);
      assert.deepEqual([foreign.closed, foreign.handlers.length], [true, 0]);
      for (const name of ['panel', 'demo:old', 'run-panel', 'batch-panel', 'run-demo:old', 'unknown']) {
        const legacy = port(name, { id: 'ext', url: 'chrome-extension://ext/panel.html' });
        w.accept(legacy);
        assert.deepEqual([legacy.closed, legacy.handlers.length, legacy.sent], [true, 0, []], name);
      }
    };
  } else router = vm.runInContext('createComboWebRouter', sandbox)({ panelScope });
  Object.assign(w, {
    router,
    fire: async (name, ...args) => { for (const fn of events[name].list) fn(...args); await settle(); },
    pass: async ms => {
      w.now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= w.now && timers.delete(id)) timer.fn();
      await settle();
    },
    // Tab 1 shows another document: the connection to the former one breaks.
    move: async (url, status = 'complete') => {
      const tab = tabs.get(1), page = pages.get(1);
      docs.set(1, 'doc-' + ++serial);
      Object.assign(tab, { url, status });
      if (!page.left) { page.left = true; await page.drop(); }
      await w.fire('updated', 1, { status });
    },
    connect(tab = 1) {
      const panel = port('combo-web-panel', { id: 'ext', url: 'chrome-extension://ext/panel-tab.html', tab1: tab });
      if (useWorker) w.accept(panel);
      else assert.equal(router.connect(panel), true);
      const { post } = panel;
      panel.post = m => post(['bind', 'restore'].includes(m.action) ? { workerPort: 'combo-web-worker:' + crypto.randomUUID(), ...m } : m);
      const page = () => pages.get(tab);
      return { panel, page, answer: message => page().say({ id: page().sent.findLast(x => x.id)?.id, ...message }),
        told: kind => panel.sent.filter(x => x.kind === kind), last: () => panel.sent.at(-1), codes: () => panel.sent.filter(x => x.kind === 'end').map(x => x.code) };
    },
    async open(tab = 1, role = 'click', target = '1') {
      const { panel, ...kit } = w.connect(tab);
      await panel.say({ action: 'bind', target, role, mark: 1, numbers: [[1, 1]] });
      assert.equal(panel.sent[0]?.kind, 'bound', JSON.stringify(panel.sent));
      return { panel, ...kit };
    },
  });
  return w;
}
// What the page finds on an element, and what it answers: always with the command's number.
const clue = (id, role = 'click') => ({ role, type: role === 'input' ? 'text' : 'BUTTON:submit', id, name: '', label: role === 'click' ? 77 : 0 });
const chosen = (id, role = 'click') => ({ kind: 'mapped', field: role === 'input' ? 'text' : role, shape: role === 'input' ? 'input' : 'button', clue: clue(id, role) });
const keep = { inputs: [], actions: ['1'] };
const second = { action: 'select', target: '2', role: 'click', repick: false, keep, mark: 2 };
async function mapping(w, tab) {
  const kit = await w.open(tab);
  await kit.answer(chosen('a'));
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
  const { w, panel, codes, last, answer, ...kit } = await cancelWhileChecking(), page = kit.page();
  assert.deepEqual(codes(), [], 'the whole session was stopped: ' + JSON.stringify(panel.sent));
  assert.deepEqual(last(), { kind: 'pick-cancelled' });
  assert.equal(page.sent.filter(x => x.action === 'select').length, 1, 'a cancelled selection must never start later');
  await panel.say(second); // And the next one works.
  assert.equal(page.sent.at(-1).action, 'select');
  await answer(chosen('b'));
  assert.deepEqual(last(), { kind: 'mapped', target: '2', field: 'click', shape: 'button', clue: clue('b') });
  assert(w.router.active());
});

test('a cancel that crosses a finished selection undoes that selection', async () => {
  const w = world(), kit = await mapping(w), again = { ...second, target: '1', repick: true, mark: 1 };
  for (const [command, former] of [[second, ['a']], [again, ['a']]]) {
    await kit.panel.say(command);
    await kit.answer(chosen('b'));
    await kit.panel.say({ action: 'cancel-pick' }); // Sent before the panel saw "mapped".
    assert.deepEqual(kit.last(), { kind: 'pick-cancelled' });
    assert.deepEqual(kit.page().sent.findLast(x => x.action === 'targets').targets.map(x => x.id), former);
  }
  assert.deepEqual(kit.codes(), []);
});

test('whatever the page sent before it heard of the cancel stays void, and each cancel is answered once', async () => {
  for (const crossing of [chosen('b'), { kind: 'rejected' }, { kind: 'pick-cancelled' }]) {
    const w = world(), kit = await mapping(w);
    await kit.panel.say(second);
    const { id } = kit.page().sent.at(-1), before = kit.panel.sent.length;
    await kit.panel.say({ action: 'cancel-pick' });
    await kit.page().say({ ...crossing, id });
    assert.deepEqual(kit.panel.sent.slice(before), [{ kind: 'pick-cancelled' }], 'passed on after the cancel: ' + crossing.kind);
  }
  // The other way round: the page's own end reached the router first. The panel has its answer already.
  for (const ended of [{ kind: 'rejected' }, { kind: 'pick-cancelled' }]) {
    const w = world(), kit = await mapping(w);
    await kit.panel.say(second);
    await kit.answer(ended);
    const before = kit.panel.sent.length;
    await kit.panel.say({ action: 'cancel-pick' });
    assert.equal(kit.panel.sent.length, before);
    await kit.panel.say(second);
    assert.equal(kit.page().sent.at(-1).action, 'select');
  }
});

// Input, click, input: the click moves to the page with the last field.
const plan = { action: 'workflow', steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'click', target: '2' }, { kind: 'input', target: 3, column: 3 }],
  rows: [[[1, 'x'], [3, 'z']], [[1, 'y'], [3, 'w']]] };
async function ready(w, command = plan, tab = 1, last = chosen('last', 'input')) {
  const kit = await w.open(tab, 'input', 1);
  await kit.answer(chosen('first', 'input'));
  await kit.panel.say({ ...second, keep: { inputs: [1], actions: [] } });
  await kit.answer(chosen('go'));
  await kit.panel.say({ action: 'select', target: 3, role: 'input', repick: false, keep: { inputs: [1], actions: ['2'] }, mark: 3 });
  await kit.answer(last);
  await kit.panel.say(command);
  await kit.answer({ kind: 'checked', later: [3] });
  assert.equal(kit.last().kind, 'checked', JSON.stringify(kit.last()));
  return kit;
}
// The page does what it is asked, up to the command for which stop(message) is true.
async function go(kit, stop = () => false) {
  for (let i = 0; i < 40; i++) {
    const asked = kit.page().sent.at(-1);
    if (!['ready', 'act', 'watch', 'home', 'pace'].includes(asked?.action) || stop(asked)) return asked;
    await kit.answer(asked.action === 'home' ? { kind: 'ready', at: 'first' } : asked.action === 'act' ? { kind: 'done', reshaped: 0 } :
      asked.action === 'pace' ? { kind: 'paced' } : { kind: 'ready' });
    if (kit.page().sent.at(-1) === asked) return asked;
  }
}
const start = { action: 'fill', position: 1 };
const acts = w => w.everyPage.flatMap(page => page.sent).filter(x => x.action === 'act').map(x => x.target.id + (x.value === undefined ? '' : '=' + x.value));
const at = (id, action = 'act') => asked => asked.target?.id === id && asked.action === action;

test('packaged worker rejects legacy ports before and during a Web row without interrupting it', async () => {
  const w = world(true);
  w.rejectLegacy();
  assert.equal(w.router.active(), false);
  const kit = await ready(w);
  w.rejectLegacy();
  await kit.panel.say(start);
  w.rejectLegacy();
  await go(kit);
  assert.deepEqual(acts(w), ['first=x', 'go', 'last=z']);
  assert.equal(kit.last().kind, 'filled');
  await kit.panel.drop();
  w.rejectLegacy();
  assert.equal(w.router.active(), false);
});

test('one row goes step by step: wait, then do, each command once and in order', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit);
  assert.deepEqual(kit.last(), { kind: 'filled', position: 1, changed: 0 });
  assert.deepEqual(kit.page().sent.filter(x => x.action === 'ready' || x.action === 'act').map(x => x.action + ':' + x.target.id),
    ['ready:first', 'act:first', 'ready:go', 'act:go', 'ready:last', 'act:last']);
  await kit.panel.say({ action: 'fill', position: 2 });
  await go(kit);
  assert.deepEqual(acts(w), ['first=x', 'go', 'last=z', 'first=y', 'go', 'last=w']);
});

test('halt crossing row completion acknowledges the stop without losing the row result', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit);
  assert.deepEqual(kit.last(), { kind: 'filled', position: 1, changed: 0 });
  await kit.panel.say({ action: 'halt' });
  assert.deepEqual(kit.last(), { kind: 'reset' });
  assert.equal(kit.page().sent.at(-1).action, 'reset');
  assert.deepEqual(acts(w), ['first=x', 'go', 'last=z']);
});

test('an acknowledged click is never sent again when navigation interrupts the final reply', async () => {
  for (const hops of [['/next'], ['/hop', '/hop', '/next']]) {
    const w = world(), kit = await ready(w);
    await kit.panel.say(start);
    await go(kit, at('go'));
    await kit.answer({ kind: 'clicked' });
    for (const path of hops) await w.move('https://a.invalid' + path); // Redirects: each is another document.
    await w.pass(400);
    assert.equal(kit.page().sent[0].action, 'begin');
    assert.equal(kit.page().sent[0].marks, false, 'no mark may be drawn in the middle of a row');
    assert.deepEqual(kit.page().sent[0].targets.map(x => x.id), ['first', 'go', 'last']);
    await go(kit);
    assert.deepEqual(kit.last(), { kind: 'filled', position: 1, changed: 0 });
    assert.deepEqual(acts(w), ['first=x', 'go', 'last=z']);
  }
});

test('navigation before click acknowledgement leaves the row for review, also after a paced click', async () => {
  for (const [onward, speed] of [[false, undefined], [true, undefined], [false, 'normal'], [true, 'slow']]) {
    const w = world(), kit = await ready(w);
    await kit.panel.say({ ...start, ...(onward ? { onward } : {}), ...(speed ? { speed } : {}) });
    const click = await go(kit, at('go'));
    assert.equal(click.paced, speed ? true : undefined);
    await w.move('https://a.invalid/reloaded');
    assert.deepEqual(kit.last(), { kind: onward ? 'review' : 'stopped', code: 'unknown', position: 1, step: 2, done: 1, touched: true, unsure: true });
    assert.deepEqual(acts(w), ['first=x', 'go']);
    assert.equal(kit.told('filled').length, 0);
    if (!onward) continue;
    // As the user chose: the next row comes, and the one in doubt is not sent again.
    await kit.panel.say({ action: 'fill', position: 2 });
    await go(kit);
    assert.deepEqual(acts(w), ['first=x', 'go', 'first=y', 'go', 'last=w']);
    assert.equal(kit.last().kind, 'filled');
  }
});

test('only the current act can commit a click, and cancellation revokes a queued request', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  const { id } = await go(kit, at('go'));
  await kit.page().say({ id: id - 1, kind: 'commit-request' });
  assert.equal(kit.page().sent.at(-1).action, 'act');
  await kit.page().say({ id, kind: 'commit-request' });
  assert.deepEqual(kit.page().sent.at(-1), { action: 'commit', id });
  await kit.panel.say({ action: 'halt' });
  await kit.page().say({ id, kind: 'commit-request' });
  assert.deepEqual(kit.page().sent.filter(x => x.action === 'commit'), [{ action: 'commit', id }]);
  assert.equal(kit.last().code, 'cancel');
});

test('the first row cannot start after the checked document or URL has changed', async () => {
  for (const move of ['reload', 'same document', 'while first target is waiting']) {
    const w = world(), kit = await ready(w);
    if (move === 'reload') await w.move('https://a.invalid/p');
    if (move === 'same document') w.tabs.get(1).url += '#different';
    await kit.panel.say(start);
    if (move === 'while first target is waiting') {
      await w.move('https://a.invalid/other');
      await w.pass(400);
    }
    assert.deepEqual(kit.last(), { kind: 'stopped', code: 'page-changed', position: 1, step: 1, done: 0, touched: false, unsure: false }, move);
    assert.deepEqual(acts(w), []);
  }
});

test('a same-document URL change after starting stops the first operation', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  assert.equal(kit.page().sent.at(-1).action, 'ready');
  assert.deepEqual(acts(w), []);
  const url = w.tabs.get(1).url + '#different';
  w.tabs.get(1).url = url;
  await w.fire('updated', 1, { url });
  await kit.answer({ kind: 'ready' });
  assert.deepEqual(acts(w), []);
  assert.deepEqual(kit.last(), { kind: 'stopped', code: 'page-changed', position: 1, step: 1, done: 0, touched: false, unsure: false });
  assert.equal(w.everyPage.length, 1);
});

test('the lists are compared with the check once, before the first step that operates the page', async () => {
  const list = { role: 'input', type: 'select', id: 'list', name: '', label: 0 };
  const listed = async () => {
    const w = world(), kit = await w.open(1, 'input', 1);
    await kit.answer(chosen('first', 'input'));
    await kit.panel.say({ action: 'select', target: 3, role: 'input', repick: false, keep: { inputs: [1], actions: [] }, mark: 2 });
    await kit.answer({ kind: 'mapped', field: 'select', shape: 'input', clue: list });
    await kit.panel.say({ action: 'workflow', steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'input', target: 3, column: 3 }], rows: [[[1, 'x'], [3, 'A']], [[1, 'y'], [3, '']]] });
    await kit.answer({ kind: 'checked', choices: [{ step: 2, choices: [[1, 501], [2, 502]] }] });
    assert.equal(kit.last().kind, 'checked', JSON.stringify(kit.last()));
    return { w, kit };
  };
  const { w, kit } = await listed();
  await kit.panel.say(start);
  const asked = await go(kit, x => x.action === 'choices');
  assert.deepEqual([asked.action, asked.fields.map(x => [x.step, x.target.id, x.value])], ['choices', [[2, 'list', 'A']]]);
  assert.deepEqual(acts(w), [], 'nothing was done before it');
  await kit.answer({ kind: 'choices', choices: [[2, 501]] });
  await go(kit);
  assert.deepEqual([kit.last().kind, acts(w)], ['filled', ['first=x', 'list=A']]);
  await kit.panel.say({ action: 'fill', position: 2 });
  await go(kit);
  assert.deepEqual([kit.last().kind, acts(w).length], ['filled', 4]);
  assert.equal(kit.page().sent.filter(x => x.action === 'choices').length, 1);
  // Another choice stops the row; one that has not come yet does not; a cell left alone is not looked at.
  for (const [now, command, end, count] of [[[[2, 999]], start, 'stopped', 0], [[], start, 'filled', 2], [null, { action: 'fill', position: 2, keepBlank: true }, 'filled', 1]]) {
    const { w, kit } = await listed();
    await kit.panel.say(command);
    const asked = await go(kit, x => x.action === 'choices');
    assert.equal(asked.action === 'choices', now !== null);
    if (now) { await kit.answer({ kind: 'choices', choices: now }); await go(kit); }
    assert.deepEqual([kit.last().kind, acts(w).length], [end, count]);
    if (end === 'stopped') assert.deepEqual([kit.last().code, kit.last().touched], ['choice-changed', false]);
  }
});

test('a page that moves on while a step is still waiting is asked again in the next one', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('last', 'ready')); // The click was answered first; the page moves later.
  await w.move('https://a.invalid/next');
  await w.pass(400);
  assert.equal(kit.page().sent.at(-1).action, 'ready');
  // And once more between "ready" and the command: nothing is sent to the page that is leaving.
  w.tabs.get(1).status = 'loading';
  await kit.answer({ kind: 'ready' });
  assert.deepEqual(acts(w), ['first=x', 'go']);
  await w.move('https://a.invalid/last');
  await w.pass(400);
  await go(kit);
  assert.equal(kit.last().kind, 'filled', JSON.stringify(kit.panel.sent.slice(-4)));
  assert.deepEqual(acts(w), ['first=x', 'go', 'last=z']);
});

test('a page that moves on while it is being typed into and does not keep the value ends the row; nothing is typed again', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('first'));
  await w.move('https://a.invalid/next');
  await w.pass(1000);
  await kit.answer({ kind: 'stuck', why: 'reload' });
  assert.deepEqual(kit.told('stopped'), [{ kind: 'stopped', code: 'reload', position: 1, step: 1, done: 0, touched: true, unsure: true }]);
  assert.deepEqual(acts(w), ['first=x']);
  assert.deepEqual(kit.codes(), [], 'the settings stay');
  assert.deepEqual(kit.page().sent[0].targets.map(x => x.id), ['first', 'go', 'last']);
});

test('only the page\'s own word that nothing was done allows a command to be sent again', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('go'));
  await kit.answer({ kind: 'notyet' });
  assert.equal(kit.page().sent.at(-1).action, 'ready');
  await go(kit);
  assert.equal(kit.last().kind, 'filled');
  assert.deepEqual(acts(w), ['first=x', 'go', 'go', 'last=z']);
});

test('another site gets nothing: the row stops, the targets stay, and they work again on the first site', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('go'));
  await kit.answer({ kind: 'clicked' });
  const pages = w.everyPage.length;
  await w.move('https://b.invalid/login');
  await w.pass(1000);
  assert.deepEqual(kit.told('stopped'), [{ kind: 'stopped', code: 'elsewhere', position: 1, step: 3, done: 2, touched: true, unsure: false }]);
  assert.deepEqual(kit.last(), { kind: 'place', at: 'elsewhere' });
  assert.equal(w.everyPage.length, pages, 'no script and no connection in another site');
  assert.deepEqual(acts(w), ['first=x', 'go']);
  await kit.panel.say(second.keep && { ...second, target: '4', mark: 4, keep: { inputs: [1, 3], actions: ['2'] } });
  assert.deepEqual(kit.last(), { kind: 'pick-cancelled', why: 'elsewhere' });
  await kit.panel.say(plan);
  assert.deepEqual(kit.last(), { kind: 'refused', code: 'elsewhere' });
  await w.move('https://a.invalid/p');
  await w.pass(400);
  assert.equal(w.everyPage.length, pages + 1);
  await kit.panel.say(plan);
  await kit.answer({ kind: 'checked' });
  assert.equal(kit.last().kind, 'checked');
  // A page of the browser itself is another place too, and reveals no address.
  await kit.panel.say({ action: 'reset' });
  await w.move(undefined);
  await w.pass(400);
  assert.deepEqual(kit.last(), { kind: 'place', at: 'elsewhere' });
  assert.deepEqual(kit.codes(), []);
});

test('the worker waits for the matching panel to acknowledge its port before attaching', async () => {
  const w = world(), kit = w.connect();
  w.autoMonitor = false;
  const workerPort = 'combo-web-worker:' + crypto.randomUUID();
  await kit.panel.say({ action: 'bind', target: '1', role: 'click', mark: 1, numbers: [[1, 1]], workerPort });
  const [monitor] = w.monitors;
  assert.equal(monitor.name, workerPort);
  assert.deepEqual([kit.panel.sent, w.scripts, w.linked], [[], 0, []]);
  await monitor.say('unrelated');
  assert.deepEqual(kit.panel.sent, []);
  await monitor.say('ready');
  assert.equal(kit.last().kind, 'bound');
  await w.fire('permission');
  assert.deepEqual(kit.codes(), ['permission']);
  assert.equal(monitor.closed, false, 'the end tells the panel to close its ports');
  await kit.panel.drop();
  assert.equal(monitor.closed, true);
});

test('a site change between checking the tab and probing its document prevents injection', async () => {
  const w = world(), kit = w.connect();
  w.beforeProbe = tab => {
    w.tabs.get(tab).url = 'https://b.invalid/p';
    w.docs.set(tab, 'doc-away');
  };
  await kit.panel.say({ action: 'bind', target: '1', role: 'click', mark: 1, numbers: [[1, 1]] });
  assert.equal(w.tabs.get(1).url, 'https://b.invalid/p');
  assert.deepEqual(w.injected, []);
  assert.equal(w.scripts, 1, 'only the origin probe runs');
  assert.deepEqual(w.linked, []);
  assert.deepEqual(kit.panel.sent, [{ kind: 'end', code: 'connection' }]);
});

test('a page that does not finish loading stops the row after a minute', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('go'));
  await kit.answer({ kind: 'clicked' });
  await w.move('https://a.invalid/slow', 'loading');
  for (let i = 0; i < 290; i++) await w.pass(200);
  assert.deepEqual(kit.told('stopped'), []);
  assert.deepEqual(kit.last(), { kind: 'progress', step: 3, waiting: 'load' });
  for (let i = 0; i < 20; i++) await w.pass(200);
  assert.equal(kit.told('stopped')[0].code, 'loading');
  // It is found when it has loaded after all.
  w.tabs.get(1).status = 'complete';
  await w.fire('updated', 1, { status: 'complete' });
  await w.pass(400);
  assert.equal(kit.page().sent[0].action, 'begin');
  assert.deepEqual(kit.codes(), []);
});

test('a target is checked and operated by its own mark, whatever number is written beside it (#94)', async () => {
  const w = world(), kit = await mapping(w);
  await kit.panel.say(second);
  await kit.answer(chosen('b'));
  const swapped = [[1, 2], [2, 1]]; // The second step was moved up: the marks stay, the numbers change.
  await kit.panel.say({ action: 'numbers', numbers: swapped });
  await w.move('https://a.invalid/other');
  await w.pass(400);
  assert.deepEqual([kit.page().sent[0].numbers, kit.page().sent[0].targets.map(x => [x.mark, x.id])], [swapped, [[1, 'a'], [2, 'b']]]);
  await kit.panel.say({ action: 'workflow', steps: [{ kind: 'click', target: '2' }, { kind: 'click', target: '1' }], rows: [[]] });
  await w.pass(100);
  assert.deepEqual(kit.page().sent.findLast(x => x.action === 'check').steps.map(x => x.target.id), ['b', 'a']);
  await kit.answer({ kind: 'checked' });
  await kit.panel.say({ action: 'fill', position: 1 });
  await w.pass(100);
  assert.equal(kit.page().sent.findLast(x => x.action === 'ready').target.id, 'b');
});

test('while setting up, a page of the same site keeps every target; an open selection ends', async () => {
  const w = world(), kit = await mapping(w);
  await w.move('https://a.invalid/other');
  await w.pass(400);
  assert.deepEqual(kit.page().sent[0], { action: 'begin', hints:true, marks: true, numbers: [[1, 1]], targets: [{ ...clue('a'), mark: 1 }] });
  await kit.page().say({ kind: 'present', missing: [1, 7, 'x'] });
  assert.deepEqual(kit.last(), { kind: 'place', at: 'page', missing: [1] });
  await kit.panel.say(second);
  await w.move('https://a.invalid/p');
  assert.deepEqual(kit.last(), { kind: 'pick-cancelled', why: 'moved' });
  await w.pass(400);
  await kit.panel.say(second);
  await kit.answer(chosen('b'));
  assert.equal(kit.last().kind, 'mapped');
  assert.deepEqual(kit.codes(), []);
});

test('a change of the address inside the page touches nothing', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('go', 'ready'));
  w.tabs.get(1).url = 'https://a.invalid/p#step2';
  await w.fire('updated', 1, { url: 'https://a.invalid/p#step2' });
  await go(kit);
  assert.equal(kit.last().kind, 'filled');
  assert.equal(w.everyPage.length, 1);
});

test('a stop between steps, while waiting or in a step says how far the row came, at once', async () => {
  for (const [place, expected] of [[at('first', 'ready'), { step: 1, done: 0, touched: false, unsure: false }], [at('go', 'ready'), { step: 2, done: 1, touched: true, unsure: false }],
    [at('go'), { step: 2, done: 1, touched: true, unsure: true }]]) {
    const w = world(), kit = await ready(w);
    await kit.panel.say(start);
    const asked = await go(kit, place);
    await kit.panel.say({ action: 'halt' });
    assert.deepEqual(kit.last(), { kind: 'stopped', code: 'cancel', position: 1, ...expected });
    assert.deepEqual(kit.page().sent.at(-1), { action: 'reset' });
    const before = acts(w).length, told = kit.panel.sent.length;
    await kit.page().say({ kind: 'done', id: asked.id });
    await kit.page().say({ kind: 'ready', id: asked.id });
    await w.pass(1000);
    assert.equal(acts(w).length, before);
    assert.equal(kit.panel.sent.length, told, 'late answers change nothing');
    await kit.panel.say(plan); // The settings can be used at once.
    assert.equal(kit.page().sent.at(-1).action, 'check');
  }
  // Also while the next page loads, and a stop that comes after the end is no error.
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('go'));
  await kit.answer({ kind: 'clicked' });
  await w.move('https://a.invalid/next', 'loading');
  await kit.panel.say({ action: 'halt' });
  assert.equal(kit.last().code, 'cancel');
  await w.move('https://a.invalid/next');
  await w.pass(400);
  assert.deepEqual(acts(w), ['first=x', 'go']);
  await kit.panel.say({ action: 'halt' });
  assert.deepEqual(kit.codes(), []);
});

test('what the page says about a step that cannot be done is passed on as a fixed word', async () => {
  for (const [found, code] of [[{ kind: 'stuck', why: 'many' }, 'many'], [{ kind: 'stuck', why: 'changed' }, 'changed'], [{ kind: 'stuck', why: 'shifted' }, 'shifted'], [{ kind: 'stuck', why: 'page words' }, 'blocked'], [{ kind: 'failed' }, 'blocked']]) {
    const w = world(), kit = await ready(w);
    await kit.panel.say(start);
    const asked = await go(kit, at('go', 'ready'));
    assert.equal(asked.limit, 10000);
    await kit.answer({ kind: 'waiting', why: 'missing' });
    assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'missing' });
    await kit.answer(found);
    assert.deepEqual(kit.last(), { kind: 'stopped', code, position: 1, step: 2, done: 1, touched: true, unsure: false });
  }
  for (const kind of ['reverted', 'failed']) {
    const w = world(), kit = await ready(w);
    await kit.panel.say(start);
    await go(kit, at('first'));
    await kit.answer({ kind });
    assert.equal(kit.last().code, kind === 'failed' ? 'unknown' : 'reverted');
  }
});

// ---- One element in several click steps (#92) ----
test('steps that click one element are each sent once and in order; one without an answer ends the row', async () => {
  for (const lost of [false, true]) {
    const w = world(), kit = await w.open(1, 'click', '1');
    await kit.answer(chosen('add'));
    await kit.panel.say(second);
    await kit.answer(chosen('add'));
    assert.equal(kit.page().sent.findLast(x => x.action === 'select').alone, undefined);
    await kit.panel.say({ action: 'select', target: '3', role: 'click', repick: false, keep: { inputs: [], actions: ['1', '2'] }, mark: 3, alone: true });
    assert.equal(kit.page().sent.at(-1).alone, true, 'the way back is told apart for the page');
    await kit.answer({ kind: 'rejected' });
    await kit.panel.say({ action: 'select', target: '3', role: 'click', repick: false, keep: { inputs: [], actions: ['1', '2'] }, mark: 3, back: 2 });
    assert.equal(kit.page().sent.at(-1).back, 2, 'and so is its number, while a step is chosen');
    await kit.answer({ kind: 'rejected', why: 'words' });
    assert.deepEqual(kit.last(), { kind: 'rejected', target: '3', why: 'words' }, 'the panel tells why');
    await kit.panel.say({ action: 'workflow', steps: [{ kind: 'click', target: '1' }, { kind: 'click', target: '2' }], rows: [[]] });
    await kit.answer({ kind: 'checked' });
    await kit.panel.say(start);
    const sent = () => w.everyPage.flatMap(page => page.sent).filter(x => x.action === 'act').map(x => x.target.mark);
    if (lost) {
      await go(kit, asked => asked.action === 'act' && asked.target.mark === 2);
      await w.move('https://a.invalid/next');
      await w.pass(400);
      assert.deepEqual(kit.last(), { kind: 'stopped', code: 'unknown', position: 1, step: 2, done: 1, touched: true, unsure: true });
    } else {
      await go(kit);
      assert.deepEqual(kit.last(), { kind: 'filled', position: 1, changed: 0 });
    }
    assert.deepEqual(sent(), [1, 2]);
  }
});

// ---- Between two rows (#51 B-2a) ----
// Three steps and a fourth target, which leads back to the first page.
async function withReturn(w, command = plan, last) {
  const kit = await ready(w,plan,1,last);
  await kit.panel.say({ action: 'reset' });
  await kit.panel.say({ action: 'select', target: '4', role: 'click', repick: false, keep: { inputs: [1, 3], actions: ['2'] }, mark: 4 });
  await kit.answer({ ...chosen('', 'click'), clue: { ...clue('', 'click'), type: 'A', label: 88 } });
  kit.home = { how: 'button', back: '4' };
  kit.begin = async (home = kit.home, found = {}) => {
    await kit.panel.say({ ...command, home });
    await kit.answer({ kind: 'checked', ...found });
    await kit.panel.say(start);
  };
  return kit;
}
const asks = kit => kit.page().sent.at(-1);
const pressed = w => acts(w).filter(x => x === '').length; // The link has no id.

test('the step that was clicked last with the same words goes along, only within one run (#108)', async () => {
  const w = world(), kit = await mapping(w), screen = [3, 9];
  await kit.panel.say(second);
  await kit.answer({ ...chosen('b'), clue: { ...clue('b'), screen, seen: 'SECRET' } });
  assert.deepEqual(kit.last().clue, { ...clue('b'), screen });
  const [a, b] = kit.page().sent.at(-1).targets, clicks = { action: 'workflow', steps: ['1', '2'].map(target => ({ kind: 'click', target })), rows: [[]] };
  const asked = (action, target, after) => {
    const now = asks(kit);
    assert.deepEqual([now.action, now.target, now.after], [action, target, after]);
  };
  for (let run = 0; run < 2; run++) {
    await kit.panel.say(clicks);
    await kit.answer({ kind: 'checked' });
    await kit.panel.say(start);
    asked('ready', a);
    await kit.answer({ kind: 'ready' });
    asked('act', a);
    // Nothing was pressed: the step does not follow itself.
    await kit.answer({ kind: 'notyet' });
    asked('ready', a);
    await kit.answer({ kind: 'ready' });
    await kit.answer({ kind: 'done', reshaped: 0 });
    asked('ready', b, a);
    await kit.answer({ kind: 'ready' });
    asked('act', b, a);
    await kit.answer({ kind: 'notyet' });
    asked('ready', b, a);
    await kit.answer({ kind: 'waiting', why: 'former-click' });
    assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'former-click' });
    await kit.answer({ kind: 'stuck', why: 'former-click' });
    assert.deepEqual(kit.last(), { kind: 'stopped', code: 'former-click', position: 1, step: 2, done: 1, touched: true, unsure: false });
  }
  assert.deepEqual(acts(w), ['a', 'a', 'b', 'a', 'a', 'b']);
});

test('that a text came goes along with the last click until the next one is sent (#108)', async () => {
  const w = world(), kit = await mapping(w);
  await kit.panel.say(second);
  await kit.answer(chosen('b'));
  await kit.panel.say({ ...second, target: '3', keep: { inputs: [], actions: ['1', '2'] }, mark: 3 });
  await kit.answer(chosen('c'));
  const [a, b, c] = kit.page().sent.at(-1).targets, click = target => ({ kind: 'click', target }), wait = { kind: 'wait', mode: 'appear', text: '完了', seconds: 5 };
  const asked = (action, target, after) => assert.deepEqual([asks(kit).action, asks(kit).target, asks(kit).after], [action, target, after]);
  const press = async () => { await kit.answer({ kind: 'ready' }); await kit.answer({ kind: 'done', reshaped: 0 }); };
  await kit.panel.say({ action: 'workflow', steps: [wait, click('1'), wait, click('2'), click('3')], rows: [[]] });
  await kit.answer({ kind: 'checked' });
  await kit.panel.say(start);
  await kit.answer({ kind: 'ready' });
  asked('ready', a); // Nothing was clicked before the first wait.
  await press();
  assert.equal(asks(kit).action, 'watch');
  await kit.answer({ kind: 'ready' });
  const known = { ...a, told: true };
  // Nothing was pressed: what was known before holds again.
  for (let tries = 0; tries < 2; tries++) {
    asked('ready', b, known);
    await kit.answer({ kind: 'ready' });
    asked('act', b, known);
    await kit.answer({ kind: 'notyet' });
  }
  asked('ready', b, known);
  await press();
  asked('ready', c, b); // No text came since this click.
  await kit.answer({ kind: 'ready' });
  await kit.answer({ kind: 'notyet' });
  asked('ready', c, b);
  await press();
  assert.equal(kit.last().kind, 'filled');
  // The run is stopped while a text is waited for: the next one knows nothing of it.
  await kit.panel.say({ action: 'reset' });
  await kit.panel.say({ action: 'workflow', steps: [click('1'), wait, click('2')], rows: [[]] });
  await kit.answer({ kind: 'checked' });
  await kit.panel.say(start);
  asked('ready', a);
  await press();
  assert.equal(asks(kit).action, 'watch');
  await kit.panel.say({ action: 'halt' });
  await kit.panel.say({ action: 'workflow', steps: [click('2'), click('1')], rows: [[]] });
  await kit.answer({ kind: 'checked' });
  await kit.panel.say(start);
  asked('ready', b);
  await press();
  asked('ready', a, b);
});

// A row of three steps that were chosen on two screens: a field, a button, and a button with other words.
async function screened(w, home) {
  const kit = await w.open(1, 'input', 1), pick = (target, role, mark, keep) => kit.panel.say({ action: 'select', target, role, repick: false, keep, mark });
  const tell = (id, role, screen, more) => kit.answer({ ...chosen(id, role), clue: { ...clue(id, role), screen, ...more } });
  await tell('m', 'input', [1, 2]);
  await pick('2', 'click', 2, { inputs: [1], actions: [] });
  await tell('i', 'click', [1, 2], { label: 66 });
  await pick('3', 'click', 3, { inputs: [1], actions: ['2'] });
  await tell('c', 'click', [2, 3]);
  await pick('4', 'click', 4, { inputs: [1], actions: ['2', '3'] });
  await tell('back', 'click', [3, 4], { label: 88 });
  kit.check = async () => {
    await kit.panel.say({ action: 'workflow', steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'click', target: '2' }, { kind: 'click', target: '3' }],
      rows: [[[1, 'x']], [[1, 'y']]], ...(home ? { home: { how: 'button', back: '4' } } : {}) });
    await kit.answer({ kind: 'checked' });
  };
  kit.begin = async () => { await kit.check(); await kit.panel.say(start); };
  // Answers as the page does, up to this command.
  kit.until = (id, action) => go(kit, at(id, action));
  kit.commit = seen => kit.answer({ kind: 'commit-request', seen });
  kit.asked = (id, action, last) => assert.deepEqual([asks(kit).target.id, asks(kit).action, asks(kit).last], [id, action, last]);
  return kit;
}
const shown = { screen: [1, 2, 9], there: [1, 3, 50] }, lastly = { screen: [1, 2], was: [1, 2, 9] };

test('what the page showed right before a click goes along with the next steps of the row that were there already (#118)', async () => {
  const w = world(), kit = await screened(w);
  await kit.begin();
  await kit.until('i', 'act');
  kit.asked('i', 'act');
  await kit.commit(shown);
  assert.equal(asks(kit).action, 'commit');
  await kit.answer({ kind: 'done', reshaped: 0 });
  kit.asked('c', 'ready', lastly);
  // The user pauses and goes on: it still holds.
  await kit.panel.say({ action: 'pause' });
  await kit.answer({ kind: 'ready' });
  assert.equal(kit.last().kind, 'paused');
  await kit.panel.say({ action: 'resume' });
  kit.asked('c', 'ready', lastly);
  await kit.answer({ kind: 'waiting', why: 'former-last-click' });
  assert.deepEqual(kit.last(), { kind: 'progress', step: 3, waiting: 'former-last-click' });
  // Another document: the same.
  await w.move('https://a.invalid/next');
  await w.pass(400);
  kit.asked('c', 'ready', lastly);
  await kit.answer({ kind: 'ready' });
  kit.asked('c', 'act', lastly);
});

test('a click that was not done leaves no trace of what was shown (#118)', async () => {
  const w = world(), kit = await screened(w);
  await kit.begin();
  await kit.until('i', 'act');
  for (let tries = 0; tries < 2; tries++) {
    await kit.commit({ screen: [7], there: [2, 3] });
    await kit.answer({ kind: 'notyet' });
    kit.asked('i', 'ready');
    await kit.answer({ kind: 'ready' });
    kit.asked('i', 'act');
  }
  await kit.commit(shown);
  await kit.answer({ kind: 'done', reshaped: 0 });
  await kit.answer({ kind: 'ready' });
  await kit.commit({ screen: [7], there: [3] });
  await kit.answer({ kind: 'notyet' });
  kit.asked('c', 'ready', lastly);
  await kit.answer({ kind: 'ready' });
  await kit.answer({ kind: 'done', reshaped: 0 });
  assert.equal(kit.last().kind, 'filled');
});

test('what was shown before a click is forgotten with the row and with the run, and is never told for the way back (#118)', async () => {
  const w = world(), kit = await screened(w, true);
  await kit.begin();
  const click = async () => { await kit.until('i', 'act'); await kit.commit(shown); };
  await click();
  await kit.answer({ kind: 'done', reshaped: 0 });
  await kit.until('c', 'act');
  await kit.commit({ screen: [2, 3], there: [1, 2] });
  await kit.answer({ kind: 'done', reshaped: 0 });
  assert.equal(kit.last().kind, 'filled');
  // The next row: only where the way back is looked for it is told (#116). That is pressed, and followed by the first step, as before.
  await kit.panel.say({ action: 'fill', position: 2 });
  assert.deepEqual([asks(kit).action, asks(kit).last, asks(kit).grace], ['home', { screen: [2, 3], was: [2, 3], first: true, back: false }, 5000]);
  await kit.answer({ kind: 'ready', at: 'back' });
  kit.asked('back', 'ready');
  await kit.answer({ kind: 'ready' });
  kit.asked('back', 'act');
  await kit.commit({ screen: [3, 4], there: [1, 2, 3] });
  await kit.answer({ kind: 'done', reshaped: 0 });
  assert.deepEqual([asks(kit).action, asks(kit).last], ['home', undefined]);
  await kit.answer({ kind: 'ready', at: 'first' });
  kit.asked('m', 'ready');
  // The run is stopped, or the answer to a click is lost: the next run knows nothing of it.
  for (const end of ['halt', 'lost', 'halt after the click', 'lost after the click']) {
    if (end.includes('after')) { await click(); await kit.answer({ kind: 'done', reshaped: 0 }); kit.asked('c', 'ready', lastly); }
    else await click();
    if (end.includes('halt')) await kit.panel.say({ action: 'halt' });
    else {
      if (end.includes('after')) { await kit.answer({ kind: 'ready' }); await kit.commit(shown); }
      await w.move('https://a.invalid/p');
      await w.pass(400);
    }
    assert.deepEqual([kit.last().kind, kit.last().code], ['stopped', end.includes('halt') ? 'cancel' : 'unknown'], end);
    await kit.begin();
    kit.asked('m', 'ready');
    await kit.until('i', 'ready');
    kit.asked('i', 'ready');
  }
  // A click that was acknowledged before the next document came: what was shown before it goes along there.
  await click();
  await kit.answer({ kind: 'clicked' });
  await w.move('https://a.invalid/next');
  await w.pass(400);
  kit.asked('c', 'ready', lastly);
});

test('between two rows the page gets some time to move on after the last click, once, and unless something told that it did (#116)', async () => {
  const seen = { screen: [2, 3, 9], there: [1, 4] }, last = { screen: [2, 3], was: [2, 3, 9], first: true, back: true };
  const next = async (kit, position = 2) => { await kit.panel.say({ action: 'fill', position }); return asks(kit); };
  const told = ({ action, last, grace, limit }) => [action, last, grace, limit], waits = ['home', last, 5000, 15000], none = ['home', undefined, undefined, 10000];
  const row = async (kit, mark) => { await kit.until('c', 'act'); await kit.commit(seen); await kit.answer({ kind: 'done', reshaped: 0 }); if (!mark) assert.equal(kit.last().kind, 'filled'); };
  const begun = async (home = true, extra) => {
    const w = world(), kit = await screened(w, home), { check } = kit;
    kit.begin = async (more = extra) => {
      if (!more) await check();
      else { await kit.panel.say({ action: 'workflow', steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'click', target: '3' }, ...(more.steps ?? [])], rows: [[[1, 'x']], [[1, 'y']], [[1, 'z']]], home: { how: 'button', back: '4' }, ...more.plan }); await kit.answer({ kind: 'checked' }); }
      await kit.panel.say(more?.start ?? start);
    };
    await kit.begin();
    return { w, kit };
  };
  // The page moves on meanwhile: the next document has what is left. After a pause nothing is left, and nothing is forgotten.
  let { w, kit } = await begun();
  await row(kit);
  assert.deepEqual(told(await next(kit)), waits);
  await kit.answer({ kind: 'waiting', why: 'former-back', left: 15000 });
  assert.deepEqual(kit.last(), { kind: 'progress', step: 0, waiting: 'former-back' });
  await kit.answer({ kind: 'waiting', why: 'former-back', left: 13000 });
  await w.move('https://a.invalid/next');
  await w.pass(400);
  assert.deepEqual([asks(kit).last, asks(kit).grace, asks(kit).limit], [last, 3000, 13000]);
  await kit.panel.say({ action: 'pause' });
  await kit.answer({ kind: 'ready', at: 'back' });
  assert.equal(kit.last().kind, 'paused');
  await kit.panel.say({ action: 'resume' });
  assert.deepEqual(told(asks(kit)), ['home', last, 0, 10000]);
  // The way back was not pressed after all: the same holds, and once it was, nothing is left of the former row.
  await kit.answer({ kind: 'ready', at: 'back' });
  kit.asked('back', 'ready');
  await kit.answer({ kind: 'ready' });
  await kit.commit({ screen: [3], there: [1] });
  await kit.panel.say({ action: 'pause' });
  await kit.answer({ kind: 'notyet' });
  assert.deepEqual([kit.last().kind, kit.last().code], ['stopped', 'back'], 'right after a pause it is not tried again');
  // The page says that the screen after the click does not come.
  ({ w, kit } = await begun());
  await row(kit);
  await next(kit);
  await kit.answer({ kind: 'stuck', why: 'former-back' });
  assert.deepEqual(kit.last(), { kind: 'stopped', code: 'former-back', position: 2, step: 0, done: 0, touched: false, unsure: false });
  assert.deepEqual(acts(w), ['m=x', 'i', 'c'], 'the way back is not pressed');
  // The next run, and the trial of a way back, know nothing of it.
  await kit.panel.say({ action: 'home', home: { how: 'button', back: '4' }, first: { role: 'input', target: 1 } });
  assert.deepEqual(told(asks(kit)), none);
  await kit.panel.say({ action: 'halt' });
  // Pressed, and its answer lost or not: the first target is looked for as before.
  for (const lost of [true, false]) {
    ({ w, kit } = await begun());
    await row(kit);
    await next(kit);
    await kit.answer({ kind: 'ready', at: 'back' });
    await kit.answer({ kind: 'ready' });
    await kit.commit({ screen: [3], there: [1, 3] });
    if (lost) { await kit.answer({ kind: 'clicked' }); await w.move('https://a.invalid/p'); await w.pass(400); }
    else await kit.answer({ kind: 'done', reshaped: 0 });
    assert.deepEqual(told(asks(kit)), none);
    await kit.answer({ kind: 'ready', at: 'first' });
    kit.asked('m', 'ready');
  }
  // Without a way back only the first target counts.
  ({ w, kit } = await begun(false));
  await row(kit);
  assert.deepEqual((await next(kit)).last, { ...last, back: false });
  // A text that came after the last click, or that tells a success, says that its screen is over. One that did not come does not.
  const wait = { kind: 'wait', mode: 'appear', text: '完了', seconds: 5 }, onward = { ...start, onward: true };
  for (const [name, extra, answer, want] of [['a text', { steps: [wait] }, { kind: 'ready' }, none], ['a text that goes', { steps: [{ ...wait, mode: 'vanish' }] }, { kind: 'ready' }, waits],
    ['no text', { steps: [wait], start: onward }, { kind: 'stuck', why: 'text' }, waits], ['a success', { plan: { mark: '受付' } }, { kind: 'ready' }, none],
    ['no success', { plan: { mark: '受付' }, start: onward }, { kind: 'stuck', why: 'mark' }, waits]]) {
    ({ w, kit } = await begun(true, extra));
    await row(kit, true);
    await kit.answer(answer);
    assert.equal(kit.last().kind, answer.why ? 'review' : 'filled', name);
    // The panel may pass over a row: the same holds for the one after it.
    assert.deepEqual(told(await next(kit, 3)), want, name);
  }
  // The user said no to the site's own question: nothing is on its way.
  ({ w, kit } = await begun(true, { start: onward }));
  await kit.until('c', 'act');
  await kit.commit(seen);
  await kit.answer({ kind: 'confirm-dismissed' });
  assert.equal(kit.last().kind, 'review');
  assert.deepEqual(told(await next(kit)), none);
  // A row that ends before its first click leaves nothing for the one after it.
  ({ w, kit } = await begun(true, {}));
  await row(kit);
  await next(kit);
  await kit.answer({ kind: 'ready', at: 'first' });
  await kit.answer({ kind: 'stuck', why: 'value' });
  assert.equal(kit.last().kind, 'skipped');
  assert.deepEqual(told(await next(kit, 3)), none);
});

test('the first page is opened again only after that time, and the row then begins as before (#116)', async () => {
  const w = world(), kit = await screened(w);
  await kit.panel.say({ action: 'workflow', steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'click', target: '3' }], rows: [[[1, 'x']], [[1, 'y']]], home: { how: 'open' } });
  await kit.answer({ kind: 'checked' });
  await kit.panel.say(start);
  await kit.until('c', 'act');
  await kit.commit({ screen: [2, 3], there: [] });
  await kit.answer({ kind: 'done', reshaped: 0 });
  await kit.panel.say({ action: 'fill', position: 2 });
  assert.deepEqual([asks(kit).last, asks(kit).grace], [{ screen: [2, 3], was: [2, 3], first: false, back: true }, 5000]);
  assert.equal(w.opened.length, 0);
  await kit.answer({ kind: 'stuck', why: 'missing' });
  assert.equal(w.opened.length, 1);
  assert.deepEqual([asks(kit).action, asks(kit).last, asks(kit).grace], ['home', undefined, undefined]);
});

test('that a text came goes along with what was shown before that click, within its row (#118)', async () => {
  const w = world(), kit = await ready(w), click = target => ({ kind: 'click', target }), wait = { kind: 'wait', mode: 'appear', text: '完了', seconds: 5 };
  await kit.panel.say({ action: 'reset' });
  await kit.panel.say({ action: 'select', target: '4', role: 'click', repick: false, keep: { inputs: [1], actions: ['2'] }, mark: 4 });
  await kit.answer(chosen('b'));
  await kit.panel.say({ action: 'workflow', steps: [click('2'), wait, click('4'), wait, { kind: 'input', target: 1, column: 1 }], rows: [[[1, 'x']], [[1, 'y']]] });
  await kit.answer({ kind: 'checked' });
  await kit.panel.say(start);
  const press = async screen => { await kit.answer({ kind: 'ready' }); await kit.answer({ kind: 'commit-request', seen: { screen, there: [] } }); await kit.answer({ kind: 'done', reshaped: 0 }); };
  await press([5, 6]);
  await kit.answer({ kind: 'ready' });
  assert.deepEqual([asks(kit).after.told, asks(kit).after.was], [true, [5, 6]]);
  await press([7]);
  await go(kit);
  assert.equal(kit.last().kind, 'filled');
  await kit.panel.say({ action: 'fill', position: 2 });
  assert.deepEqual([asks(kit).action, asks(kit).after.told, asks(kit).after.was], ['home', true, undefined], 'as before between two rows');
  await kit.answer({ kind: 'ready', at: 'first' });
  assert.deepEqual([asks(kit).action, asks(kit).after.told, asks(kit).after.was], ['ready', true, undefined]);
});

test('what a page says about its screen is taken only as whole numbers and known marks (#118)', async () => {
  for (const seen of [undefined, null, 'x', { screen: 'x', there: [3] }, { screen: [1, 'SECRET'], there: [3] }, { screen: [1.5], there: [3] }, { screen: [1] }, { screen: [1], there: [50] }, { screen: [1], there: ['3'] }]) {
    const w = world(), kit = await screened(w);
    await kit.begin();
    await kit.until('i', 'act');
    await kit.commit(seen);
    await kit.answer({ kind: 'done', reshaped: 0 });
    kit.asked('c', 'ready');
  }
});

test('where the first target is on the page, the next row goes on without any way back', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit);
  await kit.panel.say({ action: 'fill', position: 2 });
  const { id, sent, ...asked } = asks(kit);
  assert.deepEqual(asked, { action: 'home', first: { ...clue('first', 'input'), mark: 1 }, back: null, stay: 0, patience: 10000, row: 2, limit: 10000 });
  await go(kit);
  assert.deepEqual([kit.last(), w.opened], [{ kind: 'filled', position: 2, changed: 0 }, []]);
});

test('without a way back the next row is not begun: nothing is typed, opened or pressed', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit);
  const before = acts(w).length;
  await kit.panel.say({ action: 'fill', position: 2 });
  await kit.answer({ kind: 'waiting', why: 'missing' });
  assert.deepEqual(kit.last(), { kind: 'progress', step: 0, waiting: 'missing' });
  await kit.answer({ kind: 'stuck', why: 'missing' });
  assert.deepEqual(kit.last(), { kind: 'stopped', code: 'lost', position: 2, step: 0, done: 0, touched: false, unsure: false });
  assert.deepEqual([acts(w).length, w.opened, kit.codes()], [before, [], []]);
});

test('the acknowledged button back is pressed once, even if navigation interrupts the final reply', async () => {
  for (const lost of [true, false]) {
    const w = world(), kit = await withReturn(w);
    await kit.begin();
    await go(kit);
    await w.move('https://a.invalid/done');
    await w.pass(400);
    await kit.panel.say({ action: 'fill', position: 2 });
    assert.equal(asks(kit).back.label, 88);
    assert.equal(asks(kit).stay, 1500, 'the page after a row may come a moment later');
    await kit.answer({ kind: 'ready', at: 'back' });
    assert.equal(asks(kit).action, 'ready');
    await kit.answer({ kind: 'ready' });
    assert.equal(asks(kit).action, 'act');
    await kit.answer(lost ? { kind: 'clicked' } : { kind: 'done', reshaped: 0 });
    await w.move('https://a.invalid/p');
    await w.pass(400);
    assert.deepEqual([asks(kit).action, asks(kit).back], ['home', null], 'only the first target is looked for now');
    await go(kit);
    assert.deepEqual(kit.last(), { kind: 'filled', position: 2, changed: 0 });
    assert.deepEqual(acts(w), ['first=x', 'go', 'last=z', '', 'first=y', 'go', 'last=w']);
  }
});

test('a button that leads nowhere is not pressed again, and the next row gets nothing', async () => {
  const w = world(), kit = await withReturn(w);
  await kit.begin();
  await go(kit);
  await kit.panel.say({ action: 'fill', position: 2 });
  await kit.answer({ kind: 'ready', at: 'back' });
  await kit.answer({ kind: 'ready' });
  await kit.answer({ kind: 'done', reshaped: 0 });
  await kit.answer({ kind: 'stuck', why: 'missing' });
  assert.deepEqual([kit.last().code, kit.last().step, kit.last().touched], ['lost', 0, false]);
  assert.equal(pressed(w), 1);
  // And one that is not there.
  await kit.begin();
  await go(kit);
  await kit.panel.say({ action: 'fill', position: 2 });
  await kit.answer({ kind: 'stuck', why: 'missing' });
  assert.equal(kit.last().code, 'back');
  assert.equal(pressed(w), 1);
});

test('opening the first page again uses its address, in the same tab, and never tells it', async () => {
  const w = world();
  w.tabs.get(1).url = 'https://a.invalid/entry?SECRET=1';
  const kit = await withReturn(w);
  await kit.begin({ how: 'open' });
  await go(kit);
  await w.move('https://a.invalid/done');
  await w.pass(400);
  await kit.panel.say({ action: 'fill', position: 2 });
  assert.deepEqual([asks(kit).back, asks(kit).patience], [null, 1000]);
  assert.deepEqual(w.opened, [], 'not before the first target was looked for');
  await kit.answer({ kind: 'stuck', why: 'missing' });
  assert.deepEqual(w.opened, [[1, 'https://a.invalid/entry?SECRET=1']]);
  await w.move('https://a.invalid/entry?SECRET=1');
  await w.pass(400);
  await go(kit);
  assert.deepEqual(kit.last(), { kind: 'filled', position: 2, changed: 0 });
  assert.equal(w.opened.length, 1);
  assert(!JSON.stringify([kit.panel.sent, w.everyPage.map(page => page.sent)]).includes('SECRET'));
  // It leads to another site: nothing is written there.
  const x = world(), other = await withReturn(x);
  await other.begin({ how: 'open' });
  await go(other);
  await other.panel.say({ action: 'fill', position: 2 });
  await other.answer({ kind: 'stuck', why: 'missing' });
  const pages = x.everyPage.length;
  await x.move('https://b.invalid/login');
  await x.pass(1000);
  assert.deepEqual([other.told('stopped')[0].code, other.told('stopped')[0].step, x.everyPage.length], ['elsewhere', 0, pages]);
});

test('a way back is tried on the spot: what came of it is told, and the settings stay', async () => {
  const first = { role: 'input', target: 1 };
  for (const [home, steps, code, count] of [[{ how: 'button', back: '4' }, [{ kind: 'ready', at: 'back' }, { kind: 'ready' }, { kind: 'done' }, { kind: 'ready', at: 'first' }], null, 1],
    [{ how: 'button', back: '4' }, [{ kind: 'ready', at: 'back' }, { kind: 'ready' }, { kind: 'done' }, { kind: 'stuck' }], 'lost', 1],
    [{ how: 'open' }, [{ kind: 'stuck' }, { kind: 'ready', at: 'first' }], null, 0], [{ how: 'open' }, [{ kind: 'stuck' }, { kind: 'stuck' }], 'lost', 0]]) {
    const w = world(), kit = await withReturn(w);
    await kit.begin();
    await go(kit);
    await kit.panel.say({ action: 'reset' });
    const before = kit.page().sent.length;
    await kit.panel.say({ action: 'home', home, first });
    for (const step of steps) await kit.answer(step);
    assert.deepEqual(kit.last(), { kind: 'home', code });
    assert.deepEqual([pressed(w), w.opened.length], [count, 1 - count]);
    assert(!kit.page().sent.slice(before).some(m => m.action === 'act' && m.value !== undefined), 'trying types nothing');
    await kit.panel.say({ ...plan, home });
    assert.equal(asks(kit).action, 'check');
  }
  // Stopped while it is tried.
  const w = world(), kit = await withReturn(w);
  await kit.panel.say({ action: 'home', home: kit.home, first });
  await kit.panel.say({ action: 'halt' });
  assert.deepEqual([kit.last().kind, kit.last().code, kit.last().step], ['stopped', 'cancel', 0]);
  await kit.answer({ kind: 'ready', at: 'back' });
  assert.equal(pressed(w), 0);
});

test('a run may begin on the page after a row: it goes back first, and looks at the values of each row there', async () => {
  const w = world(), kit = await withReturn(w);
  await kit.begin(kit.home, { away: true, later: [1] });
  assert.equal(kit.told('checked').at(-1).away, true);
  assert.equal(asks(kit).action, 'home', 'nothing happens before the start');
  await kit.answer({ kind: 'ready', at: 'back' });
  await kit.answer({ kind: 'ready' });
  await kit.answer({ kind: 'done' });
  await kit.answer({ kind: 'ready', at: 'first' });
  assert.deepEqual([asks(kit).action, asks(kit).rows, asks(kit).steps[0].values], ['check', 1, ['x']]);
  await kit.answer({ kind: 'refused', code: 'value', step: 3, position: 1 });
  assert.deepEqual(kit.last(), { kind: 'skipped', position: 1, step: 3 });
  assert.deepEqual(acts(w), [''], 'nothing of that row was typed');
  await kit.panel.say({ action: 'fill', position: 2 });
  await kit.answer({ kind: 'ready', at: 'first' });
  await kit.answer({ kind: 'checked' });
  await go(kit);
  assert.deepEqual(kit.last(), { kind: 'filled', position: 2, changed: 0 });
});

test('a value that does not fit passes over the row only while nothing of it was done', async () => {
  for (const [id, kind] of [['first', 'skipped'], ['last', 'stopped']]) {
    const w = world(), kit = await ready(w);
    await kit.panel.say(start);
    await go(kit, at(id, 'ready'));
    await kit.answer({ kind: 'stuck', why: 'value' });
    assert.equal(kit.last().kind, kind);
    await kit.panel.say(kind === 'skipped' ? { action: 'fill', position: 2 } : plan);
    assert.equal(asks(kit).action, kind === 'skipped' ? 'home' : 'check');
  }
});

test('a page that shows a dialog is waited for without a limit, and that is said', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit, at('go'));
  await w.pass(2999);
  assert.notEqual(kit.last().waiting, 'page');
  await w.pass(1);
  assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'page' });
  await w.pass(3600000);
  assert.deepEqual([kit.told('stopped'), kit.codes()], [[], []]);
  await go(kit); // Answered at last.
  assert.equal(kit.last().kind, 'filled');
  assert.deepEqual(acts(w), ['first=x', 'go', 'last=z']);
  // The same during the check.
  await kit.panel.say({ action: 'reset' });
  await kit.panel.say(plan);
  await w.pass(3000);
  assert.deepEqual(kit.last(), { kind: 'progress', step: 0, waiting: 'page' });
  await kit.answer({ kind: 'checked' });
  assert.equal(kit.last().kind, 'checked');
});

test('a wait step: seconds pass in the worker, a text is waited for across pages within one limit', async () => {
  const steps = [{ kind: 'input', target: 1, column: 1 }, { kind: 'wait', mode: 'seconds', seconds: 5 }, { kind: 'wait', mode: 'vanish', text: '処理 中', seconds: 30 }, { kind: 'click', target: '2' }];
  const w = world(), kit = await ready(w, { action: 'workflow', steps, rows: [[[1, 'x']]] });
  await kit.panel.say(start);
  await go(kit);
  assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'seconds', left: 5 });
  await w.pass(4999);
  assert.equal(kit.last().step, 2);
  await w.pass(1);
  const { id, sent, ...asked } = kit.page().sent.at(-1);
  assert.deepEqual(asked, { action: 'watch', mode: 'vanish', text: '処理中', row: 1, limit: 30000 });
  w.now += 12000;
  await w.move('https://a.invalid/next');
  await w.pass(400);
  assert.equal(kit.page().sent.at(-1).limit, 18000, 'the time already waited counts');
  await kit.answer({ kind: 'stuck', why: 'text' });
  assert.deepEqual(kit.last(), { kind: 'stopped', code: 'text', position: 1, step: 3, done: 2, touched: true, unsure: false });
  assert.deepEqual(acts(w), ['first=x']);
  // A stop in the middle of the seconds ends them.
  const x = world(), other = await ready(x, { action: 'workflow', steps, rows: [[[1, 'x']]] });
  await other.panel.say(start);
  await go(other);
  await other.panel.say({ action: 'halt' });
  assert.deepEqual([other.last().code, other.last().step], ['cancel', 2]);
  await x.pass(10000);
  assert(!x.everyPage.some(page => page.sent.some(m => m.action === 'watch')));
});

test('a tab that is closed, discarded or moved, a removed permission or a lost panel ends everything; after writing the result is unknown', async () => {
  const reasons = { removed: [['removed', 1], 'context'], detached: [['detached', 1], 'context'], discarded: [['updated', 1, { discarded: true }], 'context'],
    permission: [['permission'], 'permission'] };
  for (const [name, [args, code]] of Object.entries(reasons)) {
    for (const begin of [w => w.open(), w => mapping(w), w => ready(w)]) {
      const w = world(), kit = await begin(w);
      await w.fire(...args);
      assert.deepEqual(kit.codes(), [code], name);
      assert.equal(w.router.active(), false);
    }
    const w = world(), kit = await ready(w);
    await kit.panel.say(start);
    await go(kit, at('go', 'ready'));
    await w.fire(...args);
    assert.deepEqual(kit.codes(), ['unknown'], name);
    await kit.panel.say(start);
    assert.deepEqual(acts(w), ['first=x'], 'never sent again');
  }
});

test('waiting for the user has no time limit, and the worker is kept awake until the session ends', async () => {
  const hour = 3600000;
  for (const begin of [w => w.open(), w => mapping(w), w => ready(w), async w => {
    const kit = await ready(w);
    await kit.panel.say(start);
    await go(kit);
    return kit;
  }]) {
    const w = world(), kit = await begin(w);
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

test('another tab in front changes nothing: everything still goes to the tab where it started', async () => {
  const w = world();
  w.tabs.get(1).active = false;
  w.tabs.set(9, { id: 9, status: 'complete', url: 'https://a.invalid/p', active: true }); // For example opened by a link.
  const kit = await ready(w);
  await w.fire('updated', 9, { status: 'loading', url: 'https://a.invalid/x' });
  await w.fire('removed', 9);
  await kit.panel.say(start);
  await go(kit);
  assert.equal(kit.last().kind, 'filled');
  assert.deepEqual([...w.pages.keys()], [1], 'no other tab was ever connected');
  assert.deepEqual([...new Set(w.asked)], [1], 'no other tab was ever looked at');
});

test('a tab or panel that is not the same any more stops before anything is sent', async () => {
  const changes = {
    discarded: w => { w.tabs.get(1).discarded = true; },
    'panel document': w => w.panels.set(1, { ...w.panels.get(1), documentId: 'panel-new' }),
    'panel of another tab': w => w.panels.set(1, { ...w.panels.get(1), tabId: 2 }),
    window: w => w.panels.set(1, { ...w.panels.get(1), windowId: 6 }),
    permission: w => { w.allowed = false; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const w = world(), kit = await ready(w);
    change(w);
    await kit.panel.say(start);
    assert.deepEqual(kit.codes(), [name === 'permission' ? 'permission' : 'context'], name);
    assert.deepEqual(acts(w), [], name);
    // The same between "ready" and the command itself.
    const x = world(), late = await ready(x);
    await late.panel.say(start);
    change(x);
    await late.answer({ kind: 'ready' });
    assert.deepEqual(acts(x), [], name);
    assert.equal(late.codes().length, 1, name);
  }
});

test('two tabs work independently; one tab takes one session', async () => {
  const w = world(), one = await mapping(w, 1), two = await mapping(w, 2);
  await one.panel.say(second);
  assert.equal(one.page().sent.at(-1).action, 'select');
  assert.notEqual(two.page().sent.at(-1).action, 'select');
  await one.answer(chosen('b'));
  assert.deepEqual([one.last().target, two.last().target], ['2', '1']);
  await assert.rejects(w.open(1)); // Never bound.
  assert.deepEqual([one.codes(), two.codes()], [[], []]);
  await two.panel.drop();
  assert.equal(w.router.active(), true);
});

// ---- The text that tells a success, going on, and a page loaded again (#51 B-2b) ----
const marked = { ...plan, steps: plan.steps.slice(0, 2), rows: plan.rows.map(row => row.slice(0, 1)), mark: ' 受付 しました' };
const isMark = asked => asked.action === 'mark';

test('the text that tells a success is waited for after the last step, before anything else', async () => {
  const w = world(), kit = await ready(w, marked);
  assert.equal(kit.page().sent.findLast(x => x.action === 'check').mark, '受付しました');
  await kit.panel.say(start);
  await go(kit, at('go', 'ready'));
  assert.equal(asks(kit).mark, '受付しました', 'what is shown before the last step is looked at first');
  assert.equal(kit.page().sent.find(x => x.action === 'act').mark, undefined, 'and not before an earlier one');
  await kit.answer({ kind: 'ready', lines: [77, 'words', 78] });
  assert.deepEqual([asks(kit).action, asks(kit).mark], ['act', '受付しました']);
  await kit.answer({ kind: 'done', reshaped: 0 }); // The page has not moved on yet.
  const { id, sent, ...asked } = asks(kit);
  assert.deepEqual(asked, { action: 'mark', mark: '受付しました', lines: [77, 78], row: 1, limit: 30000 });
  await kit.answer({ kind: 'waiting', why: 'stale', lines: [78] });
  assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'stale' });
  assert.equal(kit.told('filled').length, 0);
});

test('a text that came is a success; one that did not, or was there before, needs a look', async () => {
  for (const [found, expected] of [[{ kind: 'ready' }, { kind: 'filled', position: 1, changed: 0, success: true }],
    [{ kind: 'stuck', why: 'mark' }, { kind: 'stopped', code: 'mark' }], [{ kind: 'stuck', why: 'stale' }, { kind: 'stopped', code: 'stale' }]]) {
    const w = world(), kit = await ready(w, marked);
    await kit.panel.say(start);
    await go(kit, at('go'));
    await kit.answer({ kind: 'clicked' });
    await w.move('https://a.invalid/hop'); // The final answer is lost; then one page more.
    await w.pass(400);
    assert.equal(asks(kit).action, 'mark');
    await kit.answer({ kind: 'waiting', why: 'mark', lines: [] });
    w.now += 12000;
    await w.move('https://a.invalid/done');
    await w.pass(400);
    assert.deepEqual([asks(kit).action, asks(kit).limit, asks(kit).lines], ['mark', 17600, []]);
    await kit.answer(found);
    assert.deepEqual(kit.last(), expected.kind === 'filled' ? expected : { ...expected, position: 1, step: 2, done: 2, touched: true, unsure: false });
    assert.deepEqual([acts(w), w.opened], [['first=x', 'go'], []], 'the click is sent once');
  }
  // Without a text it is as before.
  const w = world(), kit = await ready(w);
  await kit.panel.say(start);
  await go(kit);
  assert(!w.everyPage.some(page => page.sent.some(isMark)));
  assert.deepEqual(kit.last(), { kind: 'filled', position: 1, changed: 0 });
});

test('while the text is waited for, the way back is neither pressed nor opened', async () => {
  for (const how of ['button', 'open']) {
    const w = world(), kit = await withReturn(w, marked);
    await kit.begin(how === 'open' ? { how } : kit.home);
    await go(kit, at('go'));
    await kit.answer({ kind: 'clicked' });
    await w.move('https://a.invalid/done');
    await w.pass(400);
    for (let i = 0; i < 25; i++) { await kit.answer({ kind: 'waiting', why: 'mark', lines: [] }); await w.pass(1000); }
    assert.deepEqual([asks(kit).action, pressed(w), w.opened], ['mark', 0, []]);
    await kit.answer({ kind: 'ready' });
    assert.equal(kit.last().success, true);
  }
});

test('a row that needs a look is passed over only when asked to, only after something was done, and never done again', async () => {
  const onward = { ...start, onward: true };
  let w = world(), kit = await ready(w, marked);
  await kit.panel.say(onward);
  await go(kit, isMark);
  await kit.answer({ kind: 'stuck', why: 'mark' });
  assert.deepEqual(kit.last(), { kind: 'review', code: 'mark', position: 1, step: 2, done: 2, touched: true, unsure: false });
  await kit.panel.say({ action: 'fill', position: 2 });
  assert.equal(asks(kit).action, 'home', 'the first target is looked for before the next row');
  await go(kit, isMark);
  await kit.answer({ kind: 'ready' });
  assert.deepEqual(acts(w), ['first=x', 'go', 'first=y', 'go']);
  await kit.panel.say({ action: 'fill', position: 1 });
  assert.deepEqual(kit.codes(), ['context'], 'a former position is refused');
  // Nothing done yet, a stop, another site: the run ends.
  for (const end of ['missing', 'halt', 'elsewhere']) {
    w = world();
    kit = await ready(w, marked);
    await kit.panel.say(onward);
    if (end === 'missing') await kit.answer({ kind: 'stuck', why: 'missing' });
    else await go(kit, at('go'));
    if (end === 'halt') await kit.panel.say({ action: 'halt' });
    if (end === 'elsewhere') { await w.move('https://b.invalid/x'); await w.pass(1000); }
    assert.equal(kit.told('stopped').length, 1, end);
    assert.equal(kit.told('review').length, 0, end);
  }
});

const typing = { ...plan, steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'input', target: 3, column: 3 }, { kind: 'click', target: '2' }] };
test('a page loaded again by a field goes on only when what was typed is still there, and types nothing again', async () => {
  for (const how of ['moved', 'leaving']) for (const kept of [true, false]) {
    const w = world(), kit = await ready(w, typing);
    await kit.panel.say(start);
    await go(kit, at('last'));
    if (how === 'leaving') await kit.answer({ kind: 'leaving' });
    await w.move('https://a.invalid/p');
    await w.pass(400);
    const asked = asks(kit);
    assert.deepEqual([asked.action, asked.must, asked.fields?.map(x => x.target.id + '=' + x.value)], ['held', 3, ['first=x', 'last=z']], how);
    await kit.answer({ kind: 'waiting', why: 'reload' });
    assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'reload' });
    await kit.answer(kept ? { kind: 'ready' } : { kind: 'stuck', why: 'reload' });
    if (kept) {
      await go(kit);
      assert.deepEqual([kit.last().kind, acts(w)], ['filled', ['first=x', 'last=z', 'go']]);
    } else {
      assert.deepEqual(kit.last(), { kind: 'stopped', code: 'reload', position: 1, step: 2, done: 1, touched: true, unsure: true });
      assert.deepEqual(acts(w), ['first=x', 'last=z']);
    }
  }
});

test('a page that is loaded again a moment later is looked at before the next step; another site gets nothing', async () => {
  const w = world(), kit = await ready(w, typing);
  await kit.panel.say(start);
  await go(kit, at('last', 'ready')); // The first field was answered already.
  await w.move('https://a.invalid/p');
  await w.pass(400);
  assert.deepEqual([asks(kit).action, asks(kit).must, asks(kit).fields?.length], ['held', null, 1]);
  await kit.answer({ kind: 'ready' });
  assert.equal(asks(kit).action, 'ready');
  await go(kit);
  assert.deepEqual(acts(w), ['first=x', 'last=z', 'go']);
  // Announced, but the page stayed: the same page is asked.
  const y = world(), stays = await ready(y, typing);
  await stays.panel.say(start);
  await go(stays, at('first'));
  await stays.answer({ kind: 'leaving' });
  for (let i = 0; i < 12; i++) await y.pass(200);
  assert.equal(asks(stays).action, 'held');
  const x = world(), other = await ready(x, typing);
  await other.panel.say(start);
  await go(other, at('first'));
  const pages = x.everyPage.length;
  await x.move('https://b.invalid/login');
  await x.pass(1000);
  assert.deepEqual([other.told('stopped')[0].code, other.told('stopped')[0].unsure, x.everyPage.length], ['elsewhere', true, pages]);
});

// ---- Empty cells that are left alone ----
const blanks = { ...typing, rows: [[[1, ''], [3, 'z']], [[1, 'y'], [3, '']]] };
test('an empty cell is written only when it is not to be left alone; the other steps go on in order', async () => {
  for (const keepBlank of [true, undefined]) {
    const w = world(), kit = await ready(w, blanks);
    for (const position of [1, 2]) {
      await kit.panel.say({ action: 'fill', position, keepBlank });
      await go(kit);
      assert.equal(kit.last().kind, 'filled');
    }
    assert.deepEqual(acts(w), keepBlank ? ['last=z', 'go', 'first=y', 'go'] : ['first=', 'last=z', 'go', 'first=y', 'last=', 'go']);
  }
});

test('the field of an empty cell must be there before the next step; a row that wrote nothing needs no look', async () => {
  const w = world(), kit = await ready(w, blanks);
  await kit.panel.say({ ...start, keepBlank: true, onward: true });
  assert.deepEqual([asks(kit).action, asks(kit).blank], ['ready', true]);
  await kit.answer({ kind: 'stuck', why: 'missing' }); // Another page: nothing of the row is done there.
  assert.deepEqual(kit.last(), { kind: 'stopped', code: 'missing', position: 1, step: 1, done: 0, touched: false, unsure: false });
  assert.deepEqual(acts(w), []);
  // Stopped after the empty cell.
  const x = world(), other = await ready(x, blanks);
  await other.panel.say({ ...start, keepBlank: true });
  await go(other, at('last', 'ready'));
  await other.panel.say({ action: 'halt' });
  assert.deepEqual([other.last().done, other.last().touched], [1, false]);
});

test('a page loaded again is not asked about a field that was left alone; the mark belongs to the last step that did something', async () => {
  const w = world(), kit = await ready(w, { ...blanks, mark: '完了', steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'click', target: '2' }, { kind: 'input', target: 3, column: 3 }], rows: [[[1, 'x'], [3, '']]] });
  await kit.panel.say({ ...start, keepBlank: true });
  await go(kit, at('go', 'ready'));
  assert.equal(asks(kit).mark, '完了');
  await go(kit, isMark);
  await kit.answer({ kind: 'ready' });
  assert.equal(kit.last().success, true);
  const x = world(), other = await ready(x, blanks);
  await other.panel.say({ ...start, keepBlank: true });
  await go(other, at('last'));
  await x.move('https://a.invalid/p');
  await x.pass(400);
  assert.deepEqual(asks(other).fields.map(field => field.target.id), ['last']);
});

test('on the way from a result page the values of a row are judged without its empty cells', async () => {
  for (const keepBlank of [true, false]) {
    const w = world(), kit = await withReturn(w, blanks);
    await kit.panel.say({ ...blanks, home: kit.home });
    await kit.answer({ kind: 'checked', away: true });
    await kit.panel.say({ ...start, keepBlank });
    await kit.answer({ kind: 'ready', at: 'first' });
    await kit.answer({ kind: 'checked', bad: [{ position: 1, step: 1, filled: 0 }] });
    assert.equal(keepBlank ? asks(kit).action : kit.last().kind, keepBlank ? 'ready' : 'skipped');
  }
});

// ---- More kinds of fields, and how long a text is waited for (#51 C-1a) ----
test('a group of radio buttons is known by its form too; an unknown kind of field is not taken', async () => {
  const radio = { ...chosen('', 'input'), field: 'radio', clue: { ...clue('', 'input'), type: 'radio', name: 'plan', form: '#a' } };
  const w = world(), kit = await w.open(1, 'input', 1);
  await kit.answer(radio);
  assert.equal(kit.last().field, 'radio');
  assert.equal(kit.last().clue.form, '#a');
  assert.deepEqual(kit.page().sent.at(-1).targets, [{ ...radio.clue, mark: 1 }]);
  for (const wrong of [{ ...radio, field: 'password' }, { ...radio, clue: { ...radio.clue, form: undefined } },
    { ...chosen('a', 'input'), clue: { ...clue('a', 'input'), form: '#a' } }]) {
    const x = world(), other = await x.open(1, 'input', 1);
    await other.answer(wrong);
    assert.deepEqual(other.codes(), ['context']);
  }
});

test('rows whose choice is found by its words are told by place only', async () => {
  const w = world(), kit = await ready(w);
  await kit.panel.say({ action: 'reset' });
  await kit.panel.say(plan);
  await kit.answer({ kind: 'checked', worded: [{ step: 1, rows: [2, 9, 'x'] }, { step: 2, rows: [1] }, { step: 9, rows: [1] }, null] });
  assert.deepEqual(kit.last().worded, [{ step: 1, rows: [2] }]);
});

test('the text that tells a success is waited for as long as chosen, and the seconds left are told', async () => {
  const w = world(), kit = await ready(w, { ...marked, markSeconds: 90 });
  await kit.panel.say(start);
  await go(kit, isMark);
  assert.equal(asks(kit).limit, 90000);
  assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'mark', left: 90 });
  await kit.answer({ kind: 'waiting', why: 'mark', left: 88900, lines: [] });
  assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'mark', left: 89 });
  // A dialog of the page, then another page: neither time is taken off.
  await w.pass(60000);
  assert.equal(kit.last().waiting, 'page');
  await w.move('https://a.invalid/next', 'loading');
  await w.pass(400);
  assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'load' });
  w.tabs.get(1).status = 'complete';
  for (let i = 0; i < 5; i++) await w.pass(400);
  assert.deepEqual([asks(kit).action, asks(kit).limit], ['mark', 86900]);
  assert.deepEqual(kit.last(), { kind: 'progress', step: 2, waiting: 'mark', left: 87 });
  await kit.answer({ kind: 'ready' });
  assert.equal(kit.last().success, true);
});

test('a number of seconds that cannot be used is refused before anything is done', async () => {
  for (const markSeconds of [0, 301, 1.5, 'x']) {
    const w = world(), kit = await ready(w, marked);
    await kit.panel.say({ action: 'reset' });
    await kit.panel.say({ ...marked, markSeconds });
    assert.deepEqual(kit.last(), { kind: 'refused', code: 'target' });
    assert.deepEqual(acts(w), []);
  }
});

test('the seconds of a wait step are counted down, and a stop ends the count', async () => {
  const steps = [{ kind: 'input', target: 1, column: 1 }, { kind: 'wait', mode: 'seconds', seconds: 3 }, { kind: 'click', target: '2' }];
  const w = world(), kit = await ready(w, { action: 'workflow', steps, rows: [[[1, 'x']]] });
  await kit.panel.say(start);
  await go(kit);
  for (let i = 0; i < 2; i++) await w.pass(1000);
  assert.deepEqual(kit.told('progress').filter(x => x.waiting === 'seconds').map(x => x.left), [3, 2, 1]);
  await kit.panel.say({ action: 'halt' });
  const { length } = kit.panel.sent;
  await w.pass(5000);
  assert.equal(kit.panel.sent.length, length);
  assert.deepEqual(acts(w), ['first=x']);
});

// ---- The clues of fields without an id or name (#51 C-1b) ----
test('a field is kept by its heading or its place; clues of another make are refused', async () => {
  const field = rest => ({ ...chosen('', 'input'), clue: { ...clue('', 'input'), ...rest } }), place = { at: 2, of: 3, page: 12345 };
  for (const rest of [{ heading: 99, buttons: 7 }, { heading: 0, buttons: 0, place }]) {
    const w = world(), kit = await w.open(1, 'input', 1);
    await kit.answer({ ...field(rest), clue: { ...field(rest).clue, extra: 'SECRET' } });
    assert.equal(kit.last().kind, 'mapped');
    assert.deepEqual(kit.last().clue, field(rest).clue, 'what is known of the clues goes to the panel, to be saved');
    assert.deepEqual(Object.keys(kit.last()).sort(), ['clue', 'field', 'kind', 'shape', 'target']);
    assert.deepEqual(kit.page().sent.at(-1).targets, [{ ...field(rest).clue, mark: 1 }]);
  }
  for (const rest of [{}, { heading: 0 }, { heading: '氏名', buttons: 7 }, { heading: -5 }, { heading: 99, place }, { place }, { heading: 0, place: { ...place, at: 4 } },
    { heading: 0, place: { ...place, at: 0 } }, { heading: 0, place: { at: 1, of: 1 } }, { heading: 99, buttons: 'x' }]) {
    const w = world(), kit = await w.open(1, 'input', 1);
    await kit.answer(field(rest));
    assert.deepEqual(kit.codes(), ['context'], JSON.stringify(rest));
  }
});

test('a double is told as such, and which targets are looked for by place', async () => {
  const w = world(), one = await w.open(1, 'input', 1);
  await one.answer({ kind: 'rejected', why: 'many' });
  assert.deepEqual(one.last(), { kind: 'rejected', target: 1, why: 'many' });
  const x = world(), kit = await ready(x);
  await kit.page().say({ kind: 'present', missing: [], placed: [1, 9, 'x'] });
  assert.deepEqual(kit.last(), { kind: 'place', at: 'page', missing: [], placed: [1] });
  await kit.panel.say({ action: 'reset' });
  await kit.panel.say(plan);
  await kit.answer({ kind: 'checked', placed: [1, 99, 'x'] });
  assert.deepEqual(kit.last().placed, [1]);
  // And whose id is on a field that is called otherwise (#138).
  await kit.panel.say({ action: 'reset' });
  await kit.panel.say(plan);
  await kit.answer({ kind: 'checked', renamed: [1, 99, 'x'], shifted: [2, 0, '氏名'] });
  assert.deepEqual([kit.last().renamed, kit.last().shifted], [[1], [2]]);
});

// ---- Saved steps (#51 C-2) ----
const savedTargets = () => [{ role: 'input', target: 1, mark: 1, clue: { ...clue('first', 'input'), heading: 99, buttons: 7 } }, { role: 'click', target: '1', mark: 2, clue: clue('go') }];
async function reopen(w, change = {}) {
  const kit = w.connect();
  await kit.panel.say({ action: 'restore', origin: 'https://a.invalid', path: '/first', targets: savedTargets(), numbers: [[1, 1], [2, 2]], ...change });
  return kit;
}
test('the targets of saved steps are looked for again; nothing is chosen, written or run, and each is named once', async () => {
  const w = world(), kit = await reopen(w);
  assert.deepEqual(kit.panel.sent, [{ kind: 'bound', origin: 'https://a.invalid', path: '/p' }]);
  const targets = savedTargets().map(({ mark, clue }) => ({ ...clue, mark }));
  assert.deepEqual(kit.page().sent, [{ action: 'begin', hints:true, targets, numbers: [[1, 1], [2, 2]], marks: true, unnamed: [1, 2] }]);
  await kit.page().say({ kind: 'present', missing: [2], named: [{ mark: 1, shape: 'input', name: '氏名' }, { mark: 9, shape: 'input', name: 'x' }, null] });
  assert.deepEqual(kit.last(), { kind: 'place', at: 'page', missing: [2], named: [{ mark: 1, shape: 'input', name: '氏名' }] });
  await kit.page().say({ kind: 'present', missing: [2], named: [{ mark: 1, shape: 'input', name: 'ほか' }] });
  assert.deepEqual(kit.last(), { kind: 'place', at: 'page', missing: [2] }, 'only once');
  // The button is on the next page. Its name is checked like any other.
  await w.move('https://a.invalid/next');
  assert.deepEqual(kit.page().sent[0].unnamed, [2]);
  await kit.page().say({ kind: 'present', missing: [1], named: [{ mark: 2, shape: 'button', name: ' 次\nへ ' }] });
  assert.deepEqual(kit.last().named, [{ mark: 2, shape: 'button' }]);
  assert.deepEqual(kit.codes(), []);
  // From here on it is a session like any other.
  await kit.panel.say({ action: 'workflow', steps: [{ kind: 'input', target: 1, column: 1 }, { kind: 'click', target: '1' }], rows: [[[1, 'x']]], home: { how: 'open' } });
  await kit.answer({ kind: 'checked', later: [1], away: true });
  assert.equal(kit.last().kind, 'checked');
  assert(!('path' in kit.last()), 'the first page is another one');
  await kit.panel.say({ action: 'fill', position: 1 });
  await kit.answer({ kind: 'failed', why: 'missing' });
  assert.deepEqual(w.opened, [[1, 'https://a.invalid/first']], 'the first page is known by its saved path');
});
test('saved targets of another make, or for another site, are refused', async () => {
  const [field, button] = savedTargets();
  for (const change of [{ targets: [] }, { targets: undefined }, { targets: [null] }, { targets: [field, { ...button, mark: 1 }] }, { targets: [field, field] }, { targets: [{ ...field, role: 'click' }] },
    { targets: [{ ...field, clue: { ...field.clue, heading: '氏名' } }] }, { targets: [{ ...button, clue: { ...button.clue, type: 'a,button' } }] }]) {
    const w = world(), kit = await reopen(w, change);
    assert.deepEqual(kit.codes(), ['context'], JSON.stringify(change));
    assert.equal(w.everyPage.length, 0, 'the page is not touched');
  }
  const w = world(), kit = await reopen(w, { origin: 'https://b.invalid' });
  assert.deepEqual(kit.codes(), ['tab']);
  assert.equal(w.everyPage.length, 0);
});

// ---- The practice page of the tutorial (#72) ----
const practiceUrl = 'chrome-extension://ext/tutorial.html';
function practiceWorld(shown = [{ tabId: 1, documentUrl: practiceUrl, documentId: 'practice-1' }]) {
  const w = world();
  w.allowed = false; // No site permission at all.
  w.tabs.get(1).url = undefined;
  w.shown.push(...shown);
  return w;
}
test('the practice page is operated without any permission and without putting a script into it', async () => {
  const w = practiceWorld(), kit = await w.open();
  assert.deepEqual(kit.panel.sent[0], { kind: 'bound', origin: 'chrome-extension://ext', path: '/tutorial.html' });
  assert.deepEqual([w.scripts, w.linked], [0, [[1, 'practice-1']]]);
  await kit.answer(chosen('practice-send'));
  await kit.panel.say({ action: 'workflow', steps: [{ kind: 'click', target: '1' }], rows: [[]] });
  await kit.answer({ kind: 'checked' });
  assert.deepEqual([kit.last().kind, kit.last().path], ['checked', '/tutorial.html']);
  await kit.panel.say({ action: 'fill', position: 1 });
  assert(kit.page().sent.some(x => x.id), 'the run reaches the page');
  assert(w.contexts.every(query => query.tabIds.join() === '1' && query.documentUrls.join() === practiceUrl), 'only the own tab is looked at');
});
test('loaded again, the practice page keeps its targets; another page in that tab is never operated', async () => {
  const w = practiceWorld(), kit = await mapping(w);
  Object.assign(w.shown[0], { documentId: 'practice-2' });
  await w.move(undefined);
  assert.deepEqual(w.linked.at(-1), [1, 'practice-2']);
  assert.deepEqual(kit.codes(), []);
  w.shown.length = 0;
  w.allowed = true;
  await w.move('https://a.invalid/p');
  assert.deepEqual(kit.last(), { kind: 'place', at: 'elsewhere' });
  assert.deepEqual([w.scripts, w.linked.length], [0, 2]);
});
test('no other page of the extension or of Chrome is taken for the practice page', async () => {
  for (const shown of [[], [{ tabId: 2, documentUrl: practiceUrl, documentId: 'x' }], [{ tabId: 1, documentUrl: 'chrome-extension://ext/offline-demo.html', documentId: 'x' }],
    [{ tabId: 1, documentUrl: practiceUrl }], [1, 2].map(n => ({ tabId: 1, documentUrl: practiceUrl, documentId: 'x' + n }))]) {
    const w = practiceWorld(shown), kit = w.connect();
    await kit.panel.say({ action: 'bind', target: '1', role: 'click', mark: 1, numbers: [[1, 1]] });
    assert.deepEqual([kit.codes(), w.linked, w.scripts], [['permission'], [], 0], JSON.stringify(shown));
  }
  // With an address that is known, the address decides.
  const w = practiceWorld(), kit = w.connect();
  w.tabs.get(1).url = 'https://a.invalid/p';
  await kit.panel.say({ action: 'bind', target: '1', role: 'click', mark: 1, numbers: [[1, 1]] });
  assert.deepEqual([kit.codes(), w.linked], [['permission'], []]);
});

test('a later unmapped checkbox blocks even the return click, except when keeping a blank (#122)',async()=>{
  const last={...chosen('last','input'),field:'checkbox',clue:{...clue('last','input'),type:'checkbox'}};
  for (const keepBlank of [false,true]) {
    const w=world(), kit=await withReturn(w,plan,last);
    const steps=structuredClone(plan.steps);
    steps[2].mapping={kind:'checkbox',entries:[]};
    await kit.panel.say({...plan,steps,home:kit.home,rows:[[[1,'x'],[3,'']]]});
    await kit.answer({kind:'checked',away:true,later:[3]});
    await kit.panel.say({...start,keepBlank});
    if (!keepBlank) {
      assert.equal(kit.last().kind,'stopped');
      assert.deepEqual(acts(w),[]);
      assert.equal(kit.last().code,'value');
      continue;
    }
    await kit.answer({kind:'ready',at:'back'});
    await kit.answer({kind:'ready'});
    await kit.answer({kind:'done'});
    await kit.answer({kind:'ready',at:'first'});
    assert.deepEqual(asks(kit).steps[2].values,['']);
    await kit.answer({kind:'checked'});
    await go(kit);
    assert.deepEqual(acts(w),['','first=x','go']);
  }
});

import { numberOf } from '../prototype/combined-check/web-values.mjs';
test('a changed mapped radio is skipped before the first text field (#122)',async()=>{
  const last={...chosen('last','input'),field:'radio',clue:{role:'input',type:'radio',name:'plan',id:'',form:'',label:0}};
  const command=structuredClone(plan);
  command.steps[2].mapping={kind:'radio',entries:[{source:numberOf('z'),action:'choose',option:42}]};
  const w=world(),kit=await ready(w,command,1,last);
  await kit.panel.say(start);
  assert.equal(asks(kit).action,'radio-check');
  assert.deepEqual(asks(kit).fields[0].value,{option:42});
  await kit.answer({kind:'radio-check',step:3});
  assert.deepEqual(kit.last(),{kind:'skipped',step:3,position:1});
  assert.deepEqual(acts(w),[]);
});

test('a radio checked on a later screen may be absent after returning home (#122)',async()=>{
  const last={...chosen('last','input'),field:'radio',clue:{role:'input',type:'radio',name:'plan',id:'',form:'',label:0}};
  const command=structuredClone(plan);
  command.steps[2].mapping={kind:'radio',entries:[{source:numberOf('z'),action:'choose',option:42}]};
  const w=world(),kit=await withReturn(w,command,last);
  await kit.begin(kit.home,{away:true,later:[1],radioSets:[{step:3,keys:[42]}]});
  for (const reply of [{kind:'ready',at:'back'},{kind:'ready'},{kind:'done'},{kind:'ready',at:'first'},{kind:'checked',later:[3]}]) await kit.answer(reply);
  assert.equal(asks(kit).action,'radio-check');
  assert.equal(asks(kit).fields[0].confirmed,false);
  await kit.answer({kind:'radio-check',step:0});
  await go(kit);
  assert.equal(kit.last().kind,'filled');
});
