// Real panel, adapter and workflow UI over a minimal DOM. The worker and page are
// simulated; the unpacked ZIP test covers the actual router and page script.
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { memory } from './memory-storage.mjs';
import { reasonTexts } from '../prototype/combined-check/web-reasons.mjs';
import { acceptPlansFile, plansFile } from '../prototype/combined-check/web-plans.mjs';

const kit = await mkdtemp(join(tmpdir(), 'csvbroin-web-panel-'));
after(() => rm(kit, { recursive: true, force: true }));
const prototype = new URL('../prototype/combined-check/', import.meta.url);
for (const name of ['web-panel.mjs', 'web-preflight.mjs', 'web-preview.mjs', 'web-target-name.mjs', 'web-reload.mjs', 'web-workflow.mjs', 'web-outcome-view.mjs', 'web-results.mjs', 'web-run-view.mjs',
  'web-values.mjs', 'web-plan-columns.mjs', 'web-plans.mjs', 'web-store.mjs', 'web-saved.mjs', 'web-screen.mjs', 'web-step-view.mjs', 'web-reasons.mjs', 'web-table.mjs', 'web-tutorial.mjs', 'workflow-adapter.mjs', 'workflow-ui.mjs'])
  await copyFile(new URL(name, prototype), join(kit, name));
await writeFile(join(kit, 'data.mjs'), `
const table = () => globalThis.csvbroinTestTable;
export const setWebTableLocked = on => { document.tableLocked = on; };
export const openWebTable = () => { if (!document.tableLocked) document.tableOpened = (document.tableOpened ?? 0) + 1; };
export const setWebReplace = handler => { globalThis.csvbroinTestReplace = handler; };
export const setWebNote = note => { globalThis.csvbroinTestNote = note; };
export const scenarioTableView = () => table() && ({ generation: table().generation, header: table().header,
  columns: table().columns.slice(), rows: table().header ? [{ values: table().names.slice() }] : [] });
// table().list: the data rows { id, values, revision }. table().at: the one in view.
const show = at => { if (!table().list[at]) return false; table().at = at; globalThis.csvbroinTestChanged(); return true; };
export const webRunRows = all => table().list.slice(table().at, all ? undefined : table().at + 1).map(({ id, values, revision = 0 }, i) =>
  ({ id, number: table().at + i + 1, revision, columns: table().columns.slice(), values: values.slice() }));
export const webRowIds = () => (table()?.list ?? []).map(row => row.id);
export const focusWebDataCell = () => true;
export const webCheckSource = () => {
  const original=table();
  return !original?.list ? null : {generation:original.generation, current:()=>original===table(),
    columns:original.columns, length:original.list.length, read:i=>original.list[i], revision:()=>0};
};
export const webMarkRun = () => { globalThis.csvbroinTestRan = true; };
export const webRetry = { possible: () => Boolean(globalThis.csvbroinTestRetry), run() { globalThis.csvbroinTestRetry(); } };
export const webRowInfo = () => table() && ({ id: table().list[table().at].id, row: table().at + 1, rows: table().list.length, values: table().list[table().at].values.slice() });
export const webMoveRow = by => show(table().at + by);
export const webShowRow = id => { const at = table().list.findIndex(row => row.id === id); return at === table().at || show(at); };
`);

class Element {
  constructor(ownerDocument, tagName) {
    Object.assign(this, { ownerDocument, tagName, children: [], attrs: {}, dataset: {}, classList: { contains(){return false;}, add() {}, remove() {}, toggle() {} },
      textContent: '', value: '', disabled: false, hidden: false, checked: false });
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  removeAttribute(name) { delete this.attrs[name]; }
  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}
// An event of Chrome. fire: Chrome tells everyone who listens.
const event = () => { const heard = []; return { addListener(fn) { heard.push(fn); }, fire(...args) { for (const fn of heard) fn(...args); } }; };
// What the confirmation shows: one line for each step, sentence and heading.
const textOf = node => node.className === 'workflow-number' ? '' : node.children.length ? node.children.map(textOf).join(['li', 'p', 'span'].includes(node.tagName) ? '' : '\n') : node.textContent;
const sheet = ui => textOf(ui.$('webPreview'));
// The result of the row in view, as its two lines.
const own = ui => ui.$('webRowResult').hidden ? '' : ui.$('webRowState').textContent + '\n' + ui.$('webRowReason').textContent;
// The lines folded in under 「修正方法を見る」, or none.
const folded = node => node.hidden ? [] : descendants(node).filter(x => x.tagName === 'li').map(x => x.textContent);
const descendants = node => [node, ...(node.children ?? []).flatMap(descendants)];
let loads = 0;

let nextRow = 1000;
const listOf = rows => rows.map(values => ({ id: ++nextRow, values }));
// The first column of the real table: one cell for each row on its page of twelve rows.
function grid(document) {
  const node = new Element(document, 'table');
  let cells = [], of = null;
  node.querySelectorAll = () => {
    const { list, at } = globalThis.csvbroinTestTable ?? { list: [], at: 0 }, from = Math.floor(at / 12) * 12, key = list.slice(from, from + 12).map(row => row.id).join();
    if (of !== key) {
      of = key;
      cells = ['900', ...key.split(',')].map(row => { // 900: the header row.
        const cell = new Element(document, 'th');
        cell.dataset.row = row;
        cell.querySelector = () => cell.children[0] ?? null;
        return cell;
      });
    }
    return cells;
  };
  return node;
}
// storage: what the browser kept. url: the page in the panel's own tab. table: false for none yet.
async function open(data = [['SAMPLE-A', 'SAMPLE-B']], { storage = memory(), url = null, table = true, allowed = true } = {}) {
  const ids = new Map(), listeners = new Map();
  globalThis.csvbroinTestReplace = null;
  globalThis.csvbroinTestTable = { generation: 1, header: true, columns: [17, 21], names: ['品名', '地区'],
    at: 0, list: listOf(data) };
  if (!table) globalThis.csvbroinTestTable = null;
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  if (url) globalThis.location = { search: '?webTab=1&webWindow=5' }; else delete globalThis.location;
  const tab = { id: 1, status: 'complete', url }, updated = [];
  globalThis.csvbroinTestChanged = () => listeners.get('csv-changed')?.();
  let nextColumn = 30;
  const document = {
    tableLocked: false,
    createElement: tag => new Element(document, tag),
    body: new Element(null, 'body'),
    getElementById(id) {
      if (!ids.has(id)) ids.set(id, id === 'grid' ? grid(document) : new Element(document, 'div'));
      return ids.get(id);
    },
    addEventListener(type, fn) { listeners.set(type, fn); },
  };
  const $ = id => document.getElementById(id);
  $('webMarkSeconds').value = '30'; // As the page has it.
  // The page keeps what it was told to keep, like web-surface.js.
  const page = { inputs: new Map(), actions: new Map(), marks: new Map(), numbers: new Map(), pending: null, sent: [], receive: null };
  const reply = message => { if (message.kind === 'end') page.pending = null; page.receive(message); };
  const slots = role => role === 'input' ? page.inputs : page.actions;
  Object.assign(globalThis, {
    document,
    window: { addEventListener() {} },
    Option: class { constructor(textContent, value) { Object.assign(this, { textContent, value }); } },
    chrome: {
      tabs: { get: async () => ({ ...tab }), onUpdated: { addListener: fn => updated.push(fn) } },
      // As in Chrome, a permission that is taken back is told to the panel also when the panel did it.
      permissions: { contains: async () => allowed, request: async () => true, onRemoved: event(),
        remove: async () => { allowed = false; chrome.permissions.onRemoved.fire(); return true; } },
      runtime: { id: 'ext', getURL: path => 'chrome-extension://ext/' + path, onConnect: event(),
        connect: () => page.port = ({
        onDisconnect: event(), onMessage: { addListener(fn) { page.receive = fn; } }, disconnect() { page.closed = true; },
        postMessage(message) {
          page.sent.push(message);
          if (message.numbers) page.numbers = new Map(message.numbers);
          if (['bind', 'select', 'keep'].includes(message.action)) {
            for (const [name, map] of [['inputs', page.inputs], ['actions', page.actions]])
              for (const key of [...map.keys()]) if (message.keep && !message.keep[name].includes(key)) {
                map.delete(key);
                page.marks.delete(name + ':' + key);
              }
            if (message.action !== 'keep') page.pending = message;
          }
          if (message.action === 'restore') for (const { role, target, mark, clue } of message.targets) {
            slots(role).set(target, 'saved-' + (clue.id || clue.name));
            page.marks.set((role === 'input' ? 'inputs' : 'actions') + ':' + target, { element: clue.id, mark });
          }
          if (['bind', 'restore'].includes(message.action) && !page.silent) {
            const port = page.workerPort = { name: message.workerPort, sender: { id: 'ext', url: 'chrome-extension://ext/worker.js' },
              onDisconnect: event(), sent: [], postMessage(value) { this.sent.push(value); }, disconnect() { this.closed = true; } };
            chrome.runtime.onConnect.fire(port);
            assert.deepEqual(port.sent, ['ready']);
            reply({ kind: 'bound', origin: page.origin ?? 'https://combo-b.csvbroin.invalid', path: '/entry' });
          }
          if (message.action === 'cancel-pick') { page.pending = null; reply({ kind: 'pick-cancelled' }); }
          if (message.action === 'reset') reply({ kind: 'reset' });
          if (message.action === 'halt' && page.halted) reply({ kind: 'stopped', ...page.halted });
        },
      }) },
    },
  });
  const query = '?load=' + ++loads;
  await import(pathToFileURL(join(kit, 'web-panel.mjs')).href + query);
  const { connectWorkflowUI } = await import(pathToFileURL(join(kit, 'workflow-adapter.mjs')).href);
  const { scenarioTableView, webRowInfo } = await import(pathToFileURL(join(kit, 'data.mjs')).href);
  const root = document.createElement('section');
  connectWorkflowUI(root, window.csvbroinComboWorkflow, { readContext: () => ({ table: scenarioTableView(), record: webRowInfo() }) });
  await new Promise(done => setImmediate(done)); // The panel has looked at its tab.

  const all = () => descendants(root);
  // The buttons of the steps are on the edit screen. From the result of a run it is one press away, on the button
  // that leads there: it has to be there, and what the user does next is the same as before that screen (#94).
  const onSteps = ['＋追加', '実行', '1行だけ試す', '最後まで実行', '次の行から続ける', 'この行をやり直す'];
  const toSteps = () => {
    if (document.body.dataset.screen === 'start') $('webSkip').onclick(); // Before there is a table, the same.
    if (document.body.dataset.screen === 'result') all().find(x => x.dataset.action === 'edit')?.onclick();
  };
  const button = name => {
    if (onSteps.includes(name)) toSteps();
    return all().find(x => x.tagName === 'button' && x.textContent === name);
  };
  // Anything else the user does first ends a selection that adding a step started.
  const settle = target => {
    if (page.pending && target !== '対象選択を取り消す' && target?.textContent !== '対象選択を取り消す')
      button('対象選択を取り消す') ? press('対象選択を取り消す') : null;
  };
  const press = target => {
    settle(target);
    const control = typeof target === 'string' ? button(target) : target;
    assert(control, 'missing control: ' + target);
    assert.equal(control.disabled, false, 'disabled control: ' + control.textContent);
    control.onclick();
  };
  // One row of the list. Its controls are in it only while it is open: asking for one opens the row.
  const steps = () => all().filter(x => x.className === 'workflow-step');
  const opened = index => {
    const item = steps()[index];
    if (!descendants(item).some(x => x.className === 'workflow-step-body')) descendants(item).find(x => x.dataset.workflowSelected !== undefined).onclick();
    return descendants(steps()[index]);
  };
  const rows = () => steps().map((item, index) => {
    const parts = descendants(item), find = test => opened(index).find(test);
    return { item, name: parts.find(x => x.dataset.workflowSelected !== undefined),
      get pick() { return find(x => x.dataset.workflowPick !== undefined); }, get remove() { return find(x => x.dataset.workflowDelete !== undefined); },
      get select() { return find(x => x.tagName === 'select'); }, get up() { return find(x => x.textContent === '↑上'); },
      get down() { return find(x => x.textContent === '↓下'); }, parts };
  });
  let current = 0; // The row the next action is about.
  const asked = [];
  const ui = {
    storage, tab, go: async next => { Object.assign(tab, next); for (const fn of updated) fn(1, { status: tab.status }); await new Promise(done => setImmediate(done)); },
    asked, keydown: event => listeners.get('keydown')(event),
    // Another table replaces the one on screen, as the data screen does it: new column ids.
    load(rows, { header = true, edited = false } = {}) {
      const install = () => {
        globalThis.csvbroinTestTable = { generation: (globalThis.csvbroinTestTable?.generation ?? 0) + 1, header,
          columns: rows[0].map(() => ++nextColumn), names: rows[0], at: 0, list: listOf(rows.slice(header ? 1 : 0)) };
        listeners.get('csv-changed')();
      };
      if (!globalThis.csvbroinTestTable) return install(); // As the data screen does it.
      (globalThis.csvbroinTestReplace ?? (next => next.install()))({ values: rows, header, edited, install,
        ask: action => asked.push(action) });
    },
    installed: () => globalThis.csvbroinTestTable.generation > 1,
    dialog: () => $('webReplace').open ? $('webReplaceText').textContent : '',
    answer(name) { $('webReplace' + name).onclick(); },
    // Which settings are on screen: the CSV column belongs to the step.
    settings: () => ({ column: all().some(x => x.tagName === 'select'), runs: ['実行', '1行だけ試す', '最後まで実行'].filter(button) }),
    table: () => globalThis.csvbroinTestTable,
    status: () => $('webStatus').textContent,
    $, page, press, button, reply, rows, all,
    // The ways a connection is lost without a word from the worker: the worker was stopped, the permission was taken
    // back in Chrome, or with the button of the panel.
    lose: {
      port() { page.port.onDisconnect.fire(); },
      worker() { page.workerPort.onDisconnect.fire(); },
      async permission() { await chrome.permissions.remove(); await new Promise(done => setImmediate(done)); },
      revoke: () => $('webRevoke').onclick(),
    },
    // Each row as the list said it before the redesign: kind｜target ← column.
    list: () => rows().map(({ name }) => {
      const label = name.attrs['aria-label'], [, summary, kind, target] = /^\d+：(.*?)（(入力|クリック|スクロール|待機)｜(.*)）$/.exec(label), inner = kind + '｜' + target;
      const column = / → /.test(summary) ? summary.split(' → ')[0].replace(/^(\S+列) /, '$1：') : null;
      return inner + (inner.startsWith('入力｜') || column ? ' ← ' + (column ?? '') : '');
    }),
    select: index => { current = index; },
    pickAgain: () => { ui.cancel(); press(rows()[current].pick); },
    remove: () => { ui.cancel(); press(rows()[current].remove); },
    // The button that runs one row, or the steps alone where there is no input.
    runName: () => ['実行', '1行だけ試す', 'この行をやり直す'].find(button),
    // While a check or a run is under way there is no such button.
    active: () => ui.runName() ? '操作設定' : '実行前確認',
    text: () => all().map(x => x.textContent).join('\n'),
    column(index) {
      const { select } = rows()[current];
      select.value = index === null ? '' : String(index);
      select.onchange();
    },
    // Adding starts the selection at once: the next click on the page sets the target.
    add(kind, column) {
      press('＋追加');
      press(all().find(x => x.dataset.workflowKind === kind));
      current = rows().length - 1;
      if (column !== undefined) { ui.cancel(); ui.column(column); }
    },
    cancel() { if (page.pending) press('対象選択を取り消す'); },
    point(element, field, info = {}) { // The user clicks an element on the simulated page.
      const { role, target, mark } = page.pending;
      page.pending = null;
      slots(role).set(target, element);
      page.marks.set((role === 'input' ? 'inputs' : 'actions') + ':' + target, { element, mark });
      reply({ kind: 'mapped', target, field: field ?? (role === 'input' ? 'text' : role), ...info });
    },
    // What the page writes beside each simulated element: the place of its step, 0 for the way back. Without one it shows no mark.
    labels: () => [...page.marks.values()].filter(x => page.numbers.has(x.mark)).map(x => x.element + '=' + page.numbers.get(x.mark)).sort(),
    // The mark that tells each simulated element apart, in the order they were chosen.
    shown: () => [...page.marks.values()].map(x => x.element + '=' + x.mark).sort(),
    reject(why) {
      const { target } = page.pending;
      page.pending = null;
      reply({ kind: 'rejected', target, ...(why ? { why } : {}) });
    },
    choose(element, field, info) { if (!page.pending) ui.pickAgain(); ui.point(element, field, info); },
    // Elements the page would operate on, in order, for the last prepare command.
    prepared() {
      const command = page.sent.findLast(x => x.action === 'workflow');
      const cells = new Map(command.rows[0]);
      return command.steps.map(step => step.kind === 'wait' ? 'wait' : step.kind === 'input' ?
        page.inputs.get(step.target) + '=' + cells.get(step.column) : step.kind + ':' + page.actions.get(step.target));
    },
    prepares: () => page.sent.filter(x => x.action === 'workflow').length,
  };
  return ui;
}
// One press checks the steps and the page. The simulated page finds nothing wrong.
function review(ui, overwrite = 0, name = ui.runName()) {
  const before = ui.prepares();
  ui.press(name);
  assert.equal(ui.prepares(), before + 1, ui.$('webStatus').textContent);
  assert.equal(ui.active(), '実行前確認');
  ui.reply({ kind: 'checked', overwrite });
  assert.equal(ui.$('webStart').disabled, false);
}

test('re-picking a click or scroll step uses only the last target', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('old-button');
  ui.choose('new-button');
  ui.add('scroll');
  ui.choose('old-place');
  ui.choose('new-place');
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:new-button', 'scroll:new-place']);
  assert.deepEqual([...ui.page.actions.values()], ['new-button', 'new-place'], 'the page must forget replaced targets');
});

test('an input step can be re-picked; two input steps can share a column and keep their targets', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('old-field');
  ui.choose('new-field', 'textarea');
  assert.deepEqual(ui.list(), ['入力｜複数行入力欄 ← A列：品名']);
  ui.add('fill');
  ui.choose('second-field');
  assert.deepEqual(ui.list()[1], '入力｜入力欄 ← B列：地区', 'the next step takes the next column');
  ui.select(1);
  ui.column(0);
  assert.deepEqual(ui.list(), ['入力｜複数行入力欄 ← A列：品名', '入力｜入力欄 ← A列：品名']);
  review(ui);
  assert.deepEqual(ui.prepared().sort(), ['new-field=SAMPLE-A', 'second-field=SAMPLE-A']);
});

test('a cancelled or rejected re-pick keeps the former target and says so', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('kept-button');
  const before = ui.list();
  ui.pickAgain();
  ui.press('対象選択を取り消す');
  assert.match(ui.text(), /取り消しました。以前に選んだ対象のまま/);
  assert.deepEqual(ui.list(), before);
  ui.pickAgain();
  ui.reject();
  assert.match(ui.text(), /選べないか、もう選んであります。.*以前に選んだ対象のまま/);
  assert.deepEqual(ui.list(), before);
  assert(ui.page.pending, 'choosing goes on: the next click on the page must not operate it');
  assert.equal(ui.page.sent.at(-1).repick, true);
  ui.press('対象選択を取り消す');
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:kept-button']);
});

test('a deleted step is never checked or run, and its element and column are free again', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('click');
  ui.choose('button');
  review(ui);
  ui.press('戻って修正する');
  ui.select(0);
  ui.remove();
  ui.$('webStart').onclick(); // The former control, without reviewing the change.
  assert(!ui.page.sent.some(x => x.action === 'fill'), 'what was not reviewed must not run');
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:button']);

  const again = await open();
  again.add('fill', 0);
  again.choose('field');
  again.remove();
  again.add('fill', 0);
  again.pickAgain();
  assert.equal(again.page.inputs.size, 0, 'the page must release the deleted step before the next selection');
  again.point('field');
  review(again);
  assert.deepEqual(again.prepared(), ['field=SAMPLE-A']);
});

test('changing the CSV column keeps the chosen field; a blank column blocks the run', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  review(ui);
  ui.press('戻って修正する');
  ui.column(1);
  assert.deepEqual(ui.list(), ['入力｜入力欄 ← B列：地区']);
  review(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-B']);
  ui.press('戻って修正する');
  ui.column(null);
  assert.equal(ui.button(ui.runName()).disabled, true);
  assert.equal(ui.rows()[0].pick.disabled, true);
});

test('steps stay in the confirmed order after a step in the middle is re-picked', async () => {
  const ui = await open();
  for (const name of ['first', 'second', 'third']) { ui.add('click'); ui.choose(name); }
  ui.select(1);
  ui.choose('second-again');
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:first', 'click:second-again', 'click:third']);
});

test('after a stop the steps remain, ask for re-selection, and work again', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('click');
  ui.choose('button');
  ui.$('webRelease').onclick();
  assert.equal(ui.active(), '操作設定');
  assert.deepEqual(ui.list(), ['入力｜選び直しが必要 ← A列：品名', 'クリック｜選び直しが必要']);
  assert.equal(ui.button(ui.runName()).disabled, true);
  assert.match(ui.text(), /選び直しが必要な手順：1、2/);
  ui.page.inputs.clear(); ui.page.actions.clear(); // A new connection starts empty.
  ui.select(1);
  ui.choose('button');
  assert.match(ui.text(), /選び直しが必要な手順：1。/);
  ui.select(0);
  ui.choose('field');
  review(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-A', 'click:button']);
});

test('a refused review always gives a reason', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.$('webRelease').onclick();
  window.csvbroinComboWorkflow.review([{ id: 'workflow-1', kind: 'click' }]);
  assert.match(ui.text(), /選び直しが必要な手順：1。/);
  assert.match(ui.$('webStatus').textContent, /対象がまだ選ばれていません。各手順の「選ぶ」を押してください。/);
});

test('two presses run one row: the check shows target, row and values at once, then the start', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field', 'text', { shape: 'input', name: '品名' });
  ui.press(ui.runName());
  assert.deepEqual([ui.active(), ui.$('webPreview').hidden, ui.$('webStart').disabled], ['実行前確認', true, true], 'not before the page was checked');
  ui.reply({ kind: 'checked', overwrite: 2 });
  assert.match(sheet(ui), /^対象のサイト：https:.*\n実行する行：1行目だけ\n注意\nすでに値が入っている欄が2件あります。上書きします。\n1：入力｜A列 品名 → 品名：SAMPLE-A$/);
  ui.$('webStart').onclick();
  assert.deepEqual(ui.page.sent.at(-1), { action: 'fill', position: 1 });
  ui.reply({ kind: 'filled', position: 1 });
  assert.match(ui.$('webStatus').textContent, /指定した各行を転記しました/);

  const empty = await open();
  empty.add('fill', 0);
  empty.choose('field');
  review(empty);
  assert.doesNotMatch(sheet(empty), /上書き/);
});

test('going back to the settings after the check keeps every target; the data can be opened again', async () => {
  const ui = await inputAndSend(), shown = ui.shown(), list = ui.list();
  assert.equal(document.tableLocked, false, 'the data can be opened while setting up');
  review(ui);
  assert.equal(document.tableLocked, true);
  ui.press('戻って修正する');
  assert.equal(ui.page.sent.at(-1).action, 'reset');
  assert.deepEqual([ui.active(), ui.list(), ui.shown()], ['操作設定', list, shown]);
  assert.deepEqual([document.tableLocked, ui.$('webStart').disabled, ui.$('webPreview').hidden], [false, true, true]);
  ui.select(1);
  ui.choose('other-button');
  review(ui);
  assert([...ui.page.actions.values()].includes('other-button'));
});

test('a problem found by the check names the step and the cell, and loses no target', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.add('fill', 1);
  ui.choose('field');
  const list = ui.list();
  for (const [answer, text, cell] of [[{ code: 'value', position: 1, step: 2, columnId: 21 }, /1行目・B列：手順2：文字数/, true],
    [{ code: 'target', step: 2, why: 'many' }, /^手順2：対象が複数あり、1つに決められません。/m, false], [{ code: 'target', step: 1 }, /^手順1：対象が見つからない/m, false]]) {
    ui.press(ui.runName());
    ui.reply({ kind: 'refused', ...answer });
    assert.match(ui.text(), text);
    assert.equal(Boolean(ui.button('該当セルへ戻る')), cell);
    assert.equal(ui.$('webStart').disabled, true);
    assert.deepEqual([ui.active(), ui.list(), ui.rows()[0].pick.disabled], ['操作設定', list, false]);
  }
  ui.press(ui.runName());
  ui.reply({ kind: 'refused', code: 'value', position: 1, step: 2, columnId: 21 });
  ui.press('該当セルへ戻る');
  assert.deepEqual([ui.active(), ui.list()], ['操作設定', list], 'the same targets wait while the cell is corrected');
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:button', 'field=SAMPLE-B']);
  ui.$('webCancel').onclick();
  ui.press(ui.runName());
  ui.reply({ kind: 'refused', code: 'value', position: 1, step: 2, columnId: 21 });
  ui.rows()[0].down; // Opens the row.
  ui.press('後に追加');
  ui.press(ui.all().find(x => x.dataset.workflowKind === 'wait'));
  assert.equal(ui.button('該当セルへ戻る'), undefined, 'inserting a step clears the check for the former order');
});

test('nothing can be edited while the page is checked or operated, but it can be stopped; a normal end keeps the targets', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.press(ui.runName());
  assert.equal(ui.button('戻って修正する'), undefined, 'a control that cannot work must not be shown');
  assert.equal(ui.button('＋追加'), undefined);
  assert.equal(ui.rows()[0].pick.disabled, true);
  assert.equal(ui.$('webCancel').disabled, false);
  ui.reply({ kind: 'checked', overwrite: 0 });
  ui.$('webStart').onclick();
  assert.equal(ui.active(), '実行前確認');
  assert.equal(ui.button('戻って修正する'), undefined);
  assert.equal(ui.$('webCancel').disabled, false);
  ui.reply({ kind: 'filled', position: 1 });
  assert.match(ui.$('webStatus').textContent, /ページで結果を確認してください。.*選んだ対象は残っています/);
  assert.equal(ui.page.sent.at(-1).action, 'reset');
  assert.deepEqual(ui.list(), ['クリック｜ボタン']);
  assert.equal(ui.page.closed, undefined);
  review(ui); // And again, without choosing anything.
  assert.deepEqual(ui.prepared(), ['click:button']);

  const stopped = await open();
  stopped.add('click');
  stopped.choose('button');
  review(stopped);
  stopped.$('webStart').onclick();
  stopped.page.halted = { code: 'cancel', position: 1, step: 1, done: 0, touched: true, unsure: true };
  stopped.$('webCancel').onclick(); // In the middle of the row: what happened is not known.
  assert.equal(stopped.page.sent.at(-1).action, 'halt');
  assert.match(stopped.$('webStatus').textContent, /手順1で中止しました。手順1の結果は確認できません。自動ではやり直しません/);
  assert.deepEqual(stopped.list(), ['クリック｜ボタン'], 'the settings stay');
  assert.equal(stopped.page.closed, undefined);
});

test('stopping before anything is written keeps the targets', async () => {
  for (const at of ['checking', 'confirming']) {
    const ui = await open();
    ui.add('fill', 0);
    ui.choose('field');
    ui.press(ui.runName());
    if (at === 'confirming') ui.reply({ kind: 'checked', overwrite: 0 });
    ui.$('webCancel').onclick();
    assert.match(ui.$('webStatus').textContent, /中止しました。何も入力していません/);
    assert.equal(ui.page.sent.at(-1).action, 'reset');
    assert.deepEqual(ui.list(), ['入力｜入力欄 ← A列：品名']);
    assert.equal(ui.$('webCancel').disabled, true);
    review(ui);
    assert.deepEqual(ui.prepared(), ['field=SAMPLE-A']);
  }
});

for (const code of ['reverted', 'unknown', 'elsewhere']) test('a row stopped on the way (' + code + ') is never run by itself; it is offered again or left out, and the targets stay', async () => {
  const ui = await inputAndSend([['a', 'b'], ['c', 'd'], ['e', 'f']]);
  review(ui);
  ui.$('webStart').onclick();
  const sent = ui.page.sent.length;
  ui.reply({ kind: 'stopped', code, position: 1, step: 2, done: 1, touched: true, unsure: code === 'unknown' });
  assert.equal(ui.page.sent.length, sent, 'nothing runs by itself');
  assert.match(ui.status(), /自動ではやり直しません/);
  assert.match(own(ui), /^この行：要確認\n手順2：.+。$/);
  assert.equal(ui.$('webRowResult').dataset.state, 'review');
  assert.equal(counts(ui), '要確認1・未実行2', 'the numbers are told apart from the row');
  assert.deepEqual(ui.settings().runs, []);
  assert.equal(ui.rows()[0].pick.disabled, false, 'the steps can be corrected at once');
  ui.press('この行をやり直す'); // One press leads to the check, without another question.
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.deepEqual(ui.prepared(), ['field=a', 'click:submit']);
  assert.match(sheet(ui), /この行は要確認です。もう一度実行すると、二重に/);
  ui.press('戻って修正する');
  ui.press('次の行から続ける');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.deepEqual(ui.prepared(), ['field=c', 'click:submit']);
  ui.press('戻って修正する');
  assert.deepEqual(ui.settings().runs, ['1行だけ試す', '最後まで実行'], 'another row: the usual buttons');
});

