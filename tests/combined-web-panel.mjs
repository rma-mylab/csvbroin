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
for (const name of ['web-panel.mjs', 'web-preflight.mjs', 'workflow-adapter.mjs', 'workflow-ui.mjs'])
  await copyFile(new URL(name, prototype), join(kit, name));
await copyFile(new URL('../src/batch-state.mjs', import.meta.url), join(kit, 'batch-state.mjs'));
await writeFile(join(kit, 'data.mjs'), `
const columns = [17, 21], values = ['SAMPLE-A', 'SAMPLE-B'];
export const scenarioTableView = () => ({ generation: 1, header: true, columns: columns.slice(), rows: [{ values: ['品名', '地区'] }] });
export const batchDataRows = () => [{ number: 2, id: 2, columns: columns.slice(), values: values.slice() }];
export const focusWebDataCell = () => true;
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
}
const event = () => ({ addListener() {} });
const descendants = node => [node, ...(node.children ?? []).flatMap(descendants)];
let loads = 0;

async function open() {
  const ids = new Map();
  const document = {
    createElement: tag => new Element(document, tag),
    getElementById(id) {
      if (!ids.has(id)) ids.set(id, new Element(document, 'div'));
      return ids.get(id);
    },
    addEventListener() {},
  };
  const $ = id => document.getElementById(id);
  $('webKind').value = 'input';
  $('webRange').value = 'selected';
  $('webRegisterMode').value = 'manual';
  // The page keeps what it was told to keep, like web-surface.js.
  const page = { inputs: new Map(), actions: new Map(), pending: null, sent: [], receive: null };
  const reply = message => page.receive(message);
  const slots = role => role === 'input' ? page.inputs : page.actions;
  Object.assign(globalThis, {
    document,
    window: { addEventListener() {} },
    Option: class { constructor(textContent, value) { Object.assign(this, { textContent, value }); } },
    chrome: {
      tabs: { onActivated: event(), onUpdated: event() },
      permissions: { contains: async () => true, request: async () => true, remove: async () => true, onRemoved: event() },
      runtime: { connect: () => ({
        onDisconnect: event(), onMessage: { addListener(fn) { page.receive = fn; } }, disconnect() {},
        postMessage(message) {
          page.sent.push(message);
          if (message.action === 'bind' || message.action === 'select') {
            for (const [name, map] of [['inputs', page.inputs], ['actions', page.actions]])
              for (const key of [...map.keys()]) if (message.keep && !message.keep[name].includes(key)) map.delete(key);
            page.pending = message;
          }
          if (message.action === 'bind') reply({ kind: 'bound', origin: 'https://combo-b.csvbroin.invalid' });
          if (message.action === 'cancel-pick') { page.pending = null; reply({ kind: 'pick-cancelled' }); }
        },
      }) },
    },
  });
  const query = '?load=' + ++loads;
  await import(pathToFileURL(join(kit, 'web-panel.mjs')).href + query);
  const { connectWorkflowUI } = await import(pathToFileURL(join(kit, 'workflow-adapter.mjs')).href);
  const { scenarioTableView } = await import(pathToFileURL(join(kit, 'data.mjs')).href);
  const root = document.createElement('section');
  connectWorkflowUI(root, window.csvbroinComboWorkflow, { readContext: () => ({ table: scenarioTableView(), active: 'plan' }) });

  const all = () => descendants(root);
  const button = name => all().find(x => x.tagName === 'button' && x.textContent === name);
  const press = target => {
    const control = typeof target === 'string' ? button(target) : target;
    assert(control, 'missing control: ' + target);
    assert.equal(control.disabled, false, 'disabled control: ' + control.textContent);
    control.onclick();
  };
  const listed = () => all().filter(x => x.dataset.workflowSelected !== undefined);
  const ui = {
    $, page, press, button, reply,
    list: () => listed().map(x => x.textContent),
    select: index => press(listed()[index]),
    active: () => all().find(x => x.attrs['aria-current'] === 'step')?.textContent,
    text: () => all().map(x => x.textContent).join('\n'),
    column(index) {
      const select = all().find(x => x.tagName === 'select');
      select.value = index === null ? '' : String(index);
      select.onchange();
    },
    add(kind, column) {
      press('＋手順を追加');
      press(all().find(x => x.dataset.workflowKind === kind));
      if (column !== undefined) ui.column(column);
    },
    point(element, field) { // The user clicks an element on the simulated page.
      const { role, column } = page.pending;
      page.pending = null;
      slots(role).set(column, element);
      reply({ kind: 'mapped', column, field: field ?? (role === 'input' ? 'text' : role) });
    },
    reject() {
      const { column } = page.pending;
      page.pending = null;
      reply({ kind: 'rejected', column });
    },
    choose(element, field) { press('画面の対象を選ぶ'); ui.point(element, field); },
    // Elements the page would operate on, in order, for the last prepare command.
    prepared() {
      const command = page.sent.at(-1);
      if (command.action === 'preflight') {
        assert.equal(command.rows[0].length, page.inputs.size, 'the page refuses leftover fields');
        return command.rows[0].map(([column, value]) => page.inputs.get(column) + '=' + value);
      }
      assert.equal(command.action, 'workflow');
      const cells = new Map(command.rows[0]);
      return command.steps.map(step => step.kind === 'input' ?
        page.inputs.get(step.column) + '=' + cells.get(step.column) : step.kind + ':' + page.actions.get(step.target));
    },
    prepares: () => page.sent.filter(x => ['workflow', 'preflight'].includes(x.action)).length,
  };
  return ui;
}
const review = ui => { ui.press('実行前確認へ'); assert.equal(ui.active(), '実行前確認'); };
const prepare = ui => ui.$('webPrepare').onclick();

test('re-picking a click or scroll step uses only the last target', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('old-button');
  ui.choose('new-button');
  ui.add('scroll');
  ui.choose('old-place');
  ui.choose('new-place');
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['click:new-button', 'scroll:new-place']);
  assert.deepEqual([...ui.page.actions.values()], ['new-button', 'new-place'], 'the page must forget replaced targets');
});

test('an input step can be re-picked; another step cannot take its column', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('old-field');
  ui.choose('new-field', 'textarea');
  assert.deepEqual(ui.list(), ['入力｜複数行入力欄 ← A列：品名']);
  ui.add('fill', 0);
  ui.press('画面の対象を選ぶ');
  assert.equal(ui.page.pending, null, 'a column used by another step must not start a selection');
  assert.match(ui.text(), /すでに対応付けられています/);
  ui.press('この手順を削除');
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['new-field=SAMPLE-A']);
});

test('a cancelled or rejected re-pick keeps the former target and says so', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('kept-button');
  const before = ui.list();
  ui.press('画面の対象を選ぶ');
  ui.press('対象選択を取り消す');
  assert.match(ui.text(), /取り消しました。以前に選んだ対象のまま/);
  assert.deepEqual(ui.list(), before);
  ui.press('画面の対象を選ぶ');
  ui.reject();
  assert.match(ui.text(), /対象外.*以前に選んだ対象のまま/);
  assert.deepEqual(ui.list(), before);
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['click:kept-button']);
});

test('a deleted step is never checked or run, and its element and column are free again', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('click');
  ui.choose('button');
  review(ui);
  ui.press('操作設定に戻る');
  ui.select(0);
  ui.press('この手順を削除');
  prepare(ui); // The former control, without reviewing the change.
  assert.equal(ui.prepares(), 0, 'unreviewed changes must not be prepared');
  assert.match(ui.$('webStatus').textContent, /実行前確認へ/);
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['click:button']);

  const again = await open();
  again.add('fill', 0);
  again.choose('field');
  again.press('この手順を削除');
  again.add('fill', 0);
  again.press('画面の対象を選ぶ');
  assert.equal(again.page.inputs.size, 0, 'the page must release the deleted step before the next selection');
  again.point('field');
  review(again);
  prepare(again);
  assert.deepEqual(again.prepared(), ['field=SAMPLE-A']);
});

test('changing the CSV column requires selecting the target again', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  review(ui);
  ui.press('操作設定に戻る');
  ui.select(0);
  ui.column(1);
  assert.deepEqual(ui.list(), ['入力｜選び直しが必要 ← B列：地区']);
  assert.equal(ui.button('実行前確認へ').disabled, true);
  prepare(ui);
  assert.equal(ui.prepares(), 0);
  ui.choose('field');
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-B']);
});

test('steps stay in the confirmed order after a step in the middle is re-picked', async () => {
  const ui = await open();
  for (const name of ['first', 'second', 'third']) { ui.add('click'); ui.choose(name); }
  ui.select(1);
  ui.choose('second-again');
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['click:first', 'click:second-again', 'click:third']);
});

test('after a stop the steps remain, ask for re-selection, and work again', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('click');
  ui.choose('button');
  ui.$('webCancel').onclick();
  assert.equal(ui.active(), '操作設定');
  assert.deepEqual(ui.list(), ['入力｜選び直しが必要 ← A列：品名', 'クリック｜選び直しが必要']);
  assert.equal(ui.button('実行前確認へ').disabled, true);
  assert.match(ui.text(), /選び直しが必要な手順：1、2/);
  ui.page.inputs.clear(); ui.page.actions.clear(); // A new connection starts empty.
  ui.select(1);
  ui.choose('button');
  assert.match(ui.text(), /選び直しが必要な手順：1。/);
  ui.select(0);
  ui.choose('field');
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-A', 'click:button']);
});

test('a refused review always gives a reason', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.$('webCancel').onclick();
  assert.equal(window.csvbroinComboWorkflow.review([{ id: 'workflow-1', kind: 'click' }]), false);
  assert.match(ui.text(), /選び直しが必要な手順：1。/);
  assert.match(ui.$('webStatus').textContent, /選び直してください/);
});

test('no settings can be edited once checking started; a normal end asks for re-selection', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  review(ui);
  prepare(ui);
  ui.reply({ kind: 'checked' });
  assert.equal(ui.active(), '実行前確認');
  assert.equal(ui.button('操作設定に戻る'), undefined, 'a control that cannot work must not be shown');
  assert.match(ui.text(), /「中止」/);
  ui.$('webStart').onclick();
  assert.equal(ui.active(), '実行前確認');
  ui.reply({ kind: 'filled', position: 1 });
  assert.match(ui.$('webStatus').textContent, /終了しました/);
  assert.deepEqual(ui.list(), ['クリック｜選び直しが必要']);
  ui.press('画面の対象を選ぶ'); // A normal end allows a new selection.
});

for (const code of ['partial', 'unknown']) test('after ' + code + ' nothing can be selected or run again', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  review(ui);
  prepare(ui);
  ui.reply({ kind: 'checked' });
  ui.$('webStart').onclick();
  ui.reply({ kind: 'end', code });
  assert.equal(ui.active(), '操作設定');
  assert.deepEqual(ui.list(), ['クリック｜結果の確認が必要']);
  assert.equal(ui.button('実行前確認へ').disabled, true);
  assert.match(ui.text(), /再入力しないでください/);
  ui.select(0);
  assert.equal(ui.button('画面の対象を選ぶ').disabled, true);
  assert.equal(window.csvbroinComboWorkflow.review([{ id: 'workflow-1', kind: 'click' }]), false);
  const sent = ui.page.sent.length;
  await window.csvbroinComboWorkflow.pick('click', 'workflow-1');
  for (const id of ['webPrepare', 'webStart', 'webNext']) ui.$(id).onclick();
  assert.equal(ui.page.sent.length, sent);
});

test('the former controls still work without the step list', async () => {
  const ui = await open();
  ui.$('webPick').onclick();
  ui.point('field');
  ui.$('webKind').value = 'click';
  ui.$('webPick').onclick();
  ui.point('button');
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-A', 'click:button']);
});
