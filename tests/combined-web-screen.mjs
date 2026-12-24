// Which screen is shown, and what a result offers, for every state (#94). The panel around it: combined-web-panel.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choicesFor, screenOf } from '../prototype/combined-check/web-screen.mjs';

test('every stage has one screen; the result stays until it is left, and never covers a confirmation or a run', () => {
  const fixed = { ready: 'confirm', applying: 'run', stopping: 'run', next: 'run', 'paused-next': 'run' };
  for (const stage of [null, 'binding', 'selecting', 'mapping', 'preflight', 'resetting', 'returning', ...Object.keys(fixed)])
    for (const shown of [false, true]) for (const begin of [false, true])
      assert.equal(screenOf(stage, shown, begin), fixed[stage] ?? (shown ? 'result' : begin ? 'start' : 'edit'), [stage, shown, begin].join(' '));
});

// Every combination of what happened, of the rows that are done, and of the row to go on with.
test('whatever is offered goes on with a row that is open or was asked about, and there is always a way back', () => {
  const ids = [11, 12, 13], yes = [false, true], noted = [null, ...ids.flatMap(id => yes.map(atNext => ({ id, atNext })))];
  let seen = 0;
  for (let mask = 0; mask < 8; mask++) {
    const settled = id => Boolean(mask & 1 << ids.indexOf(id)), nextAfter = id => ids.slice(ids.indexOf(id) + 1).find(x => !settled(x)) ?? null;
    for (const kind of ['review', 'still', 'between', 'tried', 'skipped', 'finished']) for (const connected of yes) for (const id of [null, ...ids]) for (const mode of ['one', 'all'])
      for (const halts of yes) for (const nextId of [null, ...ids]) for (const before of yes) for (const check of yes) for (const halted of noted) {
        const report = { kind, id, mode, words: '登録', name: '', halts, nextId, before, check };
        const { actions } = choicesFor(report, halted, { connected, settled, nextAfter, number: x => ids.indexOf(x) + 1 });
        const runs = actions.filter(x => !['edit', 'end', 'table'].includes(x.name)), said = JSON.stringify([report, halted, mask, actions]);
        ++seen;
        assert(actions.some(x => x.name === 'edit'), 'a way back: ' + said);
        assert(actions.filter(x => x.primary).length <= 1, 'one button is filled: ' + said);
        assert.equal(new Set(actions.map(x => x.name)).size, actions.length, said);
        if (id === null || !connected) assert.deepEqual(runs, [], said);
        for (const run of runs) {
          // By the row that was noted, or by a row of its own. That one was never run.
          if (run.resume) assert(halts && halted && kind !== 'tried', said);
          else assert(ids.includes(run.id) && !settled(run.id) && ['one', 'all'].includes(run.mode), said);
        }
        if (runs.length && (kind === 'review' || check && kind !== 'tried')) assert(!actions.some(x => x.primary), 'the page is looked at first: ' + said);
      }
  }
  assert(seen > 10000);
  assert.deepEqual(choicesFor(null, null, {}).actions.map(x => x.name), ['edit'], 'without a report');
});
