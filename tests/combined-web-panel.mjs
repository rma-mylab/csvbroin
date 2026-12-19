// Real panel, adapter and workflow UI over a minimal DOM. The worker and page are
// simulated; the unpacked ZIP test covers the actual router and page script.
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const kit = await mkdtemp(join(tmpdir(), 'csvbroin-web-panel-'));
after(() => rm(kit, { recursive: true, force: true }));
const prototype = new URL('../prototype/combined-check/', import.meta.url);
for (const name of ['web-panel.mjs', 'web-preflight.mjs', 'web-target-name.mjs', 'web-reload.mjs', 'web-workflow.mjs',
  'workflow-adapter.mjs', 'workflow-ui.mjs'])
  await copyFile(new URL(name, prototype), join(kit, name));
await copyFile(new URL('../src/batch-state.mjs', import.meta.url), join(kit, 'batch-state.mjs'));
await writeFile(join(kit, 'data.mjs'), `
const table = () => globalThis.csvbroinTestTable;
export const setWebReplace = handler => { globalThis.csvbroinTestReplace = handler; };
export const scenarioTableView = () => ({ generation: table().generation, header: table().header,
  columns: table().columns.slice(), rows: table().header ? [{ values: table().names.slice() }] : [] });
export const batchDataRows = () => [{ number: 2, id: 2, columns: table().columns.slice(), values: table().values.slice() }];
export const focusWebDataCell = () => true;
export const webRowInfo = () => ({ row: globalThis.csvbroinTestRow?.row ?? 1, rows: globalThis.csvbroinTestRow?.rows ?? 1,
  values: table().values.slice() });
export const webMoveRow = by => { if (globalThis.csvbroinTestRow) globalThis.csvbroinTestRow.row += by; return true; };
`);