// ---- Several rows (#51 B-2a) ----
const letters = n => Array.from({ length: n }, (_, i) => ['v' + (i + 1), 'w']);
const fills = ui => ui.page.sent.filter(x => x.action === 'fill').map(x => x.position);
const done = (ui, position = fills(ui).at(-1)) => ui.reply({ kind: 'filled', position, changed: 0 });
// Checks from the row in view to the last one; found: what the page says about it.
function checkAll(ui, found = {}) {
  ui.press('最後まで実行');
  ui.reply({ kind: 'checked', overwrite: 0, ...found });
}
const counts = ui => ui.$('webTotal').textContent.split('全体：')[1];

test('all rows run after one start, one after another, each once; the place is shown', async () => {
  const ui = await inputAndSend(letters(25));
  ui.$('webRowNext').onclick(); // From the chosen row.
  checkAll(ui);
  assert.match(sheet(ui), /実行する行：24件（2行目から）\n2行目の手順と、入力する値\n1：入力｜.+：v2\n2：クリック｜/);
  assert.deepEqual([ui.$('webPauseRow').hidden, ui.$('webAgainRow').hidden, fills(ui)], [false, true, []]);
  ui.$('webStart').onclick();
  for (let i = 1; i <= 24; i++) {
    assert.deepEqual(fills(ui).length, i);
    ui.reply({ kind: 'progress', step: 1, waiting: null });
    assert.match(ui.status(), new RegExp('^' + (i + 1) + '／25行目・手順1／2'));
    assert.equal(ui.table().at, i, 'the row that runs is the one in view');
    done(ui);
  }
  assert.deepEqual(fills(ui), Array.from({ length: 24 }, (_, i) => i + 1));
  assert.match(ui.status(), /最後の行まで終わりました。実行済み（未確認）24件。/);
  assert.equal(counts(ui), '実行済み（未確認）24・未実行1');
});

test('a stop between two rows leaves the rest alone, and the next run goes on there', async () => {
  const ui = await inputAndSend(letters(4));
  checkAll(ui);
  ui.$('webStart').onclick();
  done(ui);
  ui.$('webCancel').onclick(); // Crosses the end of row 2.
  done(ui);
  ui.reply({ kind: 'reset' });
  assert.deepEqual(fills(ui), [1, 2]);
  assert.match(ui.status(), /中止しました。残りの行は入力していません。実行済み（未確認）2件。/);
  assert.equal(ui.table().at, 2);
  assert.equal(ui.button('この行をやり直す'), undefined);
  ui.press('次の行から続ける');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(ui), /実行する行：2件（3行目から）/);
});

test('when a row result crosses a pause request, the next row waits for resume or halt', async () => {
  for (const action of ['webResumeRun', 'webCancel']) {
    const ui = await inputAndSend(letters(3));
    checkAll(ui);
    ui.$('webPause').checked = true;
    ui.$('webStart').onclick();
    ui.$('webPauseRun').onclick();
    assert.match(ui.status(), /一時停止待ち/);
    assert.equal(ui.page.sent.at(-1).action, 'pause');
    assert.equal(ui.$('webResumeRun').hidden, true);
    done(ui);
    assert.match(ui.status(), /一時停止中/);
    assert.deepEqual(fills(ui), [1]);
    ui.$(action).onclick();
    if (action === 'webResumeRun') {
      assert.deepEqual(fills(ui), [1, 2]);
      assert.equal(ui.page.sent.at(-1).resumed, true);
      done(ui);
      assert.equal(ui.$('webNext').hidden, false);
    } else {
      assert.deepEqual(fills(ui), [1]);
      assert.match(ui.status(), /2行目から続けられます/);
      assert.equal(counts(ui), '実行済み（未確認）1・未実行2');
    }
  }
});

test('a halt at a paused row boundary can continue at the next unsettled row', async () => {
  for (const phase of ['row-finished', 'worker-paused', 'pause-requested']) {
    for (const remaining of [true, false]) {
      const ui = await inputAndSend(letters(remaining ? 3 : 2));
      ui.$('webRowNext').onclick();
      ui.press('1行だけ試す');
      ui.reply({ kind: 'checked', overwrite: 0 });
      ui.$('webStart').onclick();
      done(ui); // Row 2 has a result before the batch starts.
      while (ui.table().at > 0) ui.$('webRowPrev').onclick();
      checkAll(ui);
      ui.$('webAgain').checked = true;
      ui.$('webStart').onclick();
      if (phase !== 'row-finished') done(ui);
      ui.$('webPauseRun').onclick();
      if (phase === 'row-finished') done(ui);
      if (phase === 'worker-paused') ui.reply({ kind: 'paused', position: 2 });
      assert.match(ui.status(), phase === 'pause-requested' ? /一時停止待ち/ : /一時停止中/);
      ui.$('webCancel').onclick();
      if (phase === 'pause-requested') ui.reply({ kind: 'paused', position: 2 });
      if (phase !== 'row-finished') ui.reply({ kind: 'stopped', code: 'cancel', position: 2, step: 0, done: 0, touched: false, unsure: false });
      if (remaining) {
        assert.match(ui.status(), /3行目から続けられます/);
        ui.press('次の行から続ける');
        assert.equal(ui.page.sent.at(-1).action, 'workflow');
        ui.reply({ kind: 'checked', overwrite: 0 });
        assert.match(sheet(ui), /実行する行：1件（3行目から）/);
      } else {
        assert.equal(ui.button('次の行から続ける'), undefined);
        assert.doesNotMatch(ui.status(), /から続けられます/);
      }
    }
  }
});

test('a missing halt acknowledgement keeps the row for review and resumes through a new port', async t => {
  const ui = await inputAndSend(letters(3), true);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  checkAll(ui, { path:'/entry', canReopen:false });
  ui.$('webStart').onclick();
  done(ui);
  const oldPort = ui.page.receive;
  ui.$('webCancel').onclick();
  assert.match(ui.status(), /中止しています/);
  t.mock.timers.tick(5000);
  assert.match(ui.status(), /実行中だった行は「要確認」/);
  assert.equal(ui.page.closed, true);
  assert.equal(ui.$('webRowPrev').disabled, false);
  assert.match(ui.status(), /3行目から続けられます/);
  assert.equal(ui.table().at, 2);
  assert.equal(counts(ui), '実行済み（未確認）1・要確認1・未実行1');
  assert.equal(ui.button('この行をやり直す'), undefined);

  // A failed reconnect leaves the same row and allows another attempt.
  ui.page.silent = true;
  ui.press('次の行から続ける');
  ui.reply({ kind: 'end', code: 'connection' });
  assert.match(ui.status(), /もう一度「次の行から続ける」/);
  ui.page.silent = false;
  ui.press('次の行から続ける');
  oldPort({ kind: 'filled', position: 2, changed: 0 });
  assert.equal(counts(ui), '実行済み（未確認）1・要確認1・未実行1');
  const restore=ui.page.sent.findLast(x => x.action==='restore');
  assert.equal(restore.targets.length, 2);
  assert.equal(restore.path, undefined, 'a truncated address is not reused to reopen a page');
  assert.match(ui.prepared()[0], /=v3$/);
  assert.deepEqual(fills(ui), [1, 2], 'reconnection sends no fill before confirmation');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(ui), /3行目/);
  ui.$('webStart').onclick();
  done(ui);
  assert.equal(counts(ui), '実行済み（未確認）2・要確認1');
});

test('pausing after each row waits for a press; a stop there keeps what was done', async () => {
  const ui = await inputAndSend(letters(3));
  checkAll(ui);
  ui.$('webPause').checked = true;
  ui.$('webStart').onclick();
  done(ui);
  assert.deepEqual([fills(ui), ui.$('webNext').hidden], [[1], false]);
  assert.equal(ui.$('webRunTitle').textContent, '次は2行目「v2」');
  assert.match(runs(ui).join('\n'), /^todo 1：入力｜.+：v2\ntodo 2：クリック｜/, 'what the next row enters is shown before the press');
  ui.$('webNext').onclick();
  done(ui);
  ui.$('webCancel').onclick();
  assert.deepEqual(fills(ui), [1, 2]);
  assert.equal(counts(ui), '実行済み（未確認）2・未実行1');
});

test('rows whose value does not fit are passed over with a reason; the number is shown before the start', async () => {
  const ui = await inputAndSend(letters(5));
  checkAll(ui, { bad: [{ position: 1, step: 1 }, { position: 3, step: 1 }, { position: 5, step: 1 }] });
  assert.match(sheet(ui), /実行する行：2件（2行目から）\n飛ばす行\n値が欄に合わない行：3件（1、3、5行目）。/);
  ui.$('webStart').onclick();
  done(ui); // Row 2. Row 4 turns out not to fit when it is its turn.
  assert.deepEqual(fills(ui), [2, 4]);
  ui.reply({ kind: 'skipped', position: 4, step: 1 });
  assert.match(ui.status(), /最後の行まで終わりました。実行済み（未確認）1件・飛ばした4件。/);
  assert.equal(counts(ui), '実行済み（未確認）1・飛ばした4');
  assert.match(own(ui), /^この行：飛ばした\n手順1：値の文字数/);
});

test('rows that were run are left out of the next run, unless they are taken in; edits never mix up rows', async () => {
  const ui = await inputAndSend(letters(4)), changed = () => globalThis.csvbroinTestChanged();
  checkAll(ui);
  ui.$('webStart').onclick();
  done(ui);
  ui.reply({ kind: 'stopped', code: 'missing', position: 2, step: 2, done: 1, touched: true, unsure: false });
  const { list } = ui.table();
  list.splice(0, 0, { id: 5001, values: ['new', 'w'] }); // Added in front; the row that ran is now the second.
  list[1].revision = 1; // And it was edited after it ran.
  list.splice(3, 1); // The former third row is deleted.
  ui.table().at = 0;
  changed();
  checkAll(ui);
  assert.match(sheet(ui), /実行する行：2件（1行目から）\n注意\n実行した後に値を変えた行：1件（2行目）\n飛ばす行\n実行済み（未確認）の行：1件（2行目）\n要確認の行：1件（3行目）\n.*\n1：入力｜.*：new/);
  assert.match(ui.$('webAgainText').textContent, /^成功・実行済み・要確認の行（2件）も実行する$/);
  ui.$('webAgain').checked = true;
  ui.$('webAgain').onchange();
  assert.match(sheet(ui), /実行する行：4件/);
  ui.$('webAgain').checked = false;
  ui.$('webAgain').onchange();
  ui.$('webStart').onclick();
  done(ui);
  assert.deepEqual(fills(ui).slice(2), [1, 4]);
  done(ui);
  assert.equal(counts(ui), '実行済み（未確認）3・要確認1');
  checkAll(ui); // Nothing is left.
  assert.match(sheet(ui), /実行する行がありません。\n飛ばす行\n[^]*入力｜.*入力欄/);
  assert.equal(ui.$('webStart').disabled, true);
  ui.press('戻って修正する');
  ui.load([['品名', '地区'], ['v1', 'w']]);
  ui.asked.pop()(); // The unsaved results are told first.
  assert.deepEqual([own(ui), ui.$('webTotal').textContent], ['', ''], 'another table starts without results');
});

test('every box of the confirmation shows only where it applies, and starts off', async () => {
  const boxes = ['webPause', 'webBlank', 'webOnward', 'webAgain'], ui = await inputAndSend([['a', 'w'], ['', 'w'], ['c', 'w']]);
  const shown = () => boxes.filter(id => !ui.$(id + 'Row').hidden);
  review(ui);
  assert.deepEqual([shown(), ui.$('webOptions').hidden, ui.$('webSpeedRow').hidden, ui.$('webSpeed').value], [[], false, false, 'fast']);
  ui.$('webStart').onclick();
  done(ui);
  review(ui);
  assert.deepEqual([shown(), ui.$('webOptions').hidden], [['webBlank'], false]);
  ui.press('戻って修正する');
  ui.$('webRowPrev').onclick();
  for (const id of boxes.slice(1)) ui.$(id).checked = true;
  checkAll(ui);
  assert.deepEqual(shown(), boxes);
  assert(boxes.every(id => ui.$(id).checked === false));
  assert.equal(ui.$('webStart').disabled, false, 'nothing has to be chosen');
});

test('a value of only white space is told apart from an empty one', async () => {
  const ui = await open([['  ', 'w']]);
  ui.add('fill', 0);
  ui.choose('field');
  review(ui);
  assert.match(sheet(ui), /：（空白だけの値）/);
});

test('a row that stopped is tried again or left out in the same kind of run', async () => {
  for (const [name, rows] of [['この行をやり直す', [2, 3]], ['次の行から続ける', [3]]]) {
    const ui = await inputAndSend(letters(3));
    checkAll(ui);
    ui.$('webStart').onclick();
    done(ui);
    ui.reply({ kind: 'stopped', code: 'missing', position: 2, step: 1, done: 0, touched: false, unsure: false });
    assert.equal(counts(ui), '実行済み（未確認）1・未実行2');
    ui.press(name);
    ui.reply({ kind: 'checked', overwrite: 0 });
    ui.$('webStart').onclick();
    if (rows.length === 2) { // The page could not be reached: the same row is still the one to do again.
      ui.reply({ kind: 'stopped', code: 'elsewhere', position: 1, step: 0, done: 0, touched: false, unsure: false });
      ui.press(name);
      ui.reply({ kind: 'checked', overwrite: 0 });
      ui.$('webStart').onclick();
    }
    for (const row of rows) { assert.match(ui.status(), new RegExp('^' + row + '／3行目')); done(ui); }
    assert.match(ui.status(), /最後の行まで終わりました/);
  }
});

test('a session that ends in a row marks it; what was not begun stays open', async () => {
  for (const [code, text] of [['unknown', '要確認1・未実行1'], ['context', '未実行2']]) {
    const ui = await inputAndSend(letters(2));
    checkAll(ui);
    ui.$('webStart').onclick();
    ui.reply({ kind: 'end', code });
    assert.equal(counts(ui), text);
    assert.equal(ui.button('この行をやり直す').disabled, true, 'the targets have to be chosen again first');
  }
});

test('2000 rows are prepared at once', async () => {
  const ui = await inputAndSend(letters(2000)), from = performance.now();
  checkAll(ui, { bad: Array.from({ length: 1000 }, (_, i) => ({ position: 2 * i + 2, step: 1 })) });
  assert.equal(ui.page.sent.at(-1).rows.length, 2000);
  assert.match(sheet(ui), /実行する行：1000件[^]*1000件（2、4、6、8、10行目ほか）/);
  ui.$('webStart').onclick();
  while (ui.$('webStart').hidden && fills(ui).length < 1000) done(ui);
  done(ui);
  assert.match(ui.status(), /実行済み（未確認）1000件・飛ばした1000件/);
  assert(performance.now() - from < 20000, 'too slow: ' + (performance.now() - from));
});

// ---- The way back to the first page ----
const gone = (ui, ...missing) => ui.reply({ kind: 'place', at: 'page', missing });
test('a way back is asked for only when the first target is missing after a row; it is tried, then used', async () => {
  const ui = await inputAndSend(letters(3)), $ = ui.$;
  gone(ui, 1);
  assert.equal($('webReturn').hidden, true, 'not before a row was run');
  gone(ui);
  review(ui);
  $('webStart').onclick();
  done(ui);
  assert.equal($('webReturn').hidden, true);
  gone(ui, 1, 2);
  assert.deepEqual([$('webReturn').hidden, $('webReturnPress').hidden, $('webReturnOpen').hidden, $('webReturnChange').hidden], [false, false, false, true]);
  assert.equal($('webReturnCancel').hidden, true);
  $('webReturnPress').onclick();
  // Where the button was pressed, the panel now says what to click, and where.
  const told = () => [$('webReturn').hidden, $('webReturnPress').hidden, $('webReturnOpen').hidden, $('webReturnCancel').hidden, $('webReturn').dataset.picking];
  assert.deepEqual(told(), [false, true, true, false, 'true']);
  assert.match($('webReturnText').textContent, /^Webページの中の「続けて登録」「一覧へ戻る」などを、クリックしてください。/);
  ui.reject();
  assert.match($('webReturnText').textContent, /^ここは使えません。Webページの中の/);
  assert.equal(ui.page.sent.at(-1).alone, true, 'the way back may not be a button of a step');
  assert.equal(ui.page.sent.at(-1).back, undefined);
  assert.deepEqual(told(), [false, true, true, false, 'true'], 'another one can be clicked at once');
  $('webReturnCancel').onclick();
  assert.equal(ui.page.pending, null);
  assert.deepEqual(told(), [false, false, false, true, 'false'], 'the question is back');
  $('webReturnPress').onclick();
  ui.point('again-link', 'click', { shape: 'link', name: '続けて登録' });
  const key = [...ui.page.actions.keys()].at(-1);
  assert.deepEqual(ui.page.sent.at(-1), { action: 'home', home: { how: 'button', back: key }, first: { role: 'input', target: 1 } });
  assert.equal($('webCancel').hidden, false);
  ui.reply({ kind: 'home', code: 'lost' });
  assert.match(ui.status(), /次の行の最初の対象が見つかりません。この戻り方は使えませんでした/);
  assert.equal($('webReturnOpen').hidden, false, 'the other one can be chosen');
  $('webReturnOpen').onclick();
  assert.deepEqual(ui.page.sent.at(-1).home, { how: 'open' });
  ui.reply({ kind: 'home', code: 'lost' });
  $('webReturnPress').onclick();
  ui.point('again-link', 'click', { shape: 'link', name: '続けて登録' });
  gone(ui);
  ui.reply({ kind: 'home', code: null });
  assert.match($('webReturnText').textContent, /次の行への戻り方：リンク「続けて登録」を押す/);
  assert.equal($('webReturnPress').hidden, true);
  assert.equal(ui.list().length, 2, 'it is no step');
  checkAll(ui);
  assert.deepEqual(ui.page.sent.findLast(x => x.action === 'workflow').home, { how: 'button', back: key });
  assert.equal([...ui.page.actions.values()].includes('again-link'), true);
  assert.match(sheet(ui), /次の行への戻り方：リンク「続けて登録」を押す/);
  ui.press('戻って修正する');
  $('webReturnChange').onclick();
  assert.equal($('webReturn').hidden, true);
});

test('a click step is checked against the way back only while that is used; a refusal for the words tells why (#98, #99)', async () => {
  const ui = await inputAndSend(letters(3)), $ = ui.$;
  review(ui);
  $('webStart').onclick();
  done(ui);
  gone(ui, 1, 2);
  const chosen = () => { $('webReturnPress').onclick(); ui.point('again-link', 'click', { shape: 'link', name: '続けて登録' }); };
  // The number of the way back that the page is told while a click step is chosen.
  const told = () => {
    ui.add('click');
    const { back } = ui.page.sent.at(-1);
    ui.remove();
    return back;
  };
  // A trial that failed, or was cancelled, leaves the button free.
  chosen();
  ui.reply({ kind: 'home', code: 'lost' });
  assert.equal(told(), undefined, 'after a failed trial');
  chosen();
  $('webCancel').onclick();
  ui.reply({ kind: 'stopped', code: 'cancel', position: 0, step: 0, done: 0, touched: false, unsure: false });
  assert.equal(told(), undefined, 'after a cancelled trial');
  // Used: its number goes along, also when a refusal makes the choosing go on.
  chosen();
  assert.equal(ui.page.sent.at(-2).alone, true, 'chosen again as the way back, it is checked against every step');
  ui.reply({ kind: 'home', code: null });
  const mark = ui.page.marks.get('actions:' + ui.page.sent.at(-1).home.back).mark;
  ui.add('click');
  assert.equal(ui.page.sent.at(-1).back, mark);
  ui.reject('words');
  assert.equal(ui.page.sent.at(-1).back, mark, 'and again');
  assert.match(ui.status(), /^次の行への戻り方と同じ文字のボタン・リンクは、手順に選べません（同じ行が2回登録されるのを防ぐためです）。.*「戻り方を選び直す」/);
  ui.remove();
  // Taken back: free.
  $('webReturnChange').onclick();
  assert.equal(told(), undefined, 'after it was taken back');
  // Refused as the way back: the question stays, and says which way is left.
  $('webReturnPress').onclick();
  ui.reject('words');
  assert.match($('webReturnText').textContent, /^ここは、「クリック」の手順と同じ文字のため使えません。Webページの中の/);
  assert.match(ui.status(), /戻り方に選べません.*「最初のページを開き直す」/);
  assert.equal(ui.page.sent.at(-1).alone, true);
  $('webReturnCancel').onclick();
});

test('a way back that stays chosen after it failed in a run is still checked; a cancelled trial saves no way back', async () => {
  const ui = await build(memory(), [['1', '2'], ['3', '4'], ['5', '6']]), $ = ui.$;
  const home = () => kept(ui.storage)[0].plan.home;
  review(ui);
  $('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1, changed: 0, success: true });
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
  $('webReturnPress').onclick();
  ui.point('again-link', 'click', { shape: 'link', name: '続けて登録', clue: clueFor('click', 'again') });
  ui.reply({ kind: 'home', code: null });
  assert.equal(home().how, 'button');
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  checkAll(ui);
  $('webStart').onclick();
  ui.reply({ kind: 'stopped', code: 'back', position: 1, step: 0, done: 0, touched: false, unsure: false }); // The first of this run.
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
  assert.equal($('webReturnPress').hidden, false, 'asked again');
  ui.add('click');
  assert.equal(typeof ui.page.sent.at(-1).back, 'number', 'the next run would still press it');
  ui.remove();
  $('webReturnOpen').onclick();
  $('webCancel').onclick();
  ui.reply({ kind: 'stopped', code: 'cancel', position: 0, step: 0, done: 0, touched: false, unsure: false });
  assert.equal(home(), null, 'what is not used here does not come back when the steps are opened again');
});

// After the targets were removed, the page knows no way back, but the saved steps still have one (#98).
test('a click step that the saved way back would have refused makes it forgotten, so that the steps never keep both', async () => {
  const words = { ...clueFor('click', 'again'), label: 9 }, icon = { ...clueFor('click', 'icon'), label: 0 };
  for (const [name, back, refusedNot, forgetting] of [
    ['the same words, another id', words, clueFor('click', 'go'), { ...clueFor('click', 'send'), label: 9 }],
    ['no words, the same button', icon, { ...icon, id: 'other' }, icon],
  ]) {
    const ui = await build(memory(), [['1', '2'], ['3', '4']]), $ = ui.$;
    const home = () => kept(ui.storage)[0].plan.home;
    review(ui);
    $('webStart').onclick();
    ui.reply({ kind: 'filled', position: 1, changed: 0, success: true });
    ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
    $('webReturnPress').onclick();
    ui.point('again-link', 'click', { shape: 'link', name: '続けて登録', clue: back });
    ui.reply({ kind: 'home', code: null });
    $('webRelease').onclick();
    assert.equal(home().how, 'button', 'removing the targets keeps what is saved');
    const step = index => ui.press(ui.rows()[index].pick);
    const point = (element, clue) => ui.point(element, 'click', { shape: 'button', name: '登録する', clue });
    step(0); ui.point('a', 'text', { clue: clueFor('input', 'a') });
    step(1); ui.point('b', 'text', { clue: clueFor('input', 'b') });
    // Nothing is forgotten by a choice that was refused or cancelled, a scroll, or another button.
    step(2); ui.reject(); ui.cancel();
    assert.equal(home().how, 'button', name);
    ui.add('scroll'); ui.point('there', 'scroll', { shape: 'button', clue: { ...back, role: 'scroll', type: 'BUTTON' } });
    assert.equal(home().how, 'button', name + ': a scroll presses nothing');
    ui.remove();
    step(2); point('go', refusedNot);
    assert.equal(home().how, 'button', name + ': another button');
    assert.doesNotMatch(ui.status(), /戻り方を消しました/);
    step(2); point('send', forgetting);
    assert.equal(home(), null, name);
    assert.match(ui.status(), /次の行への戻り方のボタンと見分けられないため、保存していた戻り方を消しました。必要になったら、もう一度選びます。/);
    // Opened again, there is no way back that would press the button of the step a second time.
    const next = await open(undefined, { storage: ui.storage, url: site + '/entry' });
    assert.deepEqual(next.page.sent[0].targets.map(x => x.clue.id), ['a', 'b', forgetting.id], name);
    next.reply({ kind: 'place', at: 'page', missing: [] });
    review(next);
    assert.equal(next.page.sent.findLast(x => x.action === 'workflow').home, undefined, name);
  }
});

test('a run of all rows that needs a way back stops before the next row and asks; then it goes on from there', async () => {
  const ui = await inputAndSend(letters(3)), $ = ui.$;
  checkAll(ui);
  $('webStart').onclick();
  done(ui);
  gone(ui, 1, 2);
  ui.reply({ kind: 'progress', step: 0, waiting: 'missing' });
  assert.match(ui.status(), /^2／3行目・最初の対象のあるページを確認しています/);
  ui.reply({ kind: 'stopped', code: 'lost', position: 2, step: 0, done: 0, touched: false, unsure: false });
  assert.match(ui.status(), /^2行目の前で止まりました：次の行の最初の対象が見つかりません。この行には何も入力していません/);
  assert.equal($('webReturnOpen').hidden, false);
  assert.equal(counts(ui), '実行済み（未確認）1・未実行2');
  $('webReturnOpen').onclick();
  $('webCancel').onclick();
  ui.page.halted = null;
  ui.reply({ kind: 'stopped', code: 'cancel', position: 0, step: 0, done: 0, touched: false, unsure: false });
  assert.match(ui.status(), /戻り方の確認を中止しました/);
  $('webReturnOpen').onclick();
  ui.reply({ kind: 'home', code: null });
  gone(ui);
  checkAll(ui, { away: true });
  assert.match(sheet(ui), /実行する行：2件（2行目から）[^]*\n実行の流れ\n開始すると、先に最初のページへ戻ります（最初のページを開き直す）/);
  $('webStart').onclick();
  assert.deepEqual(fills(ui), [1, 2, 1]); // The places of the second check.
  done(ui); done(ui);
  assert.equal(counts(ui), '実行済み（未確認）3');
});

// ---- Which element was chosen: mark number, kind and a short safe name ----
const names = { name: '次へ', shape: 'button' };

test('each chosen target shows its number, its kind and a short name everywhere in the panel', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('next', undefined, names);
  ui.add('scroll');
  ui.choose('place', undefined, { shape: 'heading' });
  ui.add('fill', 0);
  ui.choose('field', 'text', { shape: 'input', name: '品名' });
  assert.deepEqual(ui.list(), ['クリック｜ボタン「次へ」', 'スクロール｜見出し', '入力｜入力欄「品名」 ← A列：品名']);
  assert.deepEqual(ui.labels(), ['field=3', 'next=1', 'place=2']);
  ui.select(0);
  review(ui);
  assert.match(ui.text(), /「次へ」を押す/);
  assert.match(ui.text(), /見出しへ移動/);
  const preview = sheet(ui);
  assert.match(preview, /\n1：クリック｜「次へ」を押す\n2：スクロール｜見出しへ移動\n3：入力｜A列 品名 → 品名：/);
  assert.doesNotMatch(preview, /place|next|field/, 'element objects must not reach the screen');
});

test('a mark belongs to its target: deleting or adding steps never moves it to another element, and the page shows the places', async () => {
  const ui = await open();
  for (const name of ['first', 'second', 'third']) { ui.add('click'); ui.choose(name, undefined, { shape: 'button', name }); }
  ui.select(1);
  ui.remove();
  // The page keeps the deleted target until the next selection or the review, but shows no number for it.
  assert.deepEqual(ui.shown(), ['first=1', 'second=2', 'third=3']);
  assert.deepEqual(ui.labels(), ['first=1', 'third=2']);
  ui.add('click');
  ui.choose('fourth', undefined, { shape: 'button', name: 'fourth' });
  assert.deepEqual(ui.list(), ['クリック｜ボタン「first」', 'クリック｜ボタン「third」', 'クリック｜ボタン「fourth」']);
  assert.deepEqual(ui.shown(), ['first=1', 'fourth=4', 'third=3'], 'the next selection released the deleted step and its mark');
  assert.deepEqual(ui.labels(), ['first=1', 'fourth=3', 'third=2']);
  ui.select(0);
  ui.remove();
  assert.deepEqual(ui.shown(), ['first=1', 'fourth=4', 'third=3'], 'a deletion alone releases nothing yet');
  assert.deepEqual(ui.labels(), ['fourth=2', 'third=1']);
  review(ui);
  assert.deepEqual(ui.shown(), ['fourth=4', 'third=3'], 'the review synchronizes the page');
  assert.equal(ui.page.sent.at(-2).action, 'keep');
});

