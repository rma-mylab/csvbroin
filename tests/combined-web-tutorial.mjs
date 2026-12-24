// The guide of the tutorial (#72): what it says and points at, for every state the panel can be in.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';
import { guideFor, practiceFields } from '../prototype/combined-check/web-tutorial.mjs';

const local = new URL('../prototype/combined-check/', import.meta.url);
const read = async name => (await readFile(new URL(name, local), 'utf8')).replace(/\r\n/g, '\n');
const headers = Object.keys(practiceFields);
const fill = (header, target = practiceFields[header]) => ({ kind: 'fill', header, target });
const press = (target = 'practice-send') => ({ kind: 'click', header: null, target });
const all = [...headers.map(name => fill(name)), press()];
const facts = change => ({ table: headers, away: false, stage: 'mapping', adding: false, steps: all, picking: null, results: null, halted: null, seen: false, ...change });
const points = change => { const { at, mark, page, next } = guideFor(facts(change)); return [at, mark, page, next]; };
const count = (pending, done, unsaved = true) => ({ pending, done, unsaved });

test('from the table to the saved results, each state points at exactly what comes next', () => {
  const none = { stage: null, steps: [] };
  assert.deepEqual(points({ ...none, table: null }), [1, 'webLoad', null, false]);
  assert.deepEqual(points({ ...none, table: ['品名'] }), [1, 'webLoad', null, false]);
  assert.deepEqual(points(none), [2, 'sequence', null, false]);
  for (const name of headers) assert.deepEqual(points({ stage: 'selecting', steps: [fill(name, null)], picking: { kind: 'fill', header: name } }), [2, null, practiceFields[name], false]);
  assert.deepEqual(points({ steps: all.slice(0, 3) }), [2, 'add', null, false]);
  assert.deepEqual(points({ steps: all.slice(0, 3), adding: true }), [2, 'click', null, false]);
  assert.deepEqual(points({ stage: 'binding', steps: all, picking: { kind: 'click', header: null } }), [2, null, 'practice-send', false]);
  assert.deepEqual(points({}), [3, 'one', null, false]);
  assert.deepEqual(points({ stage: 'ready' }), [3, 'webStart', null, false]);
  assert.deepEqual(points({ stage: 'applying' }), [3, null, null, false]);
  assert.deepEqual(points({ results: count(4, 1) }), [4, null, 'received', true]);
  assert.deepEqual(points({ results: count(4, 1), seen: true }), [5, 'all', null, false]);
  assert.deepEqual(points({ stage: 'ready', results: count(4, 1), seen: true }), [5, 'webStart', null, false]);
  assert.deepEqual(points({ results: count(2, 2), halted: { next: true, code: 'reverted' } }), [5, 'next', 'received', false]);
  assert.deepEqual(points({ results: count(0, 4) }), [6, 'webSeeResult', null, false], 'the file is saved from the result');
  assert.deepEqual(points({ results: count(0, 4, false) }), [6, null, null, false]);
  assert.match(guideFor(facts({ results: count(0, 4, false) })).title, /おわり/);
});
test('on the result screen each state points at what is there', () => {
  const at = change => points({ screen: 'result', ...change }), text = change => guideFor(facts({ screen: 'result', ...change })).text;
  assert.deepEqual(at({ results: count(4, 1) }), [4, null, 'received', true]);
  assert.deepEqual(at({ results: count(4, 1), seen: true, offered: ['all', 'one', 'edit'] }), [5, 'all', null, false]);
  assert.deepEqual(at({ results: count(4, 1), seen: true, offered: ['continue', 'edit'] }), [5, 'continue', 'received', false], 'stopped between two rows');
  assert.deepEqual(at({ results: count(4, 1), seen: true, offered: ['edit'] }), [5, 'edit', null, false], 'nothing points at a button that is not there');
  // The third row, which the page refuses, is left out: it was not registered, and that is what the button says.
  const planned = { results: count(2, 2), halted: { next: true, code: 'reverted' }, offered: ['next', 'again', 'pass', 'edit'] };
  assert.deepEqual(at(planned), [5, 'pass', 'received', false]);
  assert.match(text(planned), /この行がないことを確かめます。やり直しても同じ所で止まるので、ここでは「登録しないまま、次の行へ進む」を押します/);
  // Done again and stopped before anything was entered: only the way to go on with that row is there.
  assert.deepEqual(at({ ...planned, offered: ['continue', 'edit'] }), [5, 'continue', 'received', false]);
  // Any other stop: the user answers what is asked.
  assert.deepEqual(at({ results: count(2, 2), halted: { next: true, code: 'cancel' } }), [5, null, 'received', false]);
  assert.deepEqual(at({ results: count(2, 2), halted: { next: true, code: null }, offered: ['continue', 'edit'] }), [5, 'continue', 'received', false]);
  assert.deepEqual(at({ results: count(0, 4), halted: { next: false, code: 'cancel' } }), [6, 'webSave', 'received', false]);
  assert.deepEqual(at({ results: count(0, 4) }), [6, 'webSave', null, false]);
  assert.deepEqual(at({ results: count(0, 4, false) }), [6, null, null, false]);
  // The steps have to be corrected: they are on the other screen.
  assert.deepEqual(at({ steps: [fill('氏名', null), ...all.slice(1)], results: count(2, 2) }), [2, 'edit', null, false]);
});
test('the part of a run is told by what is run: no "5／6" flashes up while the first row ends (#94)', () => {
  // The first row is recorded before the stage of its run is over: the results already say 4 rows are left.
  for (const stage of ['applying', 'stopping', 'resetting', 'returning', 'preflight'])
    assert.equal(guideFor(facts({ stage, mode: 'one', results: count(4, 1) })).at, 3, stage);
  // The run of all rows is part 5 until it is over, also when its last row is recorded.
  for (const stage of ['ready', 'applying', 'next']) {
    assert.equal(guideFor(facts({ stage, mode: 'all', results: count(0, 5), seen: true })).at, 5, stage);
    assert.equal(guideFor(facts({ stage, mode: 'all', results: count(2, 3), seen: true })).at, 5, stage);
  }
  // Once the run is over, what the results say decides again.
  assert.equal(guideFor(facts({ mode: 'one', results: count(4, 1) })).at, 4);
});
test('each part has one title, also right after a run of the other kind', () => {
  const titles = { 3: '1行だけ試す', 5: '残りの行を実行する' }, seen = [];
  for (const mode of [null, 'one', 'all']) for (const stage of [null, 'mapping', 'ready', 'applying', 'next'])
    for (const results of [null, count(4, 1), count(2, 2)]) for (const halted of [null, { next: true, code: 'reverted' }, { next: false, code: 'cancel' }]) {
      const { at, title } = guideFor(facts({ mode, stage, results, halted: results && halted, seen: true }));
      if (titles[at]) { seen.push(at); assert.equal(title, titles[at], JSON.stringify({ mode, stage, results, halted })); }
    }
  assert.deepEqual([...new Set(seen)].sort(), [3, 5]);
});
test('off the path it says how to come back', () => {
  assert.deepEqual(points({ away: true }), [2, 'webBack', null, false]);
  // A wrong field, a lost target, a step without its column.
  assert.deepEqual(points({ steps: [fill('氏名', 'practice-count'), ...all.slice(1)] }), [2, 'pick:0', null, false]);
  assert.match(guideFor(facts({ steps: [...all.slice(0, 3), press('')] })).text, /手順4の対象が、「登録する」ボタンではありません/);
  assert.deepEqual(points({ steps: [all[0], fill('数量', null), ...all.slice(2)] }), [2, 'pick:1', null, false]);
  assert.deepEqual(points({ steps: [all[0], { ...fill('数量'), header: null }, ...all.slice(2)] }), [2, 'sequence', null, false]);
  // Other steps than those of the tutorial are no mistake.
  assert.deepEqual(points({ steps: [...all, { kind: 'wait', header: null, target: null }] }), [3, 'one', null, false]);
  // A stop of another kind, and one on the last row.
  assert.match(guideFor(facts({ results: count(3, 1), halted: { next: true, code: 'cancel' } })).text, /途中で止まりました/);
  assert.deepEqual(points({ results: count(1, 3), halted: { next: false, code: 'cancel' } }), [5, 'webRowPrev', 'received', false]);
  assert.deepEqual(points({ stage: 'next', results: count(2, 2), seen: true }), [5, 'webNext', null, false]);
});
test('the practice page, its table and the guide belong together, and the page sends nothing', async () => {
  const html = await read('tutorial.html'), script = await read('tutorial.js'), [names, ...rows] = (await read('tutorial-data.csv')).trim().split('\n').map(row => row.split(','));
  assert.deepEqual(names, headers);
  for (const id of [...Object.values(practiceFields), 'practice-send']) assert.equal(html.split('id="' + id + '"').length, 2, id);
  for (const at of [...Object.values(practiceFields), 'practice-send', 'received']) assert(html.includes('data-guide="' + at + '"'), at);
  // Exactly one row is refused by the page; it is neither the first nor the last one.
  assert.deepEqual(rows.map(row => Number(row[1]) > 100), [false, false, true, false, false]);
  assert(rows.every(([name, , kind]) => name.startsWith('架空') && html.includes('>' + kind + '</option>')));
  assert.doesNotMatch(html, /<script>|<style|\sstyle=|\son[a-z]+=|https?:|action=/);
  assert.doesNotMatch(script, /fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|https?:/);
});
test('the page script closes a call that is not for it on a site, but not on the practice page, where the worker hears the same call', async () => {
  const source = await read('web-surface.js');
  for (const [protocol, closed] of [['https:', 1], ['chrome-extension:', 0]]) {
    let connected, count = 0;
    const box = { location: { protocol }, document: {}, chrome: { runtime: { id: 'ext', onConnect: { addListener: fn => { connected = fn; } } } } };
    box.window = box.top = box.globalThis = box;
    vm.runInNewContext(source.replace('/* COMBO_PURE_MODULES */', ''), box);
    connected({ name: 'combo-web-panel', sender: { id: 'ext', url: 'chrome-extension://ext/panel-tab.html' }, disconnect() { count++; } });
    assert.equal(count, closed, protocol);
  }
});
