// How far a row has come, and what a wait step may hold. Pure modules.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStepRun } from '../prototype/combined-check/web-steps.mjs';
import { bareText, normalizeWebWorkflow, waitProblem } from '../prototype/combined-check/web-workflow.mjs';

test('a step is sent once; only the page itself can say that nothing was done', () => {
  const run = createStepRun(2);
  assert.deepEqual([run.current(), run.state()], [0, { step: 1, done: 0, touched: false, unsure: false }]);
  assert.equal(run.issue(true), true);
  assert.equal(run.issue(true), false, 'no answer is no reason to send it again');
  assert.deepEqual(run.state(), { step: 1, done: 0, touched: true, unsure: true });
  run.notDone();
  assert.deepEqual(run.state(), { step: 1, done: 0, touched: false, unsure: false });
  assert.equal(run.issue(true), true);
  run.finish();
  assert.deepEqual([run.current(), run.state()], [1, { step: 2, done: 1, touched: true, unsure: false }]);
  assert.equal(run.issue(false), true);
  run.notDone();
  assert.equal(run.state().touched, true, 'what an earlier step wrote still counts');
  run.finish();
  assert.equal(run.current(), null);
  assert.equal(run.issue(true), false);
  run.finish();
  assert.equal(run.state().done, 2);
});

test('only scrolling leaves the row untouched', () => {
  const run = createStepRun(1);
  run.issue(false);
  assert.equal(run.state().touched, false);
});

test('each input has a distinct target and shared columns supply one value per row', () => {
  const steps = [{ kind: 'input', target: 1, column: 4 }, { kind: 'input', target: 2, column: 4 }];
  const rows = [[[4, 'SAMPLE-D']]];
  assert.deepEqual(normalizeWebWorkflow(steps, rows), { ok: true, steps, rows });
  assert.deepEqual(normalizeWebWorkflow([steps[0], { ...steps[1], target: 1 }], rows), { ok: false, code: 'target' });
  assert.deepEqual(normalizeWebWorkflow(steps, [[[4, 'first'], [4, 'second']]]), { ok: false, code: 'value' });
});

test('a wait step needs a text or a time from 1 to 300 seconds', () => {
  for (const [step, problem] of [[{ mode: 'appear', text: '受付', seconds: 30 }, null], [{ mode: 'vanish', text: ' 　\n', seconds: 30 }, 'text'],
    [{ mode: 'appear', text: 5, seconds: 30 }, 'text'], [{ mode: 'seconds', seconds: 300 }, null], [{ mode: 'seconds', seconds: 301 }, 'seconds'],
    [{ mode: 'appear', text: 'a', seconds: 0 }, 'seconds'], [{ mode: 'seconds', seconds: 1.5 }, 'seconds'], [{ mode: 'seconds', seconds: '3' }, 'seconds'],
    [{ mode: 'other', text: 'a', seconds: 3 }, 'text']]) {
    assert.equal(waitProblem(step), problem, JSON.stringify(step));
    assert.equal(normalizeWebWorkflow([{ kind: 'wait', ...step }], [[]]).ok, problem === null);
  }
  assert.equal(bareText(' 登録　し\nました '), '登録しました');
  assert.deepEqual(normalizeWebWorkflow([{ kind: 'wait', mode: 'appear', text: '受付 完了', seconds: 5, more: 1 }], [[]]).steps,
    [{ kind: 'wait', mode: 'appear', seconds: 5, text: '受付完了' }]);
});
