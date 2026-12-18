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
