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
test('only the selected step has details; only fill asks for a column', () => {
  const root = document.createElement('div');
  const ui = mountWorkflowUI(root);
  const steps = Array.from({ length: 20 }, (_, i) => ({ id: i, kind: i === 0 ? 'scroll' : 'fill' }));
  ui.render({ active: 'plan', steps, columns: [] });
  let all = descendants(root);
  assert.equal(all.filter(x => x.dataset.workflowSelected !== undefined).length, 20);
  assert.equal(all.filter(x => x.tagName === 'select').length, 0);
  all.find(x => x.dataset.workflowSelected === 'false').onclick();
  all = descendants(root);
  assert.equal(all.filter(x => x.attrs['aria-label'] === '選択中の手順の設定').length, 1);
  assert.equal(all.filter(x => x.tagName === 'select').length, 0);
  all.filter(x => x.dataset.workflowSelected !== undefined)[1].onclick();
  assert.equal(descendants(root).filter(x => x.tagName === 'select').length, 1);
  assert.equal(requiresColumn('click'), false);
  assert.equal(requiresColumn('register'), false);
  assert.equal(stepSummary({ kind: 'click', targetLabel: '確認' }), 'クリック｜確認');
});

test('click-only review works without CSV; an invalid row returns to its displayed cell', () => {
  const root = document.createElement('div');
  let checked, returned;
  const ui = mountWorkflowUI(root, { onConfirm: value => { checked = value; },
    onReturnToCell: (...value) => { returned = value; } });
  ui.render({ active: 'plan', steps: [{ id: 'c', kind: 'click', targetLabel: '確認' }] });
  const next = descendants(root).find(x => x.textContent === '実行前確認へ');
  assert.equal(next.disabled, false);
  next.onclick();
  assert.deepEqual(checked, [{ id: 'c', kind: 'click' }]);
  ui.render({ active: 'run', problem: { message: '地区が無効', rowNumber: 2, columnId: 'C' } });
  descendants(root).find(x => x.textContent === '該当セルへ戻る').onclick();
  assert.deepEqual(returned, [2, 'C']);
});

test('adapter preserves editable steps on picker notifications and does not start actions', () => {
  const root = document.createElement('div');
  const calls = [];
  let listener;
  const table = { header: true, columns: [17, 21], rows: [{ values: ['品名', '地区'] }] };
  assert.deepEqual(workflowColumns(table), [{ id: 17, label: 'A列：品名' }, { id: 21, label: 'B列：地区' }]);
  const bridge = {
    subscribe(fn) { listener = fn; fn({ steps: [] }); return () => calls.push('unsubscribe'); },
    pick(...args) { calls.push(['pick', ...args]); },
    review(steps) { calls.push(['review', steps]); listener({ steps: [], stage: 'ready' }); },
    edit() { listener({ steps: [], stage: 'mapping' }); },
    cancelPick() { calls.push('cancel'); },
  };
  const { disconnect } = connectWorkflowUI(root, bridge, { readContext: () => ({ active: 'plan', table }) });
  const find = name => descendants(root).find(x => x.textContent === name);
  find('＋手順を追加').onclick();
  find('入力').onclick();
  assert.equal(find('画面の対象を選ぶ').disabled, true);
  const col = descendants(root).find(x => x.tagName === 'select');
  col.value = '1'; col.onchange();
  const pick = find('画面の対象を選ぶ');
  assert.equal(pick.disabled, false);
  pick.onclick();
  assert.deepEqual(calls[0], ['pick', 'input', 'workflow-1', 21]);
  listener({ steps: [], pickingStepId: 'workflow-1' });
  find('対象選択を取り消す').onclick();
  listener({ steps: [], pickingStepId: null, target: { id: 'workflow-1', label: '地区' } });
  find('実行前確認へ').onclick();
  assert.deepEqual(calls, [
    ['pick', 'input', 'workflow-1', 21], 'cancel',
    ['review', [{ id: 'workflow-1', kind: 'fill', columnId: 21 }]],
  ]);
  assert.equal(descendants(root).find(x => x.attrs['aria-current'] === 'step').textContent, '実行前確認');
  find('操作設定に戻る').onclick();
  assert.equal(descendants(root).find(x => x.attrs['aria-current'] === 'step').textContent, '操作設定');
  disconnect();
  assert.equal(calls.at(-1), 'unsubscribe');
});

test('a review refused by the panel shows its reason next to the button', () => {
  const root = document.createElement('div');
  let listener;
  const mappings = [{ id: 'a', kind: 'click', label: '確認' }];
  connectWorkflowUI(root, {
    subscribe(fn) { listener = fn; fn({ steps: [{ id: 'a', kind: 'click' }], mappings }); return () => {}; },
    review() { listener({ mappings, reviewNotice: '理由の表示' }); },
  }, { readContext: () => ({ active: 'plan' }) });
  descendants(root).find(x => x.textContent === '実行前確認へ').onclick();
  assert.equal(descendants(root).find(x => x.attrs['aria-current'] === 'step').textContent, '操作設定');
  const why = descendants(root).find(x => x.dataset.workflowNextStatus !== undefined);
  assert.equal(why.textContent, '理由の表示');
  assert.equal(why.attrs.role, 'status');
});

test('adapter hides a preflight issue when the spreadsheet generation changes', () => {
  const root=document.createElement('div');
  let listen,generation=2;
  const {refresh}=connectWorkflowUI(root,{
    subscribe(fn){listen=fn;fn({steps:[]});return ()=>{};},
  },{readContext:()=>({table:{generation,columns:[34,56,78]},active:'plan'})});
  listen({stage:null,problem:{code:'value',message:'設定の不備',generation:2,rowNumber:2,columnId:78}});
  assert(descendants(root).some(x=>x.textContent==='該当セルへ戻る'));
  assert(descendants(root).some(x=>x.textContent==='2行目・3列目：設定の不備'));
  generation=3;refresh();
  assert(!descendants(root).some(x=>x.textContent==='該当セルへ戻る'));
  assert(descendants(root).some(x=>x.attrs['aria-current']==='step'&&x.textContent==='操作設定'));
});

test('pick feedback is adjacent to the button and scoped to the selected step', () => {
  const root = document.createElement('div');
  const ui = mountWorkflowUI(root);
  const steps = [{id:'a',kind:'click'},{id:'b',kind:'scroll'}];
  const returned = () => descendants(root).find(x => x.dataset.workflowPickStatus !== undefined);
  ui.render({active:'plan',steps});
  descendants(root).find(x => x.dataset.workflowSelected === 'false').onclick();
  ui.render({active:'plan',pickingStepId:'a',pickFeedback:{id:'a',text:'Checking…'}});
  assert.equal(returned().textContent, 'Checking…');
  assert.equal(returned().attrs.role, 'status');
  ui.render({active:'plan',pickingStepId:null,pickFeedback:{id:'a',text:'Not supported'}});
  assert.equal(returned().textContent, 'Not supported');
  assert.equal(descendants(root).find(x => x.dataset.workflowPick !== undefined).disabled,false);
  descendants(root).filter(x => x.dataset.workflowSelected !== undefined)[1].onclick();
  assert.equal(returned().textContent, '');
});