test('selecting again moves the same number to the new element; a refusal or a cancel keeps the former mark and name', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('old', undefined, { shape: 'button', name: '旧' });
  ui.choose('new', undefined, { shape: 'button', name: '新' });
  assert.deepEqual(ui.list(), ['クリック｜ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
  ui.pickAgain();
  assert.equal(ui.page.pending.mark, 1, 'the same number is sent again');
  ui.reject();
  assert.deepEqual(ui.list(), ['クリック｜ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
  ui.pickAgain();
  ui.press('対象選択を取り消す');
  assert.deepEqual(ui.list(), ['クリック｜ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
});

test('after a session that ended the step says so, and its number on the page is its place again', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('a', undefined, { shape: 'button', name: 'A' });
  ui.add('click');
  ui.choose('b', undefined, { shape: 'button', name: 'B' });
  ui.$('webRelease').onclick();
  assert.deepEqual(ui.list(), ['クリック｜選び直しが必要', 'クリック｜選び直しが必要']);
  ui.page.inputs.clear(); ui.page.actions.clear(); ui.page.marks.clear();
  ui.select(1);
  ui.choose('b', undefined, { shape: 'button', name: 'B' });
  assert.deepEqual(ui.list(), ['クリック｜選び直しが必要', 'クリック｜ボタン「B」']);
  assert.deepEqual(ui.labels(), ['b=2']);
});

test('numbers start again at 1 only when no step is left', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('a', undefined, { shape: 'button' });
  ui.remove();
  ui.add('click');
  ui.choose('b', undefined, { shape: 'button' });
  assert.deepEqual(ui.list(), ['クリック｜ボタン']);
});

// ---- The number on the page is the place of the step (#94) ----
const threeSteps = async () => {
  const ui = await open();
  ui.add('fill', 0); ui.choose('a', 'text', { clue: clueFor('input', 'a') });
  ui.add('click'); ui.choose('b', undefined, { clue: { ...clueFor('click', 'b'), label: 6 } });
  ui.add('fill', 1); ui.choose('c', 'text', { clue: clueFor('input', 'c') });
  return ui;
};
test('moving, adding and deleting steps changes only the numbers on the page; each step keeps its element', async () => {
  const ui = await threeSteps(), marks = ui.shown(), from = ui.page.sent.length;
  assert.deepEqual([marks, ui.labels()], [['a=1', 'b=2', 'c=3'], ['a=1', 'b=2', 'c=3']]);
  ui.press(ui.rows()[2].up);
  assert.deepEqual(ui.labels(), ['a=1', 'b=3', 'c=2']);
  ui.press(ui.rows()[0].down);
  assert.deepEqual(ui.labels(), ['a=2', 'b=3', 'c=1']);
  assert.deepEqual(ui.shown(), marks);
  // A wait has no mark, so that its number is left out on the page.
  ui.rows()[0].down;
  ui.press('後に追加');
  ui.press(ui.all().find(x => x.dataset.workflowKind === 'wait'));
  assert.deepEqual(ui.labels(), ['a=3', 'b=4', 'c=1']);
  assert.deepEqual([...new Set(ui.page.sent.slice(from).map(x => x.action))], ['numbers'], 'nothing else is told to the page');
  ui.select(1); ui.remove();
  review(ui);
  assert.deepEqual(ui.prepared(), ['c=SAMPLE-B', 'a=SAMPLE-A', 'click:b']);
  ui.press('戻って修正する');
  ui.select(0); ui.choose('c2', 'text');
  assert.deepEqual([ui.shown(), ui.labels()], [['a=1', 'b=2', 'c2=3'], ['a=2', 'b=3', 'c2=1']], 'chosen again: the same step, another element');
  ui.select(0); ui.remove();
  assert.deepEqual(ui.labels(), ['a=1', 'b=2'], 'the mark of a deleted step goes at once');
  const [{ plan }] = kept(ui.storage);
  assert(!JSON.stringify(plan).includes('mark') && !JSON.stringify(plan).includes('numbers'), 'no number is saved');
  const again = await open(undefined, { storage: memoryOf(ui.storage), url: 'https://combo-b.csvbroin.invalid/entry' });
  assert.deepEqual(again.labels(), ['a=1', 'b=2'], 'opened again: numbered by the order');
});

test('the number of a step is known before its element can be chosen, and goes when that is given up', async () => {
  const ui = await threeSteps();
  ui.press(ui.rows()[0].down);
  ui.add('click');
  assert.deepEqual(ui.page.sent.slice(-2).map(x => [x.action, x.mark ?? x.numbers]), [['numbers', [[2, 1], [1, 2], [3, 3], [4, 4]]], ['select', 4]]);
  ui.cancel();
  assert.deepEqual(ui.page.sent.at(-1).numbers, [[2, 1], [1, 2], [3, 3]]);
  assert.equal(ui.page.sent.filter(x => x.action === 'numbers').every((x, i, all) => !i || JSON.stringify(x) !== JSON.stringify(all[i - 1])), true, 'only when they changed');
});

test('while rows run, stop and go on nothing about the numbers changes; the way back has none, only while it is used', async () => {
  const ui = await inputAndSend(letters(3)), told = () => ui.page.sent.filter(x => x.action === 'numbers').length;
  const numbers = JSON.stringify([...ui.page.numbers]), before = told();
  checkAll(ui);
  ui.$('webStart').onclick();
  done(ui);
  ui.$('webPauseRun').onclick(); ui.reply({ kind: 'paused', position: 2 }); ui.$('webResumeRun').onclick();
  ui.reply({ kind: 'stopped', code: 'missing', position: 2, step: 1, done: 0, touched: false, unsure: false });
  assert.deepEqual([told(), JSON.stringify([...ui.page.numbers])], [before, numbers]);
  const first = ui.page.sent.findLast(x => x.action === 'workflow').steps[0].target;
  ui.reply({ kind: 'place', at: 'page', missing: [first] });
  const back = () => ui.labels().filter(x => x.startsWith('home='));
  ui.$('webReturnPress').onclick();
  ui.point('home', 'click', { shape: 'link', name: '戻る' });
  assert.deepEqual(back(), ['home=0'], 'while it is tried');
  ui.reply({ kind: 'home', code: 'lost' });
  assert.deepEqual(back(), [], 'it is not used');
  ui.$('webReturnPress').onclick();
  ui.point('home', 'click', { shape: 'link', name: '戻る' });
  ui.reply({ kind: 'home', code: null });
  assert.deepEqual(back(), ['home=0'], 'while it is used');
  ui.$('webReturnChange').onclick();
  assert.deepEqual(back(), [], 'taken back');
});

test('after 99 targets the connection has to end, by the button or by itself; then choosing goes on', async () => {
  for (const how of ['button', 'itself']) {
    const ui = await open();
    ui.add('scroll'); ui.choose('stays');
    for (let i = 0; i < 98; i++) { ui.add('fill'); ui.choose('deleted'); ui.select(1); ui.remove(); }
    ui.add('fill');
    assert.match(ui.status(), /これ以上設定できません。「許可と注意」の「すべて外す」/);
    assert.equal(ui.page.pending, null);
    if (how === 'button') ui.$('webRelease').onclick(); else ui.reply({ kind: 'end', code: 'context' });
    for (const map of [ui.page.inputs, ui.page.actions, ui.page.marks]) map.clear();
    ui.select(1); ui.choose('field');
    ui.select(0); ui.choose('place');
    assert.deepEqual([ui.shown(), ui.labels()], [['field=1', 'place=2'], ['field=2', 'place=1']], how);
  }
});

test('connected again after a stop without an answer, a step that is added gets a mark of its own', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ui = await threeSteps();
  ui.press(ui.rows()[0].down);
  ui.load([['品名', '地区'], ['a', 'b'], ['c', 'd']]);
  ui.press('最後まで実行');
  ui.reply({ kind: 'checked', overwrite: 0, path: '/entry' });
  ui.$('webStart').onclick();
  ui.$('webCancel').onclick();
  t.mock.timers.tick(5000);
  assert.match(ui.status(), /中止の応答がありません/);
  ui.press('次の行から続ける');
  assert.deepEqual(ui.page.sent.findLast(x => x.action === 'restore').numbers, [[2, 1], [1, 2], [3, 3]]);
  ui.reply({ kind: 'checked', overwrite: 0 });
  ui.press('戻って修正する');
  ui.add('click');
  assert.equal(ui.page.pending.mark, 4);
  ui.point('d');
  assert.equal(new Set([...ui.page.marks.values()].map(x => x.mark)).size, 4);
  assert.deepEqual(ui.labels(), ['a=2', 'b=1', 'c=3', 'd=4']);
});

test('scroll explains that choosing the element is the setting, before and after choosing', async () => {
  const ui = await open();
  ui.add('scroll');
  ui.cancel();
  assert.deepEqual(ui.list(), ['スクロール｜対象は未選択']);
  assert.match(ui.text(), /移動先：選んだ場所が画面の中央に来るまで移動します。/);
  assert.match(ui.text(), /移動先にしたい場所を選んでください/);
  ui.choose('place', undefined, { shape: 'section', name: '本文の一部' });
  assert.deepEqual(ui.list(), ['スクロール｜区画'], 'the text of a section is never shown');
  ui.rows()[0].down; // Opens the row.
  assert.match(ui.text(), /移動先：選んだ場所が画面の中央に来るまで移動します。/);
  assert.doesNotMatch(ui.text(), /移動先にしたい場所を選んでください|本文の一部/);
});

test('a name from the page is checked again: only a short clean name of a control is shown', async () => {
  const bad = ['x'.repeat(31), 'a\u202eb', 'a\nb', 'a\u0000b', ' a', 'a  b', '', 5, null, { toString: () => 'x' }, 'a\u200bb', 'a\ud800'];
  for (const name of bad) {
    const ui = await open();
    ui.add('click');
    ui.choose('b', undefined, { shape: 'button', name });
    assert.deepEqual(ui.list(), ['クリック｜ボタン'], 'rejected name: ' + JSON.stringify(name));
  }
  const ui = await open();
  ui.add('click');
  ui.choose('b', undefined, { shape: 'button', name: 'あ'.repeat(29) + '…' });
  assert.deepEqual(ui.list(), ['クリック｜ボタン「' + 'あ'.repeat(29) + '…」']);
  // Page text is never shown for a heading, a section or a link, even if one is sent.
  for (const shape of ['heading', 'section', 'link', 'other', 'unknown', undefined]) {
    const again = await open();
    again.add('scroll');
    again.choose('p', undefined, { shape, name: '受付番号 R-1' });
    assert.doesNotMatch(again.text(), /R-1/, String(shape));
    assert.match(again.list()[0], /^スクロール｜(見出し|区画|リンク|選んだ場所)$/);
  }
});

// ---- Why it stopped, and a cancel that crosses the choice ----
test('each reason for stopping is explained with the next step, while choosing and after the check', async () => {
  const words = { timeout: /応答がない.*選び直し/, context: /接続が変わったため/ };
  for (const [code, text] of Object.entries(words)) {
    const ui = await open();
    ui.add('click');
    ui.reply({ kind: 'end', code });
    assert.match(ui.$('webStatus').textContent, text);
    ui.choose('button');
    review(ui);
    ui.$('webStart').onclick();
    ui.reply({ kind: 'end', code }); // Refused before anything was sent to the page.
    assert.match(ui.$('webStatus').textContent, text);
    assert.deepEqual(ui.list(), ['クリック｜選び直しが必要']);
    ui.pickAgain(); // Nothing was run, so it may be set up again.
    ui.point('button');
    ui.reply({ kind: 'end', code }); // While nothing is running it does not speak of a row.
    assert.match(ui.$('webStatus').textContent, text);
    assert.doesNotMatch(ui.$('webStatus').textContent, /この行には入力していません/);
  }
});

test('a choice that was already cancelled in the panel never takes effect', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('old', undefined, { shape: 'button', name: '旧' });
  ui.pickAgain();
  const receive = ui.page.receive, held = [];
  ui.page.receive = message => held.push(message); // Both answers are still under way.
  ui.press('対象選択を取り消す');
  ui.press('対象選択を取り消す');
  ui.page.receive = receive;
  assert.equal(held.length, 1, 'one cancel is sent once');
  ui.reply({ kind: 'mapped', target: '1', field: 'click', shape: 'button', name: '新' });
  assert.deepEqual(ui.list(), ['クリック｜ボタン「旧」']);
  assert(ui.button('対象選択を取り消す'), 'still waiting for the confirmed cancel');
  ui.reply(held[0]);
  assert.deepEqual(ui.list(), ['クリック｜ボタン「旧」']);
  assert.match(ui.text(), /以前に選んだ対象のまま/);
  ui.choose('next', undefined, { shape: 'button', name: '次' });
  assert.deepEqual(ui.list(), ['クリック｜ボタン「次」']);
});

test('the panel says that the page can be used after a choice, and how to give up choosing', async () => {
  const ui = await open();
  ui.add('click');
  assert.match(ui.text(), /やめるときは「対象選択を取り消す」か Esc/);
  assert.doesNotMatch(ui.text(), /そのまま操作できます/);
  ui.choose('button');
  ui.rows()[0].down; // Opens the row.
  const said = 'ページの「印1」が、選んだ対象です。ページは、そのまま操作できます。';
  assert(!ui.text().includes('印1'), 'not before the page has looked for it');
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert(ui.text().includes(said));
  for (const gone of [{ at: 'page', missing: [1] }, { at: 'elsewhere' }]) {
    ui.reply({ kind: 'place', ...gone });
    assert(!ui.text().includes('印1'), 'there is no mark on the page: ' + gone.at);
    ui.reply({ kind: 'place', at: 'page', missing: [] });
    assert(ui.text().includes(said));
  }
  assert.doesNotMatch(ui.text(), /覆い|Esc/);
});

test('a refused element keeps the choosing open until another one is taken; nothing has to be pressed again', async () => {
  const ui = await open();
  ui.add('click');
  for (let i = 0; i < 120; i++) ui.reject(); // However often.
  const { target, mark } = ui.page.pending;
  assert.deepEqual([target, mark], ['1', 1], 'the same place and number');
  assert.match(ui.text(), /選べないか、もう選んであります。青い枠が出る別の場所を/);
  ui.point('button');
  assert.equal(ui.page.pending, null);
  assert.deepEqual(ui.list(), ['クリック｜ボタン']);
  ui.pickAgain();
  const sent = () => ui.page.sent.filter(x => x.action === 'select').length, before = sent();
  ui.reject();
  assert.equal(sent(), before + 1);
  ui.$('webCancel').onclick();
  assert.equal(ui.page.pending, null);
  assert.equal(sent(), before + 1, 'given up: not asked again');
});

test('Escape in the panel ends choosing, and does nothing else', async () => {
  const ui = await open(), key = (key = 'Escape') => { let taken = false; ui.keydown({ key, preventDefault() { taken = true; } }); return taken; };
  ui.add('click');
  assert.equal(key('Enter'), false);
  assert.equal(key(), true);
  assert.equal(ui.page.pending, null);
  assert.match(ui.text(), /対象の選択を取り消しました/);
  ui.choose('button');
  review(ui);
  const sent = ui.page.sent.length;
  assert.equal(key(), false);
  assert.equal(ui.page.sent.length, sent);
  assert.equal(ui.$('webStart').disabled, false, 'the confirmation stays');
});

// ---- One place for the settings: the step list ----
// Input, then a click on the button that sends the form.
async function inputAndSend(data, withClues = false) {
  const ui = await open(data);
  ui.add('fill', 0);
  ui.choose('field', 'text', withClues ? { clue:clueFor('input','field') } : undefined);
  ui.add('click');
  ui.choose('submit', 'click', withClues ? { clue:clueFor('click','submit') } : undefined);
  return ui;
}

test('only the settings that the listed steps need are shown', async () => {
  const both = ['1行だけ試す', '最後まで実行'], none = { column: false, runs: both };
  const ui = await open();
  assert.deepEqual(ui.settings(), none);
  ui.add('click');
  ui.cancel();
  assert.deepEqual(ui.settings(), { column: false, runs: ['実行'] }, 'without an input no row is used');
  ui.add('fill');
  ui.cancel();
  assert.deepEqual(ui.settings(), { column: true, runs: both });
  ui.remove();
  assert.deepEqual(ui.settings().runs, ['実行']);
});

test('a target can be chosen only for a listed step; nothing of a receipt check is left', async () => {
  const ui = await open(), { pick } = window.csvbroinComboWorkflow;
  ui.add('click');
  ui.cancel();
  const before = ui.page.sent.length;
  for (const args of [[], ['input'], ['input', 'web-1', 17], ['click', 'web-1'], ['scroll', 'workflow-1'], ['register', 'workflow-1'],
    ['key', 'role:key']]) assert.equal(await pick(...args), false, JSON.stringify(args));
  assert.equal(ui.page.sent.length, before);
  assert.doesNotMatch(ui.text(), /登録/);
});

test('steps without an input run once, whatever the table holds', async () => {
  const ui = await open([['a', 'b'], ['c', 'd']]);
  ui.add('click');
  ui.choose('button');
  review(ui);
  assert.deepEqual(ui.page.sent.at(-1), { action: 'workflow', rows: [[]], steps: [{ kind: 'click', target: '1' }] });
});

test('after a click the page is what tells the result; a page that then moves on says so, and nothing is sent again', async () => {
  const ui = await inputAndSend(), status = () => ui.$('webStatus').textContent;
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1, changed: 0 });
  assert.match(status(), /ページで結果を確認してください。同じ行は自動で再送しません。.*選んだ対象は残っています/);
  const fills = () => ui.page.sent.filter(x => x.action === 'fill').length;
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
  assert.match(status(), /ページで結果を確認してください/, 'the page that moved on hides nothing');
  assert.deepEqual(ui.list(), ['入力｜入力欄（このページにはありません） ← A列：品名', 'クリック｜ボタン（このページにはありません）']);
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.deepEqual(ui.list(), ['入力｜入力欄 ← A列：品名', 'クリック｜ボタン']);
  assert.equal(fills(), 1);
});

test('fields the page showed differently are reported as a number only', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1, changed: 1 });
  assert.match(ui.$('webStatus').textContent, /1件の欄は、ページ側で値の表示が変わりました/);
  assert.doesNotMatch(ui.$('webStatus').textContent, /SAMPLE/);
});

test('columns that no step writes are named, and never stop a run', async () => {
  const ui = await open();
  assert.doesNotMatch(ui.text(), /まだ割り当てていない列/);
  ui.add('fill', 0);
  ui.choose('field');
  assert.match(ui.text(), /まだ割り当てていない列：B列 地区/);
  assert.equal(ui.button(ui.runName()).disabled, false);
  ui.add('fill', 1);
  ui.choose('second');
  assert.doesNotMatch(ui.text(), /まだ割り当てていない列/);
});

test('a finished run of the selected row moves on to the next row; a stop or the last row does not', async () => {
  {
    const ui = await inputAndSend([['a', 'b'], ['c', 'd']]), table = { get row() { return ui.table().at + 1; } }, status = () => ui.$('webStatus').textContent;
    const run = () => { review(ui); ui.$('webStart').onclick(); ui.reply({ kind: 'filled', position: 1, changed: 0 }); };
    review(ui);
    ui.$('webCancel').onclick();
    assert.equal(table.row, 1, 'a stopped row stays');
    run();
    assert.equal(table.row, 2);
    assert.match(status(), /次の行へ進みました/);
    run();
    assert.equal(table.row, 2);
    assert.match(status(), /最後の行まで終わりました/);
    ui.$('webRowPrev').onclick();
    review(ui);
    assert.match(sheet(ui), /この行は実行済み（未確認）です。もう一度実行すると、二重に/);
    ui.$('webStart').onclick();
    ui.reply({ kind: 'stopped', code: 'reverted', position: 1, step: 1, done: 0, touched: true, unsure: false });
    assert.equal(table.row, 1, 'a row stopped on the way stays');
  }
});

// ---- Choosing one field after another, columns from the left ----
test('choosing fields in a row assigns the columns from the left and ends when none is left', async () => {
  const ui = await open();
  ui.press('連続で選ぶ');
  assert.equal(ui.page.pending.target, 1);
  assert.match(ui.text(), /次は「A列 品名（SAMPLE-A）」/);
  ui.point('first');
  assert.equal(ui.page.pending.target, 2, 'the next selection starts by itself');
  ui.point('second');
  assert.equal(ui.page.pending, null);
  assert.match(ui.text(), /表の列は、すべて割り当てました/);
  assert.deepEqual(ui.list(), ['入力｜入力欄 ← A列：品名', '入力｜入力欄 ← B列：地区']);
  review(ui);
  assert.deepEqual(ui.prepared(), ['first=SAMPLE-A', 'second=SAMPLE-B']);
});

test('while choosing in a row a column can be skipped, the last one taken back, and the choosing ended', async () => {
  const ui = await open();
  ui.press('連続で選ぶ');
  ui.press('この列を飛ばす');
  assert.equal(ui.page.pending.target, 1);
  assert.deepEqual(ui.list(), ['入力｜対象は未選択 ← B列：地区']);
  ui.press('1つ戻す'); // Takes back the skip.
  assert.equal(ui.page.pending.target, 1);
  ui.point('first');
  ui.press('1つ戻す'); // Takes back the chosen field.
  assert.equal(ui.page.pending.target, 1);
  assert.deepEqual(ui.list(), ['入力｜対象は未選択 ← A列：品名']);
  ui.point('again');
  ui.press('選び終わる');
  assert.equal(ui.page.pending, null);
  assert.deepEqual(ui.list().length, 1, 'the unfinished step is not kept');
  review(ui);
  assert.deepEqual(ui.prepared(), ['again=SAMPLE-A']);
});

test('a refused element asks again for the same column; Escape or a stop ends the choosing', async () => {
  for (const end of ['escape', 'stop']) {
    const ui = await open();
    ui.press('連続で選ぶ');
    ui.reject();
    assert.equal(ui.page.pending.target, 1);
    assert.doesNotMatch(ui.text(), /対象選択を取り消す/, 'only the buttons that are there are named');
    assert.match(ui.text(), /選べないか、もう選んであります/);
    assert.equal(ui.list().length, 1);
    ui.point('first');
    if (end === 'escape') { ui.page.pending = null; ui.reply({ kind: 'pick-cancelled' }); }
    else ui.$('webCancel').onclick();
    assert.equal(ui.page.pending, null);
    assert.equal(ui.button('選び終わる'), undefined);
    assert.deepEqual(ui.list(), ['入力｜入力欄 ← A列：品名']);
    assert.equal(ui.button(ui.runName()).disabled, false);
  }
});


test('the order of the steps can be changed in their rows', async () => {
  const ui = await open();
  for (const name of ['first', 'second']) { ui.add('click'); ui.choose(name, undefined, { shape: 'button', name }); }
  ui.press(ui.rows()[1].name);
  ui.press(ui.rows()[1].up);
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:second', 'click:first']);
});


// ---- Pages that move on, and waiting (#51 B-1) ----
test('ambiguous marks and checked step numbers stay separate from missing targets (#109)', async () => {
  const ui = await inputAndSend();
  ui.reply({ kind: 'place', at: 'page', missing: [], ambiguous: [2] });
  ui.rows()[1].pick;
  assert.doesNotMatch(textOf(ui.rows()[1].item), /ページの「印2」/);
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2], ambiguous: [2] });
  assert.match(ui.list()[0], /このページにはありません/);
  assert.match(ui.list()[1], /対象を1つに決められません/);
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.doesNotMatch(ui.list().join(), /決められません|ありません/);
  ui.press(ui.runName());
  ui.reply({ kind: 'checked', overwrite: 0, later: [2], ambiguous: [2] });
  assert.match(sheet(ui), /対象を1つに決められない手順：手順2。.*戻って修正する.*選び直す.*止まります/);
  assert.doesNotMatch(sheet(ui), /あとのページの欄：手順2/);
  assert.equal(ui.$('webStart').disabled, false);
  ui.press('戻って修正する');
  assert.equal(ui.rows()[1].pick.disabled, false);
});

test('a page without the target is told apart from a lost target; another site keeps everything', async () => {
  const ui = await inputAndSend();
  ui.reply({ kind: 'place', at: 'page', missing: [2] });
  assert.equal(ui.list()[1], 'クリック｜ボタン（このページにはありません）');
  assert.equal(ui.button(ui.runName()).disabled, false, 'a target of a later page does not stop the run');
  ui.reply({ kind: 'place', at: 'elsewhere' });
  assert.match(ui.$('webStatus').textContent, /別のサイトへ移動しました。元のサイトへ戻ると続けて使えます。選んだ対象は残っています/);
  assert(ui.list().every(step => step.includes('このページにはありません')));
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.match(ui.$('webStatus').textContent, /戻りました/);
  ui.press(ui.runName());
  ui.reply({ kind: 'checked', overwrite: 0, later: [2], blocked: [1] });
  assert.match(sheet(ui), /あとのページの欄：手順2。[^\n]*\n[^]*まだ操作できない対象（使えるまで待ちます）：手順1/);
});

test('a page that moved on ends only the selection that was open', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('a');
  ui.pickAgain();
  ui.page.pending = null;
  ui.reply({ kind: 'pick-cancelled', why: 'moved' });
  assert.match(ui.text(), /ページが移動したため、対象の選択を取り消しました。選んだ対象は残っています/);
  assert.deepEqual(ui.list(), ['クリック｜ボタン']);
});

test('while a row runs the step and what it waits for are shown; a row that wrote nothing can be run again at once', async () => {
  const ui = await inputAndSend(), status = () => ui.$('webStatus').textContent;
  review(ui);
  ui.$('webStart').onclick();
  for (const [message, text] of [[{ step: 1, waiting: null }, /^1／1行目・手順1／2（入力）：実行しています/], [{ step: 2, waiting: 'missing' }, /^1／1行目・手順2／2（クリック）：対象が見つかるのを/],
    [{ step: 2, waiting: 'load' }, /ページの読み込みを待っています/], [{ step: 2, waiting: 'page' }, /ページの応答を待っています。確認画面が出ていれば、答えてください。/]]) {
    ui.reply({ kind: 'progress', ...message });
    assert.match(status(), text);
    assert.equal(ui.$('webCancel').disabled, false);
  }
  ui.reply({ kind: 'stopped', code: 'missing', position: 1, step: 1, done: 0, touched: false, unsure: false });
  assert.match(status(), /^1行目の手順1で止まりました：対象が見つかりません。何も入力していません/);
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'stopped', code: 'many', position: 1, step: 2, done: 1, touched: true, unsure: false });
  assert.match(status(), /手順2で止まりました：対象が複数あり、1つに決められません。手順1まで終わっています。自動ではやり直しません/);
});

test('a stop that crosses the end of the row lets the finished row count', async () => {
  const ui = await inputAndSend();
  review(ui);
  ui.$('webStart').onclick();
  ui.$('webCancel').onclick();
  ui.$('webCancel').onclick();
  assert.equal(ui.page.sent.filter(x => x.action === 'halt').length, 1);
  ui.reply({ kind: 'filled', position: 1, changed: 0 });
  ui.reply({ kind: 'reset' });
  assert.match(ui.$('webStatus').textContent, /中止しました。.*実行済み（未確認）1件/);
  review(ui);
});

test('a wait step needs no target, only its text or seconds', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  const sent = ui.page.sent.length;
  ui.press('＋追加');
  ui.press(ui.all().find(x => x.dataset.workflowKind === 'wait'));
  assert.equal(ui.page.sent.length, sent, 'nothing is chosen on the page');
  const row = () => descendants(ui.rows()[1].item), field = label => row().find(x => x.attrs['aria-label'] === '2：' + label);
  assert.equal(ui.rows()[1].pick, undefined);
  assert.equal(ui.button(ui.runName()).disabled, true);
  assert.match(ui.text(), /待つ文字が未入力の手順：2。/);
  const type = (label, value) => { const input = field(label); input.value = value; input.oninput(); };
  assert.equal(field('最大（秒）').value, '30');
  type('待つ文字', '登録 しました');
  for (const bad of ['0', '301', '1.5', '']) { type('最大（秒）', bad); assert.match(ui.text(), /待つ秒数を1〜300にする手順：2。/, bad); }
  type('最大（秒）', '300');
  review(ui);
  assert.deepEqual(ui.page.sent.at(-1).steps, [{ kind: 'click', target: '1' }, { kind: 'wait', mode: 'appear', text: '登録 しました', seconds: 300 }]);
  assert.match(sheet(ui), /\n1：クリック｜ボタンを押す\n2：待機｜「登録 しました」が出るまで待つ（最大300秒）$/);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 2, waiting: 'text' });
  assert.match(ui.$('webStatus').textContent, /手順2／2（待機）：「登録 しました」が出るまで（最大300秒）、待っています/);
  ui.reply({ kind: 'stopped', code: 'text', position: 1, step: 2, done: 1, touched: true, unsure: false });
  assert.match(ui.$('webStatus').textContent, /手順2で止まりました：「登録 しました」が、300秒以内に出ませんでした。手順1まで終わっています/);
  const mode = field('待機の種類');
  mode.value = 'seconds';
  mode.onchange();
  type('待つ秒数', '5');
  review(ui);
  assert.deepEqual(ui.page.sent.at(-1).steps[1], { kind: 'wait', mode: 'seconds', text: undefined, seconds: 5 });
});

