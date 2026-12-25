import { connectWorkflowUI, workflowColumns } from '../prototype/combined-check/workflow-adapter.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mountWorkflowUI, requiresColumn, stepSummary } from '../prototype/combined-check/workflow-ui.mjs';

class Element {
  constructor(ownerDocument, tagName) {
    Object.assign(this, { ownerDocument, tagName, children: [], attrs: {}, dataset: {}, classList: { add() {} } });
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attrs[name] = value; }
  querySelector() { return null; }
}
const document = { createElement: tag => new Element(document, tag) };
const descendants = node => [node, ...node.children.flatMap(descendants)];
const find = (root, name) => descendants(root).find(x => x.textContent === name);
const marked = (root, key) => descendants(root).filter(x => x.dataset[key] !== undefined);

test('every row is one line; the controls of a step are in it once it is open; only an input row has a column', () => {
  const root = document.createElement('div'), bar = document.createElement('div');
  const ui = mountWorkflowUI(root, {}, bar);
  const steps = Array.from({ length: 20 }, (_, i) => ({ id: i, kind: i === 0 ? 'scroll' : 'fill' }));
  ui.render({ steps, columns: [], mappings: steps.map(({ id, kind }) => ({ id, kind, label: '入力欄「氏名」', name: '氏名', seen: id !== 2 })) });
  assert.equal(marked(root, 'workflowSelected').length, 20);
  assert.equal(marked(root, 'workflowPick').length, 0, 'closed rows carry no buttons');
  assert.equal(find(root, '↑上'), undefined);
  marked(root, 'workflowSelected')[1].onclick();
  assert(find(root, '↑上') && find(root, '↓下') && find(root, '後に追加') && find(root, '削除'));
  assert.equal(marked(root, 'workflowPick').length, 1);
  assert.equal(marked(root, 'workflowDelete').length, 1);
  assert.equal(marked(root, 'workflowColumn').length, 1);
  assert(find(root, 'ページの「印2」が、選んだ対象です。ページは、そのまま操作できます。'));
  marked(root, 'workflowSelected')[2].onclick();
  assert(!descendants(root).some(x => /印/.test(x.textContent)), 'nothing is said of a mark that the page does not show');
  marked(root, 'workflowSelected')[0].onclick();
  assert.equal(marked(root, 'workflowColumn').length, 0, 'a scroll row has no column');
  assert.equal(find(bar, '＋追加').disabled, true, 'twenty steps are the most');
  assert.equal(find(root, '連続で選ぶ').disabled, true, 'there is no column without a table');
  assert.equal(find(bar, '連続で選ぶ'), undefined, 'the way to choose one after another is under the list');
  assert.equal(descendants(root).some(x => x.textContent === '最後まで実行'), false, 'the run button is in the bar');
  assert.equal(requiresColumn('click'), false);
  assert.equal(stepSummary({ kind: 'click', targetLabel: 'ボタン「確認」', targetName: '確認' }), '「確認」を押す');
  const columns = [{ id: 'A', label: 'A列 氏名' }];
  assert.equal(stepSummary({ kind: 'fill', columnId: 'A', targetName: '氏名' }, columns), 'A列 氏名 → 氏名');
  assert.equal(stepSummary({ kind: 'wait', mode: 'value', columnId: 'A' }, columns), 'A列 氏名 の値が出るまで待つ');
  assert.equal(stepSummary({ kind: 'wait', mode: 'seconds', seconds: 3 }), '3秒待つ');
});

test('whether a row is open is told as true or false only (#94)', () => {
  const root = document.createElement('div'), ui = mountWorkflowUI(root, {}, document.createElement('div'));
  const expanded = () => marked(root, 'workflowSelected').map(x => x.attrs['aria-expanded']);
  const steps = [{ id: 1, kind: 'fill', columnId: 'A' }, { id: 2, kind: 'fill' }, { id: 3, kind: 'click' }];
  const mappings = [{ id: 1, kind: 'fill', label: '入力欄' }];
  for (const [columns, wanted] of [[[], ['false', 'false', 'true']], [[{ id: 'A', label: 'A列' }, { id: 'B', label: 'B列' }], ['false', 'true', 'true']]]) {
    ui.render({ steps, columns, mappings });
    assert.deepEqual(expanded(), wanted, columns.length + ' columns');
  }
});

