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
for (const name of ['web-panel.mjs', 'web-preflight.mjs', 'web-target-name.mjs', 'workflow-adapter.mjs', 'workflow-ui.mjs'])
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
  $('webRange').value = 'selected';
  // The page keeps what it was told to keep, like web-surface.js.
  const page = { inputs: new Map(), actions: new Map(), marks: new Map(), pending: null, sent: [], receive: null };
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
        },
      }) },
    },
  });
  const beats = new Map(); // Intervals run only when the test says so.
  globalThis.setInterval = (fn, ms) => { const id = {}; beats.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = id => beats.delete(id);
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
  const receiptRow = role => {
    const [text, pick, cancel, status] = $('webReceiptTargets').children.find(x => x.dataset.receiptTarget === role).children;
    return { text: text.textContent, pick, cancel, status: status.textContent };
  };
  const ui = {
    receiptRow,
    receiptTexts: () => $('webReceiptTargets').children.map(x => x.children[0].textContent),
    chooseReceipt(role, element = role, info) { press(receiptRow(role).pick); ui.point(element, role, info); },
    // Which settings are on screen: the CSV column belongs to the step, the rest to the panel.
    settings: () => ({ column: all().some(x => x.tagName === 'select'), range: !$('webRangeRow').hidden,
      mode: $('webModeRow').hidden ? null : $('webRegisterMode').children.map(x => x.value),
      register: !$('webRegisterPane').hidden, consent: !$('webConsentRow').hidden, verify: !$('webVerifyReceipt').hidden }),
    $, page, press, button, reply, beats,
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
    choose(element, field, info) { press('画面の対象を選ぶ'); ui.point(element, field, info); },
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
  assert.deepEqual(ui.list(), ['入力｜印1：複数行入力欄 ← A列：品名']);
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
  assert.match(ui.text(), /Webの対象：印1：ボタン「次へ」/);
  review(ui);
  assert.match(ui.text(), /クリック｜印1：ボタン「次へ」/);
  assert.match(ui.text(), /スクロール｜印2：見出し/);
  prepare(ui);
  ui.reply({ kind: 'checked' });
  const preview = ui.$('webPreview').textContent;
  assert.match(preview, /印1：ボタン「次へ」 → 印2：見出し → 印3：入力欄「品名」/);
  assert.doesNotMatch(preview, /place|next|field/, 'element objects must not reach the screen');
});