// ---- A wait for the value of the row (#121) ----
async function valueWait(data = [['P1', 'ノート'], ['P2', ''], ['P3', '鉛筆']], options) {
  const ui = await open(data, options);
  ui.add('fill', 0);
  ui.choose('code', undefined, { clue: { role: 'input', type: 'text', id: 'code', name: '', label: 0, heading: 5, buttons: 6 } });
  ui.add('click');
  ui.choose('find', undefined, { clue: { role: 'click', type: 'BUTTON:button', id: 'find', name: '', label: 7 } });
  ui.add('wait');
  const field = name => descendants(ui.rows()[2].item).find(x => x.attrs['aria-label'] === '3：' + name);
  field('待機の種類').value = 'value';
  field('待機の種類').onchange();
  ui.valueColumn = at => { field('待つ列').value = String(at); field('待つ列').onchange(); };
  ui.names = () => ui.rows().map(({ name }) => name.textContent);
  return ui;
}
test('a wait for the value of the row is sent as a column; the value is shown, and an empty one passes over the row (#121)', async () => {
  const ui = await valueWait();
  assert.equal(ui.button('最後まで実行').disabled, true);
  ui.valueColumn(1);
  assert.equal(ui.names()[2], 'B列 地区 の値が出るまで待つ');
  ui.press('最後まで実行');
  const { steps, rows } = ui.page.sent.at(-1);
  assert.deepEqual(steps[2], { kind: 'wait', mode: 'value', column: 21, seconds: 30 });
  assert.deepEqual(rows[0], [[17, 'P1'], [21, 'ノート']]);
  ui.reply({ kind: 'checked', overwrite: 0, bad: [{ position: 2, step: 3 }] });
  assert.match(sheet(ui), /待機｜「ノート」が出るまで待つ（最大30秒）/);
  assert.match(sheet(ui), /飛ばす行\n待つ列が空の行：1件（2行目）/);
  assert.doesNotMatch(sheet(ui), /値が欄に合わない行/);
  assert.equal(ui.$('webBlankRow').hidden, true, 'no field has an empty cell');
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 3, waiting: 'text', left: 12 });
  assert.equal(waiting(ui), '「ノート」が出るのを待っています。｜あと最大12秒');
  ui.reply({ kind: 'progress', step: 3, waiting: 'same', left: 11 });
  assert.equal(waiting(ui), '「ノート」が新しく出るのを待っています。｜あと最大11秒');
  ui.reply({ kind: 'filled', position: 1, changed: 0 });
  assert.equal(ui.page.sent.at(-1).position, 3, 'the row with the empty value is passed over');
  ui.reply({ kind: 'stopped', code: 'text', position: 3, step: 3, done: 2, touched: true, unsure: false });
  assert.match(ui.status(), /3行目の手順3で止まりました：「鉛筆」が、30秒以内に出ませんでした。次の手順はしていません。/);
  ui.table().at = 1;
  globalThis.csvbroinTestChanged();
  assert.match(own(ui), /飛ばした[^]*待つ列が空のため、実行していません/);
});
test('value wait keeps the full row text in both step lists and shortens only the result line (#138)', async () => {
  const prefix = '<例>' + '🍎'.repeat(36), value = prefix + '末尾';
  const ui = await valueWait([['P1', value]]);
  ui.valueColumn(1);
  review(ui);
  const full = '待機｜「' + value + '」が出るまで待つ（最大30秒）';
  assert.ok(sheet(ui).includes(full));
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 3, waiting: 'text', left: 12 });
  assert.ok(textOf(ui.$('webRunSteps')).includes(full));
  ui.reply({ kind: 'stopped', code: 'text', position: 1, step: 3, done: 2, touched: true, unsure: false });
  assert.ok(textOf(ui.$('webOutcomeText')).includes('止まった所：手順3：「' + prefix + '…」が出るまで待つ（最大30秒）'));
  assert.ok(!own(ui).includes(prefix));
});
test('why a value does not count is told with the next step; what is kept of the row holds no value (#121)', async () => {
  for (const [code, step, shown, fixed] of [
    ['same', 3, /「ノート」は検索の前から出ていて、この行の検索結果か見分けられません。次の手順はしていません。ページを確認してください/, /待つ列の値は検索の前から出ていて/],
    ['gone', 4, /待っていた列の値が画面から消えたか/, /待っていた列の値が画面から消えたか/]]) {
    const ui = await valueWait([['P1', 'ノート']]);
    ui.valueColumn(1);
    ui.add('click');
    ui.choose('send');
    review(ui);
    ui.$('webStart').onclick();
    ui.reply({ kind: 'stopped', code, position: 1, step, done: step - 1, touched: true, unsure: false });
    assert.match(ui.status(), shown);
    if (code === 'same') assert.deepEqual(folded(ui.$('webOutcomeText')), ['前の結果を消すか、ページを開き直して、この行をやり直してください。', '同じ名前の別のものが続くときは、番号など1件ごとに違う列を待ってください。']);
    assert.match(own(ui), fixed);
    assert(!own(ui).includes('ノート'), 'the result keeps a fixed text');
  }
  // Nothing but empty values: the check says which cell.
  const ui = await valueWait([['P1', ' ']]);
  ui.valueColumn(1);
  ui.press('1行だけ試す');
  ui.reply({ kind: 'refused', code: 'value', step: 3, position: 1, columnId: 21 });
  assert.match(ui.text(), /1行目・B列：手順3：待つ列の値が空です。/);
});
test('the column of a wait is found again by its name only; its number alone is not enough (#121)', async () => {
  const url = 'https://combo-b.csvbroin.invalid/entry', first = await valueWait([['P1', 'ノート']], { url }), { storage } = first;
  first.valueColumn(1);
  const kept = () => JSON.parse([...storage.map.values()][0]).plan;
  assert.equal(kept().version, 3);
  assert.deepEqual(kept().steps[2], { kind: 'wait', mode: 'value', column: 2, header: '地区', seconds: 30 });
  assert(!JSON.stringify(kept()).includes('ノート'));
  const reopen = async rows => {
    const ui = await open(undefined, { storage, url, table: false });
    ui.load(rows);
    return Object.assign(ui, { names: () => ui.rows().map(({ name }) => name.textContent) });
  };
  assert.equal((await reopen([['地区', '品名'], ['X', 'Y']])).names()[2], 'A列 地区 の値が出るまで待つ');
  const other = await reopen([['品名', 'ほか'], ['X', 'Y']]);
  assert.equal(other.names()[2], '表の値が出るまで待つ（列を選択）');
  assert.equal(other.button('1行だけ試す').disabled, true);
  assert.equal(kept().steps[2].header, '地区', 'the name is kept for the next table');
  // Carried over to another table on screen as well.
  const ui = await valueWait([['P1', 'ノート']]);
  ui.valueColumn(1);
  ui.load([['地区', '品名'], ['ノート', 'P1']]);
  ui.answer('Keep');
  assert.equal(ui.names()[2], 'A列 地区 の値が出るまで待つ');
  ui.load([['品名'], ['P1']]);
  ui.answer('Keep');
  assert.equal(ui.names()[2], '表の値が出るまで待つ（列を選択）');
});

// ---- Loading another table while there are steps (#62) ----
async function twoFields() {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('name-field');
  ui.add('fill');
  ui.choose('area-field');
  return ui;
}
const chosen = ['入力｜入力欄 ← A列：品名', '入力｜入力欄 ← B列：地区'];

test('a table with the same headers keeps the steps and fields without a question, and runs at once', async () => {
  const ui = await twoFields();
  ui.load([['品名', '地区'], ['SAMPLE-C', 'SAMPLE-D']]);
  assert.equal(ui.dialog(), '');
  assert.deepEqual(ui.asked, []);
  assert.deepEqual(ui.list(), chosen);
  assert.match(ui.$('webStatus').textContent, /手順と対象はそのまま使えます/);
  review(ui);
  assert.deepEqual(ui.prepared(), ['name-field=SAMPLE-C', 'area-field=SAMPLE-D']);
});

test('keeping the steps for another layout assigns columns by header name, also on the page', async () => {
  const ui = await twoFields();
  ui.load([['地区', '備考', '品名'], ['SAMPLE-S', 'SAMPLE-X', 'SAMPLE-N']]);
  assert.match(ui.dialog(), /^列の見出しが前の表と違います。手順と対象を残しますか？$/);
  assert.equal(ui.installed(), false, 'nothing changes before the answer');
  ui.answer('Keep');
  assert.equal(ui.dialog(), '');
  assert.match(ui.$('webStatus').textContent, /列を2件割り当て直しました。$/);
  assert.deepEqual(ui.list(), ['入力｜入力欄 ← C列：品名', '入力｜入力欄 ← A列：地区']);
  review(ui);
  assert.deepEqual(ui.prepared(), ['name-field=SAMPLE-N', 'area-field=SAMPLE-S']);
});

test('a header that is missing or appears twice is never assigned by itself; the field stays', async () => {
  const ui = await twoFields();
  ui.load([['地区', '品名', '品名'], ['SAMPLE-S', 'SAMPLE-1', 'SAMPLE-2']]);
  ui.answer('Keep');
  assert.match(ui.$('webStatus').textContent, /列を1件割り当て直しました。列を選び直す手順：1。/);
  assert.deepEqual(ui.list(), ['入力｜入力欄 ← 列を選択', '入力｜入力欄 ← A列：地区']);
  assert.equal(ui.button(ui.runName()).disabled, true);
  assert.match(ui.text(), /表の列が未選択の手順：1。/);
  ui.select(0);
  ui.column(2); // Choosing the column is enough: the field is not chosen again.
  review(ui);
  assert.deepEqual(ui.prepared(), ['name-field=SAMPLE-2', 'area-field=SAMPLE-S']);
});

test('removing everything empties the steps, the targets and the page; not loading changes nothing', async () => {
  const ui = await twoFields();
  ui.load([['別1', '別2'], ['SAMPLE-1', 'SAMPLE-2']]);
  ui.answer('Cancel');
  assert.equal(ui.installed(), false);
  assert.deepEqual(ui.list(), chosen);
  assert.match(ui.$('webStatus').textContent, /読み込みをやめました/);
  ui.load([['別1', '別2'], ['SAMPLE-1', 'SAMPLE-2']]);
  ui.answer('Clear');
  assert.equal(ui.installed(), true);
  assert.deepEqual(ui.list(), []);
  assert.equal(ui.page.closed, true, 'closing the connection removes the marks of the page');
  assert.match(ui.$('webStatus').textContent, /すべて消しました/);
  ui.add('click');
  ui.page.pending = null;
});

test('a table without headers carries over by position, and asks only when the width differs', async () => {
  const ui = await twoFields();
  ui.load([['SAMPLE-1', 'SAMPLE-2']], { header: false });
  assert.match(ui.dialog(), /手順と対象を残しますか/, 'headers on one side only');
  ui.answer('Keep');
  assert.match(ui.$('webStatus').textContent, /列を0件割り当て直しました。列を選び直す手順：1、2。/);
  ui.select(0); ui.column(0);
  ui.select(1); ui.column(1);
  ui.load([['SAMPLE-3', 'SAMPLE-4']], { header: false });
  assert.equal(ui.dialog(), '');
  review(ui);
  assert.deepEqual(ui.prepared(), ['name-field=SAMPLE-3', 'area-field=SAMPLE-4']);
  ui.press('戻って修正する');
  ui.load([['SAMPLE-5', 'SAMPLE-6', 'SAMPLE-7']], { header: false });
  assert.match(ui.dialog(), /手順と対象を残しますか/);
  ui.answer('Keep');
  review(ui);
  assert.deepEqual(ui.prepared(), ['name-field=SAMPLE-5', 'area-field=SAMPLE-6']);
});

test('without steps nothing is asked about targets; unsaved changes are asked about once', async () => {
  const empty = await open();
  empty.load([['別'], ['SAMPLE-1']]);
  assert.equal(empty.dialog(), '');
  assert.equal(empty.installed(), true);
  empty.load([['別2'], ['SAMPLE-2']], { edited: true });
  assert.equal(empty.asked.length, 1, 'the question of the data screen stays for unsaved changes');

  const same = await twoFields();
  same.load([['品名', '地区'], ['SAMPLE-C', 'SAMPLE-D']], { edited: true });
  assert.equal(same.asked.length, 1);
  assert.equal(same.installed(), false);
  same.asked[0]();
  assert.deepEqual(same.list(), chosen);

  const other = await twoFields();
  other.load([['別1', '別2'], ['SAMPLE-1', 'SAMPLE-2']], { edited: true });
  assert.match(other.dialog(), /今の表の、保存していない変更は消えます。\n列の見出しが前の表と違います/);
  assert.deepEqual(other.asked, [], 'one question only');
});

test('steps whose targets were already given up also move to the new columns', async () => {
  const ui = await twoFields();
  ui.$('webRelease').onclick();
  ui.load([['地区', '品名'], ['SAMPLE-S', 'SAMPLE-N']]);
  ui.answer('Keep');
  assert.deepEqual(ui.list(), ['入力｜選び直しが必要 ← B列：品名', '入力｜選び直しが必要 ← A列：地区']);
});

test('a table cannot be replaced while a target is being chosen or the page is checked', async () => {
  const ui = await twoFields();
  ui.pickAgain();
  ui.load([['品名', '地区'], ['SAMPLE-C', 'SAMPLE-D']]);
  assert.equal(ui.installed(), false);
  ui.press('対象選択を取り消す');
  review(ui);
  ui.load([['品名', '地区'], ['SAMPLE-C', 'SAMPLE-D']]);
  assert.equal(ui.installed(), false);
});

// ---- The text that tells a success, and going on after a row that needs a look (#51 B-2b) ----
const success = (ui, position = fills(ui).at(-1)) => ui.reply({ kind: 'filled', position, changed: 0, success: true });
const look = (ui, code = 'mark', position = fills(ui).at(-1)) =>
  ui.reply({ kind: 'review', code, position, step: 2, done: 2, touched: true, unsure: false });
const badges = ui => ui.$('grid').querySelectorAll().map(cell => cell.children[0]?.textContent ?? '');

test('with a text that tells a success the row counts as "成功"; without one it stays unconfirmed', async () => {
  const ui = await inputAndSend(letters(3));
  assert.equal(ui.$('webMarkRow').hidden, false);
  ui.$('webMark').value = ' 受付 しました ';
  checkAll(ui, { shown: true });
  assert.equal(ui.page.sent.findLast(x => x.action === 'workflow').mark, '受付 しました');
  assert.match(sheet(ui), /\n注意\n目印の文字は、今のページにも出ています[^]*\n実行の流れ\n成功の目印：「受付 しました」（最後の手順の後、最大30秒待ちます）/);
  assert.equal(ui.$('webMark').disabled, true);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 2, waiting: 'mark' });
  assert.match(ui.status(), /目印の文字が出るのを待っています/);
  success(ui);
  success(ui);
  ui.reply({ kind: 'stopped', code: 'stale', position: 3, step: 2, done: 2, touched: true, unsure: false });
  assert.match(ui.status(), /3行目の手順2で止まりました：目印の文字は前から出ていたため.*自動ではやり直しません/);
  assert.equal(counts(ui), '成功2・要確認1');
  ui.$('webRowPrev').onclick();
  ui.$('webRowPrev').onclick();
  // Both kinds are passed over, and can be taken in with the one box.
  checkAll(ui);
  assert.match(sheet(ui), /実行する行がありません。[^]*成功の行：2件（1、2行目）\n要確認の行：1件（3行目）/);
  assert.equal(ui.$('webStart').disabled, true);
  ui.$('webAgain').checked = true;
  ui.$('webAgain').onchange();
  assert.match(sheet(ui), /実行する行：3件/);
  ui.press('戻って修正する');
  // Without the text nothing is said to have succeeded, whatever the worker answers.
  ui.$('webMark').value = '  ';
  review(ui, 0, '1行だけ試す');
  assert(!('mark' in ui.page.sent.findLast(x => x.action === 'workflow')));
  ui.$('webStart').onclick();
  success(ui, 1);
  assert.equal(counts(ui), '成功1・実行済み（未確認）1・要確認1');
});

test('going on after a row that needs a look is off unless chosen; three in a row stop, a good one starts the count again', async () => {
  const ui = await inputAndSend(letters(9)), sent = () => ui.page.sent.filter(x => x.action === 'fill').map(x => x.position + (x.onward ? '+' : ''));
  checkAll(ui);
  assert.deepEqual([ui.$('webOnwardRow').hidden, ui.$('webOnward').checked], [false, false]);
  ui.$('webStart').onclick();
  assert.deepEqual(sent(), ['1']);
  ui.$('webCancel').onclick();
  ui.reply({ kind: 'stopped', code: 'cancel', position: 1, step: 1, done: 0, touched: false, unsure: false });
  ui.press('この行をやり直す');
  ui.reply({ kind: 'checked', overwrite: 0 });
  ui.$('webOnward').checked = true;
  ui.$('webStart').onclick();
  look(ui);
  look(ui, 'reload');
  assert.deepEqual(sent(), ['1', '1+', '2+', '3'], 'the third in a row would not be passed over');
  done(ui); // It was good: the count starts again.
  look(ui);
  look(ui);
  assert.deepEqual(sent().slice(4), ['4+', '5+', '6']);
  ui.reply({ kind: 'stopped', code: 'mark', position: 6, step: 2, done: 2, touched: true, unsure: false });
  assert.match(ui.status(), /6行目の手順2で止まりました：目印の文字が出ませんでした。.*要確認が3行続いたため、止まりました。ここまで：実行済み（未確認）1件・要確認5件。要確認の行：5件（1、2、4、5、6行目）。/);
  assert.equal(counts(ui), '実行済み（未確認）1・要確認5・未実行3');
  assert.equal(sent().length, 7, 'nothing is sent again');
  ui.press('次の行から続ける');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.equal(ui.$('webOnward').checked, false, 'it has to be chosen for each run');
  assert.match(sheet(ui), /実行する行：3件（7行目から）/);
});

test('a stop, the end of the table and a page without the first target end the run also when going on was chosen', async () => {
  const begin = async n => {
    const ui = await inputAndSend(letters(n));
    checkAll(ui);
    ui.$('webOnward').checked = true;
    ui.$('webStart').onclick();
    return ui;
  };
  const last = await begin(2);
  look(last);
  assert.equal(last.page.sent.findLast(x => x.action === 'fill').onward, undefined, 'no row is left to go on to');
  done(last);
  assert.match(last.status(), /最後の行まで終わりました。実行済み（未確認）1件・要確認1件。要確認の行：1件（1行目）。自動ではやり直しません。ページを確認してください。/);
  const stopped = await begin(3);
  stopped.$('webCancel').onclick(); // Crosses the end of the row.
  look(stopped);
  stopped.reply({ kind: 'reset' });
  assert.deepEqual(fills(stopped), [1]);
  assert.match(stopped.status(), /中止しました。残りの行は入力していません。要確認1件。/);
  const away = await begin(3);
  look(away);
  away.reply({ kind: 'stopped', code: 'lost', position: 2, step: 0, done: 0, touched: false, unsure: false });
  assert.deepEqual([fills(away), counts(away)], [[1, 2], '要確認1・未実行2']);
  assert.match(away.status(), /2行目の前で止まりました.*何も入力していません。要確認の行：1件（1行目）/);
  const closed = await begin(3);
  look(closed);
  closed.reply({ kind: 'end', code: 'unknown' }); // The tab was closed.
  assert.equal(counts(closed), '要確認2・未実行1');
  assert.deepEqual(fills(closed), [1, 2]);
});

test('each row of the table on screen shows its result in words; the header row and a table that was not run show none', async () => {
  const ui = await inputAndSend(letters(2000));
  assert.deepEqual(badges(ui), Array(13).fill(''));
  checkAll(ui, { bad: [{ position: 2, step: 1 }] });
  ui.$('webOnward').checked = true;
  ui.$('webStart').onclick();
  done(ui);
  look(ui);
  ui.$('webCancel').onclick();
  ui.reply({ kind: 'stopped', code: 'cancel', position: 4, step: 1, done: 0, touched: false, unsure: false });
  assert.deepEqual(badges(ui), ['', '実行済み（未確認）', '飛ばした', '要確認', ...Array(9).fill('未実行')]);
  assert.equal(ui.$('webTableResult').textContent, '全体：実行済み（未確認）1・飛ばした1・要確認1・未実行1997');
  const from = performance.now();
  for (let i = 0; i < 100; i++) ui.$('webRowNext').onclick();
  assert(performance.now() - from < 2000, 'moving in the table is slow: ' + (performance.now() - from));
  assert.deepEqual(badges(ui), ['', ...Array(12).fill('未実行')]);
});

test('the results are saved with row number, result, step, reason and time only; unsaved ones are told', async () => {
  const ui = await inputAndSend([['SECRET-1', 'b'], ['SECRET-2', 'b'], ['SECRET-3', 'b']]), files = [], links = [];
  const { createElement } = globalThis.document;
  globalThis.document.createElement = tag => {
    const node = createElement(tag);
    if (tag === 'a') node.click = () => links.push(node.download);
    return node;
  };
  const { createObjectURL, revokeObjectURL } = URL, { setTimeout } = globalThis, later = [];
  URL.createObjectURL = blob => { files.push(blob); return 'blob:test'; };
  URL.revokeObjectURL = url => { files.revoked = url; };
  globalThis.setTimeout = (fn, ms) => later.push({ fn, ms });
  try {
    assert.equal(ui.$('webSaveRow').hidden, true);
    ui.$('webMark').value = 'MARK-TEXT';
    checkAll(ui);
    ui.$('webStart').onclick();
    success(ui);
    ui.reply({ kind: 'stopped', code: 'mark', position: 2, step: 2, done: 2, touched: true, unsure: false });
    assert.match(ui.$('webSaveNote').textContent, /まだ保存していません。パネルを閉じるか、別の表に切り替えると消えます/);
    assert.equal(globalThis.csvbroinTestNote(), '保存していない実行結果は消えます。\n');
    ui.$('webSave').onclick();
    globalThis.setTimeout = setTimeout;
    assert.deepEqual(links, ['csvbroin-results.csv']);
    later[0].fn();
    assert.equal(files.revoked, 'blob:test');
    const bytes = new Uint8Array(await files[0].arrayBuffer()), text = new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes);
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'Excel reads it as UTF-8 only with this mark');
    const time = '\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d';
    assert.match(text, new RegExp('^行番号,結果,止まった手順,理由,時刻\\r\\n1,成功,,,' + time + '\\r\\n2,要確認,2,目印の文字が出ませんでした,' + time + '\\r\\n3,未実行,,,\\r\\n$'));
    assert.doesNotMatch(text, /SECRET|MARK-TEXT|品名|invalid|https?:/);
    assert.match(ui.$('webSaveNote').textContent, /ダウンロードを始めました。終わったか確認してください/);
    assert.equal(globalThis.csvbroinTestNote(), '');
  } finally { globalThis.setTimeout = setTimeout; Object.assign(URL, { createObjectURL, revokeObjectURL }); }
});

test('unsaved results are told in the question before another table is loaded, and never in a second one', async () => {
  const ran = async () => {
    const ui = await twoFields();
    review(ui);
    ui.$('webStart').onclick();
    done(ui, 1);
    return ui;
  };
  const same = await ran();
  same.load([['品名', '地区'], ['SAMPLE-C', 'SAMPLE-D']]);
  assert.deepEqual([same.asked.length, same.dialog(), same.installed()], [1, '', false]);
  same.asked[0]();
  assert.equal(same.installed(), true);
  assert.equal(same.$('webSaveRow').hidden, true, 'the results are gone');
  same.load([['品名', '地区'], ['SAMPLE-E', 'SAMPLE-F']]);
  assert.equal(same.asked.length, 1, 'without results nothing is asked, as before');
  const other = await ran();
  other.load([['別1', '別2'], ['SAMPLE-1', 'SAMPLE-2']], { edited: true });
  assert.match(other.dialog(), /^保存していない実行結果は消えます。\n今の表の、保存していない変更は消えます。\n列の見出しが/);
  assert.deepEqual(other.asked, []);
});

// ---- Another table after one with rows that were run (#138) ----
// Whether the confirmation tells of it: once, first under 「注意」. The start is offered all the same.
const former = '前の表で実行した行が、この表にもないか確認してください。もう一度実行すると、二重に入力・送信されることがあります。';
const toldFormer = ui => {
  const lines = sheet(ui).split('\n'), at = lines.indexOf(former);
  if (at < 0) { assert.doesNotMatch(sheet(ui), /前の表/); return false; }
  assert.deepEqual([lines[at - 1], lines.filter(line => line.includes('前の表')).length, ui.$('webStart').disabled], ['注意', 1, false]);
  return true;
};
const goBack = ui => ui.press('戻って修正する');
// The row stops after its click: it needs a look.
const halt = ui => ui.reply({ kind: 'stopped', code: 'mark', position: fills(ui).at(-1), step: 2, done: 2, touched: true, unsure: false });
const nextTable = (n = 4) => [['品名', '地区'], ...letters(n)];
// The first row is run, and ends as the page says.
async function ranOnce(end = done, rows = 3) {
  const ui = await inputAndSend(letters(rows));
  review(ui);
  assert.equal(toldFormer(ui), false, 'not with the first table');
  ui.$('webStart').onclick();
  end(ui);
  return ui;
}
// The question about unsaved results, if there is one, is answered with yes.
const swap = (ui, table = nextTable()) => { ui.load(table); ui.asked.pop()?.(); };
const discard = ui => { globalThis.csvbroinTestTable = null; globalThis.csvbroinTestChanged(); };
function save(ui) {
  const { createElement } = document, { createObjectURL } = URL, { setTimeout } = globalThis;
  document.createElement = tag => Object.assign(createElement(tag), { click() {} });
  URL.createObjectURL = () => 'blob:test';
  globalThis.setTimeout = () => {};
  try { ui.$('webSave').onclick(); } finally { document.createElement = createElement; URL.createObjectURL = createObjectURL; globalThis.setTimeout = setTimeout; }
  assert.equal(globalThis.csvbroinTestNote(), '', 'saved');
}

test('a table that takes the place of one with rows that were run is told of before the start, however it came (#138)', async () => {
  const again = ui => { ui.add('fill', 0); ui.choose('field'); ui.add('click'); ui.choose('submit'); };
  const ways = {
    'the same layout, saved': ui => { save(ui); ui.load(nextTable()); assert.deepEqual([ui.asked.length, ui.dialog()], [0, ''], 'nothing more is asked'); },
    'the same layout, not saved': ui => { ui.load(nextTable()); assert.equal(ui.asked.length, 1); ui.asked.pop()(); },
    'another layout, steps kept': ui => { ui.load([['地区', '品名'], ['w', 'v1']]); ui.answer('Keep'); },
    'another layout, steps removed': ui => { ui.load([['別1', '別2'], ['v1', 'w']]); ui.answer('Clear'); again(ui); },
    'the table was removed first': ui => { discard(ui); ui.load(nextTable()); ui.select(0); ui.column(0); },
    'two tables later': ui => { swap(ui); swap(ui); },
    'the row that was run was deleted first': ui => {
      ui.table().list.shift();
      ui.table().at = 0;
      globalThis.csvbroinTestChanged();
      assert.equal(ui.$('webTotal').textContent, '', 'its result went with it');
      swap(ui);
    },
  };
  for (const [name, way] of Object.entries(ways)) for (const end of [success, done, halt]) {
    const ui = await ranOnce(end);
    way(ui);
    review(ui);
    assert.equal(toldFormer(ui), true, name);
    goBack(ui);
    checkAll(ui);
    assert.equal(toldFormer(ui), true, name + ', all rows');
  }
  // Also when every row of the former table was run: the same file may have been chosen by mistake.
  const all = await ranOnce(done, 1);
  swap(all, nextTable(1));
  review(all);
  assert.equal(toldFormer(all), true);
});

test('nothing is told of a former table without a row that was run, nor where no row of a table is used (#138)', async () => {
  // Passed over, or stopped before anything was put in.
  const left = await inputAndSend(letters(2));
  checkAll(left, { bad: [{ position: 1, step: 1 }] });
  left.$('webStart').onclick();
  left.reply({ kind: 'stopped', code: 'missing', position: 2, step: 1, done: 0, touched: false, unsure: false });
  assert.equal(counts(left), '飛ばした1・未実行1');
  swap(left);
  review(left);
  assert.equal(toldFormer(left), false);
  // Only looked at, never started.
  const seen = await inputAndSend(letters(2));
  review(seen);
  goBack(seen);
  swap(seen);
  discard(seen);
  seen.load(nextTable());
  seen.select(0);
  seen.column(0);
  review(seen);
  assert.equal(toldFormer(seen), false);
  // Without an input the steps use no row.
  const clicks = await ranOnce();
  swap(clicks);
  clicks.select(0);
  clicks.remove();
  review(clicks);
  assert.equal(toldFormer(clicks), false);
});

test('the notice of a former table stays until the rows were started with it in view (#138)', async () => {
  const ui = await ranOnce();
  swap(ui);
  review(ui);
  goBack(ui);
  review(ui);
  assert.equal(toldFormer(ui), true, 'going back is no start');
  ui.$('webStart').onclick();
  done(ui);
  checkAll(ui);
  assert.equal(toldFormer(ui), true, 'one row was tried: the rest was not');
  ui.$('webStart').onclick();
  halt(ui); // Row 2.
  ui.press('この行をやり直す');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(ui), /この行は要確認です。/);
  assert.equal(toldFormer(ui), false);
  goBack(ui);
  ui.press('次の行から続ける');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(ui), /2件（3行目から）/);
  assert.equal(toldFormer(ui), false, 'these rows were started with it');
  // The next table is another one again.
  goBack(ui);
  swap(ui);
  checkAll(ui);
  assert.equal(toldFormer(ui), true);
});