test('click-only run works without CSV; an invalid row returns to its displayed cell', () => {
  const root = document.createElement('div');
  let checked, returned;
  const ui = mountWorkflowUI(root, { onConfirm: value => { checked = value; },
    onReturnToCell: (...value) => { returned = value; } });
  ui.render({ steps: [{ id: 'c', kind: 'click', targetLabel: '確認' }] });
  const run = find(root, '実行');
  assert.equal(run.disabled, false);
  run.onclick();
  assert.deepEqual(checked, [{ id: 'c', kind: 'click' }]);
  ui.render({ problem: { message: '地区が無効', rowNumber: 2, columnId: 'C' } });
  find(root, '該当セルへ戻る').onclick();
  assert.deepEqual(returned, [2, 'C']);
});

test('the bar offers only what can be done in each stage', () => {
  const root = document.createElement('div'), bar = document.createElement('div');
  const ui = mountWorkflowUI(root, { onEdit() {} }, bar);
  const names = () => descendants(bar).filter(x => x.tagName === 'button').map(x => x.textContent);
  ui.render({ steps: [{ id: 'c', kind: 'click', targetLabel: '確認' }] });
  assert.deepEqual(names(), ['＋追加', '実行']);
  for (const stage of ['preflight', 'applying', 'next', 'resetting']) {
    ui.render({ stage });
    assert.deepEqual(names(), [], stage);
  }
  ui.render({ stage: 'ready' });
  assert.deepEqual(names(), ['戻って修正する']);
});

test('adapter keeps editable steps on picker notifications and does not start actions', () => {
  const root = document.createElement('div');
  const calls = [];
  let listener;
  const table = { header: true, columns: [17, 21], rows: [{ values: ['品名', '地区'] }] };
  assert.deepEqual(workflowColumns(table), [{ id: 17, label: 'A列 品名' }, { id: 21, label: 'B列 地区' }]);
  assert.deepEqual(workflowColumns(table, { values: ['架空', ''] }).map(x => x.value), ['架空', '']);
  const bridge = {
    subscribe(fn) { listener = fn; fn({ steps: [] }); return () => calls.push('unsubscribe'); },
    pick(...args) { calls.push(['pick', ...args]); },
    review(steps) { calls.push(['review', steps]); listener({ steps: [], stage: 'ready' }); },
    edit() { listener({ steps: [], stage: 'mapping' }); },
    cancelPick() { calls.push('cancel'); },
  };
  const { disconnect } = connectWorkflowUI(root, bridge, { readContext: () => ({ table }) });
  find(root, '＋追加').onclick();
  find(root, '入力').onclick(); // Takes the first column and starts the selection at once.
  assert.deepEqual(calls[0], ['pick', 'input', 'workflow-1', 17]);
  listener({ steps: [], pickingStepId: 'workflow-1' });
  find(root, '対象選択を取り消す').onclick();
  listener({ steps: [], pickingStepId: null, mappings: [{ id: 'workflow-1', kind: 'fill', columnId: 17, label: '地区' }] });
  find(root, '1行だけ試す').onclick();
  assert.deepEqual(calls, [
    ['pick', 'input', 'workflow-1', 17], 'cancel',
    ['review', [{ id: 'workflow-1', kind: 'fill', columnId: 17 }]],
  ]);
  find(root, '戻って修正する').onclick();
  assert(find(root, '1行だけ試す'));
  disconnect();
  assert.equal(calls.at(-1), 'unsubscribe');
});