class Element {
  constructor(ownerDocument, tagName) {
    Object.assign(this, { ownerDocument, tagName, children: [], attrs: {}, dataset: {}, classList: { add() {} },
      textContent: '', value: '', disabled: false, hidden: false, checked: false });
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener() {}
  querySelector() { return null; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}
const event = () => ({ addListener() {} });
const descendants = node => [node, ...(node.children ?? []).flatMap(descendants)];
let loads = 0;

async function open() {
  const ids = new Map(), listeners = new Map();
  globalThis.csvbroinTestReplace = null;
  globalThis.csvbroinTestTable = { generation: 1, header: true, columns: [17, 21], names: ['品名', '地区'],
    values: ['SAMPLE-A', 'SAMPLE-B'] };
  let nextColumn = 30;
  const document = {
    createElement: tag => new Element(document, tag),
    getElementById(id) {
      if (!ids.has(id)) ids.set(id, new Element(document, 'div'));
      return ids.get(id);
    },
    addEventListener(type, fn) { listeners.set(type, fn); },
  };
  const $ = id => document.getElementById(id);
  $('webRange').value = 'selected';
  // The page keeps what it was told to keep, like web-surface.js.
  const page = { inputs: new Map(), actions: new Map(), marks: new Map(), pending: null, sent: [], receive: null };
  const reply = message => { if (message.kind === 'end') page.pending = null; page.receive(message); };
  const slots = role => role === 'input' ? page.inputs : page.actions;
  Object.assign(globalThis, {
    document,
    window: { addEventListener() {} },
    Option: class { constructor(textContent, value) { Object.assign(this, { textContent, value }); } },
    chrome: {
      permissions: { contains: async () => true, request: async () => true, remove: async () => true, onRemoved: event() },
      runtime: { connect: () => ({
        onDisconnect: event(), onMessage: { addListener(fn) { page.receive = fn; } }, disconnect() { page.closed = true; },
        postMessage(message) {
          page.sent.push(message);
          if (['bind', 'select', 'keep'].includes(message.action)) {
            for (const [name, map] of [['inputs', page.inputs], ['actions', page.actions]])
              for (const key of [...map.keys()]) if (message.keep && !message.keep[name].includes(key)) {
                map.delete(key);
                page.marks.delete(name + ':' + key);
              }
            if (message.action !== 'keep') page.pending = message;
          }
          if (message.action === 'bind') reply({ kind: 'bound', origin: 'https://combo-b.csvbroin.invalid' });
          if (message.action === 'cancel-pick') { page.pending = null; reply({ kind: 'pick-cancelled' }); }
          if (message.action === 'reset') reply({ kind: 'reset' });
          if (message.action === 'halt' && page.halted) reply({ kind: 'stopped', ...page.halted });
          if (message.action === 'move') {
            const a = page.inputs.get(message.from), b = page.inputs.get(message.to);
            page.inputs.delete(message.from); page.inputs.delete(message.to);
            if (a) page.inputs.set(message.to, a);
            if (b) page.inputs.set(message.from, b);
          }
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

  const all = () => descendants(root);
  const button = name => all().find(x => x.tagName === 'button' && x.textContent === name);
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
  // One row of the list, with its own controls.
  const rows = () => all().filter(x => x.className === 'workflow-step').map(item => {
    const parts = descendants(item);
    return { item, name: parts.find(x => x.dataset.workflowSelected !== undefined),
      pick: parts.find(x => x.dataset.workflowPick !== undefined), remove: parts.find(x => x.dataset.workflowDelete !== undefined),
      select: parts.find(x => x.tagName === 'select'), up: parts.find(x => x.textContent === '↑ 上へ'), down: parts.find(x => x.textContent === '↓ 下へ') };
  });
  let current = 0; // The row the next action is about.
  const asked = [];
  const ui = {
    asked,
    // Another table replaces the one on screen, as the data screen does it: new column ids.
    load(rows, { header = true, edited = false } = {}) {
      const install = () => {
        globalThis.csvbroinTestTable = { generation: globalThis.csvbroinTestTable.generation + 1, header,
          columns: rows[0].map(() => ++nextColumn), names: rows[0], values: rows[header ? 1 : 0] };
        listeners.get('csv-changed')();
      };
      (globalThis.csvbroinTestReplace ?? (next => next.install()))({ values: rows, header, edited, install,
        ask: action => asked.push(action) });
    },
    installed: () => globalThis.csvbroinTestTable.generation > 1,
    dialog: () => $('webReplace').open ? $('webReplaceText').textContent : '',
    answer(name) { $('webReplace' + name).onclick(); },
    // Which settings are on screen: the CSV column belongs to the step, the range to the panel.
    settings: () => ({ column: all().some(x => x.tagName === 'select'), range: !$('webRangeRow').hidden }),
    $, page, press, button, reply, rows, all,
    list: () => rows().map(({ name, select }) => name.textContent + (select ? ' ← ' +
      (select.children.find(x => x.selected)?.textContent.replace(/（[^）]*）$/, '') ?? '列を選択') : '')),
    select: index => { current = index; },
    pickAgain: () => { ui.cancel(); press(rows()[current].pick); },
    remove: () => { ui.cancel(); press(rows()[current].remove); },
    // While a check or a run is under way there is no "実行" button.
    active: () => button('実行') ? '操作設定' : '実行前確認',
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
      const { role, column, mark } = page.pending;
      page.pending = null;
      slots(role).set(column, element);
      page.marks.set((role === 'input' ? 'inputs' : 'actions') + ':' + column, { element, mark });
      reply({ kind: 'mapped', column, field: field ?? (role === 'input' ? 'text' : role), ...info });
    },
    // Mark number shown on each simulated element, in the order they were chosen.
    shown: () => [...page.marks.values()].map(x => x.element + '=' + x.mark).sort(),
    reject() {
      const { column } = page.pending;
      page.pending = null;
      reply({ kind: 'rejected', column });
    },
    choose(element, field, info) { if (!page.pending) ui.pickAgain(); ui.point(element, field, info); },
    // Elements the page would operate on, in order, for the last prepare command.
    prepared() {
      const command = page.sent.findLast(x => x.action === 'workflow');
      const cells = new Map(command.rows[0]);
      return command.steps.map(step => step.kind === 'wait' ? 'wait' : step.kind === 'input' ?
        page.inputs.get(step.column) + '=' + cells.get(step.column) : step.kind + ':' + page.actions.get(step.target));
    },
    prepares: () => page.sent.filter(x => x.action === 'workflow').length,
  };
  return ui;
}
// One press checks the steps and the page. The simulated page finds nothing wrong.
function review(ui, overwrite = 0) {
  const before = ui.prepares();
  ui.press('実行');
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

test('an input step can be re-picked; choosing the column of another step swaps the two, without choosing fields again', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('old-field');
  ui.choose('new-field', 'textarea');
  assert.deepEqual(ui.list(), ['入力｜印1：複数行入力欄 ← A列：品名']);
  ui.add('fill');
  ui.choose('second-field');
  assert.deepEqual(ui.list()[1], '入力｜印2：入力欄 ← B列：地区', 'the next step takes the next column');
  ui.select(1);
  ui.column(0);
  assert.deepEqual(ui.list(), ['入力｜印1：複数行入力欄 ← B列：地区', '入力｜印2：入力欄 ← A列：品名']);
  assert.deepEqual(ui.page.sent.at(-1), { action: 'move', from: 21, to: 17 });
  review(ui);
  assert.deepEqual(ui.prepared().sort(), ['new-field=SAMPLE-B', 'second-field=SAMPLE-A']);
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
  assert.match(ui.text(), /対象外.*以前に選んだ対象のまま/);
  assert.deepEqual(ui.list(), before);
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
  ui.press('やめる');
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

test('changing the CSV column keeps the chosen field; a blank column gives it up', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  review(ui);
  ui.press('やめる');
  ui.column(1);
  assert.deepEqual(ui.list(), ['入力｜印1：入力欄 ← B列：地区']);
  review(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-B']);
  ui.press('やめる');
  ui.column(null);
  assert.equal(ui.button('実行').disabled, true);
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
  assert.equal(ui.button('実行').disabled, true);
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
  assert.match(ui.$('webStatus').textContent, /選び直してください/);
});

test('two presses run one row: the check shows target, row and values at once, then the start', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field', 'text', { shape: 'input', name: '品名' });
  ui.press('実行');
  assert.deepEqual([ui.active(), ui.$('webPreview').hidden, ui.$('webStart').disabled], ['実行前確認', true, true], 'not before the page was checked');
  ui.reply({ kind: 'checked', overwrite: 2 });
  assert.match(ui.$('webPreview').textContent, /対象: https:.*1件\n印1：入力欄「品名」\n1列目: SAMPLE-A\nすでに値が入っている欄が2件あります。上書きします。/);
  ui.$('webStart').onclick();
  assert.deepEqual(ui.page.sent.at(-1), { action: 'fill', position: 1 });
  ui.reply({ kind: 'filled', position: 1 });
  assert.match(ui.$('webStatus').textContent, /指定した各行を転記しました/);

  const empty = await open();
  empty.add('fill', 0);
  empty.choose('field');
  review(empty);
  assert.doesNotMatch(empty.$('webPreview').textContent, /上書き/);
});

test('going back to the settings after the check keeps every target; the data can be opened again', async () => {
  const ui = await inputAndSend(), shown = ui.shown(), list = ui.list();
  assert.equal(ui.$('dataTab').disabled, false, 'the data can be opened while setting up');
  review(ui);
  assert.equal(ui.$('dataTab').disabled, true);
  ui.press('やめる');
  assert.equal(ui.page.sent.at(-1).action, 'reset');
  assert.deepEqual([ui.active(), ui.list(), ui.shown()], ['操作設定', list, shown]);
  assert.deepEqual([ui.$('dataTab').disabled, ui.$('webStart').disabled, ui.$('webPreview').hidden], [false, true, true]);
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
  for (const [answer, text, cell] of [[{ code: 'value', position: 1, columnId: 21 }, /2行目・2列目：手順2：文字数/, true],
    [{ code: 'target', step: 2, why: 'many' }, /^手順2：対象が複数あり、1つに決められません。/m, false], [{ code: 'target', step: 1 }, /^手順1：対象が見つからない/m, false]]) {
    ui.press('実行');
    ui.reply({ kind: 'refused', ...answer });
    assert.match(ui.text(), text);
    assert.equal(Boolean(ui.button('該当セルへ戻る')), cell);
    assert.equal(ui.$('webStart').disabled, true);
    assert.deepEqual([ui.active(), ui.list(), ui.rows()[0].pick.disabled], ['操作設定', list, false]);
  }
  ui.press('実行');
  ui.reply({ kind: 'refused', code: 'value', position: 1, columnId: 21 });
  ui.press('該当セルへ戻る');
  assert.deepEqual([ui.active(), ui.list()], ['操作設定', list], 'the same targets wait while the cell is corrected');
  review(ui);
  assert.deepEqual(ui.prepared(), ['click:button', 'field=SAMPLE-B']);
});

test('nothing can be edited while the page is checked or operated, but it can be stopped; a normal end keeps the targets', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.press('実行');
  assert.equal(ui.button('やめる'), undefined, 'a control that cannot work must not be shown');
  assert.equal(ui.button('＋追加'), undefined);
  assert.equal(ui.rows()[0].pick.disabled, true);
  assert.equal(ui.$('webCancel').disabled, false);
  ui.reply({ kind: 'checked', overwrite: 0 });
  ui.$('webStart').onclick();
  assert.equal(ui.active(), '実行前確認');
  assert.equal(ui.button('やめる'), undefined);
  assert.equal(ui.$('webCancel').disabled, false);
  ui.reply({ kind: 'filled', position: 1 });
  assert.match(ui.$('webStatus').textContent, /ページで結果を確認してください。.*選んだ対象は残っています/);
  assert.equal(ui.page.sent.at(-1).action, 'reset');
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン']);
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
  assert.match(stopped.$('webStatus').textContent, /手順1で中止しました。手順1の結果は確認できません。この行は自動でやり直しません/);
  assert.deepEqual(stopped.list(), ['クリック｜印1：ボタン'], 'the settings stay');
  assert.equal(stopped.page.closed, undefined);
});

test('stopping before anything is written keeps the targets', async () => {
  for (const at of ['checking', 'confirming']) {
    const ui = await open();
    ui.add('fill', 0);
    ui.choose('field');
    ui.press('実行');
    if (at === 'confirming') ui.reply({ kind: 'checked', overwrite: 0 });
    ui.$('webCancel').onclick();
    assert.match(ui.$('webStatus').textContent, /中止しました。何も入力していません/);
    assert.equal(ui.page.sent.at(-1).action, 'reset');
    assert.deepEqual(ui.list(), ['入力｜印1：入力欄 ← A列：品名']);
    assert.equal(ui.$('webCancel').disabled, true);
    review(ui);
    assert.deepEqual(ui.prepared(), ['field=SAMPLE-A']);
  }
  // The same when the page does it itself, for Escape.
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  review(ui);
  ui.reply({ kind: 'reset' });
  assert.equal(ui.$('webStart').disabled, true);
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン']);
});

for (const code of ['reverted', 'unknown', 'elsewhere']) test('after a row stopped on the way (' + code + ') nothing runs until the user confirmed the page; the targets stay', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'stopped', code, position: 1, step: 1, done: 0, touched: true, unsure: code === 'unknown' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン']);
  for (const name of ['実行', '＋追加', '連続で選ぶ']) assert.equal(ui.button(name), undefined);
  assert.match(ui.text(), /自動でやり直しません/);
  assert.equal(ui.rows()[0].pick.disabled, true);
  const sent = ui.page.sent.length;
  window.csvbroinComboWorkflow.review([{ id: 'workflow-1', kind: 'click' }]);
  await window.csvbroinComboWorkflow.pick('click', 'workflow-1');
  for (const id of ['webStart', 'webNext']) ui.$(id).onclick();
  assert.equal(ui.page.sent.length, sent);
  ui.press('ページを確認しました');
  assert.equal(ui.page.sent.length, sent, 'confirming alone runs nothing');
  review(ui); // Without opening the panel again or choosing again.
  assert.deepEqual(ui.prepared(), ['click:button']);
});

// ---- Which element was chosen: mark number, kind and a short safe name ----
const names = { name: '次へ', shape: 'button' };

test('each chosen target shows a fixed mark number, its kind and a short name everywhere in the panel', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('next', undefined, names);
  ui.add('scroll');
  ui.choose('place', undefined, { shape: 'heading' });
  ui.add('fill', 0);
  ui.choose('field', 'text', { shape: 'input', name: '品名' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「次へ」', 'スクロール｜印2：見出し', '入力｜印3：入力欄「品名」 ← A列：品名']);
  assert.deepEqual(ui.shown(), ['field=3', 'next=1', 'place=2']);
  ui.select(0);
  review(ui);
  assert.match(ui.text(), /クリック｜印1：ボタン「次へ」/);
  assert.match(ui.text(), /スクロール｜印2：見出し/);
  const preview = ui.$('webPreview').textContent;
  assert.match(preview, /印1：ボタン「次へ」 → 印2：見出し → 印3：入力欄「品名」/);
  assert.doesNotMatch(preview, /place|next|field/, 'element objects must not reach the screen');
});

test('numbers belong to their target: deleting or adding steps never moves a number to another element', async () => {
  const ui = await open();
  for (const name of ['first', 'second', 'third']) { ui.add('click'); ui.choose(name, undefined, { shape: 'button', name }); }
  ui.select(1);
  ui.remove();
  // The page still shows the deleted target until the next selection or the review.
  assert.deepEqual(ui.shown(), ['first=1', 'second=2', 'third=3']);
  ui.add('click');
  ui.choose('fourth', undefined, { shape: 'button', name: 'fourth' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「first」', 'クリック｜印3：ボタン「third」', 'クリック｜印4：ボタン「fourth」']);
  assert.deepEqual(ui.shown(), ['first=1', 'fourth=4', 'third=3'], 'the next selection released the deleted step and its mark');
  ui.select(0);
  ui.remove();
  assert.deepEqual(ui.shown(), ['first=1', 'fourth=4', 'third=3'], 'a deletion alone is not reported to the page yet');
  review(ui);
  assert.deepEqual(ui.shown(), ['fourth=4', 'third=3'], 'the review synchronizes the page');
  assert.equal(ui.page.sent.at(-2).action, 'keep');
});

test('selecting again moves the same number to the new element; a refusal or a cancel keeps the former mark and name', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('old', undefined, { shape: 'button', name: '旧' });
  ui.choose('new', undefined, { shape: 'button', name: '新' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
  ui.pickAgain();
  assert.equal(ui.page.pending.mark, 1, 'the same number is sent again');
  ui.reject();
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
  ui.pickAgain();
  ui.press('対象選択を取り消す');
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
});

test('a stopped session keeps the numbers: the step says so and gets the same mark when chosen again', async () => {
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
  assert.deepEqual(ui.list(), ['クリック｜選び直しが必要', 'クリック｜印2：ボタン「B」']);
  assert.deepEqual(ui.shown(), ['b=2']);
});

test('numbers start again at 1 only when no step is left', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('a', undefined, { shape: 'button' });
  ui.remove();
  ui.add('click');
  ui.choose('b', undefined, { shape: 'button' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン']);
});

test('scroll explains that choosing the element is the setting, before and after choosing', async () => {
  const ui = await open();
  ui.add('scroll');
  ui.cancel();
  assert.deepEqual(ui.list(), ['スクロール｜対象は未選択']);
  assert.match(ui.text(), /移動先：選んだ要素が画面の中央に来るまで移動します。/);
  assert.match(ui.text(), /移動先にしたい要素を選んでください/);
  ui.choose('place', undefined, { shape: 'section', name: '本文の一部' });
  assert.deepEqual(ui.list(), ['スクロール｜印1：区画'], 'the text of a section is never shown');
  assert.match(ui.text(), /移動先：選んだ要素が画面の中央に来るまで移動します。/);
  assert.doesNotMatch(ui.text(), /移動先にしたい要素を選んでください|本文の一部/);
});

test('a name from the page is checked again: only a short clean name of a control is shown', async () => {
  const bad = ['x'.repeat(31), 'a\u202eb', 'a\nb', 'a\u0000b', ' a', 'a  b', '', 5, null, { toString: () => 'x' }, 'a\u200bb', 'a\ud800'];
  for (const name of bad) {
    const ui = await open();
    ui.add('click');
    ui.choose('b', undefined, { shape: 'button', name });
    assert.deepEqual(ui.list(), ['クリック｜印1：ボタン'], 'rejected name: ' + JSON.stringify(name));
  }
  const ui = await open();
  ui.add('click');
  ui.choose('b', undefined, { shape: 'button', name: 'あ'.repeat(29) + '…' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「' + 'あ'.repeat(29) + '…」']);
  // Page text is never shown for a heading, a section or a link, even if one is sent.
  for (const shape of ['heading', 'section', 'link', 'other', 'unknown', undefined]) {
    const again = await open();
    again.add('scroll');
    again.choose('p', undefined, { shape, name: '受付番号 R-1' });
    assert.doesNotMatch(again.text(), /R-1/, String(shape));
    assert.match(again.list()[0], /^スクロール｜印1：(見出し|区画|リンク|要素)$/);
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
  ui.reply({ kind: 'mapped', column: '1', field: 'click', shape: 'button', name: '新' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「旧」']);
  assert(ui.button('対象選択を取り消す'), 'still waiting for the confirmed cancel');
  ui.reply(held[0]);
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「旧」']);
  assert.match(ui.text(), /以前に選んだ対象のまま/);
  ui.choose('next', undefined, { shape: 'button', name: '次' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「次」']);
});

test('the panel says that the cover takes clicks and how to remove it', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  assert.match(ui.text(), /透明な覆いがページへのクリックを受け止めます。外すには、ページをクリックして Esc を押します/);
  assert.doesNotMatch(ui.text(), /邪魔になりません/);
});


// ---- One place for the settings: the step list ----
// Input, then a click on the button that sends the form.
async function inputAndSend() {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('click');
  ui.choose('submit');
  return ui;
}

test('only the settings that the listed steps need are shown', async () => {
  const none = { column: false, range: false };
  const ui = await open();
  assert.deepEqual(ui.settings(), none);
  ui.add('click');
  assert.deepEqual(ui.settings(), none);
  ui.add('fill');
  ui.cancel();
  assert.deepEqual(ui.settings(), { column: true, range: true });
  ui.remove();
  assert.deepEqual(ui.settings(), none);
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

test('a value left in the hidden range setting has no effect', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.$('webRange').value = 'all';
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
  assert.deepEqual(ui.list(), ['入力｜印1：入力欄（このページにはありません） ← A列：品名', 'クリック｜印2：ボタン（このページにはありません）']);
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.deepEqual(ui.list(), ['入力｜印1：入力欄 ← A列：品名', 'クリック｜印2：ボタン']);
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
  assert.match(ui.text(), /まだ割り当てていない列：B列：地区/);
  assert.equal(ui.button('実行').disabled, false);
  ui.add('fill', 1);
  ui.choose('second');
  assert.doesNotMatch(ui.text(), /まだ割り当てていない列/);
});

test('a finished run of the selected row moves on to the next row; a stop or the last row does not', async () => {
  const table = globalThis.csvbroinTestRow = { row: 1, rows: 2 };
  try {
    const ui = await inputAndSend(), status = () => ui.$('webStatus').textContent;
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
    table.row = 1;
    review(ui);
    ui.$('webStart').onclick();
    ui.reply({ kind: 'stopped', code: 'reverted', position: 1, step: 1, done: 0, touched: true, unsure: false });
    assert.equal(table.row, 1, 'a row stopped on the way stays');
  } finally { delete globalThis.csvbroinTestRow; }
});

// ---- Choosing one field after another, columns from the left ----
test('choosing fields in a row assigns the columns from the left and ends when none is left', async () => {
  const ui = await open();
  ui.press('連続で選ぶ');
  assert.equal(ui.page.pending.column, 17);
  assert.match(ui.text(), /次は「A列：品名（SAMPLE-A）」/);
  ui.point('first');
  assert.equal(ui.page.pending.column, 21, 'the next selection starts by itself');
  ui.point('second');
  assert.equal(ui.page.pending, null);
  assert.match(ui.text(), /CSVの列は、すべて割り当てました/);
  assert.deepEqual(ui.list(), ['入力｜印1：入力欄 ← A列：品名', '入力｜印2：入力欄 ← B列：地区']);
  review(ui);
  assert.deepEqual(ui.prepared(), ['first=SAMPLE-A', 'second=SAMPLE-B']);
});

test('while choosing in a row a column can be skipped, the last one taken back, and the choosing ended', async () => {
  const ui = await open();
  ui.press('連続で選ぶ');
  ui.press('この列を飛ばす');
  assert.equal(ui.page.pending.column, 21);
  assert.deepEqual(ui.list(), ['入力｜対象は未選択 ← B列：地区']);
  ui.press('1つ戻す'); // Takes back the skip.
  assert.equal(ui.page.pending.column, 17);
  ui.point('first');
  ui.press('1つ戻す'); // Takes back the chosen field.
  assert.equal(ui.page.pending.column, 17);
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
    assert.equal(ui.page.pending.column, 17);
    assert.match(ui.text(), /対象外または選択済みです/);
    assert.equal(ui.list().length, 1);
    ui.point('first');
    if (end === 'escape') { ui.page.pending = null; ui.reply({ kind: 'pick-cancelled' }); }
    else ui.$('webCancel').onclick();
    assert.equal(ui.page.pending, null);
    assert.equal(ui.button('選び終わる'), undefined);
    assert.deepEqual(ui.list(), ['入力｜印1：入力欄 ← A列：品名']);
    assert.equal(ui.button('実行').disabled, false);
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
test('a page without the target is told apart from a lost target; another site keeps everything', async () => {
  const ui = await inputAndSend();
  ui.reply({ kind: 'place', at: 'page', missing: [2] });
  assert.equal(ui.list()[1], 'クリック｜印2：ボタン（このページにはありません）');
  assert.equal(ui.button('実行').disabled, false, 'a target of a later page does not stop the run');
  ui.reply({ kind: 'place', at: 'elsewhere' });
  assert.match(ui.$('webStatus').textContent, /別のサイトへ移動しました。元のサイトへ戻ると続けて使えます。選んだ対象は残っています/);
  assert(ui.list().every(step => step.includes('このページにはありません')));
  ui.reply({ kind: 'place', at: 'page', missing: [] });
  assert.match(ui.$('webStatus').textContent, /戻りました/);
  ui.press('実行');
  ui.reply({ kind: 'checked', overwrite: 0, later: [2], blocked: [1] });
  assert.match(ui.$('webPreview').textContent, /あとのページで探す対象：手順2\nまだ操作できない対象（使えるまで待ちます）：手順1/);
});

test('a page that moved on ends only the selection that was open', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('a');
  ui.pickAgain();
  ui.page.pending = null;
  ui.reply({ kind: 'pick-cancelled', why: 'moved' });
  assert.match(ui.text(), /ページが移動したため、対象の選択を取り消しました。選んだ対象は残っています/);
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン']);
});

test('while a row runs the step and what it waits for are shown; a row that wrote nothing can be run again at once', async () => {
  const ui = await inputAndSend(), status = () => ui.$('webStatus').textContent;
  review(ui);
  ui.$('webStart').onclick();
  for (const [message, text] of [[{ step: 1, waiting: null }, /^手順1／2（入力）：実行しています/], [{ step: 2, waiting: 'missing' }, /^手順2／2（クリック）：対象が見つかるのを/],
    [{ step: 2, waiting: 'load' }, /ページの読み込みを待っています/], [{ step: 2, waiting: 'page' }, /ページの応答を待っています。確認の画面が出ていれば、答えてください。/]]) {
    ui.reply({ kind: 'progress', ...message });
    assert.match(status(), text);
    assert.equal(ui.$('webCancel').disabled, false);
  }
  ui.reply({ kind: 'stopped', code: 'missing', position: 1, step: 1, done: 0, touched: false, unsure: false });
  assert.match(status(), /2行目の手順1で止まりました：対象が見つかりません。この行には何も入力していません/);
  review(ui);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'stopped', code: 'many', position: 1, step: 2, done: 1, touched: true, unsure: false });
  assert.match(status(), /手順2で止まりました：対象が複数あり、1つに決められません。手順1まで終わっています。この行は自動でやり直しません/);
});

test('a stop that crosses the end of the row lets the finished row count', async () => {
  const ui = await inputAndSend();
  review(ui);
  ui.$('webStart').onclick();
  ui.$('webCancel').onclick();
  ui.$('webCancel').onclick();
  assert.equal(ui.page.sent.filter(x => x.action === 'halt').length, 1);
  ui.reply({ kind: 'filled', position: 1, changed: 0 });
  assert.match(ui.$('webStatus').textContent, /クリックまで実行しました/);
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
  assert.equal(ui.button('実行').disabled, true);
  assert.match(ui.text(), /待つ文字が未入力の手順：2。/);
  const type = (label, value) => { const input = field(label); input.value = value; input.oninput(); };
  assert.equal(field('最大（秒）').value, '30');
  type('待つ文字', '登録 しました');
  for (const bad of ['0', '301', '1.5', '']) { type('最大（秒）', bad); assert.match(ui.text(), /待つ秒数を1〜300にする手順：2。/, bad); }
  type('最大（秒）', '300');
  review(ui);
  assert.deepEqual(ui.page.sent.at(-1).steps, [{ kind: 'click', target: '1' }, { kind: 'wait', mode: 'appear', text: '登録 しました', seconds: 300 }]);
  assert.match(ui.$('webPreview').textContent, /印1：ボタン → 待機「登録 しました」が出るまで（最大300秒）/);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'progress', step: 2, waiting: 'text' });
  assert.match(ui.$('webStatus').textContent, /手順2／2（待機）：「登録 しました」が出るまで（最大300秒）、待っています/);
  ui.reply({ kind: 'stopped', code: 'text', position: 1, step: 2, done: 1, touched: true, unsure: false });
  assert.match(ui.$('webStatus').textContent, /手順2で止まりました：「登録 しました」が、300秒以内に出ませんでした。手順1まで終わっています/);
  ui.press('ページを確認しました');
  const mode = field('待機の種類');
  mode.value = 'seconds';
  mode.onchange();
  type('待つ秒数', '5');
  review(ui);
  assert.deepEqual(ui.page.sent.at(-1).steps[1], { kind: 'wait', mode: 'seconds', text: undefined, seconds: 5 });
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
const chosen = ['入力｜印1：入力欄 ← A列：品名', '入力｜印2：入力欄 ← B列：地区'];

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
  assert.deepEqual(ui.list(), ['入力｜印1：入力欄 ← C列：品名', '入力｜印2：入力欄 ← A列：地区']);
  review(ui);
  assert.deepEqual(ui.prepared(), ['name-field=SAMPLE-N', 'area-field=SAMPLE-S']);
});

test('a header that is missing or appears twice is never assigned by itself; the field stays', async () => {
  const ui = await twoFields();
  ui.load([['地区', '品名', '品名'], ['SAMPLE-S', 'SAMPLE-1', 'SAMPLE-2']]);
  ui.answer('Keep');
  assert.match(ui.$('webStatus').textContent, /列を1件割り当て直しました。列を選び直す手順：1。/);
  assert.deepEqual(ui.list(), ['入力｜印1：入力欄 ← 列を選択', '入力｜印2：入力欄 ← A列：地区']);
  assert.equal(ui.button('実行').disabled, true);
  assert.match(ui.text(), /CSVの列が未選択の手順：1。/);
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
  ui.press('やめる');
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
  assert.match(other.dialog(), /未保存の変更は破棄されます。\n列の見出しが前の表と違います/);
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