test('rows above the one the run began with, and rows that did not fit then, are told of when their turn comes (#138)', async () => {
  const ui = await ranOnce();
  swap(ui);
  ui.$('webRowNext').onclick();
  ui.$('webRowNext').onclick();
  checkAll(ui);
  assert.equal(toldFormer(ui), true);
  ui.$('webStart').onclick();
  done(ui);
  done(ui);
  assert.equal(counts(ui), '実行済み（未確認）2・未実行2');
  while (!ui.$('webRowPrev').disabled) ui.$('webRowPrev').onclick();
  checkAll(ui);
  assert.match(sheet(ui), /2件（1行目から）/);
  assert.equal(toldFormer(ui), true, 'rows 1 and 2 were never started');

  // Row 1 is run again, and row 2 does not fit: nothing was told, so row 2 was not started with it.
  const bad = { bad: [{ position: 2, step: 1 }] }, other = await ranOnce();
  swap(other, nextTable(2));
  review(other);
  other.$('webStart').onclick();
  done(other);
  other.$('webRowPrev').onclick();
  checkAll(other, bad);
  assert.match(sheet(other), /実行する行がありません。/);
  assert.equal(toldFormer(other), false);
  other.$('webAgain').checked = true;
  other.$('webAgain').onchange();
  assert.match(sheet(other), /1件（1行目から）/);
  assert.equal(toldFormer(other), false);
  other.$('webStart').onclick();
  done(other);
  assert.equal(counts(other), '実行済み（未確認）1・飛ばした1');
  checkAll(other); // Its value was corrected.
  assert.match(sheet(other), /1件（2行目から）/);
  assert.equal(toldFormer(other), true);
});

test('a row that was passed over in a run with the notice in view is told of when it is run at last (#138)', async () => {
  const bad = { bad: [{ position: 2, step: 1 }] }, ui = await ranOnce();
  swap(ui, nextTable(3));
  checkAll(ui, bad);
  assert.match(sheet(ui), /2件（1行目から）/);
  assert.equal(toldFormer(ui), true);
  ui.$('webStart').onclick();
  done(ui);
  done(ui);
  assert.deepEqual([fills(ui).slice(1), counts(ui)], [[1, 3], '実行済み（未確認）2・飛ばした1']);
  while (!ui.$('webRowPrev').disabled) ui.$('webRowPrev').onclick();
  // Still not corrected, and only the rows that were started with the notice run again: nothing is told.
  checkAll(ui, bad);
  ui.$('webAgain').checked = true;
  ui.$('webAgain').onchange();
  assert.match(sheet(ui), /2件（1行目から）/);
  assert.equal(toldFormer(ui), false);
  goBack(ui);
  checkAll(ui); // Its value was corrected.
  assert.match(sheet(ui), /1件（2行目から）/);
  assert.equal(toldFormer(ui), true);
  // Started with the notice now: it is not told again.
  ui.$('webStart').onclick();
  halt(ui);
  ui.press('この行をやり直す');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(ui), /この行は要確認です。/);
  assert.equal(toldFormer(ui), false);
});

test('a row that was to run, and was passed over when its turn came, is told of when it is run at last (#138)', async () => {
  const skipped = ui => ui.reply({ kind: 'skipped', position: fills(ui).at(-1), step: 1 });
  const first = ui => { while (!ui.$('webRowPrev').disabled) ui.$('webRowPrev').onclick(); };
  const correct = (ui, at) => { Object.assign(ui.table().list[at], { values: ['corrected', 'w'], revision: 1 }); globalThis.csvbroinTestChanged(); };
  // The value was corrected in the former table, and the row sent. The file still has the old one: it does not fit again.
  const ui = await ranOnce();
  swap(ui, nextTable(3));
  checkAll(ui);
  assert.equal(toldFormer(ui), true);
  ui.$('webStart').onclick();
  done(ui);
  skipped(ui);
  done(ui);
  assert.deepEqual([fills(ui).slice(1), counts(ui)], [[1, 2, 3], '実行済み（未確認）2・飛ばした1']);
  first(ui);
  correct(ui, 1);
  checkAll(ui);
  assert.match(sheet(ui), /1件（2行目から）/);
  assert.equal(toldFormer(ui), true);
  // The same with one row alone.
  const one = await ranOnce();
  swap(one, nextTable(2));
  review(one);
  one.$('webStart').onclick();
  skipped(one);
  correct(one, 0);
  review(one);
  assert.equal(toldFormer(one), true);
  // To run at first, and stopped before anything was put in. The next time its value does not fit before the start.
  const later = await ranOnce();
  swap(later, nextTable(2));
  checkAll(later);
  later.$('webStart').onclick();
  later.reply({ kind: 'stopped', code: 'missing', position: 1, step: 1, done: 0, touched: false, unsure: false });
  const again = found => { later.press('この行をやり直す'); later.reply({ kind: 'checked', overwrite: 0, ...found }); };
  again();
  assert.match(sheet(later), /2件（1行目から）/);
  assert.equal(toldFormer(later), false, 'started with the notice, and not passed over');
  goBack(later);
  again({ bad: [{ position: 1, step: 1 }] });
  later.$('webStart').onclick();
  done(later);
  assert.equal(counts(later), '実行済み（未確認）1・飛ばした1');
  first(later);
  correct(later, 0);
  checkAll(later);
  assert.match(sheet(later), /1件（1行目から）/);
  assert.equal(toldFormer(later), true);
  // The run stopped before the turn of a row that did not fit: it was not to run.
  const short = await ranOnce();
  swap(short, nextTable(3));
  checkAll(short, { bad: [{ position: 3, step: 1 }] });
  assert.match(sheet(short), /2件（1行目から）/);
  short.$('webStart').onclick();
  halt(short);
  correct(short, 2);
  short.press('次の行から続ける');
  short.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(short), /2件（2行目から）/);
  assert.equal(toldFormer(short), true);
  // Rows that were run are passed over in the next run, also one that did not fit when it was to be run again: nothing is told of them.
  const twice = await ranOnce();
  swap(twice, nextTable(2));
  checkAll(twice);
  twice.$('webStart').onclick();
  done(twice);
  done(twice);
  first(twice);
  checkAll(twice, { bad: [{ position: 1, step: 1 }] });
  twice.$('webAgain').checked = true;
  twice.$('webAgain').onchange();
  assert.match(sheet(twice), /1件（2行目から）/);
  twice.$('webStart').onclick();
  done(twice);
  first(twice);
  checkAll(twice);
  assert.match(sheet(twice), /実行する行がありません。/);
  assert.equal(toldFormer(twice), false);
});

test('a page that was loaded again without the values needs a look', async () => {
  const ui = await inputAndSend();
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 1, waiting: 'reload' });
  assert.match(ui.status(), /入力した値が残っているか確認しています/);
  ui.reply({ kind: 'stopped', code: 'reload', position: 1, step: 1, done: 0, touched: true, unsure: true });
  assert.match(ui.status(), /手順1で止まりました：ページが読み込み直され、入力した値が残っていません/);
  assert.equal(counts(ui), '要確認1');
});

// ---- Empty cells that are left alone ----
test('choosing to leave empty cells alone changes the rows, the numbers and the start at once, without another check', async () => {
  const ui = await open([['a', ''], ['b', 'w'], ['', 'w']]);
  ui.add('fill', 0);
  ui.choose('name');
  ui.add('fill');
  ui.choose('list');
  const set = on => { ui.$('webBlank').checked = on; ui.$('webBlank').onchange(); }, checks = () => ui.page.sent.filter(x => x.action === 'workflow').length;
  globalThis.csvbroinTestRan = false;
  checkAll(ui, { overwrite: 1, holds: [2], bad: [{ position: 1, step: 2, filled: 0 }, { position: 2, step: 2 }] });
  const sent = ui.page.sent.length;
  assert.equal(globalThis.csvbroinTestRan, false, 'preview must not record the leading skipped rows');
  assert.deepEqual([ui.$('webBlankRow').hidden, ui.$('webBlank').checked], [false, false]);
  assert.match(sheet(ui), /実行する行：1件（3行目から）\n[^]*欄が1件あります[^]*値が欄に合わない行：2件（1、2行目）[^]*\n3行目の手順と、入力する値\n1：入力｜.*：（空欄：欄を空にします）\n2：入力｜.*：w/);
  set(true);
  assert.match(sheet(ui), /実行する行：2件（1行目から）\n[^]*欄が1件あります[^]*値が欄に合わない行：1件（2行目）[^]*\n1：入力｜.*：a\n2：入力｜.*：（空欄：入力しません。元の値を残します）/);
  set(false);
  set(true);
  assert.equal(ui.page.sent.length, sent, 'redrawing the preview sends no command');
  assert.equal(globalThis.csvbroinTestRan, false, 'redrawing must not record a result');
  ui.$('webStart').onclick();
  assert.equal(globalThis.csvbroinTestRan, true);
  done(ui);
  done(ui);
  assert.equal(checks(), 1);
  assert.deepEqual(ui.page.sent.filter(x => x.action === 'fill'), [{ action: 'fill', position: 1, keepBlank: true }, { action: 'fill', position: 3, keepBlank: true }]);
  // One row alone, which can only be run this way. A field that no row writes is not overwritten.
  const one = await open([['a', '']]);
  one.add('fill', 0);
  one.choose('name');
  one.add('fill');
  one.choose('list');
  one.press('1行だけ試す');
  one.reply({ kind: 'checked', overwrite: 1, holds: [2], bad: [{ position: 1, step: 2, filled: 0 }] });
  assert.match(sheet(one), /実行する行がありません/);
  assert.deepEqual([one.$('webStart').disabled, one.$('webBlankRow').hidden], [true, false]);
  one.$('webBlank').checked = true;
  one.$('webBlank').onchange();
  assert.equal(one.$('webStart').disabled, false);
  assert.doesNotMatch(sheet(one), /上書き/);
});

test('without an empty cell in the rows nothing is offered; white space is a value', async () => {
  const ui = await inputAndSend([['a', ''], [' ', '']]); // The second column is not used.
  checkAll(ui);
  assert.equal(ui.$('webBlankRow').hidden, true);
  ui.$('webStart').onclick();
  assert.equal(ui.page.sent.at(-1).keepBlank, undefined);
});

// ---- More kinds of fields, and what is being waited for (#51 C-1a) ----
test('the confirmation says what each kind of field gets, in the form that goes in', async () => {
  const ui = await open([['2026/1/5', '○'], ['1,000', ''], ['営業', '標準']]);
  ui.add('fill', 0);
  ui.choose('day', 'date', { shape: 'input', name: '希望日' });
  ui.add('fill');
  ui.choose('agree', 'checkbox', { shape: 'input', name: '同意' });
  assert.deepEqual(ui.list(), ['入力｜日付欄「希望日」 ← A列：品名', '入力｜チェックボックス「同意」 ← B列：地区']);
  review(ui);
  assert.match(sheet(ui), /→ 希望日：2026-01-05（「2026\/1\/5」を欄の形式に変換します）\n2：入力｜.* → 同意：オンにする/);
  ui.press('戻って修正する');
  ui.$('webRowNext').onclick();
  ui.select(0);
  ui.choose('count', 'number');
  review(ui);
  assert.match(sheet(ui), /→ 数値欄：1000（「1,000」を欄の形式に変換します）\n[^\n]*：（空欄：オフにします）/);
  ui.$('webBlank').checked = true;
  ui.$('webBlank').onchange();
  assert.match(sheet(ui), /：（空欄：入力しません。元の値を残します）/);
  ui.press('戻って修正する');
  ui.$('webRowNext').onclick();
  ui.select(0);
  ui.choose('dept', 'select');
  ui.select(1);
  ui.choose('plan', 'radio');
  ui.press(ui.runName());
  ui.reply({ kind: 'checked', overwrite: 0, worded: [{ step: 1, rows: [1] }] });
  assert.match(sheet(ui), /：営業（表示文字で選びます）\n2：入力｜.*：標準（表示文字で選びます）/);
  ui.press('戻って修正する');
  review(ui);
  assert.match(sheet(ui), /：営業\n/, 'found by the value inside');
});

const waiting = ui => ui.$('webWait').hidden ? '' : ui.$('webWaitText').textContent + '｜' + ui.$('webWaitLeft').textContent;
test('while the text that tells a success is waited for, it and the seconds left are shown; they are not read aloud each second', async () => {
  const ui = await open([['A', ''], ['B', '']]);
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('click');
  ui.choose('send');
  ui.$('webMark').value = '受付番号';
  ui.$('webMarkSeconds').value = '90';
  review(ui, 0, '最後まで実行');
  assert.match(sheet(ui), /成功の目印：「受付番号」（最後の手順の後、最大90秒待ちます）/);
  assert.equal(ui.page.sent.at(-1).markSeconds, 90);
  ui.$('webStart').onclick();
  assert.equal(waiting(ui), '');
  let spoken = [];
  const status = ui.$('webStatus');
  let text = status.textContent;
  Object.defineProperty(status, 'textContent', { get: () => text, set: next => { text = next; spoken.push(next); } });
  for (const left of [18, 17, 16]) ui.reply({ kind: 'progress', step: 2, waiting: 'mark', left });
  assert.equal(waiting(ui), '登録の結果を待っています。「受付番号」が出れば次へ進みます。｜あと最大16秒');
  assert.equal(spoken.length, 1);
  ui.reply({ kind: 'progress', step: 2, waiting: 'load' });
  assert.equal(waiting(ui), '登録の結果を待っています。「受付番号」が出れば次へ進みます。｜ページの読み込み中です（残り16秒。この間は数えません）');
  ui.reply({ kind: 'progress', step: 2, waiting: 'page' });
  assert.match(waiting(ui), /ページの応答を待っています（残り16秒/);
  ui.reply({ kind: 'progress', step: 2, waiting: 'stale', left: 15 });
  assert.match(waiting(ui), /が新しく出れば次へ進みます。｜あと最大15秒$/);
  ui.reply({ kind: 'filled', position: 1, changed: 0, success: true });
  assert.equal(waiting(ui), '', 'gone as soon as the next row begins');
  ui.reply({ kind: 'progress', step: 2, waiting: 'mark', left: 30 });
  assert.match(waiting(ui), /出れば完了です。/, 'the last row');
  ui.page.halted = null;
  ui.$('webCancel').onclick();
  assert.equal(waiting(ui), '');
  ui.reply({ kind: 'stopped', code: 'cancel', position: 2, step: 2, done: 2, touched: true, unsure: false });
  assert.equal(waiting(ui), '');
});

test('a wait step shows what it waits for in the same place', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('go');
  for (const mode of ['appear', 'seconds']) {
    ui.add('wait');
    const { item } = ui.rows().at(-1), field = name => descendants(item).find(x => x.attrs['aria-label']?.endsWith('：' + name));
    field('待機の種類').value = mode;
    field('待機の種類').onchange();
    const now = name => descendants(ui.rows().at(-1).item).find(x => x.attrs['aria-label']?.endsWith('：' + name));
    if (mode === 'appear') { now('待つ文字').value = '完了'; now('待つ文字').oninput(); }
  }
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 2, waiting: 'text', left: 12 });
  assert.equal(waiting(ui), '「完了」が出るのを待っています。｜あと最大12秒');
  ui.reply({ kind: 'progress', step: 3, waiting: 'load' });
  assert.equal(waiting(ui), '', 'another step that only waits for the page');
  ui.reply({ kind: 'progress', step: 3, waiting: 'seconds', left: 3 });
  assert.equal(waiting(ui), '3秒待っています。｜あと3秒');
});

test('a number of seconds for the text that cannot be used is told before the run, only where there is a text', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('go');
  for (const seconds of ['0', '301', '1.5', '']) {
    ui.$('webMark').value = '受付';
    ui.$('webMarkSeconds').value = seconds;
    ui.$('webMarkSeconds').oninput();
    assert.equal(ui.button('実行').disabled, true, seconds);
    assert.match(ui.text(), /成功の目印を待つ秒数を、1〜300にしてください。/);
    ui.$('webMark').value = '';
    ui.$('webMark').oninput();
    assert.equal(ui.button('実行').disabled, false);
  }
  review(ui);
  assert.equal(ui.page.sent.at(-1).mark, undefined);
});

// ---- Targets that only their place tells (#51 C-1b) ----
test('targets looked for by place are marked in the list and in the confirmation, without another question', async () => {
  const ui = await open([['A', 'B']]);
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('fill', 1);
  ui.choose('other');
  ui.reply({ kind: 'place', at: 'page', missing: [], placed: [2] });
  assert.deepEqual(ui.list().map(text => text.includes('（位置で探します）')), [false, true]);
  ui.press(ui.runName());
  ui.reply({ kind: 'checked', overwrite: 0, placed: [2] });
  assert.match(sheet(ui), /注意\n位置だけで探す対象：手順2。/);
  assert.equal(ui.$('webStart').disabled, false);
  ui.press('戻って修正する');
  review(ui);
  assert.doesNotMatch(sheet(ui), /位置だけで/);
});

test('fields whose id is on another one, or that are called otherwise now, are told, and only the first stops (#138)', async () => {
  const ui = await open([['A', 'B']]);
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('fill', 1);
  ui.choose('other');
  // Of the first step: refused before anything is done, at the step.
  ui.press(ui.runName());
  ui.reply({ kind: 'refused', code: 'target', step: 1, why: 'shifted' });
  const why = '欄の名前が選んだときと違い、選んだときの名前の欄がほかにあります。ページの欄が増えたり、並びが変わったりしていないか確認してください。';
  assert(ui.text().includes('手順1：' + why), ui.text());
  assert.equal(ui.page.sent.filter(x => x.action === 'fill').length, 0);
  // Of a later step: told in the confirmation, which asks nothing more.
  ui.press(ui.runName());
  ui.reply({ kind: 'checked', overwrite: 0, renamed: [1], shifted: [2] });
  assert.match(sheet(ui), /注意\nこのページでは欄がずれている手順：手順2。このページの欄なら、その手順で止まるので、選び直してください。あとのページの欄なら、そのままで使えます。\n欄の名前が、選んだ時と違う手順：手順1。ページの印の場所が正しいか確認し、このページの違う欄なら、選び直してください。あとのページの欄なら、そのままで使えます。/);
  assert.equal(ui.$('webStart').disabled, false);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 2, waiting: 'shifted' });
  assert.match(ui.status(), /欄の名前が、選んだときと同じになるのを待っています。$/);
  ui.reply({ kind: 'stopped', code: 'shifted', position: 1, step: 2, done: 1, touched: true, unsure: false });
  assert(ui.status().includes('手順2で止まりました：' + why), ui.status());
  // The next check begins anew.
  bar(ui).find(x => x.dataset.action === 'edit').onclick();
  review(ui);
  assert.doesNotMatch(sheet(ui), /ずれている|選んだ時と違う/);
});

test('a double is refused with its reason', async () => {
  const ui = await open([['A']]);
  ui.add('fill');
  const { target } = ui.page.pending;
  ui.reply({ kind: 'rejected', target, why: 'many' });
  assert.match(ui.text(), /同じ名前・見出し・文字のものがほかにもあり、1つに決められないため選べません。/);
  assert.match(ui.status(), /1つに決められません/);
  ui.choose('field');
  assert.equal(ui.list().length, 1);
});

// ---- Saved steps (#51 C-2) ----
const site = 'https://combo-b.csvbroin.invalid';
const clueFor = (role, id) => ({ role, type: role === 'input' ? 'text' : 'BUTTON:submit', id, name: '', label: role === 'input' ? 0 : 5 });
const kept = storage => [...storage.map].map(([key, text]) => ({ key, ...JSON.parse(text) }));
const savedRows = ui => ui.$('webSavedList').children.map(item => ({ name: item.children[0].children[0].textContent,
  press: text => { const found = item.children[1].children.find(x => x.textContent === text); assert.equal(found.disabled, false, text); found.onclick(); } }));
const memoryOf = storage => { const made = memory(); for (const [key, text] of storage.map) made.setItem(key, text); return made; };
const wait = () => new Promise(done => setImmediate(done));
// Two inputs, a wait and a button, with a text for a success.
async function build(storage = memory(), data) {
  const ui = await open(data, { storage });
  ui.add('fill', 0);
  ui.choose('a', 'text', { clue: clueFor('input', 'a') });
  ui.add('fill', 1);
  ui.choose('b', 'text', { clue: clueFor('input', 'b') });
  ui.add('click');
  ui.choose('go', undefined, { shape: 'button', name: '登録する', clue: clueFor('click', 'go') });
  ui.$('webMark').value = '受付';
  ui.$('webMark').oninput();
  return ui;
}
test('a headerless source shared by an input and a value wait reopens on the same column (#138)', async () => {
  const first = await valueWait([['before', 'other']]);
  first.table().header = false;
  globalThis.csvbroinTestChanged();
  first.valueColumn(0);
  const { storage } = first;
  const saved = kept(storage)[0].plan;
  assert.deepEqual([saved.steps[0], saved.steps[2]].map(x => [x.column, x.header]), [[1, null], [1, null]]);
  assert.ok(!JSON.stringify(saved).includes('before'));
  const ui = await open(undefined, { storage, url: site + '/entry', table: false });
  ui.load([['after', 'unrelated']], { header: false });
  ui.press('1行だけ試す');
  const { steps, rows } = ui.page.sent.at(-1);
  assert.equal(steps[0].column, ui.table().columns[0]);
  assert.equal(steps[2].column, steps[0].column);
  assert.deepEqual(rows[0], [[steps[0].column, 'after']]);
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(ui), /待機｜「after」が出るまで待つ/);
  assert.doesNotMatch(sheet(ui), /列の番号で合わせました/);
});

test('an invalid plan candidate updates column memory without overwriting the saved plan (#138)', async () => {
  const ui = await build(), before = kept(ui.storage);
  const fill = { id: 'field', kind: 'fill', columnId: ui.table().columns[1] };
  // Exercise the panel boundary with a wait mode the saved format refuses.
  window.csvbroinComboWorkflow.syncSteps([fill, { id: 'bad', kind: 'wait', mode: 'unknown' }]);
  assert.deepEqual(kept(ui.storage), before);
  // The column disappears before the candidate becomes valid. Keep its last known heading only.
  ui.table().columns.pop();
  ui.table().names.pop();
  ui.table().list[0].values.pop();
  window.csvbroinComboWorkflow.syncSteps([fill]);
  const [step] = kept(ui.storage)[0].plan.steps;
  assert.deepEqual([step.column, step.header], [null, '地区']);
});

test('steps are saved with every change, without values or the names shown on screen', async () => {
  const ui = await open();
  ui.add('fill', 0);
  assert.equal(ui.storage.map.size, 0, 'nothing before a target is chosen');
  const full = await build(), [{ plan }] = kept(full.storage);
  assert.equal(full.storage.map.size, 1, 'one entry, changed in place');
  assert.deepEqual(plan, { format: 'csvbroin-web-plan', version: 1, name: '手順1', origin: site, path: '/entry', steps: [
    { kind: 'fill', column: 1, header: '品名', target: clueFor('input', 'a') }, { kind: 'fill', column: 2, header: '地区', target: clueFor('input', 'b') },
    { kind: 'click', target: clueFor('click', 'go') }], success: { text: '受付', seconds: 30 }, home: null });
  assert(!/SAMPLE|登録する/.test([...full.storage.map.values()].join()));
  assert.deepEqual([full.$('webSavedTitle').textContent, full.$('webSavedFacts').textContent.split('・').at(-1)], ['手順セット「手順1」', '自動で保存しています']);
  full.select(1);
  full.column(0);
  assert.deepEqual(kept(full.storage)[0].plan.steps.map(x => x.header), ['品名', '品名', undefined]);
  full.remove();
  assert.equal(kept(full.storage)[0].plan.steps.length, 2);
  full.$('webSavedName').value = ' 申請の登録 ';
  full.$('webSavedName').oninput();
  assert.equal(kept(full.storage)[0].plan.name, '申請の登録');
  // Losing the page loses nothing that is saved.
  const before = kept(full.storage)[0].plan;
  full.reply({ kind: 'end', code: 'context' });
  assert.deepEqual(kept(full.storage)[0].plan, before);
});
test('the saved set explains mixed missing and ambiguous targets before loading the table (#109)', async () => {
  const { storage } = await build(), ui = await open(undefined, { storage, url: site + '/entry', table: false });
  const before = kept(storage)[0].plan;
  ui.reply({ kind: 'place', at: 'page', missing: [2, 3], ambiguous: [3] });
  assert.match(ui.status(), /手順2の対象は、このページにありません。手順3の対象をこのページでは1つに決められません/);
  assert.match(ui.$('webBeginText').textContent, /手順3の対象をこのページでは1つに決められません.*手順を確認・修正する.*列が未選択なら選びます.*選び直す/);
  ui.$('webSkip').onclick();
  assert.doesNotMatch(ui.status(), /手順を確認・修正する/);
  ui.reply({ kind: 'place', at: 'page', missing: [2, 3] });
  assert.doesNotMatch(ui.status(), /決められません/);
  assert.match(ui.status(), /手順2、3の対象は、このページにありません/);
  assert.deepEqual(kept(storage)[0].plan, before);
});

test('the steps used last open with the panel, before any table; nothing runs, and only what is missing needs a choice', async () => {
  const { storage } = await build(), ui = await open(undefined, { storage, url: site + '/entry?key=SECRET', table: false });
  assert.deepEqual(ui.page.sent, [{ action: 'restore', origin: site, path: '/entry', targets: ui.page.sent[0].targets, numbers: [[1, 1], [2, 2], [3, 3]], workerPort: ui.page.workerPort.name }]);
  assert.deepEqual(ui.page.sent[0].targets.map(({ role, mark, clue }) => [role, mark, clue.id]), [['input', 1, 'a'], ['input', 2, 'b'], ['click', 3, 'go']]);
  ui.reply({ kind: 'place', at: 'page', missing: [2], named: [{ mark: 1, shape: 'input', name: '氏名' }, { mark: 3, shape: 'button', name: '登録する' }] });
  assert.match(ui.status(), /^保存した手順セット「手順1」を開きました。手順2の対象は、このページにありません。.*表を読み込むと、実行できます。$/);
  assert.deepEqual(ui.list(), ['入力｜入力欄「氏名」 ← 列を選択', '入力｜入力欄（このページにはありません） ← 列を選択', 'クリック｜ボタン「登録する」']);
  assert.equal(ui.$('webMark').value, '受付');
  assert.equal(ui.$('webBegin').hidden, false);
  ui.$('webSkip').onclick();
  assert.match(ui.text(), /表を読み込むと、実行できます。/, 'at the steps, too');
  // The columns are in another order. They are found by their names.
  ui.load([['地区', 'ほか', '品名'], ['X', 'Y', 'Z']]);
  assert.deepEqual(ui.list().map(x => x.split(' ← ')[1]), ['C列：品名', 'A列：地区', undefined]);
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  review(ui);
  assert.deepEqual(ui.prepared(), ['saved-a=Z', 'saved-b=X', 'click:saved-go']);
  assert.doesNotMatch(sheet(ui), /番号で合わせました/);
  assert(!ui.page.sent.some(x => x.action === 'fill'), 'never started by itself');
  assert.equal(storage.map.size, 1);
  assert.deepEqual(kept(storage)[0].plan.steps.map(x => x.column), [3, 1, undefined]);
});
// ---- Before there is a table (#94) ----
const begin = ui => ({ on: document.body.dataset.screen, flow: !ui.$('webBegin').hidden && !ui.$('webBeginFlow').hidden, name: ui.$('webBeginSet').hidden ? '' : ui.$('webBeginName').textContent,
  text: ui.$('webBeginSet').hidden ? '' : ui.$('webBeginText').textContent, again: !ui.$('webBeginAgain').hidden, skip: ui.$('webSkip').hidden ? '' : ui.$('webSkip').textContent, told: ui.$('webStatus').dataset.told });