test('a run refused by the panel shows its reason next to the button', () => {
  const root = document.createElement('div');
  let listener;
  const mappings = [{ id: 'a', kind: 'click', label: '確認' }];
  connectWorkflowUI(root, {
    subscribe(fn) { listener = fn; fn({ steps: [{ id: 'a', kind: 'click' }], mappings }); return () => {}; },
    review() { listener({ mappings, reviewNotice: '理由の表示' }); },
  }, { readContext: () => ({}) });
  find(root, '実行').onclick();
  const why = marked(root, 'workflowNextStatus')[0];
  assert.equal(why.textContent, '理由の表示');
  assert.equal(why.attrs.role, 'status');
});

test('adapter hides a preflight issue when the spreadsheet generation changes', () => {
  const root=document.createElement('div');
  let listen,generation=2;
  const {refresh}=connectWorkflowUI(root,{
    subscribe(fn){listen=fn;fn({steps:[]});return ()=>{};},
  },{readContext:()=>({table:{generation,columns:[34,56,78]}})});
  listen({stage:null,problem:{code:'value',message:'設定の不備',generation:2,rowNumber:2,columnId:78}});
  assert(find(root,'該当セルへ戻る'));
  assert(find(root,'2行目・3列目：設定の不備'));
  generation=3;refresh();
  assert(!find(root,'該当セルへ戻る'));
});

test('pick feedback is inside the row it belongs to', () => {
  const root = document.createElement('div');
  const ui = mountWorkflowUI(root);
  const steps = [{id:'a',kind:'click'},{id:'b',kind:'scroll'}];
  const shown = () => marked(root, 'workflowPickStatus');
  ui.render({steps});
  ui.render({pickingStepId:'a',pickFeedback:{id:'a',text:'Checking…'}});
  assert.deepEqual(shown().map(x => x.textContent), ['Checking…']);
  assert.equal(shown()[0].attrs.role, 'status');
  ui.render({pickingStepId:null,pickFeedback:{id:'a',text:'Not supported'}});
  assert.equal(shown()[0].textContent, 'Not supported');
  assert.equal(marked(root, 'workflowPick')[0].disabled, false);
});

test('a wait for the value of the row has a column of its own and says what is missing (#121)', () => {
  const root = document.createElement('div'), bar = document.createElement('div');
  let steps;
  const ui = mountWorkflowUI(root, { onChange: next => { steps = next; } }, bar), columns = [{ id: 17, label: 'A列 品番', value: 'P1' }, { id: 21, label: 'B列 品名', value: 'ノート' }];
  const wait = { id: 'w', kind: 'wait', mode: 'value', text: '', limit: 30, seconds: 3 }, click = { id: 'c', kind: 'click', targetLabel: '検索' };
  const reason = () => marked(bar, 'workflowNextStatus')[0].textContent, names = () => marked(root, 'workflowSelected').map(x => x.textContent);
  ui.render({ columns, steps: [click, wait] });
  assert.equal(names()[1], '表の値が出るまで待つ（列を選択）');
  assert.equal(reason(), '表の列が未選択の手順：2。');
  const [select] = marked(root, 'workflowWaitColumn');
  assert.equal(select.attrs['aria-label'], '2：待つ列');
  assert.deepEqual(select.children.map(x => x.textContent), ['列を選択', 'A列 品番（P1）', 'B列 品名（ノート）']);
  select.value = '1';
  select.onchange();
  assert.deepEqual(steps[1], { id: 'w', kind: 'wait', mode: 'value', columnId: 21, seconds: 30 });
  assert.equal(names()[1], 'B列 品名 の値が出るまで待つ');
  assert.equal(reason(), '');
  assert(find(bar, '最後まで実行'), 'it uses the table');
  assert.equal(marked(root, 'workflowUnassigned')[0].textContent, 'まだ割り当てていない列：A列 品番');
  ui.render({ columns, steps: [{ ...wait, columnId: 21 }, click], replaceSteps: true });
  assert.equal(reason(), '「表の値が出るまで」の前に、検索などの入力かクリックの手順が必要です。手順：1。');
});
