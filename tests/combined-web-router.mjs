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
  p.say = async message => {
    if (name === 'combo-web-panel' && ['bind', 'restore'].includes(message.action))
      message = { workerPort: 'combo-web-worker:' + crypto.randomUUID(), ...message };
    for (const fn of p.handlers) void fn(message);
    await settle();
  };
  return p;
}
function open(url = 'https://a.invalid/p') {
  const page = port('combo-web-top');
  page.onMessage.addListener = fn => page.handlers.push(fn);
  const sandbox = {
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, structuredClone, Error, Array, Object, Number, Set, Map, URL, Promise, Date,
    chrome: {
      runtime: { id: 'ext', getURL: path => 'chrome-extension://ext/' + path,
        connect: ({ name }) => { const monitor = port(name); queueMicrotask(() => void monitor.say('ready')); return monitor; } },
      tabs: { get: async id => ({ id, status: 'complete', url }), connect: () => page,
        onUpdated: event(), onDetached: event(), onRemoved: event() },
      scripting: { executeScript: async ({ files }) => files ?
        [{ frameId: 0, documentId: 'doc' }] : [{ frameId: 0, documentId: 'doc', result: 'https://a.invalid' }] },
      permissions: { contains: async () => true, onRemoved: event() },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const own = { windowId: 5, documentId: 'panel', tabId: 1 };
  const panelScope = { isScopedUrl: () => true, verify: async () => own };
  const router = vm.runInContext('createComboWebRouter', sandbox)({ panelScope, isDemoBusy: () => false });
  const panel = port();
  assert.equal(router.connect(panel), true);
  return { panel, page };
}
// The clues the page sends with a choice. They stay in the worker.
const clue = (role, id = 'x') => ({ role, type: role === 'input' ? 'text' : role === 'click' ? 'BUTTON:submit' : 'DIV', id, name: '', label: role === 'click' ? 77 : 0 });
// A connected page that is waiting for a selection.
async function selecting(role = 'click', target = '1', url) {
  const kit = open(url);
  await kit.panel.say({ action: 'bind', target, role, mark: 1, numbers: [[1, 1]] });
  assert.equal(kit.panel.sent[0]?.kind, 'bound', JSON.stringify(kit.panel.sent));
  assert.deepEqual(kit.page.sent, [{ action: 'begin', targets: [], numbers: [[1, 1]], marks: true }, { action: 'select', id: 1, role, mark: 1 }]);
  // Answers the last command, as the page does: with its number.
  kit.answer = (message, extra = {}) => kit.page.say({ id: kit.page.sent.findLast(x => x.id)?.id, ...message, ...extra });
  kit.map = (field = role, rest = {}) => kit.answer({ kind: 'mapped', field, shape: role === 'click' ? 'button' : 'input', clue: clue(role), ...rest });
  return kit;
}
const check = (steps = [{ kind: 'input', target: 1, column: 1 }], rows = [[[1, 'a']]]) => ({ action: 'workflow', steps, rows });

test('a selection without a valid mark number is refused', async () => {
  for (const mark of [undefined, 0, 100, 1.5, '1', null]) {
    const kit = open();
    await kit.panel.say({ action: 'bind', target: '1', role: 'click', mark, numbers: [] });
    assert.deepEqual(kit.panel.sent.map(x => x.kind), ['end'], String(mark));
    assert.equal(kit.page.sent.length, 0);
  }
});

test('the router passes on a short clean name and drops anything else', async () => {
  const good = ['次へ', 'a b', 'x'.repeat(29) + '…'];
  const bad = ['', ' a', 'a ', 'a  b', 'a\nb', 'a\u202eb', 'a\u200bb', 'x'.repeat(31), 'x'.repeat(5000), 5, null, {}, ['a']];
  for (const name of [...good, ...bad]) {
    const kit = await selecting('click');
    await kit.map('click', { name });
    const [, mapped] = kit.panel.sent;
    assert.equal(mapped.kind, 'mapped');
    assert.deepEqual(Object.keys(mapped).sort(), good.includes(name) ? ['clue', 'field', 'kind', 'name', 'shape', 'target'] : ['clue', 'field', 'kind', 'shape', 'target'],
      JSON.stringify(name));
    if (good.includes(name)) assert.equal(mapped.name, name);
  }
});

test('the router never passes on a name for page text, and only for known kinds', async () => {
  for (const [role, shape] of [['scroll', 'heading'], ['scroll', 'section'], ['scroll', 'link'], ['scroll', 'other'], ['scroll', 'unknown']]) {
    const kit = await selecting(role);
    await kit.map(role, { shape, name: '本文' });
    assert.equal(kit.panel.sent[1].name, undefined, role + '/' + shape);
    assert.equal(kit.panel.sent[1].shape, ['heading', 'section', 'link', 'other', 'button', 'input'].includes(shape) ? shape : 'other');
  }
  const kit = await selecting('scroll');
  await kit.map('scroll', { shape: 'button', name: '次へ' });
  assert.equal(kit.panel.sent[1].name, '次へ');
  // Extra fields from the page are not forwarded.
  const extra = await selecting('click');
  await extra.map('click', { name: 'OK', url: 'https://x.invalid/', value: 'secret' });
  assert.deepEqual(Object.keys(extra.panel.sent[1]).sort(), ['clue', 'field', 'kind', 'name', 'shape', 'target']);
});

test('a choice without proper clues is refused, and the panel gets only what is known of the clues', async () => {
  for (const bad of [undefined, {}, clue('scroll'), { ...clue('click'), label: 0, id: '' }, { ...clue('click'), id: 5 }, { ...clue('click'), type: 'x'.repeat(41) },
    { ...clue('click'), label: '次へ' }]) {
    const kit = await selecting('click');
    await kit.map('click', { clue: bad });
    assert.equal(kit.panel.sent.at(-1).kind, 'end', JSON.stringify(bad)?.slice(0, 80));
  }
  const kit = await selecting('click');
  await kit.map('click', { clue: { ...clue('click', 'SECRET-ID'), label: 5, extra: 'SECRET-WORDS' } });
  assert.deepEqual(kit.panel.sent.at(-1).clue, { ...clue('click', 'SECRET-ID'), label: 5 });
  assert(!JSON.stringify([kit.panel.sent, kit.page.sent]).includes('SECRET-WORDS'));
  assert.deepEqual(kit.page.sent.at(-1), { action: 'targets', targets: [{ ...clue('click', 'SECRET-ID'), label: 5, mark: 1 }] });
});

test('a new selection and a review sync need a valid mark and keep list; a mark belongs to one target', async () => {
  const keep = { inputs: [], actions: ['1'] };
  const next = { action: 'select', target: '2', role: 'scroll', repick: false, keep, mark: 7 };
  for (const bad of [{ ...next, mark: 0 }, { ...next, mark: 1 }, { ...next, repick: true }, { ...next, keep: { inputs: [], actions: ['9'] } },
    { action: 'keep', keep: { inputs: [], actions: ['x'] } }]) {
    const kit = await selecting('click');
    await kit.map();
    await kit.panel.say(bad);
    assert.equal(kit.panel.sent.at(-1).kind, 'end', JSON.stringify(bad));
  }
  const kit = await selecting('click');
  await kit.map();
  await kit.panel.say(next);
  assert.deepEqual(kit.page.sent.at(-1), { action: 'select', id: 2, role: 'scroll', mark: 7 });
  await kit.answer({ kind: 'mapped', field: 'scroll', shape: 'section', clue: clue('scroll', 'y') });
  await kit.panel.say({ action: 'keep', keep: { inputs: [], actions: ['2'] } });
  assert.deepEqual(kit.page.sent.at(-1).targets.map(x => x.mark), [7], 'a deleted step is forgotten');
});

test('the numbers for the marks are taken at any time, go to each page that follows, and must be right', async () => {
  const kit = await selecting('click');
  await kit.panel.say({ action: 'numbers', numbers: [[1, 3], [4, 0]] }); // While choosing.
  assert.deepEqual(kit.page.sent.at(-1), { action: 'numbers', numbers: [[1, 3], [4, 0]] });
  await kit.map();
  assert.equal(kit.panel.sent.at(-1).kind, 'mapped', 'the selection goes on');
  const most = Array.from({ length: 25 }, (_, i) => [i + 1, i]);
  await kit.panel.say({ action: 'numbers', numbers: most });
  assert.deepEqual(kit.page.sent.at(-1).numbers, most);
  assert.notEqual(kit.panel.sent.at(-1).kind, 'end');
  for (const numbers of [undefined, {}, [[1]], [[1, 1, 1]], [[0, 1]], [[100, 1]], [[1, -1]], [[1, 25]], [[1, '1']], [[1, 1], [1, 2]], [null],
    Array.from({ length: 26 }, (_, i) => [i + 1, 1])]) {
    const other = await selecting('click'), sent = other.page.sent.length;
    await other.panel.say({ action: 'numbers', numbers });
    assert.equal(other.panel.sent.at(-1).kind, 'end', JSON.stringify(numbers));
    assert.equal(other.page.sent.length, sent);
    const early = open();
    await early.panel.say({ action: 'bind', target: '1', role: 'click', mark: 1, numbers });
    assert.deepEqual(early.panel.sent.map(x => x.kind), ['end']);
  }
});

test('a sync is refused while a selection is in progress', async () => {
  const kit = await selecting('click');
  await kit.panel.say({ action: 'keep', keep: { inputs: [], actions: [] } });
  assert.equal(kit.panel.sent.at(-1).kind, 'end');
});

const two = [{ kind: 'input', target: 1, column: 1 }, { kind: 'click', target: '2' }];
async function inputAndClick() {
  const kit = await selecting('input', 1);
  await kit.map('text');
  await kit.panel.say({ action: 'select', target: '2', role: 'click', repick: false, mark: 2, keep: { inputs: [1], actions: [] } });
  await kit.answer({ kind: 'mapped', field: 'click', shape: 'button', clue: clue('click', 'go') });
  return kit;
}
test('a problem found by the check returns to the settings; only places that were checked are passed on', async () => {
  for (const [sent, passed] of [[{ code: 'value', position: 1, step: 1 }, { code: 'value', step: 1, position: 1, columnId: 1 }],
    [{ code: 'value', position: 2, step: 1, text: 'x' }, { code: 'value', step: 1 }], [{ code: 'target', step: 2, why: 'many' }, { code: 'target', step: 2, why: 'many' }],
    [{ code: 'target', step: 3, why: 'words of the page' }, { code: 'target' }]]) {
    const kit = await inputAndClick();
    await kit.panel.say(check(two));
    assert.deepEqual(kit.page.sent.at(-1).steps.map(x => [x.target.mark, x.values]), [[1, ['a']], [2, undefined]]);
    await kit.answer({ kind: 'refused', ...sent });
    assert.deepEqual(kit.panel.sent.at(-1), { kind: 'refused', ...passed });
    await kit.panel.say({ action: 'fill', position: 1 });
    assert.equal(kit.panel.sent.at(-1).kind, 'end', 'nothing can be started without a passed check');
    assert(!kit.page.sent.some(x => x.action === 'ready' || x.action === 'act'));
  }
  // A step whose target was never chosen does not even reach the page.
  const kit = await selecting('input', 1);
  await kit.map('text');
  await kit.panel.say(check(two));
  assert.deepEqual(kit.panel.sent.at(-1), { kind: 'refused', code: 'target', step: 2 });
});

test('what the check tells about overwriting and later pages is only ever numbers', async () => {
  for (const odd of ['3', -1, 1.5, 31, null, undefined, { value: 'x' }]) {
    const kit = await selecting('input', 1);
    await kit.map('text');
    await kit.panel.say(check());
    await kit.answer({ kind: 'checked', overwrite: odd, later: [odd], blocked: odd });
    assert.deepEqual(kit.panel.sent.at(-1), { kind: 'checked', path: '/p', overwrite: 0, later: [], blocked: [] });
  }
  const kit = await inputAndClick();
  await kit.panel.say(check(two));
  await kit.answer({ kind: 'checked', overwrite: 1, later: [2, 3], blocked: [1] });
  assert.deepEqual(kit.panel.sent.at(-1), { kind: 'checked', path: '/p', overwrite: 1, later: [2], blocked: [1] });
});

test('the panel learns when reopening would require more than the path', async () => {
  for (const tail of ['?choice=TEST', '#test']) {
    const kit = await selecting('input', 1, 'https://a.invalid/p' + tail);
    await kit.map('text');
    await kit.panel.say(check());
    await kit.answer({ kind: 'checked' });
    assert.deepEqual(kit.panel.sent.at(-1), { kind: 'checked', path: '/p', canReopen: false, overwrite: 0, later: [], blocked: [] });
  }
});

test('going back to the settings does not wait for the page; its late answers are ignored', async () => {
  const kit = await selecting('input', 1);
  await kit.map('text');
  await kit.panel.say(check());
  const { id } = kit.page.sent.at(-1);
  await kit.panel.say({ action: 'reset' });
  assert.deepEqual(kit.page.sent.at(-1), { action: 'reset' });
  assert.deepEqual(kit.panel.sent.at(-1), { kind: 'reset' });
  const before = kit.panel.sent.length;
  await kit.page.say({ kind: 'checked', id, overwrite: 0 }); // Sent before the page saw the stop.
  assert.equal(kit.panel.sent.length, before);
  await kit.panel.say(check([{ kind: 'input', target: 1, column: 2 }], [[[2, 'b']]]));
  assert.deepEqual(kit.page.sent.at(-1).steps, [{ target: { ...clue('input'), mark: 1 }, values: ['b'] }], 'the target uses the value of its new column');
});

test('a row can be started once and only in order', async () => {
  for (const position of [3, 0, '1']) { // A row may be passed over (its value does not fit).
    const kit = await selecting('input', 1);
    await kit.map('text');
    await kit.panel.say(check(undefined, [[[1, 'a']], [[1, 'b']]]));
    await kit.answer({ kind: 'checked' });
    await kit.panel.say({ action: 'fill', position });
    assert.equal(kit.panel.sent.at(-1).kind, 'end');
    assert(!kit.page.sent.some(x => x.action === 'act'));
  }
});

test('rows whose values do not fit are passed on as places only, and no row can be started twice', async () => {
  const kit = await selecting('input', 1);
  await kit.map('text');
  await kit.panel.say(check(undefined, [[[1, 'a']], [[1, 'b']], [[1, 'c']]]));
  await kit.answer({ kind: 'checked', bad: [{ position: 1, step: 1, text: 'SECRET' }, { position: 4, step: 1 }, { position: 2, step: 9 }, null] });
  assert.deepEqual(kit.panel.sent.at(-1).bad, [{ position: 1, step: 1 }]);
  await kit.panel.say({ action: 'fill', position: 2 });
  await kit.answer({ kind: 'ready' });
  await kit.answer({ kind: 'done', reshaped: 0 });
  assert.deepEqual(kit.panel.sent.at(-1), { kind: 'filled', position: 2, changed: 0 });
  await kit.panel.say({ action: 'fill', position: 2 });
  assert.equal(kit.panel.sent.at(-1).kind, 'end');
});

test('resuming before the return click checks the first target again', async () => {
  for (const at of ['first', 'back', 'many']) {
    const kit = await inputAndClick();
    await kit.panel.say({ ...check(undefined, [[[1, 'a']], [[1, 'b']]]), home: { how: 'button', back: '2' } });
    await kit.answer({ kind: 'checked' });
    await kit.panel.say({ action: 'fill', position: 1 });
    await kit.answer({ kind: 'ready' });
    await kit.answer({ kind: 'done' });
    await kit.panel.say({ action: 'fill', position: 2 });
    assert.equal(kit.page.sent.at(-1).action, 'home');
    await kit.answer({ kind: 'ready', at: 'back' });
    assert.equal(kit.page.sent.at(-1).target.mark, 2);
    await kit.panel.say({ action: 'pause' });
    await kit.answer({ kind: 'ready' });
    assert.deepEqual(kit.panel.sent.at(-1), { kind: 'paused', position: 2 });
    await kit.panel.say({ action: 'resume' });
    const lookup = kit.page.sent.at(-1);
    assert.equal(lookup.action, 'home');
    assert.equal(lookup.first.mark, 1);
    assert.equal(lookup.unique, true);
    if (at === 'many') {
      await kit.answer({ kind: 'stuck', why: 'many' });
      assert.equal(kit.panel.sent.at(-1).code, 'many');
    } else {
      await kit.answer({ kind: 'ready', at });
      if (at === 'back') {
        assert.equal(kit.page.sent.at(-1).target.mark, 2);
        await kit.answer({ kind: 'ready' });
        await kit.answer({ kind: 'done' });
        assert.equal(kit.page.sent.at(-1).action, 'home');
        await kit.answer({ kind: 'ready', at: 'first' });
      }
      assert.equal(kit.page.sent.at(-1).target.mark, 1);
    }
    assert.equal(kit.page.sent.filter(x => x.action === 'act' && x.target.mark === 2).length, at === 'back' ? 1 : 0);
  }
});

test('up to 2000 rows are taken, one more is refused', async () => {
  for (const [count, ok] of [[2000, true], [2001, false]]) {
    const kit = await selecting('input', 1);
    await kit.map('text');
    await kit.panel.say(check(undefined, Array.from({ length: count }, () => [[1, 'a']])));
    assert.equal(kit.page.sent.at(-1).action === 'check' && kit.page.sent.at(-1).rows === count, ok);
    if (!ok) assert.equal(kit.panel.sent.at(-1).kind, 'refused');
  }
});

test('the page never ends a check by itself', async () => {
  const kit = await selecting('click');
  await kit.map();
  await kit.panel.say(check([{ kind: 'click', target: '1' }], [[]]));
  await kit.answer({ kind: 'checked' });
  const before = kit.panel.sent.length;
  await kit.page.say({ kind: 'reset' });
  assert.equal(kit.panel.sent.length, before);
});