const nothing = { on: 'edit', flow: false, name: '', text: '', again: false, skip: '' };
const first = { on: 'start', flow: true, name: '', text: '', again: false, skip: 'CSVを使わずに手順を作る' };
const untold = ({ told, ...rest }) => rest;
test('without a table the panel shows how to begin; a table or one button leads to the steps, for good', async () => {
  const ui = await open(undefined, { table: false });
  assert.deepEqual(begin(ui), { ...first, told: 'true' });
  const ways = () => ['webLoad', 'webPaste', 'webNew', 'webTable'].filter(id => !ui.$(id).hidden);
  assert.deepEqual(ways(), ['webLoad', 'webPaste', 'webNew']);
  assert(!ui.all().some(x => x.dataset.action === 'add' || x.dataset.action === 'all'), 'nothing to run is offered');
  // A file that could not be read is told, and the screen stays.
  ui.$('dataStatus').textContent = 'CSVを読み取れません。';
  globalThis.csvbroinTestChanged();
  assert.deepEqual([ui.$('webCsvStatus').textContent, begin(ui).on], ['CSVを読み取れません。', 'start']);
  ui.load([['品名'], ['A']]);
  assert.deepEqual(untold(begin(ui)), nothing);
  assert.deepEqual(ways(), ['webLoad', 'webTable']);
  // The table is discarded, and nothing was made of it: from the beginning.
  globalThis.csvbroinTestTable = null;
  globalThis.csvbroinTestChanged();
  assert.deepEqual(untold(begin(ui)), first);
  ui.$('webSkip').onclick();
  assert.deepEqual(untold(begin(ui)), nothing);
  ui.add('click');
  ui.choose('go');
  ui.remove();
  assert.equal(begin(ui).on, 'edit', 'it does not come back while the steps are made');
  assert(!ui.page.sent.some(x => ['workflow', 'fill'].includes(x.action)));
});
test('the permission comes first only where the page cannot be reached without it', async () => {
  for (const [allowed, url, first] of [[false, null, true], [false, site + '/entry', false], [true, null, false]]) {
    const ui = await open(undefined, { url: url ?? 'about:blank', table: false, allowed });
    await wait();
    assert.deepEqual([ui.$('webGrantNote').hidden, ui.$('webGrant').hidden], [!first, allowed], JSON.stringify([allowed, url]));
    ui.load([['品名'], ['A']]);
    assert.equal(ui.$('webGrantNote').hidden, true, 'at the steps it is one button among others');
  }
});
test('steps that open by themselves are named before the table, with what became of their targets', async () => {
  const { storage } = await build(), ui = await open(undefined, { storage, url: site + '/entry', table: false });
  const now = text => ({ on: 'start', flow: false, name: '手順1（3手順）', text, again: false, skip: '手順を確認・修正する', told: 'true' });
  assert.deepEqual(begin(ui), now('対象を探しています。'));
  ui.reply({ kind: 'place', at: 'page', missing: [2] });
  assert.deepEqual(begin(ui), now('手順2の対象は、このページにありません。ほかのページの対象なら、そのままで使えます。表を読み込むと、実行できます。そうでなければ、「手順を確認・修正する」を押し、その手順だけ選び直してください。'));
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.deepEqual(begin(ui), now('対象はすべて見つかりました。表を読み込むと、実行できます。'), 'as it is now, not as it was when they opened');
  ui.reply({ kind: 'place', at: 'elsewhere', missing: [] });
  assert.match(begin(ui).text, /^別のサイトへ移動しました/);
  // The page is lost: why is told in the bar, and one button looks for the targets again.
  ui.reply({ kind: 'end', code: 'timeout' });
  assert.deepEqual(begin(ui), { ...now('ページにつながっていません。ページの読み込みが終わってから、「開き直す」を押してください。'), again: true, told: 'false' });
  assert.match(ui.status(), /応答がない/);
  ui.$('webBeginAgain').onclick();
  assert.equal(ui.page.sent.filter(x => x.action === 'restore').length, 2);
  assert.equal(begin(ui).again, false);
  ui.$('webSkip').onclick();
  assert.deepEqual([begin(ui).on, ui.list().length], ['edit', 3]);
  // Put away: how to begin, with the message about it.
  const other = await open(undefined, { storage, url: site + '/entry', table: false });
  other.$('webSavedNew').onclick();
  assert.deepEqual(begin(other), { ...first, told: 'false' });
});
test('steps that could not be connected when they opened say so once; steps without a table are shown at once', async () => {
  const { storage } = await build(), ui = await open(undefined, { storage, url: site + '/entry', table: false });
  ui.reply({ kind: 'end', code: 'connection' });
  assert.deepEqual([begin(ui).again, begin(ui).told], [true, 'true'], ui.status());
  assert.match(ui.status(), /ページにつながりませんでした/);
  const single = await open();
  single.add('click');
  single.choose('go', undefined, { clue: clueFor('click', 'go') });
  const plain = await open(undefined, { storage: single.storage, url: site + '/entry', table: false });
  assert.deepEqual([begin(plain).on, plain.list().length], ['edit', 1]);
});
test('a column found only by its number is told before the run, and becomes the right one with the start', async () => {
  const { storage } = await build(), ui = await open([['P', 'Q']], { storage, url: site + '/entry', table: false });
  ui.load([['品名', '別の見出し'], ['P', 'Q']]);
  review(ui);
  assert.match(sheet(ui), /表の見出し名が合わず、列の番号で合わせました：手順2。入る値が正しいか確認してください。/);
  assert.equal(kept(storage)[0].plan.steps[1].header, '地区', 'not taken over by only loading a table');
  ui.$('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1, changed: 0 });
  assert.equal(kept(storage)[0].plan.steps[1].header, '別の見出し');
  // Too few columns: that step waits for a choice. The next table may have it again.
  const few = await open(undefined, { storage: (await build()).storage, url: site + '/entry', table: false });
  few.load([['品名'], ['P']]);
  assert.deepEqual(few.list().map(x => x.split(' ← ')[1]), ['A列：品名', '列を選択', undefined]);
  few.load([['品名', '地区'], ['P', 'Q']]);
  few.answer('Keep');
  assert.deepEqual(few.list().map(x => x.split(' ← ')[1]), ['A列：品名', 'B列：地区', undefined]);
});
test('sharing a column found by number keeps one saved source and warns until start', async () => {
  const { storage } = await build();
  const csv = [['品名', '追加見出し'], ['P', 'Q']];
  const reopen = async source => {
    const ui = await open(undefined, { storage: memoryOf(source), url: site + '/entry', table: false });
    ui.load(csv);
    return ui;
  };
  const ui = await reopen(storage);
  ui.select(0);
  ui.column(1);
  const columns = panel => kept(panel.storage)[0].plan.steps.slice(0, 2).map(({ column, header }) => [column, header]);
  assert.deepEqual(columns(ui), [[2, '地区'], [2, '地区']], 'the explicit share joins the saved source without accepting the fallback');
  const reloaded = await reopen(ui.storage);
  reloaded.load([['品名', '追加見出し'], ['R', 'S']]);
  review(reloaded);
  assert.deepEqual(reloaded.prepared(), ['saved-a=S', 'saved-b=S', 'click:saved-go']);
  assert.match(sheet(reloaded), /列の番号で合わせました：手順1、2。/);
  assert.deepEqual(columns(reloaded), [[2, '地区'], [2, '地区']]);
  reloaded.$('webCancel').onclick();

  const reordered = [['追加見出し', '品名'], ['S', 'R']];
  reloaded.load(reordered);
  reloaded.answer('Keep');
  assert.deepEqual(columns(reloaded), [[1, '地区'], [1, '地区']], 'carrying the selected column to another position preserves its new position and old heading');
  const again = await open(undefined, { storage: memoryOf(reloaded.storage), url: site + '/entry', table: false });
  again.load(reordered);
  review(again);
  assert.deepEqual(again.prepared(), ['saved-a=S', 'saved-b=S', 'click:saved-go']);
  assert.match(sheet(again), /列の番号で合わせました：手順1、2。/);
  again.$('webStart').onclick();
  assert.deepEqual(columns(again), [[1, '追加見出し'], [1, '追加見出し']]);
  again.reply({ kind: 'filled', position: 1, changed: 0 });
});
test('moving a guessed column cannot merge it with a source left unassigned', async () => {
  for (const names of [['共通', '共通'], ['品名', '地区']]) {
    const { storage } = await build();
    const [{ key, used, plan }] = kept(storage);
    plan.steps.slice(0, 2).forEach((step, i) => { step.header = names[i]; });
    storage.setItem(key, JSON.stringify({ used, plan }));
    const ui = await open(undefined, { storage, url: site + '/entry', table: false });
    ui.load([['一', '二'], ['A', 'B']]);
    const replacement = [['二', '三'], ['B', 'C']];
    ui.load(replacement);
    ui.answer('Keep');
    const choices = panel => panel.list().slice(0, 2).map(x => x.split(' ← ')[1]);
    assert.deepEqual(choices(ui), ['列を選択', 'A列：二']);
    assert.deepEqual(kept(storage)[0].plan.steps.slice(0, 2).map(x => [x.column, x.header]), [[null, names[0]], [1, names[1]]]);
    const reopened = await open(undefined, { storage: memoryOf(storage), url: site + '/entry', table: false });
    reopened.load(replacement);
    assert.deepEqual(choices(reopened), choices(ui));
    assert.equal(reopened.button(reopened.runName()).disabled, true);
  }
});
test('editing out a preceding column updates the saved position without accepting a guess', async () => {
  const { storage } = await build();
  const ui = await open(undefined, { storage, url: site + '/entry', table: false });
  ui.load([['一', '二', '三'], ['ONE', 'TWO', 'THREE']]);
  ui.select(0);
  ui.column(1);
  // The data editor keeps the IDs of surviving columns.
  const table = ui.table();
  for (const row of [table.columns, table.names, table.list[0].values]) row.splice(0, 1);
  globalThis.csvbroinTestChanged();
  assert.deepEqual(kept(storage)[0].plan.steps.slice(0, 2).map(x => [x.column, x.header]), [[1, '地区'], [1, '地区']]);
  const reopened = await open(undefined, { storage: memoryOf(storage), url: site + '/entry', table: false });
  reopened.load([['二', '三'], ['TWO', 'THREE']]);
  review(reopened);
  assert.deepEqual(reopened.prepared(), ['saved-a=TWO', 'saved-b=TWO', 'click:saved-go']);
  assert.match(sheet(reopened), /列の番号で合わせました：手順1、2。/);
  reopened.$('webCancel').onclick();
});
test('other sites, a list that is begun, and steps that were put away are left alone', async () => {
  const { storage } = await build();
  const other = await open(undefined, { storage, url: 'https://other.invalid/' });
  assert.deepEqual(other.page.sent, []);
  assert.equal(savedRows(other).length, 0);
  assert.match(other.$('webSavedRest').textContent, /ほかのサイトの手順セット：1件/);
  await other.go({ url: site + '/entry', status: 'loading' });
  assert.deepEqual(other.page.sent, [], 'not while it loads');
  await other.go({ status: 'complete' });
  assert.equal(other.page.sent[0].action, 'restore', 'the tab came to the site');
  other.$('webSavedNew').onclick();
  assert.deepEqual(other.list(), []);
  assert.equal(other.$('webMark').value, '');
  await other.go({});
  assert.equal(other.page.sent.filter(x => x.action === 'restore').length, 1, 'put away: not opened again by itself');
  assert.equal(kept(storage)[0].plan.steps.length, 3, 'and still saved');
  other.load([['品名', '地区'], ['1', '2']]);
  other.add('fill');
  other.choose('new', 'text', { clue: clueFor('input', 'new') });
  assert.deepEqual(kept(storage).map(x => [x.plan.name, x.plan.steps.length]), [['手順1', 3], ['手順2', 1]]);
  savedRows(other).find(x => x.name === '手順1').press('切り替える');
  assert.equal(other.list().length, 3, 'another one can be opened over it');
  assert.deepEqual(savedRows(other).map(x => x.name), ['手順2'], 'the one in use has its own frame');
  assert.deepEqual([other.$('webSavedNow').hidden, other.$('webSavedName').value, other.$('webSavedOthers').textContent], [false, '手順1', 'このサイトのほかの手順セット']);
  assert.equal(kept(storage).find(x => x.plan.name === '手順2').plan.steps.length, 1);
  const begun = await open(undefined, { storage });
  begun.add('click');
  assert.equal(begun.rows().length, 1);
});
test('steps of one site are never saved over those of another', async () => {
  const ui = await build();
  ui.reply({ kind: 'end', code: 'context' });
  ui.page.origin = 'https://other.invalid';
  ui.select(0);
  ui.press(ui.rows()[0].pick);
  ui.point('x', 'text', { clue: clueFor('input', 'x') });
  const plans = kept(ui.storage).map(x => x.plan);
  assert.deepEqual(plans.map(x => [x.origin, x.steps.map(step => step.target?.id ?? null)]), [[site, ['a', 'b', 'go']], ['https://other.invalid', ['x', null, null]]]);
});
test('one or all can be deleted, and put back', async () => {
  const ui = await build(), before = kept(ui.storage);
  ui.reply({ kind: 'end', code: 'context' });
  assert.deepEqual(savedRows(ui), [], 'nothing to switch to');
  ui.$('webSavedDrop').onclick();
  assert.equal(ui.storage.map.size, 0);
  assert.deepEqual(ui.list(), [], 'steps on screen would be saved again');
  assert.equal(ui.$('webSavedUndo').hidden, false);
  ui.$('webSavedUndo').onclick();
  assert.deepEqual(kept(ui.storage), before);
  // Not in use any more: deleted from the list of the others, with its own button.
  const idle = await open(undefined, { storage: memoryOf(ui.storage), url: site + '/entry' });
  idle.$('webSavedNew').onclick();
  assert.deepEqual([idle.$('webSavedNow').hidden, idle.$('webSavedOthers').textContent], [true, 'このサイトの手順セット']);
  savedRows(idle)[0].press('削除');
  assert.equal(idle.storage.map.size, 0);
  idle.$('webSavedUndo').onclick();
  assert.equal(idle.storage.map.size, 1);
  ui.storage.setItem('csvbroin.web-plan.broken', '{');
  ui.$('webSavedClear').onclick();
  assert.equal(ui.storage.map.size, 0);
  assert.match(ui.$('webSavedNote').textContent, /1件の手順|削除しました/);
});
test('the steps of the page that is open come first, then those used last on the site', async () => {
  const { storage } = await build(), [{ key, plan }] = kept(storage);
  const put = (id, name, path, used) => storage.setItem(key + id, JSON.stringify({ used, plan: { ...plan, name, path } }));
  storage.map.clear();
  put(1, '受付', '/entry', 30); put(2, '住所の前', '/address', 10); put(3, '住所', '/address', 20);
  storage.setItem(key + 4, JSON.stringify({ used: 99, plan: { ...plan, name: '別のサイト', origin: 'https://other.invalid', path: '/address' } }));
  const opened = async path => (await open(undefined, { storage: memoryOf(storage), url: site + path })).$('webSavedName').value;
  assert.equal(await opened('/address?id=SECRET'), '住所');
  assert.equal(await opened('/entry'), '受付');
  assert.equal(await opened('/elsewhere'), '受付', 'no steps for this page: as before');
});
test('going to another page with the panel open brings the steps of that page, unless the former ones are still needed', async () => {
  const start = async () => {
    const { storage } = await build(), [{ key, plan }] = kept(storage);
    storage.map.clear();
    for (const [i, [name, path]] of [['受付', '/entry'], ['住所', '/address']].entries()) storage.setItem(key + i, JSON.stringify({ used: 9 - i, plan: { ...plan, name, path } }));
    const ui = await open([['1', '2']], { storage, url: site + '/entry' });
    ui.reply({ kind: 'place', at: 'page', missing: [] });
    return { ui, name: () => ui.$('webSavedName').value, to: async (path, missing) => {
      await ui.go({ url: site + path, status: 'loading' });
      await ui.go({ status: 'complete' });
      ui.reply({ kind: 'place', at: 'page', missing });
    } };
  };
  const { ui, name, to } = await start();
  assert.equal(name(), '受付');
  await ui.go({ url: site + '/address', status: 'loading' });
  await ui.go({ status: 'complete' });
  assert.equal(name(), '受付', 'not before the page was looked at');
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2, 3] });
  assert.equal(name(), '住所');
  assert.equal(ui.$('webSavedTitle').textContent, '手順セット「住所」');
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.match(ui.status(), /^保存した手順セット「住所」を開きました。対象はすべて見つかりました。/);
  // Taken back by hand: it stays so on this page.
  savedRows(ui).find(x => x.name === '受付').press('切り替える');
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2, 3] });
  assert.equal(name(), '受付');
  // A second page of the same steps, and one without any steps.
  await to('/address', [2, 3]);
  assert.equal(name(), '受付', 'one of its fields is there');
  await to('/nothing', [1, 2, 3]);
  assert.equal(name(), '受付');
  assert.match(ui.status(), /手順セット「受付」の対象は、このページにありません/);
  assert(!ui.page.sent.some(x => ['workflow', 'fill'].includes(x.action)), 'nothing is run');
  // The same button on both pages does not keep the former steps.
  const common = await start();
  await common.to('/address', [1, 2]);
  assert.equal(common.name(), '住所');
  // Changed since it was opened: only told.
  const changed = await start();
  changed.ui.select(2);
  changed.ui.remove();
  await changed.to('/address', [1, 2]);
  assert.equal(changed.name(), '受付');
  assert.match(changed.ui.status(), /このページには、保存した手順セット「住所」があります/);
  // Another column is no such change. A run is: the page after it may be the next one of the same steps.
  const moved = await start();
  moved.ui.select(0);
  moved.ui.column(1);
  await moved.to('/address', [1, 2, 3]);
  assert.equal(moved.name(), '住所');
  const ran = await start();
  review(ran.ui);
  ran.ui.$('webStart').onclick();
  ran.ui.reply({ kind: 'filled', position: 1, changed: 0 });
  await ran.to('/address', [1, 2, 3]);
  assert.equal(ran.name(), '受付');
  assert.match(ran.ui.status(), /保存した手順セット「住所」があります/);
});
test('steps that lost their page can look for it again', async () => {
  const ui = await build();
  assert.equal(ui.$('webSavedAgain').hidden, true);
  ui.reply({ kind: 'end', code: 'context' });
  assert.equal(ui.$('webSavedAgain').hidden, false);
  ui.$('webSavedAgain').onclick();
  assert.equal(ui.page.sent.at(-1).action, 'restore');
  assert.equal(ui.list().length, 3);
});
// ---- One element in several click steps (#92) ----
test('click steps on one element keep their order and number: in the check, saved, reopened and through a file', async () => {
  const ui = await open(), add = () => ({ shape: 'button', name: '追加', clue: clueFor('click', 'add') });
  ui.add('click'); ui.choose('add', undefined, add());
  // The buttons around it are others by now: still the same one.
  ui.add('click'); ui.choose('add', undefined, { ...add(), clue: { ...clueFor('click', 'add'), buttons: 7 } });
  ui.add('fill', 0); ui.choose('a', 'text', { clue: clueFor('input', 'a') });
  ui.add('click'); ui.choose('add', undefined, add());
  ui.add('click'); ui.choose('other', undefined, { shape: 'button', name: '追加', clue: clueFor('click', 'other') });
  assert(ui.page.sent.every(x => !x.alone), 'a step may choose what another click step has');
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:add', 'click:add', 'a=SAMPLE-A', 'click:add', 'click:other']);
  const lines = sheet(ui).split('\n').filter(line => /^\d+：クリック/.test(line));
  assert.deepEqual(lines, ['1：クリック｜「追加」を押す', '2：クリック｜「追加」を押す（手順1と同じ対象）',
    '4：クリック｜「追加」を押す（手順1と同じ対象）', '5：クリック｜「追加」を押す']);
  const [{ plan }] = kept(ui.storage);
  assert.deepEqual(plan.steps.map(x => x.target.id), ['add', 'add', 'a', 'add', 'other']);
  assert.deepEqual(plan.steps.map(x => x.target.buttons), [undefined, 7, undefined, undefined, undefined]);
  assert.deepEqual(acceptPlansFile(JSON.parse(JSON.stringify(plansFile([plan])))).plans, [plan]);
  const again = await open(undefined, { storage: memoryOf(ui.storage), url: site + '/entry' });
  again.reply({ kind: 'place', at: 'page', missing: [] });
  review(again);
  assert.deepEqual(again.prepared(), ['click:saved-add', 'click:saved-add', 'saved-a=SAMPLE-A', 'click:saved-add', 'click:saved-other']);
});

test('clicks with the same words that cannot be told apart by their screens are pointed out before the start (#108)', async () => {
  // What is noted for these steps: a click by its words and screen, or another kind of step.
  const told = async (...steps) => {
    const ui = await open();
    for (const [i, step] of steps.entries()) {
      if (step === 'wait') {
        ui.add('wait');
        Object.assign(descendants(ui.rows()[i].item).find(x => x.attrs['aria-label'] === (i + 1) + '：待つ文字'), { value: '完了' }).oninput();
        continue;
      }
      if (step === 'fill') { ui.add('fill', 0); ui.choose('a', 'text', { clue: clueFor('input', 'a') }); continue; }
      const [label, screen, more] = step;
      ui.add('click');
      ui.choose('b' + i, undefined, { shape: 'button', name: '登録', clue: { ...clueFor('click', ''), label, ...(screen ? { screen } : {}), ...more } });
    }
    review(ui);
    return sheet(ui).split('\n').filter(line => line.includes('続けて押します'));
  };
  const text = (steps, older) => ['手順' + steps + 'は同じ文字のボタンを続けて押します。' + (older ? '以前に選んだ手順のため、' : '画面の違いを見分けられないため、') +
    '切り替わりが遅いと前の画面のボタンをもう一度押し、二重に登録することがあります。別の画面のボタンなら、間に「待機」（次の画面だけに出る文字）を追加してください。' +
    (older ? '選び直すと見分けやすくなります。' : '') + '同じ画面で続けて押すだけなら、このままで大丈夫です。'];
  assert.deepEqual(await told('fill', [5, [1, 2]], [5, [1, 2]]), text('2・3'));
  assert.deepEqual(await told([5], [5, [1, 2]]), text('1・2', true));
  assert.deepEqual(await told([5, [1]], [5, [1]], [5, [1]], [6, [1]], [6, [1]]), text('1・2・3、4・5'));
  for (const steps of [[[5, [1]], [5, [1, 2]]], [[5, [1]], [6, [1]]], [[5], 'wait', [5]], [[5], 'fill', [5]], [[0, [1], { id: 'x' }], [0, [1], { id: 'y' }]], [[5], [5, [1], { dialog: 3 }]]])
    assert.deepEqual(await told(...steps), [], JSON.stringify(steps));
});

test('a stop on the former screen says so, and what to do (#108)', async () => {
  const click = ['前の画面のまま変わらないため、押していません', '登録が済んでいないか、ページを確認してください', '同じ画面で2回押す手順なら、どちらも同じ状態の画面で選び直してください', '画面が変わっているのに止まるときは、2つのクリックの間に「待機」（次の画面だけに出る文字）を追加してください', '0.9.4以前に選んだ手順は待機では解決しないので、両方を選び直してください'];
  const input = ['前の画面のまま変わらないため、入力していません', '登録が済んでいないか、ページを確認してください', '画面が変わっているのに止まるときは、画面を移るクリックの後に「待機」（次の画面だけに出る文字）を追加してください', '0.9.4以前に選んだ手順は待機では解決しないので、両方の欄を選び直してください'];
  const between = ['前の行の最後の画面のまま変わらないため、次の行を始めていません', '前の行の登録が済んでいるか、ページを確認してください', '画面が変わっているのに止まるときは、手順の最後に「待機」（変わった後の画面だけに出る文字）を追加してください', '0.9.4以前に選んだ手順は待機では解決しないので、選び直してください'];
  // The screen of the last click, whatever its words (#118): a wait may not help there, so it is not proposed.
  const last = done => ['直前のクリックをした画面のまま変わらないと判断したため、' + done + 'いません', '登録などが済んでいないか、ページを確認してください',
    '前の行と同じ人などで、検索しても画面が変わらない行なら、選び直さず、その行だけ手作業で処理してください', 'ほかの場合は、直前のクリックとこの手順を、どちらも実行の時と同じ状態の画面（「お知らせ」、検索の結果、明細の行などの出方が同じ画面）で選び直してください'];
  for (const [code, reason, steps = [2, 0]] of [['former-click', click], ['former-input', input], ['former-last-click', last('押して'), [2]], ['former-last-input', last('入力して'), [2]]]) for (const step of steps) {
    const ui = await inputAndSend(letters(2)), stop = { kind: 'stopped', code, position: 1, step, done: Math.max(0, step - 1), touched: step > 0, unsure: false };
    review(ui);
    ui.$('webStart').onclick();
    ui.reply({ kind: 'progress', step: 2, waiting: code });
    assert.match(ui.status(), /画面が変わるのを待っています。$/);
    ui.reply(stop);
    const [what, check, ...fix] = step ? reason : between, brief = what + '。' + check + '。';
    assert(ui.status().includes(step ? '手順2で止まりました：' + brief : '1行目の前で止まりました：' + brief + 'この行には何も入力していません。'), ui.status());
    // Every way to mend it is there, folded in (#94): on the result, and once on the edit screen.
    const whole = fix.map(text => text + '。');
    // The title asks to look at the page already, so that the reason does not say it once more.
    assert.match(result(ui).title, /登録されたか、ページで確認してください|の前で止まりました/);
    assert(result(ui).text.split('\n').includes('理由：' + (result(ui).look === 'check' ? what + '。' : brief)), result(ui).text);
    assert.deepEqual([folded(ui.$('webOutcomeText')), folded(ui.$('webStatusFix'))], [whole, []]);
    bar(ui).find(x => x.dataset.action === 'edit').onclick();
    assert.deepEqual([folded(ui.$('webRowFix')), folded(ui.$('webStatusFix'))], step ? [whole, []] : [[], whole]);
    assert.equal(ui.$('webStatus').dataset.told, String(step > 0), 'the message is not shown below the row that tells the same');
    if (step) assert.equal(own(ui), 'この行：要確認\n手順2：' + brief);
    ui.$('webStart').onclick(); // Nothing is confirmed: nothing runs.
    assert.equal(ui.page.sent.filter(x => x.action === 'fill').length, 1);
    if (step) assert.equal(reasonTexts[code] + '。', reason.join('。') + '。', 'the file of the results has all of it');
  }
});

test('a stop before the way back tells why, and asks for the way back again (#116)', async () => {
  const ui = await build(memory(), [['1', '2'], ['3', '4'], ['5', '6']]);
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1, changed: 0, success: true });
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
  ui.$('webReturnPress').onclick();
  ui.point('again-link', 'click', { shape: 'link', name: '一覧へ戻る', clue: clueFor('click', 'again') });
  ui.reply({ kind: 'home', code: null });
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.equal(ui.$('webReturnPress').hidden, true);
  checkAll(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 0, waiting: 'former-back' });
  assert.match(ui.status(), /最初の対象のあるページを確認しています。画面が変わるのを待っています。$/);
  ui.reply({ kind: 'stopped', code: 'former-back', position: 1, step: 0, done: 0, touched: false, unsure: false });
  assert(ui.status().includes('2行目の前で止まりました：最後のクリック（「登録」など）の後も画面が変わらないため、戻らずに止まりました。登録できていないおそれがあるので、ページで登録を確認してください。この行には何も入力していません。'), ui.status());
  assert.deepEqual(folded(ui.$('webOutcomeText')), ['登録できていれば、戻り方に「最初のページを開き直す」を選ぶか、手順の最後に「待機」（登録した後の画面だけに出る文字）を追加してください。',
    'どちらも使えず、いつも画面が変わらないサイトなら、最後のクリックの手順、次に戻り方の順に、どちらもいま出ている画面で選び直してください。']);
  assert(!ui.status().includes('見つからないか、押せません'));
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
  assert.deepEqual([ui.$('webReturn').hidden, ui.$('webReturnPress').hidden, ui.$('webReturnOpen').hidden], [false, false, false]);
});

test('a file brings the same steps back; a bad one changes nothing', async () => {
  const ui = await build(), files = [];
  ui.reply({ kind: 'end', code: 'context' });
  const { createObjectURL } = URL;
  URL.createObjectURL = blob => { files.push(blob); return 'blob:x'; };
  const { createElement } = document;
  document.createElement = tag => Object.assign(createElement(tag), { click() {} });
  // All of them, also those of another site.
  const [first] = kept(ui.storage), far = { ...first.plan, name: '遠く', origin: 'https://other.invalid' };
  ui.storage.setItem('csvbroin.web-plan.far', JSON.stringify({ used: 1, plan: far }));
  try { ui.$('webSavedExport').onclick(); } finally { URL.createObjectURL = createObjectURL; document.createElement = createElement; }
  assert.match(ui.$('webSavedNote').textContent, /CSVの値は入りません/);
  const text = await files[0].text();
  assert.match(ui.$('webSavedNote').textContent, /全手順セット（2件）.*ほかのサイトの手順セットも入ります/);
  assert.deepEqual(JSON.parse(text), { format: 'csvbroin-web-plans', version: 1, plans: [first.plan, far] });
  const next = await open(undefined, { url: site + '/entry' });
  const give = async body => { await next.$('webSavedFile').onchange({ target: { files: [{ size: body.length, text: async () => body }], value: 'x' } }); await wait(); };
  for (const bad of ['', '{', 'null', text.replace('"fill"', '"script"'), JSON.stringify(first.plan)]) {
    await give(bad);
    assert.match(next.$('webSavedNote').textContent, /読み込めません/);
  }
  await give(text.replace('"version": 1', '"version": 2'));
  assert.match(next.$('webSavedNote').textContent, /使えない形式/);
  assert.deepEqual([next.storage.map.size, next.page.sent.length], [0, 0]);
  await give(text);
  assert.deepEqual([next.storage.map.size, next.page.sent.length], [2, 0], 'all are there, none is opened');
  assert.match(next.$('webSavedNote').textContent, /^2件の手順セットを読み込みました。.*1件は別のサイトの手順セットです。/);
  await give(text);
  assert.match(next.$('webSavedNote').textContent, /2件）は、すべて保存してある手順セットと同じです。何も変えていません。/);
  assert.equal(next.storage.map.size, 2, 'the same file twice adds nothing');
  savedRows(next)[0].press('切り替える');
  assert.equal(next.page.sent[0].action, 'restore');
  assert.deepEqual(next.list().length, 3);
  assert(!next.page.sent.some(x => ['workflow', 'fill'].includes(x.action)), 'never run by itself');
  // The same name with other steps stays beside it, and so it does when that file is read again.
  const changed = text.replaceAll('"地区"', '"別"');
  for (const size of [4, 4]) {
    await give(changed);
    assert.equal(next.storage.map.size, size);
  }
  assert.deepEqual(kept(next.storage).map(x => x.plan.name).sort(), ['手順1', '手順1（2）', '遠く', '遠く（2）']);
  // No room for all of them: none is kept.
  const { setItem } = next.storage;
  let room = 1;
  next.storage.setItem = function (...entry) { if (!room--) throw Error('full'); return setItem.apply(this, entry); };
  await give(text.replaceAll('"地区"', '"さらに別"'));
  next.storage.setItem = setItem;
  assert.match(next.$('webSavedNote').textContent, /何も変えていません/);
  assert.equal(next.storage.map.size, 4);
});
test('the way back is saved and used again; a page that cannot be reached keeps the steps', async () => {
  const ui = await build(memory(), [['1', '2'], ['3', '4']]);
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1, changed: 0, success: true });
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
  ui.$('webReturnOpen').onclick();
  ui.reply({ kind: 'home' });
  assert.deepEqual(kept(ui.storage)[0].plan.home, { how: 'open' });
  const next = await open(undefined, { storage: ui.storage, url: site + '/entry' });
  next.reply({ kind: 'place', at: 'page', missing: [] });
  review(next);
  assert.deepEqual(next.page.sent.findLast(x => x.action === 'workflow').home, { how: 'open' });
  const lost = await open(undefined, { storage: ui.storage, url: 'https://other.invalid/' });
  lost.page.silent = true;
  await lost.go({ url: site + '/entry' });
  lost.reply({ kind: 'end', code: 'connection' });
  assert.match(lost.status(), /は開きましたが、ページにつながりませんでした/);
  assert.equal(lost.list().length, 3);
  assert.equal(kept(lost.storage)[0].plan.steps.filter(x => x.target).length, 3);
});