test('numbers belong to their target: deleting or adding steps never moves a number to another element', async () => {
  const ui = await open();
  for (const name of ['first', 'second', 'third']) { ui.add('click'); ui.choose(name, undefined, { shape: 'button', name }); }
  ui.select(1);
  ui.press('この手順を削除');
  // The page still shows the deleted target until the next selection or the review.
  assert.deepEqual(ui.shown(), ['first=1', 'second=2', 'third=3']);
  ui.add('click');
  ui.choose('fourth', undefined, { shape: 'button', name: 'fourth' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「first」', 'クリック｜印3：ボタン「third」', 'クリック｜印4：ボタン「fourth」']);
  assert.deepEqual(ui.shown(), ['first=1', 'fourth=4', 'third=3'], 'the next selection released the deleted step and its mark');
  ui.select(0);
  ui.press('この手順を削除');
  assert.deepEqual(ui.shown(), ['first=1', 'fourth=4', 'third=3'], 'a deletion alone is not reported to the page yet');
  review(ui);
  assert.deepEqual(ui.shown(), ['fourth=4', 'third=3'], 'the review synchronizes the page');
  assert.equal(ui.page.sent.at(-1).action, 'keep');
});

test('selecting again moves the same number to the new element; a refusal or a cancel keeps the former mark and name', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('old', undefined, { shape: 'button', name: '旧' });
  ui.choose('new', undefined, { shape: 'button', name: '新' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
  ui.press('画面の対象を選ぶ');
  assert.equal(ui.page.pending.mark, 1, 'the same number is sent again');
  ui.reject();
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン「新」']);
  assert.deepEqual(ui.shown(), ['new=1']);
  ui.press('画面の対象を選ぶ');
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
  ui.$('webCancel').onclick();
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
  ui.press('この手順を削除');
  ui.add('click');
  ui.choose('b', undefined, { shape: 'button' });
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン']);
});

test('scroll explains that choosing the element is the setting, before and after choosing', async () => {
  const ui = await open();
  ui.add('scroll');
  assert.deepEqual(ui.list(), ['スクロール｜移動先の要素を選択']);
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
  // Receipt displays are body text: no name, only the role.
  const receipt = await open();
  receipt.add('register');
  for (const role of ['key', 'receipt']) receipt.chooseReceipt(role, 'shown-' + role, { shape: 'other', name: 'R-12345' });
  assert.deepEqual(receipt.receiptTexts().slice(0, 2), ['受付の行キーの表示欄：指定済み（印1）', '受付番号の表示欄：指定済み（印2）']);
  assert.doesNotMatch(receipt.receiptTexts().join(), /R-12345/);
});

// ---- Why it stopped, pausing, and a cancel that crosses the choice ----
test('each reason for stopping is explained with the next step, while choosing and after the check', async () => {
  const words = { 'tab-switched': /別のタブに切り替えた.*対象のタブに戻り/, 'window-switched': /別のウィンドウやアプリに移った.*対象のウィンドウに戻り/,
    navigated: /ページが移動したか、読み込み直された.*選び直して/, timeout: /制限時間を過ぎた.*選び直し/, context: /接続が変わったため/ };
  for (const [code, text] of Object.entries(words)) {
    const ui = await open();
    ui.add('click');
    ui.press('画面の対象を選ぶ');
    ui.reply({ kind: 'end', code });
    assert.match(ui.$('webStatus').textContent, text);
    ui.choose('button');
    review(ui);
    prepare(ui);
    ui.reply({ kind: 'checked' });
    ui.$('webStart').onclick();
    ui.reply({ kind: 'end', code }); // Refused before anything was sent to the page.
    assert.match(ui.$('webStatus').textContent, text);
    assert.deepEqual(ui.list(), ['クリック｜選び直しが必要']);
    ui.press('画面の対象を選ぶ'); // Nothing was run, so it may be set up again.
  }
});

test('a pause is shown, blocks choosing and checking, keeps every target, and ends with the confirmation', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.reply({ kind: 'paused' });
  assert.match(ui.text(), /一時停止中：.*戻ると.*続けられます/);
  assert.match(ui.$('webStatus').textContent, /一時停止中/);
  assert.deepEqual(ui.list(), ['クリック｜印1：ボタン']);
  for (const name of ['画面の対象を選ぶ', '実行前確認へ']) assert.equal(Boolean(ui.button(name).disabled), true, name);
  assert.equal(ui.$('webPrepare').disabled, true);
  assert.equal(ui.$('webCancel').disabled, false);
  const sent = ui.page.sent.length;
  prepare(ui);
  assert.equal(await window.csvbroinComboWorkflow.pick('click', 'workflow-1'), false);
  assert.equal(window.csvbroinComboWorkflow.review([{ id: 'workflow-1', kind: 'click' }]), false);
  assert.equal(ui.page.sent.length, sent);
  ui.reply({ kind: 'resumed' });
  assert.doesNotMatch(ui.text(), /一時停止中：/);
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['click:button']);

  const choosing = await open();
  choosing.add('click');
  choosing.press('画面の対象を選ぶ');
  choosing.reply({ kind: 'paused' });
  assert.match(choosing.text(), /一時停止中：/);
  choosing.reply({ kind: 'resumed' });
  choosing.point('button');
  assert.deepEqual(choosing.list(), ['クリック｜印1：ボタン']);
});

test('a choice that was already cancelled in the panel never takes effect', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('old', undefined, { shape: 'button', name: '旧' });
  ui.press('画面の対象を選ぶ');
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

test('the panel keeps the worker awake only while choosing or setting up, paused or not', async () => {
  const ui = await open();
  const beat = () => {
    const before = ui.page.sent.length;
    for (const { fn, ms } of [...ui.beats.values()]) { assert(ms < 30000); fn(); }
    return ui.page.sent.slice(before);
  };
  const stay = [{ action: 'look' }];
  assert.equal(ui.beats.size, 0, 'nothing runs without a session');
  ui.add('click');
  ui.press('画面の対象を選ぶ');
  assert.deepEqual(beat(), stay);
  ui.reply({ kind: 'paused' });
  assert.deepEqual(beat(), stay);
  ui.reply({ kind: 'resumed' });
  ui.point('button');
  assert.deepEqual(beat(), stay);
  review(ui);
  prepare(ui);
  assert.deepEqual(beat(), [], 'checking');
  ui.reply({ kind: 'checked' });
  assert.deepEqual(beat(), [], 'ready');
  ui.$('webStart').onclick();
  assert.deepEqual(beat(), [], 'running');
  ui.reply({ kind: 'end', code: 'timeout' });
  assert.equal(ui.beats.size, 0, 'it ends with the session');
});

// ---- One place for the settings: the step list; registration settings belong to its step ----
const roles = ['key', 'receipt', 'state', 'nonce', 'echo'];
const none = { column: false, range: false, mode: null, register: false, consent: false, verify: false };
// Input, then registration with all five receipt targets and the settings it needs.
async function registration() {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('register');
  ui.choose('submit');
  for (const role of roles) ui.chooseReceipt(role);
  ui.$('webFinalText').value = '受付確定';
  ui.$('webKeyColumn').value = '17';
  return ui;
}

test('only the settings that the listed steps need are shown', async () => {
  const ui = await open();
  assert.deepEqual(ui.settings(), none);
  ui.add('click');
  assert.deepEqual(ui.settings(), none);
  ui.add('scroll');
  assert.deepEqual(ui.settings(), none);
  ui.add('fill');
  assert.deepEqual(ui.settings(), { ...none, column: true, range: true, mode: ['none', 'handoff'] });
  ui.press('この手順を削除');
  assert.deepEqual(ui.settings(), none);
  ui.add('register');
  assert.deepEqual(ui.settings(), { ...none, mode: ['manual', 'auto'], register: true, consent: true, verify: true });
  ui.press('この手順を削除');
  assert.deepEqual(ui.settings(), none);
});

test('a target can be chosen only for a listed step, or a receipt target of a listed registration', async () => {
  const ui = await open(), { pick } = window.csvbroinComboWorkflow;
  ui.add('click');
  for (const args of [[], ['input'], ['input', 'web-1', 17], ['click', 'web-1'], ['scroll', 'workflow-1'], ['register', 'workflow-1'],
    ['key', 'role:key'], ['key', 'workflow-1']]) assert.equal(await pick(...args), false, JSON.stringify(args));
  ui.receiptRow('key').pick.onclick(); // Hidden, but even its handler does nothing.
  assert.deepEqual(ui.page.sent, []);
  ui.add('register');
  assert.equal(await pick('key', 'role:echo'), false);
  assert.deepEqual(ui.page.sent, []);
});

test('nothing is checked without 実行前確認へ, also after a receipt target changed', async () => {
  const ui = await registration();
  prepare(ui);
  assert.equal(ui.prepares(), 0);
  assert.match(ui.$('webStatus').textContent, /実行前確認へ/);
  review(ui);
  ui.chooseReceipt('key', 'other-key');
  assert.equal(ui.active(), '操作設定', 'a changed receipt target needs another review');
  prepare(ui);
  assert.equal(ui.prepares(), 0);
  review(ui);
  prepare(ui);
  assert.equal(ui.prepares(), 1);
});

test('the receipt targets show what is set and what is missing, and all five reach the check', async () => {
  const ui = await open();
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('register');
  ui.choose('submit');
  assert.deepEqual(ui.receiptTexts().map(x => x.split('：')[1]), Array(5).fill('未指定'));
  ui.chooseReceipt('key');
  ui.chooseReceipt('nonce');
  assert.equal(ui.$('webReceiptSummary').textContent,
    '受付照合の対象：2／5 指定済み。足りない対象：受付番号の表示欄、確定状態の表示欄、確定応答の試行キーの表示欄');
  ui.$('webFinalText').value = '受付確定';
  ui.$('webKeyColumn').value = '17';
  review(ui);
  prepare(ui);
  assert.equal(ui.prepares(), 0, 'missing receipt targets must refuse the check');
  assert.match(ui.$('webStatus').textContent, /登録は最後に1件。.*指定してください/);
  for (const role of ['receipt', 'state', 'echo']) ui.chooseReceipt(role);
  assert.equal(ui.$('webReceiptSummary').textContent, '受付照合の対象は5つとも指定済みです。');
  review(ui);
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-A', 'register:submit']);
  const sent = ui.page.sent.at(-1).registration;
  assert.deepEqual(roles.map(role => ui.page.actions.get(sent[role + 'Target'])), roles);
  assert.deepEqual([sent.mode, sent.keyColumn, sent.finalText], ['manual', 17, '受付確定']);
  ui.reply({ kind: 'checked' });
  ui.$('webStart').onclick(); // Without the approval nothing is sent.
  assert.match(ui.$('webStatus').textContent, /チェックしてください/);
  assert.equal(ui.page.sent.filter(x => x.action === 'fill').length, 0);
});

test('a receipt target can be selected again; a cancel, a refusal and a pause behave as for a step', async () => {
  const ui = await registration();
  const key = () => ui.receiptRow('key');
  assert.equal(key().cancel.hidden, true);
  ui.chooseReceipt('key', 'new-key');
  assert.equal(key().text, '受付の行キーの表示欄：指定済み（印3）', 'the same target keeps its number');
  assert([...ui.page.actions.values()].includes('new-key') && ![...ui.page.actions.values()].includes('key'));
  ui.press(key().pick);
  assert.equal(key().cancel.hidden, false);
  for (const role of roles) assert.equal(ui.receiptRow(role).pick.disabled, true);
  ui.press(key().cancel);
  assert.match(key().status, /取り消しました。以前に選んだ対象のまま/);
  assert.equal(key().cancel.hidden, true);
  ui.press(key().pick);
  ui.reject();
  assert.match(key().status, /対象外.*以前に選んだ対象のまま/);
  assert([...ui.page.actions.values()].includes('new-key'));
  ui.reply({ kind: 'paused' });
  for (const role of roles) assert.equal(ui.receiptRow(role).pick.disabled, true);
  ui.reply({ kind: 'resumed' });
  assert.equal(key().pick.disabled, false);
  assert.equal(key().text, '受付の行キーの表示欄：指定済み（印3）');
  ui.$('webCancel').onclick();
  assert.deepEqual(ui.receiptTexts().map(x => x.split('：')[1]), Array(5).fill('選び直しが必要'));
  ui.page.actions.clear(); ui.page.inputs.clear(); ui.page.marks.clear();
  ui.chooseReceipt('key');
  assert.equal(key().text, '受付の行キーの表示欄：指定済み（印3）');
});

test('a cancelled first receipt target stays unset', async () => {
  const ui = await open();
  ui.add('register');
  ui.press(ui.receiptRow('echo').pick);
  ui.press(ui.receiptRow('echo').cancel);
  assert.match(ui.receiptRow('echo').text, /未指定/);
  assert.match(ui.receiptRow('echo').status, /対象の選択を取り消しました/);
});

test('deleting the registration step removes its receipt targets and settings, in the page too', async () => {
  const ui = await registration();
  ui.$('webRegisterMode').value = 'auto';
  ui.$('webRegisterConsent').checked = true;
  ui.select(1);
  ui.press('この手順を削除');
  assert.deepEqual(ui.page.sent.at(-1), { action: 'keep', keep: { inputs: [17], actions: [] } }, 'the page is told at once');
  assert.equal(ui.page.actions.size, 0);
  assert.deepEqual(ui.shown(), ['field=1']);
  assert.equal(ui.settings().register, false);
  assert.equal(ui.$('webFinalText').value, '');
  assert.equal(ui.$('webRegisterConsent').checked, false);
  review(ui);
  prepare(ui);
  assert.equal(ui.page.sent.at(-1).action, 'preflight');
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-A']);
  // Added again it starts empty, and takes no number that another target had.
  const again = await registration();
  again.select(1);
  again.press('この手順を削除');
  again.add('register');
  assert.deepEqual(again.receiptTexts().map(x => x.split('：')[1]), Array(5).fill('未指定'));
  again.chooseReceipt('key');
  assert.match(again.receiptRow('key').text, /印8/);
});

test('with two registration steps the receipt targets stay until the last one is deleted', async () => {
  const ui = await registration();
  ui.add('register');
  ui.press('この手順を削除');
  assert.match(ui.$('webReceiptSummary').textContent, /5つとも指定済み/);
});

test('values left in hidden settings have no effect', async () => {
  const ui = await open();
  ui.add('click');
  ui.choose('button');
  ui.$('webRange').value = 'all';
  ui.$('webRegisterMode').value = 'handoff';
  ui.$('webFinalText').value = '残った値';
  ui.$('webKeyColumn').value = '21';
  ui.$('webRegisterConsent').checked = true;
  assert.deepEqual(ui.settings(), none);
  review(ui);
  prepare(ui);
  const sent = ui.page.sent.at(-1);
  assert.deepEqual(sent, { action: 'workflow', rows: [[]], registration: null, steps: [{ kind: 'click', target: '1' }] });
  ui.reply({ kind: 'checked' });
  assert.doesNotMatch(ui.$('webPreview').textContent, /登録|残った値/);
  ui.$('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1 });
  assert.match(ui.$('webStatus').textContent, /指定した操作が終了しました/);
});

test('the way to register follows the steps and always returns to its default when the choices change', async () => {
  const ui = await open(), mode = ui.$('webRegisterMode');
  ui.add('fill', 0);
  ui.choose('field');
  assert.equal(mode.value, 'none');
  mode.value = 'handoff';
  ui.add('click'); // The same choices: what the user chose stays.
  assert.equal(mode.value, 'handoff');
  ui.press('この手順を削除');
  ui.add('register');
  assert.deepEqual([mode.value, ui.settings().mode], ['manual', ['manual', 'auto']]);
  mode.value = 'auto';
  ui.press('この手順を削除');
  assert.deepEqual([mode.value, ui.settings().mode], ['none', ['none', 'handoff']]);
  ui.add('register');
  assert.equal(mode.value, 'manual', 'the former automatic mode must not come back');
  ui.press('この手順を削除');
  mode.value = 'handoff';
  ui.select(0);
  ui.press('この手順を削除');
  assert.equal(ui.settings().mode, null);
  ui.add('fill', 0);
  assert.equal(mode.value, 'none', 'the former handover must not come back');
});

test('registering by oneself still refuses other steps and several rows, and ends unconfirmed', async () => {
  const ui = await open(), status = () => ui.$('webStatus').textContent;
  ui.add('fill', 0);
  ui.choose('field');
  ui.add('click');
  ui.choose('button');
  ui.$('webRegisterMode').value = 'handoff';
  review(ui);
  prepare(ui);
  assert.equal(ui.prepares(), 0);
  assert.match(status(), /クリック、スクロール、登録の手順を外してください/);
  ui.press('操作設定に戻る');
  ui.select(1);
  ui.press('この手順を削除');
  ui.$('webRange').value = 'all';
  review(ui);
  prepare(ui);
  assert.equal(ui.prepares(), 0);
  assert.match(status(), /選択行の入力だけ/);
  ui.$('webRange').value = 'selected';
  prepare(ui);
  assert.deepEqual(ui.prepared(), ['field=SAMPLE-A']);
  ui.reply({ kind: 'checked' });
  ui.$('webStart').onclick();
  ui.reply({ kind: 'filled', position: 1 });
  assert.match(status(), /受付は未確認です/);
  assert.equal(ui.$('webRegisterMode').value, 'none', 'the end returns to the default');
});
