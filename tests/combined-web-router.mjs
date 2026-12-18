// The real worker-side router (built exactly as the combined ZIP builds it) over stubbed
// Chrome APIs: what it passes on from the page to the panel, and what it refuses.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { after, test } from 'node:test';
import { buildCombinedCheck } from './combined-check-kit.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-router-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const code = await readFile(join(extension, 'combo-web-router.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(done => setImmediate(done)); };
const event = () => ({ addListener() {} });
function port(name = 'combo-web-panel') {
  const p = { name, sent: [], handlers: [], closed: false, sender: { id: 'ext', url: 'chrome-extension://ext/panel-tab.html?webTab=1&webWindow=5' } };
  p.postMessage = message => { p.sent.push(structuredClone(message)); };
  p.onMessage = { addListener: fn => p.handlers.push(fn) };
  p.onDisconnect = { addListener() {} };
  p.disconnect = () => { p.closed = true; };
  p.say = async message => { for (const fn of p.handlers) await fn(message); await settle(); };
  return p;
}
function open() {
  const page = port('combo-web-top');
  page.onMessage.addListener = fn => page.handlers.push(fn);
  const sandbox = {
    setTimeout: () => 0, clearTimeout() {}, structuredClone, Error, Array, Object, Number, Set, URL, Promise,
    chrome: {
      runtime: { id: 'ext' },
      windows: { get: async () => ({ type: 'normal' }), onFocusChanged: event() },
      tabs: { query: async () => [{ id: 1, status: 'complete', url: 'https://a.invalid/p' }], connect: () => page,
        onActivated: event(), onUpdated: event(), onDetached: event(), onRemoved: event() },
      scripting: { executeScript: async ({ files }) => files ?
        [{ frameId: 0, documentId: 'doc' }] : [{ frameId: 0, documentId: 'doc', result: 'https://a.invalid/p' }] },
      permissions: { contains: async () => true, onRemoved: event() },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const own = { windowId: 5, documentId: 'panel', tabId: 1, binding: {} };
  const panelScope = { isScopedUrl: () => true, verify: async () => own };
  const router = vm.runInContext('createComboWebRouter', sandbox)({ panelScope, isDemoBusy: () => false });
  const panel = port();
  assert.equal(router.connect(panel), true);
  return { panel, page };
}
// A connected page that is waiting for a selection.
async function selecting(role = 'click', column = '1') {
  const kit = open();
  await kit.panel.say({ action: 'bind', column, role, mark: 1 });
  assert.equal(kit.panel.sent[0]?.kind, 'bound', JSON.stringify(kit.panel.sent));
  assert.deepEqual(kit.page.sent[0], { action: 'begin', url: 'https://a.invalid/p', column, role, mark: 1 });
  return kit;
}

test('a selection without a valid mark number is refused', async () => {
  for (const mark of [undefined, 0, 100, 1.5, '1', null]) {
    const kit = open();
    await kit.panel.say({ action: 'bind', column: '1', role: 'click', mark });
    assert.deepEqual(kit.panel.sent.map(x => x.kind), ['end'], String(mark));
    assert.equal(kit.page.sent.length, 0);
  }
});

test('the router passes on a short clean name and drops anything else', async () => {
  const good = ['次へ', 'a b', 'x'.repeat(29) + '…'];
  const bad = ['', ' a', 'a ', 'a  b', 'a\nb', 'a\u202eb', 'a\u200bb', 'x'.repeat(31), 'x'.repeat(5000), 5, null, {}, ['a']];
  for (const name of [...good, ...bad]) {
    const kit = await selecting('click');
    await kit.page.say({ kind: 'mapped', column: '1', field: 'click', shape: 'button', name });
    const [, mapped] = kit.panel.sent;
    assert.equal(mapped.kind, 'mapped');
    assert.deepEqual(Object.keys(mapped).sort(), good.includes(name) ? ['column', 'field', 'kind', 'name', 'shape'] : ['column', 'field', 'kind', 'shape'],
      JSON.stringify(name));
    if (good.includes(name)) assert.equal(mapped.name, name);
  }
});

test('the router never passes on a name for page text, and only for known kinds', async () => {
  for (const [role, shape] of [['scroll', 'heading'], ['scroll', 'section'], ['scroll', 'link'], ['scroll', 'other'], ['scroll', 'unknown'],
    ['receipt', 'other'], ['key', 'button'], ['state', 'input'], ['echo', 'input']]) {
    const kit = await selecting(role);
    await kit.page.say({ kind: 'mapped', column: '1', field: role, shape, name: '本文' });
    assert.equal(kit.panel.sent[1].name, undefined, role + '/' + shape);
    assert.equal(kit.panel.sent[1].shape, ['heading', 'section', 'link', 'other', 'button', 'input'].includes(shape) ? shape : 'other');
  }
  const kit = await selecting('scroll');
  await kit.page.say({ kind: 'mapped', column: '1', field: 'scroll', shape: 'button', name: '次へ' });
  assert.equal(kit.panel.sent[1].name, '次へ');
  // Extra fields from the page are not forwarded.
  const extra = await selecting('click');
  await extra.page.say({ kind: 'mapped', column: '1', field: 'click', shape: 'button', name: 'OK', url: 'https://x.invalid/', id: 'secret' });
  assert.deepEqual(Object.keys(extra.panel.sent[1]).sort(), ['column', 'field', 'kind', 'name', 'shape']);
});

test('a new selection and a review sync need a valid mark and keep list; the sync keeps the stage', async () => {
  const kit = await selecting('click');
  await kit.page.say({ kind: 'mapped', column: '1', field: 'click', shape: 'button' });
  const keep = { inputs: [], actions: ['1'] };
  await kit.panel.say({ action: 'select', column: '2', role: 'click', repick: false, keep, mark: 0 });
  assert.equal(kit.panel.sent.at(-1).kind, 'end', 'an invalid mark ends the session');

  const again = await selecting('click');
  await again.page.say({ kind: 'mapped', column: '1', field: 'click', shape: 'button' });
  await again.panel.say({ action: 'keep', keep });
  assert.deepEqual(again.page.sent.at(-1), { action: 'keep', keep });
  await again.panel.say({ action: 'keep', keep: { inputs: [], actions: ['x'] } });
  assert.equal(again.panel.sent.at(-1).kind, 'end', 'a malformed keep list ends the session');

  const picked = await selecting('click');
  await picked.page.say({ kind: 'mapped', column: '1', field: 'click', shape: 'button' });
  await picked.panel.say({ action: 'select', column: '2', role: 'scroll', repick: false, keep, mark: 7 });
  assert.deepEqual(picked.page.sent.at(-1), { action: 'select', column: '2', role: 'scroll', repick: false, mark: 7, keep });
});

test('a sync is refused while a selection is in progress', async () => {
  const kit = await selecting('click');
  await kit.panel.say({ action: 'keep', keep: { inputs: [], actions: [] } });
  assert.equal(kit.panel.sent.at(-1).kind, 'end');
});