test('recovering a saved run started from a result page keeps its original way back', async t => {
  const { storage } = await build();
  const [{ key, plan }] = kept(storage);
  storage.setItem(key, JSON.stringify({ plan:{...plan,home:{how:'open'}} }));
  const ui = await open(letters(2), { storage, url:site+'/result' });
  assert.equal(ui.page.sent[0].path, '/entry');
  ui.reply({ kind:'place', at:'page', missing:[1,2,3] });
  t.mock.timers.enable({ apis:['setTimeout'] });
  checkAll(ui,{away:true});
  ui.$('webStart').onclick();
  ui.$('webCancel').onclick();
  t.mock.timers.tick(5000);
  ui.press('次の行から続ける');
  assert.deepEqual(ui.page.sent.filter(x=>x.action==='restore').map(x=>x.path), ['/entry','/entry']);
  assert.deepEqual(ui.page.sent.findLast(x=>x.action==='workflow').home, { how:'open' });
  ui.reply({ kind:'checked', overwrite:0, away:true });
  assert.match(sheet(ui), /2行目/);
  assert.equal(counts(ui), '要確認1・未実行1');
});

// A run of all rows with a button that leads back, stopped by a stop that gets no answer.
const again = { ...clueFor('click', 'send'), label: 9 };
async function unanswered(t) {
  const ui = await build(memory(), letters(4)), $ = ui.$;
  review(ui);
  $('webStart').onclick();
  success(ui);
  ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
  $('webReturnPress').onclick();
  ui.point('send', 'click', { shape: 'button', name: '登録', clue: again });
  ui.reply({ kind: 'home', code: null });
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  checkAll(ui);
  $('webStart').onclick();
  $('webCancel').onclick();
  t.mock.timers.tick(5000);
  assert.match(ui.status(), /3行目から続けられます/);
  return ui;
}
const sentOf = (ui, action) => ui.page.sent.filter(x => x.action === action).length;
// What was noted of the targets must not come back over what was chosen or forgotten since (#103).
function resumesNothing(ui) {
  ui.$('webRelease').onclick();
  assert(ui.list().every(line => line.includes('選び直しが必要')), ui.list().join(' / '));
  assert.equal(ui.button('次の行から続ける').disabled, true);
  assert.match(ui.text(), /選び直しが必要な手順：1、2、3。/);
  // Chosen again, the run goes on with what was chosen now, and without the way back that was noted.
  const chosen = ['a2', 'b2', 'go2'], restored = sentOf(ui, 'restore');
  for (const [index, id] of chosen.entries()) {
    ui.press(ui.rows()[index].pick);
    ui.point(id, index < 2 ? 'text' : 'click', { clue: clueFor(index < 2 ? 'input' : 'click', id) });
  }
  ui.press('次の行から続ける');
  assert.equal(sentOf(ui, 'restore'), restored);
  assert.deepEqual(ui.prepared(), ['a2=v3', 'b2=w', 'click:go2']);
  assert.equal(ui.page.sent.findLast(x => x.action === 'workflow').home, undefined);
}

test('after an unanswered stop, a step chosen again is not replaced by the noted targets and way back (#103)', async t => {
  const ui = await unanswered(t);
  ui.press(ui.rows()[2].pick);
  ui.point('send', 'click', { shape: 'button', name: '登録', clue: again });
  assert.match(ui.status(), /戻り方を消しました/);
  resumesNothing(ui);
});

test('what was changed after the noted targets were connected again does not come back either (#103)', async t => {
  for (const change of ['way back', 'step']) {
    const ui = await unanswered(t), $ = ui.$;
    ui.press('次の行から続ける');
    ui.reply({ kind: 'checked', overwrite: 0 });
    ui.press('戻って修正する');
    if (change === 'step') {
      ui.press(ui.rows()[2].pick);
      ui.point('other', 'click', { shape: 'button', name: '次へ', clue: clueFor('click', 'other') });
    } else {
      ui.reply({ kind: 'place', at: 'page', missing: [1, 2] });
      $('webReturnChange').onclick();
    }
    resumesNothing(ui);
    t.mock.timers.reset();
  }
});

test('a choice that was cancelled or refused after an unanswered stop leaves the run to be resumed (#103)', async t => {
  const ui = await unanswered(t);
  ui.press(ui.rows()[2].pick);
  ui.reject();
  ui.cancel();
  ui.$('webRelease').onclick();
  ui.press('次の行から続ける');
  assert.deepEqual(ui.page.sent.findLast(x => x.action === 'restore').targets.map(x => x.clue.id), ['a', 'b', 'go', 'send']);
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.match(sheet(ui), /3行目/);
});

test('the way back that is used can be taken back also while the first step has no target (#103)', async () => {
  const ui = await inputAndSend(letters(3)), $ = ui.$;
  review(ui);
  $('webStart').onclick();
  done(ui);
  gone(ui, 1, 2);
  $('webReturnPress').onclick();
  ui.point('again-link', 'click', { shape: 'link', name: '続けて登録' });
  ui.reply({ kind: 'home', code: null });
  ui.add('click');
  ui.cancel();
  ui.press(ui.rows()[2].name); // The new step moves to the front.
  ui.press(ui.rows()[2].up);
  ui.press(ui.rows()[1].up);
  assert.deepEqual([$('webReturn').hidden, $('webReturnChange').hidden, $('webReturnPress').hidden, $('webReturnOpen').hidden], [false, false, true, true]);
  ui.press(ui.rows()[0].pick);
  ui.reject('words');
  assert.match(ui.status(), /「戻り方を選び直す」/);
  ui.cancel();
  assert.deepEqual([$('webReturn').hidden, $('webReturnChange').hidden], [false, false], 'the button that the notice names is there');
  $('webReturnChange').onclick();
  assert.equal($('webReturn').hidden, true);
});

// ---- The tutorial (#72) ----
test('sizes are taken over in the next frame, never while they are reported', async () => {
  const watched = [], frames = [], set = [];
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; watched.push(this); } observe(el) { (this.seen ??= []).push(el); } };
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  try {
    const ui = await open();
    document.documentElement = { style: { setProperty: (...args) => set.push(args) } };
    Object.assign(ui.$('webBar'), { offsetHeight: 120 });
    Object.assign(ui.$('webGuide'), { offsetHeight: 0 });
    assert.deepEqual(watched[0].seen, [ui.$('webBar'), ui.$('webCellBar'), ui.$('webGuide')]);
    watched[0].fn(); watched[0].fn();
    assert.deepEqual([set.length, frames.length], [0, 1]);
    frames.shift()();
    assert.deepEqual(set, [['--web-bar', '120px'], ['--web-guide', '0px']]);
    watched[0].fn();
    assert.equal(frames.length, 1, 'the next change is taken over too');
  } finally { delete globalThis.ResizeObserver; delete globalThis.requestAnimationFrame; }
});
test('the steps of the practice page are not kept; on a site there is no guide', async () => {
  const storage = memory(), ui = await open(undefined, { storage, url: 'https://combo-b.csvbroin.invalid/entry' });
  assert(!ui.$('webSaved').hidden && ui.$('webGuideNote').hidden);
  ui.page.origin = 'chrome-extension://fictional-id';
  ui.add('click');
  ui.reply({ kind: 'mapped', target: ui.page.pending.target, field: 'click', shape: 'button', clue: { role: 'click', type: 'BUTTON:submit', id: 'practice-send', name: '', label: 7 } });
  assert.deepEqual([ui.list(), [...ui.page.numbers]], [['クリック｜ボタン'], [[1, 1]]]);
  assert.equal(storage.length, 0);
});

// ---- The screens of a run and of its result (#94) ----
const onScreen = () => document.body.dataset.screen;
// The steps on the run screen: how far each is, its line and what is told of it.
const runs = ui => ui.$('webRunSteps').children.map(line => line.dataset.run + ' ' + textOf(line));
const bar = ui => ui.all().filter(x => x.tagName === 'button' && x.dataset.action);
const wordsOf = node => node.children.length ? node.children.map(x => x.textContent).join('／') : node.textContent;
// The result: its first sentence, what stands below, and the buttons (＊: the one that is filled).
const result = ui => ({ title: ui.$('webOutcomeTitle').textContent, text: ui.$('webOutcomeText').children.map(x => x.textContent).join('\n'),
  look: ui.$('webOutcome').dataset.look, buttons: onScreen() === 'result' ? bar(ui).map(x => (x.className === 'primary' ? '＊' : '') + wordsOf(x)).filter(x => x !== '連続で選ぶ') : null,
  ask: ui.all().find(x => x.className === 'workflow-ask')?.textContent ?? '', why: ui.all().find(x => x.className === 'workflow-reason')?.textContent ?? '' });
const push = (ui, name) => {
  assert.equal(onScreen(), 'result');
  const node = bar(ui).find(x => x.dataset.action === name);
  assert(node, 'not offered: ' + name + ' of ' + result(ui).buttons);
  assert.equal(node.disabled, false, name);
  node.onclick();
};
const stopAt = (ui, position, step, rest = {}) => ui.reply({ kind: 'stopped', code: 'missing', position, step, done: Math.max(step - 1, 0), touched: false, unsure: false, ...rest });
const start = (ui, found = {}) => { ui.reply({ kind: 'checked', overwrite: 0, ...found }); ui.$('webStart').onclick(); };
const runAll = (ui, set = {}) => {
  ui.press('最後まで実行');
  ui.reply({ kind: 'checked', overwrite: 0 });
  for (const [id, on] of Object.entries(set)) ui.$(id).checked = on;
  ui.$('webStart').onclick();
};
const tryOne = ui => { ui.press('1行だけ試す'); start(ui); };
// What the confirmation says about the row, after a button of the result was pressed. Nothing is sent to run before.
const confirmed = (ui, name) => {
  const before = fills(ui).length, checks = ui.prepares();
  push(ui, name);
  assert.equal(ui.prepares(), checks + 1, 'checked once more: ' + ui.status());
  assert.equal(onScreen(), 'result', 'the screen stays until the check is over');
  assert.equal(ui.$('webCancel').hidden, false, 'and can be stopped');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.equal(onScreen(), 'confirm');
  assert.equal(fills(ui).length, before);
  return [/実行する行：(.*)/.exec(sheet(ui))[1], ui.prepared()[0].split('=')[1]];
};
const PASS = '登録しないまま、次の行へ進む／この行は「要確認」のまま残る', FIX = '手順を修正する', BACK = '手順の画面に戻る';

test('the screens follow what is under way: edit, confirm, run, result, and back only on purpose', async () => {
  globalThis.csvbroinTestRan = false;
  const ui = await inputAndSend(letters(3)), current = () => ['edit', 'confirm', 'run', 'result'].filter(id => ui.$('webStage-' + id).attrs['aria-current'] === 'step');
  assert.deepEqual([onScreen(), current(), ui.$('webTotalRow').hidden], ['edit', ['edit'], true]);
  ui.press('最後まで実行');
  assert.equal(onScreen(), 'edit');
  ui.reply({ kind: 'checked', overwrite: 0 });
  assert.deepEqual([onScreen(), current()], ['confirm', ['confirm']]);
  ui.press('戻って修正する');
  assert.deepEqual([onScreen(), globalThis.csvbroinTestRan], ['edit', false]);
  runAll(ui);
  assert.equal(globalThis.csvbroinTestRan, true, 'the table is told as soon as its first row runs: its heading stays');
  assert.deepEqual([onScreen(), current(), ui.$('webRun').hidden], ['run', ['run'], false]);
  done(ui); done(ui); done(ui);
  assert.deepEqual([onScreen(), current(), ui.$('webRun').hidden], ['result', ['result'], true]);
  push(ui, 'edit');
  assert.deepEqual([onScreen(), ui.$('webTotalRow').hidden, ui.$('webTotalNote').textContent], ['edit', false, 'まだ保存していません']);
  ui.$('webSeeResult').onclick();
  assert.equal(onScreen(), 'result');
  assert.equal(result(ui).title, '✓ 最後の行まで終わりました');
  // Another table takes the result with it.
  ui.load([['品名', '地区'], ['x', 'y']]);
  ui.asked.pop()();
  assert.deepEqual([onScreen(), ui.$('webTotalRow').hidden], ['edit', true]);
});

test('a problem that the check finds is shown at the steps; a check that is given up leaves the result', async () => {
  const ui = await inputAndSend(letters(3));
  tryOne(ui);
  done(ui);
  assert.equal(ui.$('webStatus').dataset.told, 'true', 'the screen tells it already');
  push(ui, 'all');
  ui.$('webCancel').onclick();
  assert.equal(onScreen(), 'result');
  assert.equal(ui.$('webStatus').dataset.told, 'false', 'another message than that of the end is seen');
  push(ui, 'all');
  ui.reply({ kind: 'refused', code: 'target', step: 1 });
  assert.equal(onScreen(), 'edit');
});

test('stopped on a row that may be registered: three answers, none filled; each leads to its row through the check', async () => {
  for (const [name, row, value] of [['next', '2件（3行目から）', 'v3'], ['again', '3件（2行目から）', 'v2'], ['pass', '2件（3行目から）', 'v3']]) {
    const ui = await inputAndSend(letters(4));
    runAll(ui);
    done(ui);
    stopAt(ui, 2, 2, { code: 'unknown', touched: true, unsure: true });
    const shown = result(ui);
    assert.deepEqual([shown.title, shown.look, shown.ask], ['2行目「v2」が登録されたか、ページで確認してください', 'check', '「v2」は、ページで登録されていましたか']);
    assert.match(shown.text, /^止まった所：手順2：ボタンを押す\n理由：入力の途中で応答が途切れました。\nボタンは、押した結果を確認できません。$/);
    assert.deepEqual(shown.buttons, ['登録されていた／次の行から続ける', '登録されていない／2行目からやり直す', PASS, FIX]);
    assert.equal(ui.$('webStatus').dataset.told, 'true');
    assert.deepEqual(confirmed(ui, name), [row, value]);
    ui.$('webStart').onclick();
    assert.equal(ui.table().at, name === 'again' ? 1 : 2, 'the row that runs is the one in view');
    // The answer is not kept: the row needs a look as before, until it is run again.
    assert.equal(counts(ui), '実行済み（未確認）1・要確認1・未実行2');
  }
  // The edit screen has the same two, and fills neither.
  const ui = await inputAndSend(letters(4));
  runAll(ui);
  stopAt(ui, 1, 2, { code: 'reverted', touched: true });
  push(ui, 'edit');
  assert.deepEqual(['次の行から続ける', 'この行をやり直す'].map(name => ui.button(name).className ?? ''), ['', '']);
});

test('one row that stopped, and the last one: the answers say what they do', async () => {
  const one = await inputAndSend(letters(3));
  tryOne(one);
  stopAt(one, 1, 2, { code: 'reverted', touched: true });
  assert.deepEqual(result(one).buttons, ['登録されていた／次の1行だけ試す', '登録されていない／この行をやり直す', PASS, FIX]);
  assert.match(result(one).text, /ボタンは、まだ押していません。/);
  assert.deepEqual(confirmed(one, 'next'), ['2行目だけ', 'v2']);
  const last = await inputAndSend(letters(2));
  runAll(last);
  done(last);
  stopAt(last, 2, 2, { code: 'reverted', touched: true });
  assert.deepEqual(result(last).buttons, ['登録されていた／終わる', '登録されていない／この行をやり直す', FIX]);
  const sent = last.page.sent.length;
  push(last, 'end');
  assert.deepEqual([onScreen(), last.page.sent.length], ['edit', sent], 'to end sends nothing');
  last.$('webSeeResult').onclick();
  assert.deepEqual(confirmed(last, 'again'), ['1件（2行目から）', 'v2']);
});

test('whether the button was pressed is told by the steps, never by an unknown end alone', async () => {
  const at = async (add, stop) => {
    const ui = await open(letters(2));
    add(ui);
    runAll(ui);
    stopAt(ui, 1, stop.step, { touched: true, ...stop });
    return result(ui);
  };
  const named = { name: '登録する', shape: 'button' };
  const inputs = ui => { ui.add('fill', 0); ui.choose('field'); };
  const sending = ui => { inputs(ui); ui.add('click'); ui.choose('send', 'click', named); ui.add('fill', 1); ui.choose('note'); };
  // The input before the button ended without an answer: nothing was pressed.
  assert.match((await at(sending, { code: 'unknown', step: 1, done: 0, unsure: true })).text, /\n「登録する」は、まだ押していません。$/);
  assert.match((await at(sending, { code: 'unknown', step: 2, done: 1, unsure: true })).text, /\n「登録する」は、押した結果を確認できません。$/);
  // Pressed, and a step after it failed.
  assert.match((await at(sending, { code: 'missing', step: 3, done: 2 })).text, /\n「登録する」は、押しました。$/);
  assert.match((await at(sending, { code: 'unknown', step: 3, done: 2, unsure: true })).text, /\n「登録する」は、押しました。$/);
  // Steps without a click register nothing by themselves.
  const shown = await at(inputs, { code: 'reverted', step: 1, done: 0 });
  assert.equal(shown.title, '1行目「v1」が入力されたか、ページで確認してください');
  assert.deepEqual([shown.ask, ...shown.buttons], ['「v1」は、ページで入力されていましたか', '入力されていた／次の行から続ける', '入力されていない／1行目からやり直す', '入力しないまま、次の行へ進む／この行は「要確認」のまま残る', FIX]);
  // Two buttons with the same words are told apart by their steps.
  const twice = ui => { for (const id of ['one', 'two']) { ui.add('click'); ui.choose(id, 'click', named); } ui.add('fill', 0); ui.choose('field'); };
  assert.match((await at(twice, { code: 'missing', step: 2, done: 1 })).text, /手順1の「登録する」は、押しました。手順2の「登録する」は、まだ押していません。$/);
});

test('a row that entered nothing goes on with itself, whoever stopped it: it is never left out silently', async () => {
  for (const code of ['missing', 'cancel']) {
    const ui = await inputAndSend(letters(4));
    runAll(ui);
    done(ui);
    stopAt(ui, 2, 1, { code });
    const shown = result(ui);
    assert.deepEqual([shown.title, shown.look], ['2行目「v2」で' + (code === 'cancel' ? '中止しました' : '止まりました'), 'calm']);
    assert.match(shown.text, /^何も入力していません。/);
    assert.deepEqual(shown.buttons, ['＊2行目から続ける', FIX]);
    assert.deepEqual(confirmed(ui, 'continue'), ['3件（2行目から）', 'v2']);
    ui.$('webStart').onclick();
    done(ui); done(ui); done(ui);
    assert.equal(counts(ui), '実行済み（未確認）4');
  }
});

test('done again without entering anything: the former result stays, and is told apart from this run', async () => {
  const ui = await inputAndSend(letters(3));
  runAll(ui);
  stopAt(ui, 1, 2, { code: 'reverted', touched: true });
  push(ui, 'again');
  start(ui);
  stopAt(ui, 1, 1);
  const shown = result(ui);
  assert.equal(shown.title, '1行目「v1」で止まりました', 'the kind is that of this run, not of the record');
  assert.match(shown.text, /今回は何も入力していません。前の結果は「要確認」のままです。/);
  assert.equal(counts(ui), '要確認1・未実行2');
  assert.deepEqual(shown.buttons, ['＊1行目から続ける', FIX]);
  assert.deepEqual(confirmed(ui, 'continue'), ['3件（1行目から）', 'v1']);
});

test('stopped before a row: it goes on with that row, in the same kind of run', async () => {
  // The page did not get to the first target. No row to go on with is noted.
  const ui = await inputAndSend(letters(4));
  runAll(ui);
  done(ui);
  stopAt(ui, 2, 0, { code: 'elsewhere' });
  assert.deepEqual([result(ui).title, result(ui).buttons], ['2行目の前で止まりました', ['＊2行目から続ける', FIX]]);
  assert.deepEqual(confirmed(ui, 'continue'), ['3件（2行目から）', 'v2']);
  const one = await inputAndSend(letters(4));
  tryOne(one);
  stopAt(one, 1, 0, { code: 'elsewhere' });
  assert.deepEqual(confirmed(one, 'continue'), ['1行目だけ', 'v1']);
  // Stopped by the user in front of a row, whether it was paused or not.
  for (const paused of [false, true]) {
    const by = await inputAndSend(letters(4));
    runAll(by);
    done(by);
    if (paused) by.$('webPauseRun').onclick();
    by.$('webCancel').onclick();
    stopAt(by, 2, 0, { code: 'cancel' });
    assert.deepEqual([result(by).title, result(by).buttons], ['2行目の前で中止しました', ['＊2行目から続ける', FIX]]);
    assert.deepEqual(confirmed(by, 'continue'), ['3件（2行目から）', 'v2']);
  }
  // Paused between two rows, then stopped.
  const between = await inputAndSend(letters(4));
  runAll(between);
  between.$('webPauseRun').onclick();
  done(between);
  assert.equal(between.$('webRunTitle').textContent, '一時停止中：次は2行目「v2」');
  between.$('webCancel').onclick();
  assert.deepEqual([result(between).title, result(between).buttons], ['1行目まで済みました', ['＊2行目から続ける', FIX]]);
  assert.deepEqual(confirmed(between, 'continue'), ['3件（2行目から）', 'v2']);
});

test('paused in front of a row to do again, then stopped: the next row goes on, and what stays open is told', async () => {
  const ui = await inputAndSend(letters(3));
  runAll(ui);
  stopAt(ui, 1, 2, { code: 'reverted', touched: true });
  push(ui, 'again');
  start(ui);
  ui.$('webPauseRun').onclick();
  ui.$('webCancel').onclick();
  stopAt(ui, 1, 0, { code: 'cancel' });
  assert.match(result(ui).text, /1行目は、前の結果「要確認」のまま残ります。/);
  assert.deepEqual(result(ui).buttons, ['＊2行目から続ける', FIX]);
  assert.deepEqual(confirmed(ui, 'continue'), ['2件（2行目から）', 'v2']);
});

test('stopped before a row that was run already: only the one that was to be done again is offered', async () => {
  const again = await inputAndSend(letters(3));
  runAll(again);
  stopAt(again, 1, 2, { code: 'reverted', touched: true });
  push(again, 'again');
  start(again);
  stopAt(again, 1, 0, { code: 'elsewhere' });
  assert.deepEqual(result(again).buttons, ['この行をやり直す', FIX]);
  assert.deepEqual(confirmed(again, 'again'), ['3件（1行目から）', 'v1']);
  for (const code of ['elsewhere', 'cancel']) {
    const taken = await inputAndSend(letters(3));
    tryOne(taken);
    done(taken);
    push(taken, 'edit');
    taken.$('webRowPrev').onclick();
    runAll(taken, { webAgain: true });
    assert.deepEqual(fills(taken), [1, 1]);
    stopAt(taken, 1, 0, { code });
    assert.deepEqual(result(taken).buttons, [BACK], code);
  }
});

test('a stop with the pause after each row, or that crosses the end of a row, goes on with the next one', async () => {
  const paused = await inputAndSend(letters(4));
  runAll(paused, { webPause: true });
  done(paused);
  assert.equal(onScreen(), 'run');
  paused.$('webCancel').onclick();
  assert.deepEqual([result(paused).title, result(paused).buttons], ['1行目まで済みました', ['＊2行目から続ける', FIX]]);
  assert.deepEqual(confirmed(paused, 'continue'), ['3件（2行目から）', 'v2']);
  // The row ended with a look to take while the stop was on its way.
  const crossed = await inputAndSend(letters(4));
  runAll(crossed, { webOnward: true });
  crossed.$('webCancel').onclick();
  look(crossed);
  crossed.reply({ kind: 'reset' });
  const shown = result(crossed);
  assert.equal(shown.title, '1行目「v1」が登録されたか、ページで確認してください');
  assert.deepEqual([shown.ask, shown.buttons], ['', ['2行目から続ける', FIX]], 'not filled: the row above comes first');
  assert.match(shown.why, /1行目が登録されていなければ、手順の画面でその行を選んで実行します。/);
  assert.deepEqual(confirmed(crossed, 'continue'), ['3件（2行目から）', 'v2']);
  // Nothing is left to go on with.
  const end = await inputAndSend(letters(1));
  runAll(end);
  end.$('webCancel').onclick();
  done(end);
  end.reply({ kind: 'reset' });
  assert.deepEqual([result(end).title, result(end).buttons], ['1行目まで済みました', [BACK]]);
});

test('an unanswered stop asks to look at the row that ran and goes on with the next; a row that had ended counts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ui = await inputAndSend(letters(3), true);
  runAll(ui);
  ui.reply({ kind: 'progress', step: 2, waiting: null });
  ui.$('webCancel').onclick();
  t.mock.timers.tick(5000);
  const shown = result(ui);
  assert.equal(shown.title, '1行目「v1」が登録されたか、ページで確認してください', 'the row in view is the next one');
  assert.match(shown.text, /ボタンは、押した結果を確認できません。/);
  assert.deepEqual(shown.buttons, ['2行目から続ける', FIX]);
  assert.match(ui.status(), /「2行目から続ける」を押してください。/);
  ui.page.silent = true;
  push(ui, 'continue');
  assert.deepEqual([onScreen(), ui.$('webCancel').hidden], ['result', false]);
  ui.reply({ kind: 'end', code: 'connection' });
  assert.match(ui.status(), /もう一度「2行目から続ける」を押してください/);
  assert.equal(ui.$('webStatus').dataset.told, 'false');
  ui.page.silent = false;
  assert.deepEqual(confirmed(ui, 'continue'), ['2件（2行目から）', 'v2']);
  // The row ended just before; only the last answer did not come.
  const ended = await inputAndSend(letters(3), true);
  runAll(ended);
  ended.$('webCancel').onclick();
  done(ended);
  t.mock.timers.tick(5000);
  assert.equal(counts(ended), '実行済み（未確認）1・未実行2');
  assert.deepEqual([result(ended).title, result(ended).buttons], ['1行目まで済みました', ['＊2行目から続ける', FIX]]);
});

test('after one row the next is told by the row that ran, not by the one in view', async () => {
  const ui = await inputAndSend(letters(4));
  ui.$('webRowNext').onclick();
  tryOne(ui); // Row 2 first.
  done(ui);
  assert.deepEqual([result(ui).title, result(ui).buttons], ['2行目「v2」を実行しました', ['＊最後まで実行（3行目から）', '次の1行を試す', FIX]]);
  push(ui, 'edit');
  while (ui.table().at > 0) ui.$('webRowPrev').onclick();
  tryOne(ui); // Then row 1: the panel shows row 2, which is done.
  done(ui);
  assert.equal(ui.table().at, 1);
  assert.deepEqual(result(ui).buttons, ['＊最後まで実行（3行目から）', '次の1行を試す', FIX]);
  assert.deepEqual(confirmed(ui, 'one'), ['3行目だけ', 'v3']);
  ui.$('webStart').onclick();
  done(ui);
  assert.deepEqual(confirmed(ui, 'all'), ['1件（4行目から）', 'v4']);
  ui.$('webStart').onclick();
  done(ui);
  assert.equal(counts(ui), '実行済み（未確認）4');
  // The last row alone, and one after which every row is done.
  const last = await inputAndSend(letters(2));
  last.$('webRowNext').onclick();
  tryOne(last);
  done(last);
  assert.deepEqual(result(last).buttons, [BACK]);
  push(last, 'edit');
  last.$('webRowPrev').onclick();
  tryOne(last);
  done(last);
  assert.deepEqual([result(last).title, result(last).buttons], ['1行目「v1」を実行しました', [BACK]]);
});

test('one row whose value does not fit is not run; a row passed over before can be the next one', async () => {
  const ui = await inputAndSend(letters(3));
  tryOne(ui);
  ui.reply({ kind: 'skipped', position: 1, step: 1 });
  assert.equal(result(ui).title, '1行目「v1」は、値が欄に合わないため実行しませんでした');
  assert.deepEqual(result(ui).buttons, [FIX, '表を開く']);
  const opened = document.tableOpened ?? 0;
  push(ui, 'table');
  assert.equal(document.tableOpened, opened + 1);
  // Row 2 is passed over in a run from there; then row 1 is tried: row 2 comes next again.
  push(ui, 'edit');
  ui.$('webRowNext').onclick();
  ui.press('最後まで実行');
  start(ui, { bad: [{ position: 1, step: 1 }] });
  done(ui);
  assert.equal(result(ui).title, '✓ 最後の行まで終わりました');
  push(ui, 'edit');
  while (ui.table().at > 0) ui.$('webRowPrev').onclick();
  tryOne(ui);
  done(ui);
  assert.deepEqual(result(ui).buttons, ['＊最後まで実行（2行目から）', '次の1行を試す', FIX]);
  assert.deepEqual(confirmed(ui, 'one'), ['2行目だけ', 'v2']);
});

test('outcome details survive equal redraws, follow row changes and start fresh in each panel', async () => {
  for (let i = 0; i < 2; i++) {
    const ui = await inputAndSend(letters(2));
    runAll(ui);
    done(ui); done(ui);
    const more = ui.$('webOutcomeMore'), detail = () => more.children.find(x => x.tagName === 'details');
    const first = detail(), sent = ui.page.sent.length;
    assert.match(textOf(first), /実行済み（未確認）の行（2件）\n1〜2行目/);
    assert.ok(!first.open);
    first.open = true;
    globalThis.csvbroinTestChanged();
    assert.equal(detail(), first);
    assert.equal(detail().open, true);
    if (i) {
      ui.table().list.splice(0, 1);
      ui.table().at = 0;
      globalThis.csvbroinTestChanged();
      assert.notEqual(detail(), first);
      assert.match(textOf(detail()), /実行済み（未確認）の行（1件）\n1行目/);
    }
    assert.equal(ui.page.sent.length, sent);
  }
});

test('the end of all rows shows what needs a look first, then what was passed over; saving is filled until it is done', async () => {
  const ui = await inputAndSend(letters(4)), more = () => textOf(ui.$('webOutcomeMore'));
  ui.press('最後まで実行');
  start(ui, { bad: [{ position: 2, step: 1 }] });
  done(ui); done(ui); done(ui);
  assert.deepEqual([result(ui).title, result(ui).look, result(ui).buttons], ['✓ 最後の行まで終わりました', 'good', [BACK]]);
  assert.match(more(), /3実行済み（未確認）\n?1飛ばした/);
  assert.match(more(), /！ 飛ばした行（1件）\n2行目　飛ばした：手順1の値が欄に合いません\n次の実行に向けて\n表を編集しても前回の結果は変わりません。自動で再実行されることもありません。実行する前に開始行を確認してください。\n表の2行目を開く/);
  assert.match(more(), /実行済み（未確認）の行（3件）\n1、3〜4行目/);
  assert.deepEqual([ui.$('webSave').className, ui.$('webSaveRow').hidden], ['primary', false]);
  const looked = await inputAndSend(letters(3));
  runAll(looked, { webOnward: true });
  look(looked);
  done(looked); done(looked);
  assert.deepEqual([result(looked).title, result(looked).look], ['1行目が登録されたか、ページで確認してください', 'check']);
  assert.match(result(looked).text, /最後の行まで終わりました。/);
});

test('the former screen stayed: the row that was operated last is the one to look at, also with rows passed over between', async () => {
  const ui = await inputAndSend(letters(4));
  ui.press('最後まで実行');
  start(ui, { bad: [{ position: 2, step: 1 }] });
  done(ui);
  stopAt(ui, 3, 0, { code: 'former-back' });
  const shown = result(ui);
  assert.equal(shown.title, '1行目「v1」が登録されたか、ページで確認してください');
  assert.match(shown.text, /^3行目の前で止まりました。この行には、何も入力していません。\n理由：最後のクリック/);
  assert.deepEqual([shown.look, shown.buttons], ['check', ['3行目から続ける', FIX]], 'not filled');
  assert.deepEqual(confirmed(ui, 'continue'), ['2件（3行目から）', 'v3']);
});

test('another row chosen, added or deleted meanwhile: the question goes, and nothing runs by an old button', async () => {
  const begin = async () => {
    const ui = await inputAndSend(letters(4));
    runAll(ui);
    done(ui);
    stopAt(ui, 2, 2, { code: 'reverted', touched: true });
    return ui;
  };
  const changed = () => globalThis.csvbroinTestChanged();
  const other = await begin(), kept = bar(other).find(x => x.dataset.action === 'again'), sent = other.page.sent.length;
  other.table().at = 3; // On the table screen.
  changed();
  assert.deepEqual([result(other).title, result(other).ask, result(other).buttons], ['2行目「v2」が登録されたか、ページで確認してください', '', [BACK]]);
  kept.onclick();
  assert.equal(other.page.sent.length, sent);
  const added = await begin();
  added.table().list.splice(0, 0, { id: 7001, values: ['new', 'w'] });
  added.table().at = 2;
  changed();
  assert.equal(result(added).title, '3行目「v2」が登録されたか、ページで確認してください', 'the number follows the row');
  assert.equal(result(added).buttons[1], '登録されていない／3行目からやり直す');
  const deleted = await begin();
  deleted.table().list.splice(1, 1);
  changed();
  assert.deepEqual([result(deleted).title, result(deleted).buttons], ['実行が終わりました。記録を確認してください', [BACK]]);
  // The row to go on with is deleted, where none was noted.
  const next = await inputAndSend(letters(4));
  runAll(next, { webPause: true });
  done(next);
  next.$('webCancel').onclick();
  assert.deepEqual(result(next).buttons, ['＊2行目から続ける', FIX]);
  next.table().list.splice(1, 1);
  changed();
  assert.deepEqual([result(next).title, result(next).buttons], ['1行目まで済みました', [BACK]]);
});

test('a connection that ends tells of this run only, and offers nothing without the targets', async () => {
  // The run before stopped on a row; the next one is between two rows when the connection ends.
  const ui = await inputAndSend(letters(4));
  runAll(ui);
  stopAt(ui, 1, 2, { code: 'reverted', touched: true });
  push(ui, 'next');
  ui.reply({ kind: 'checked', overwrite: 0 });
  ui.$('webPause').checked = true;
  ui.$('webStart').onclick();
  done(ui);
  ui.reply({ kind: 'end', code: 'context' });
  assert.deepEqual([onScreen(), result(ui).title, result(ui).buttons], ['result', '2行目まで済みました', [BACK]]);
  // Inside a row, before and after something was entered.
  for (const [code, title] of [['context', '1行目「v1」で止まりました'], ['unknown', '1行目「v1」が登録されたか、ページで確認してください']]) {
    const lost = await inputAndSend(letters(3));
    runAll(lost);
    lost.reply({ kind: 'progress', step: 1, waiting: null });
    lost.reply({ kind: 'end', code });
    assert.deepEqual([result(lost).title, result(lost).buttons], [title, [BACK]]);
    assert.doesNotMatch(result(lost).text, /まだ押していません/, 'the worker did not tell how far it came');
  }
  // The port fails while the next row is sent: the report is of that row.
  const fails = async (n, action) => {
    const ui = await inputAndSend(letters(n));
    runAll(ui);
    ui.page.sent.push = message => { if (message.action === action) throw Error('closed'); return Array.prototype.push.call(ui.page.sent, message); };
    done(ui);
    return ui;
  };
  assert.equal(result(await fails(3, 'fill')).title, '2行目「v2」が登録されたか、ページで確認してください');
  // And while the end of the last row is told: it had ended.
  assert.equal(result(await fails(1, 'reset')).title, '✓ 最後の行まで終わりました');
});

test('startup times out if the worker stops before opening its port and the panel port stays open', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ui = await open(letters(2));
  ui.page.silent = true;
  ui.add('click');
  assert.deepEqual(ui.page.sent.map(message => message.action), ['bind']);
  assert.notEqual(ui.page.closed, true, ui.status());
  t.mock.timers.tick(9000);
  assert.notEqual(ui.page.closed, true, ui.status());
  t.mock.timers.tick(1000);
  assert.equal(ui.page.closed, true);
  assert.match(ui.status(), /応答がないため中止しました/);
  const status = ui.status();
  ui.reply({ kind: 'bound', origin: site, path: '/entry' });
  assert.deepEqual([badges(ui), ui.page.sent.map(message => message.action), ui.status()], [['', '', ''], ['bind'], status]);
});

// Lost without a word from the worker (#138): the worker was stopped, or the permission was taken back. The row that was
// under way may have been registered. Noted as one that was not run, the next run would register it a second time.
const underWay = {
  'just begun': () => {},
  'at its first step': ui => ui.reply({ kind: 'progress', step: 1, waiting: null }),
  'at the click': ui => ui.reply({ kind: 'progress', step: 2, waiting: null }),
  'waiting for a target': ui => ui.reply({ kind: 'progress', step: 2, waiting: 'missing' }),
  'paused in the row': ui => { ui.$('webPauseRun').onclick(); ui.reply({ kind: 'paused', position: 2 }); assert.match(ui.status(), /^一時停止中です/); },
  'being stopped': ui => { ui.$('webCancel').onclick(); assert.match(ui.status(), /^中止しています/); },
};
const LOOK = '入力結果を確認できない';
for (const [how, name] of [['port', 'the connection is lost'], ['worker', 'the worker port disconnects'], ['permission', 'the permission is taken back in Chrome'], ['revoke', 'the permission is taken back in the panel']])
  test(name + ' in the middle of a row: the row needs a look, the rest was not run, and the next run of all rows leaves it out', async () => {
    for (const [when, go] of Object.entries(underWay)) {
      const ui = await inputAndSend(letters(4)), rows = ['', '実行済み（未確認）', '要確認', '未実行', '未実行'];
      runAll(ui);
      done(ui);
      go(ui);
      const sent = ui.page.sent.length;
      await ui.lose[how]();
      assert.deepEqual([badges(ui), counts(ui)], [rows, '実行済み（未確認）1・要確認1・未実行2'], when);
      assert.equal(result(ui).title, '2行目「v2」が登録されたか、ページで確認してください', when);
      assert.match(ui.status(), when === 'being stopped' && ['port', 'worker'].includes(how) ? /実行中だった行は「要確認」です/ : new RegExp(LOOK), when);
      for (const late of [{ kind: 'filled', position: 2, changed: 0 }, { kind: 'end', code: 'permission' }]) ui.reply(late);
      assert.deepEqual([badges(ui), ui.page.sent.length], [rows, sent], when + ': a late answer changes nothing, and nothing is sent');

      // All rows once more from the first one, after the targets were chosen again.
      push(ui, 'edit');
      for (const [i, element, field] of [[0, 'field', 'text'], [1, 'submit', 'click']]) { ui.select(i); ui.choose(element, field); }
      while (!ui.$('webRowPrev').disabled) ui.$('webRowPrev').onclick();
      checkAll(ui);
      assert.match(sheet(ui), /実行する行：2件（3行目から）\n飛ばす行\n実行済み（未確認）の行：1件（1行目）\n要確認の行：1件（2行目）\n/, when);
      assert.equal(ui.$('webAgain').checked, false);
      ui.$('webStart').onclick();
      done(ui);
      done(ui);
      assert.deepEqual([fills(ui), counts(ui)], [[1, 2, 3, 4], '実行済み（未確認）3・要確認1'], when + ': each row once');
    }
  });

test('a connection or a permission that is lost while no row runs changes no result', async () => {
  const toRest = ui => { ui.$('webRowNext').onclick(); ui.press('最後まで実行'); };
  const begin = (ui, set = {}) => {
    toRest(ui);
    ui.reply({ kind: 'checked', overwrite: 0 });
    for (const [id, on] of Object.entries(set)) ui.$(id).checked = on;
    ui.$('webStart').onclick();
  };
  const ran = '実行済み（未確認）', not = '未実行', before = [ran, '要確認', not, not], one = [ran, '要確認', ran, not];
  const moments = {
    'after a run that stopped': [() => {}, before],
    'a target is being chosen': [ui => ui.pickAgain(), before],
    'the page is checked': [toRest, before],
    'before the start': [ui => { toRest(ui); ui.reply({ kind: 'checked', overwrite: 0 }); }, before],
    'between two rows': [ui => { begin(ui, { webPause: true }); done(ui); assert.equal(ui.$('webNext').hidden, false); }, one],
    'paused before the next row': [ui => { begin(ui); ui.$('webPauseRun').onclick(); done(ui); assert.match(ui.status(), /一時停止中です/); }, one],
    'after the last row': [ui => { begin(ui); done(ui); done(ui); }, [ran, '要確認', ran, ran]],
  };
  for (const how of ['port', 'worker', 'permission', 'revoke']) {
    for (const [when, [go, rows]] of Object.entries(moments)) {
      const ui = await inputAndSend(letters(4)), at = how + ', ' + when;
      runAll(ui);
      done(ui);
      stopAt(ui, 2, 2, { code: 'reverted', touched: true });
      go(ui);
      const now = () => [badges(ui), counts(ui), own(ui), ui.page.sent.length], shown = now(); // own: with the reason.
      assert.deepEqual(shown[0], ['', ...rows], at);
      await ui.lose[how]();
      assert.deepEqual(now(), shown, at);
      assert.doesNotMatch(ui.status(), new RegExp(LOOK), at);
      assert.equal(ui.page.closed, true, at);
    }
    // Nothing was run yet, or nothing is connected.
    for (const connected of [true, false]) {
      const ui = connected ? await inputAndSend(letters(4)) : await open(letters(4));
      if (connected || !['port', 'worker'].includes(how)) await ui.lose[how]();
      assert.deepEqual([badges(ui), ui.$('webTotal').textContent], [Array(5).fill(''), ''], how);
    }
  }
});

test('steps without a table: no numbers, no question; what was not finished is to be looked at', async () => {
  const begin = async () => { const ui = await open(); ui.add('click'); ui.choose('send', 'click', { name: '登録する', shape: 'button' }); ui.press('実行'); start(ui); return ui; };
  const ui = await begin();
  stopAt(ui, 1, 1, { code: 'unknown', touched: true, unsure: true });
  assert.deepEqual([result(ui).title, result(ui).look, result(ui).ask, result(ui).buttons], ['ページで確認してください', 'check', '', [BACK]]);
  assert.equal(textOf(ui.$('webOutcomeMore')), '');
  const well = await begin();
  done(well);
  assert.deepEqual([result(well).title, result(well).look, result(well).buttons], ['実行しました', 'calm', [BACK]]);
  push(well, 'edit');
  assert.equal(well.$('webTotalRow').hidden, false, 'the result can be seen again');
  // The results of rows that ran before can still be saved.
  const both = await inputAndSend(letters(3));
  tryOne(both);
  done(both);
  push(both, 'edit');
  both.select(0);
  both.remove();
  both.press('実行');
  start(both);
  done(both);
  assert.deepEqual([result(both).title, both.$('webSaveRow').hidden, both.$('webTotalNote').textContent], ['実行しました', false, 'まだ保存していません']);
  assert.equal(textOf(both.$('webOutcomeMore')), '');
  save(both);
});

test('what the end tells is kept: fields the page showed differently, three rows in a row, the text of a success', async () => {
  const ui = await inputAndSend(letters(2));
  runAll(ui);
  ui.reply({ kind: 'filled', position: 1, changed: 2 });
  done(ui);
  assert.match(result(ui).text, /2件の欄は、ページ側で値の表示が変わりました。内容を確認してください。/);
  const three = await inputAndSend(letters(5));
  runAll(three, { webOnward: true });
  look(three); look(three);
  stopAt(three, 3, 2, { code: 'mark', done: 2, touched: true });
  assert.match(result(three).text, /要確認が3行続いたため、止まりました。/);
  assert.match(textOf(three.$('webOutcomeMore')), /ほかに見ておく行（2件）\n1行目　要確認：手順2：/);
  const marked = await inputAndSend(letters(2));
  marked.$('webMark').value = '受付しました';
  tryOne(marked);
  marked.reply({ kind: 'filled', position: 1, changed: 0, success: true });
  assert.match(result(marked).text, /登録されたか、ページで確認してください。\n目印の文字「受付しました」が出ました。/);
});

test('while a row runs its steps show how far it is; the list is not built again for the seconds', async () => {
  const ui = await inputAndSend([['v1', 'w'], ['', 'w'], ['v3', 'w']]);
  ui.$('webMark').value = '受付しました';
  runAll(ui, { webBlank: true });
  assert.equal(ui.$('webRunTitle').textContent, '1行目「v1」を実行中');
  assert.equal(ui.$('webRunCount').textContent, '3件中0件まで済み');
  const lines = ui.$('webRunSteps').children, scrolls = [];
  const current = () => ui.$('webRunSteps').children.map(line => line.attrs['aria-current']);
  lines.forEach((line, i) => { line.scrollIntoView = () => scrolls.push(i + 1); });
  assert.deepEqual(current(), ['false', 'false']);
  const states = () => runs(ui).map(line => line.split(' ')[0]);
  assert.deepEqual(states(), ['todo', 'todo']);
  ui.reply({ kind: 'progress', step: 1, waiting: null });
  assert.deepEqual(states(), ['now', 'todo']);
  assert.deepEqual(current(), ['step', 'false']);
  ui.$('webPauseRun').onclick();
  ui.reply({ kind: 'progress', step: 2, waiting: null });
  ui.reply({ kind: 'paused', position: 1 });
  assert.equal(ui.$('webRunTitle').textContent, '一時停止中：1行目「v1」');
  assert.match(runs(ui)[1], /^now .*一時停止中$/);
  ui.$('webResumeRun').onclick();
  for (const left of [30, 29, 28]) ui.reply({ kind: 'progress', step: 2, waiting: 'mark', left });
  assert.equal(ui.$('webRunSteps').children, lines);
  assert.deepEqual(current(), ['false', 'step']);
  assert.deepEqual(scrolls, [1, 2], 'scroll only when the step changes');
  assert.match(runs(ui)[1], /^now .*登録の結果を待っています$/);
  assert.equal(states()[0], 'done');
  done(ui);
  assert.notEqual(ui.$('webRunSteps').children, lines);
  assert.deepEqual(current(), ['false', 'false']);
  assert.equal(waiting(ui), '');
  assert.deepEqual([states(), ui.$('webRunTitle').textContent], [['todo', 'todo'], '2行目を実行中'], 'the next row starts at its first step');
  assert.match(runs(ui)[0], /入力なし$/, 'an empty cell that is left alone');
  assert.equal(ui.$('webRunCount').textContent, '3件中1件まで済み（実行済み（未確認）1）');
});

test('the run list is rebuilt at the same position after leaving the run screen (#138)', async () => {
  const ui = await inputAndSend([['first', 'w']]);
  tryOne(ui);
  const line = ui.$('webRunSteps').children[0];
  assert.match(textOf(line), /first/);
  done(ui);
  push(ui, 'edit');
  ui.table().list[0].values[0] = 'second';
  globalThis.csvbroinTestChanged();
  tryOne(ui);
  assert.notEqual(ui.$('webRunSteps').children[0], line);
  assert.match(runs(ui)[0], /second/);
  assert.doesNotMatch(runs(ui)[0], /first/);
});

test('blank handling stays as confirmed through pause, resume and a new confirmation (#138)', async () => {
  for (const keep of [true, false]) {
    const ui = await inputAndSend([['A', ''], ['', ''], ['C', '']]);
    checkAll(ui);
    ui.$('webBlank').checked = keep;
    ui.$('webBlank').onchange();
    ui.$('webStart').onclick();
    ui.$('webBlank').checked = !keep;
    ui.$('webPauseRun').onclick();
    done(ui);
    assert.equal(runs(ui)[0].includes('入力なし'), keep);
    assert.equal(runs(ui)[0].includes('欄を空にします'), !keep);
    ui.$('webResumeRun').onclick();
    assert.deepEqual(fills(ui), [1, 2]);
    assert.equal(ui.page.sent.at(-1).keepBlank, keep || undefined);
    done(ui);
    done(ui);
    push(ui, 'edit');
    ui.$('webRowPrev').onclick();
    review(ui, 0, '1行だけ試す');
    assert.match(sheet(ui), /欄を空にします/);
    ui.$('webBlank').checked = true;
    ui.$('webBlank').onchange();
    assert.match(sheet(ui), /元の値を残します/);
  }
});

test('a blank that fails preflight is skipped only according to the start setting (#138)', async () => {
  for (const keep of [true, false]) {
    const ui = await inputAndSend([['A', ''], ['', ''], ['C', '']]);
    checkAll(ui, { bad: [{ position: 2, step: 1, filled: 0 }] });
    ui.$('webBlank').checked = keep;
    ui.$('webBlank').onchange();
    ui.$('webPause').checked = true;
    ui.$('webStart').onclick();
    ui.$('webBlank').checked = !keep;
    done(ui);
    ui.$('webNext').onclick();
    assert.deepEqual(fills(ui), [1, keep ? 2 : 3]);
    assert.equal(ui.page.sent.at(-1).keepBlank, keep || undefined);
  }
});

test('only the choice at start can include a row needing review in this run (#138)', async () => {
  for (const again of [false, true]) {
    const ui = await inputAndSend(letters(3));
    ui.$('webRowNext').onclick();
    tryOne(ui);
    stopAt(ui, 1, 2, { touched: true });
    push(ui, 'edit');
    ui.$('webRowPrev').onclick();
    checkAll(ui);
    assert.match(sheet(ui), /要確認の行：1件（2行目）/);
    ui.$('webAgain').checked = again;
    ui.$('webAgain').onchange();
    ui.$('webStart').onclick();
    ui.$('webAgain').checked = !again;
    done(ui);
    assert.deepEqual(fills(ui).slice(1), [1, again ? 2 : 3]);
    assert.ok(ui.$('webRunCount').textContent.startsWith(again ? '3件中' : '2件中'));
    done(ui);
    if (again) done(ui);
    push(ui, 'edit');
    ui.$('webRowPrev').onclick();
    ui.$('webRowPrev').onclick();
    checkAll(ui);
    assert.equal(ui.$('webAgain').checked, false);
    assert.equal(ui.$('webStart').disabled, true);
    assert.match(sheet(ui), /実行する行がありません/);
    ui.$('webAgain').checked = true;
    ui.$('webAgain').onchange();
    assert.match(sheet(ui), /実行する行：3件/);
  }
});

test('the second press of a double click starts nothing; the keyboard does', async () => {
  const ui = await inputAndSend(letters(2));
  ui.press('最後まで実行');
  ui.reply({ kind: 'checked', overwrite: 0 });
  ui.$('webPause').checked = true;
  ui.$('webStart').onclick({ detail: 2 });
  assert.deepEqual(fills(ui), []);
  ui.$('webStart').onclick({ detail: 0 });
  done(ui);
  ui.$('webNext').onclick({ detail: 2 });
  assert.deepEqual(fills(ui), [1]);
  ui.$('webNext').onclick({ detail: 1 });
  assert.deepEqual(fills(ui), [1, 2]);
});

test('the report holds values: nothing of it is saved', async () => {
  const storage = memory(), ui = await open([['SECRET-VALUE', 'w'], ['v2', 'w']], { storage });
  ui.add('fill', 0);
  ui.choose('field', 'text', { clue: clueFor('input', 'field') });
  ui.add('click');
  ui.choose('submit', 'click', { clue: clueFor('click', 'submit') });
  runAll(ui);
  stopAt(ui, 1, 2, { code: 'reverted', touched: true });
  assert.match(result(ui).title, /SECRET-VALUE/);
  const kept = Array.from({ length: storage.length }, (_, i) => storage.getItem(storage.key(i))).join();
  assert(kept.length > 0 && !kept.includes('SECRET-VALUE'));
});

test('#94 warnings cover earlier rows and remain advisory across page changes', async()=>{
  const ui=await open([['長い名前','B'],['長い名前','B'],['長い名前','B'],['長い名前','B'],['短','B']]);
  ui.$('webRowNext').onclick();
  ui.add('fill',0);
  ui.choose('caption','text',{shape:'input',name:'品名'});
  const mark=Number(ui.shown()[0].split('=')[1]);
  const limit=n=>ui.reply({kind:'place',at:'page',missing:[],rules:[{mark,rule:{limit:n}}]});
  limit(2);
  ui.press(ui.rows()[0].name);
  assert.match(ui.text(),/合わない値 4件/);
  assert.match(ui.text(),/ほか1件を表で見る/);
  ui.reply({kind:'place',at:'page',missing:[mark]});
  assert.match(ui.text(),/前の画面で確認/);
  assert.match(ui.text(),/未確認/);
  limit(0);
  assert.match(ui.text(),/すべての行が合いません/);
  limit(10);
  assert.doesNotMatch(ui.text(),/合わない値|すべての行が合いません/);
  limit(2);
  ui.press(ui.runName());
  ui.reply({kind:'checked',overwrite:0});
  assert.equal(ui.$('webStart').disabled,false);
  assert.doesNotMatch(sheet(ui),/飛ばす行/);
});

test('later checkbox excludes an entire row before any earlier operation (#122)',async()=>{
  const ui=await open([['不明','a'],['あり','b'],['なし','c']]);
  ui.add('fill',0);
  ui.choose('search');
  ui.add('click');
  ui.choose('next');
  ui.add('fill',0);
  ui.choose('agree','checkbox',{shape:'input',name:'同意'});
  const word=()=>ui.all().find(x=>x.attrs?.['aria-label']==='不明の対応');
  ui.rows()[2].select;
  const editor=ui.all().find(x=>x.className==='word-editor');
  assert(editor);
  const toggle=descendants(editor).find(x=>x.type==='checkbox');
  toggle.checked=true;
  toggle.onchange();
  assert(word());
  review(ui,0,'最後まで実行');
  const command=ui.page.sent.findLast(x=>x.action==='workflow');
  assert.equal(command.steps[0].mapping,undefined);
  assert.equal(command.steps[2].mapping.entries.length,2);
  assert.equal(command.rows[1][0][1],'あり');
  ui.$('webStart').onclick();
  assert.equal(ui.page.sent.findLast(x=>x.action==='fill').position,2);
});

test('blank override is temporary and the confirmation link returns to the same step (#122)',async()=>{
  const ui=await open([['','a']]);
  ui.add('fill',0);
  ui.choose('agree','checkbox',{shape:'input',name:'同意'});
  ui.rows()[0].select;
  const options=()=>descendants(ui.all().find(x=>x.className==='word-editor'));
  const toggle=i=>{
    const input=options().filter(x=>x.type==='checkbox')[i];
    input.checked=!input.checked;
    input.onchange();
  };
  toggle(0);
  const blank=()=>options().find(x=>x.attrs['aria-label']==='（空欄）の対応');
  blank().value='skip';
  blank().onchange();
  ui.press(ui.runName());
  ui.reply({kind:'checked'});
  assert(ui.$('webStart').disabled && ui.$('webBlankRow').hidden);
  const back=()=>descendants(ui.$('webPreview')).find(x=>x.textContent==='手順に戻る').onclick();
  back();
  toggle(1);
  assert(blank().disabled);
  review(ui);
  back();
  assert(blank().disabled);
  toggle(1);
  assert.equal(blank().children.find(x=>x.selected).value,'skip');
});
test('replacing a table keeps only known words and changing a column clears them (#122)',async()=>{
  const ui=await open([['あり','a'],['なし','b']]);
  ui.add('fill',0);
  ui.choose('agree','checkbox',{shape:'input',name:'同意'});
  ui.rows()[0].select;
  const editor=()=>descendants(ui.all().find(x=>x.className==='word-editor'));
  const toggle=editor().find(x=>x.type==='checkbox');
  toggle.checked=true;
  toggle.onchange();
  ui.load([['品名','地区'],['あり','あり'],['有','なし']]);
  const pick=name=>editor().find(x=>x.attrs['aria-label']===name+'の対応').children.find(x=>x.selected).value;
  assert.equal(pick('あり'),'on');
  assert.equal(pick('有'),'');
  ui.column(1);
  assert.equal(pick('あり'),'');
});

test('only a row that will turn a checked box off warns about overwriting it (#122)',async()=>{
  for (const value of ['あり','なし']) {
    const ui=await open([['不明','a'],[value,'b']]);
    ui.add('fill',0);
    ui.choose('agree','checkbox',{shape:'input',name:'同意'});
    ui.rows()[0].select;
    const toggle=descendants(ui.all().find(x=>x.className==='word-editor')).find(x=>x.type==='checkbox');
    toggle.checked=true;
    toggle.onchange();
    ui.press('最後まで実行');
    ui.reply({kind:'checked',overwrite:1,holds:[1]});
    assert.equal(sheet(ui).includes('上書きします'),value==='なし');
  }
});

test('radio mapping separates missing choices from a later group and excludes them before typing (#122)',async()=>{
  const ui=await open([['A','不明'],['B','郵送'],['C','メール']]);
  ui.add('fill',0);
  ui.choose('first');
  ui.add('fill',1);
  ui.choose('plan','radio',{shape:'input',name:'連絡'});
  ui.rows()[1].select;
  const editor=ui.all().find(x=>x.className==='word-editor');
  editor.isConnected=true;
  const toggle=descendants(editor).find(x=>x.type==='checkbox');
  toggle.checked=true;
  toggle.onchange();
  const {ticket,mark}=ui.page.sent.findLast(x=>x.action==='radio-options');
  ui.reply({kind:'radio-options',ticket,mark,labels:['郵送','メール']});
  ui.press('最後まで実行');
  const op=ui.page.sent.findLast(x=>x.action==='workflow').steps[1];
  assert.equal(op.mapping.entries.length,2);
  ui.reply({kind:'checked',later:[2]});
  assert.match(sheet(ui),/未確認 2件/);
  ui.press('戻って修正する');
  ui.press('最後まで実行');
  ui.reply({kind:'checked',radioSets:[{step:2,keys:[op.mapping.entries[1].option]}]});
  assert.match(sheet(ui),/選び直し/);
  ui.$('webStart').onclick();
  assert.equal(ui.page.sent.findLast(x=>x.action==='fill').position,3);
});
