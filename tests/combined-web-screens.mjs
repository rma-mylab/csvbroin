// A next screen that is slow to come (#108): the real worker and the real page script, over pages made from
// HTML. The panel is played by the test, and nobody waits for the clock (virtual-clock.mjs). Every scene tells what was
// pressed and written, in order: a button of the former screen must not be pressed a second time.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { after, test } from 'node:test';
import { buildCombinedCheck } from './combined-check-kit.mjs';
import { openPage } from './mini-page.mjs';
import { virtualClock } from './virtual-clock.mjs';
import { acceptPlansFile, clueOf, makePlan, plansFile } from '../prototype/combined-check/web-plans.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-screens-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const [router, surface] = await Promise.all(['router', 'surface'].map(name => readFile(join(extension, 'combo-web-' + name + '.js'), 'utf8')));
const origin = 'https://sample.invalid';
// Date.now() goes at a tenth of the timers, as when these scenes were made: a second that the worker counts by it is ten here.
const clock = virtualClock({ dateRate: 0.1 });

// screens: name -> HTML, or [HTML, title]. Every step is [screen, class, value]: the class names the element, on
// the screen where it is chosen, and a list of values has one for each row; or { wait, mode, seconds }: waits for that text, or with
// mode 'value' for that of the row, from the list wait. on: 'screen.class' -> { now(page), to, ms, nav }: what a press does at once,
// and which screen comes how much later; nav: as another document. as: how the steps are kept ('json',
// 'old': without screens). shuffle: other ids at the run. rows: how many. pause(page, draw): the user pauses while
// this is waited for (during: a text), does this once the run has paused, and lets it go on.
// home: the way back, [screen, class] or 'open'. mark: the text that tells a success, for a second. onward: a row that needs a look does not end the run.
// parts: the rows [from, to) of each run, one run after the other.
async function run({ screens, steps, order = steps.flatMap((step, i) => step.mode ? [] : [i]), start = steps[0][0], on = {}, as, shuffle, rows = 1, home, pause, during = 'text', mark, onward, parts = [[0, rows]] }) {
  const cell = (step, row) => { const value = !step.mode ? step[2] : step.mode === 'value' ? step.wait : undefined; return Array.isArray(value) ? value[row] : value; };
  const log = [], clues = [], htmlOf = name => [screens[name]].flat();
  const draw = (page, name) => {
    page.current = name;
    for (const el of page.document.body.children) el.remove();
    const [html, title] = htmlOf(name);
    page.show(page.running && shuffle ? html.replace(/ id=(\w+)/g, (_, id) => ' id=' + id + 'x' + log.length) : html, title);
    for (const el of page.find('button,input,a')) {
      const key = name + '.' + el.attrs.class, act = on[key];
      el.effect = type => { if (type === 'input') log.push(key + '=' + el.value); };
      el.pressed = () => {
        if (!page.running) return;
        log.push(key);
        act?.now?.(page, el, draw);
        if (act?.to) clock.setTimeout(() => act.nav ? page.leave(act.to) : draw(page, act.to), act.ms);
      };
    }
  };
  // Every screen is chosen on its own document.
  const chooser = openPage(surface), way = Array.isArray(home) && home;
  for (const i of [...order, ...(way ? [steps.length] : [])]) {
    const [screen, cls, value] = steps[i] ?? way;
    draw(chooser, screen);
    const answer = chooser.choose(i + 1, chooser.find('[class=' + cls + ']')[0], value === undefined ? 'click' : 'input');
    assert.equal(answer.kind, 'mapped', JSON.stringify([screen, cls, answer]));
    clues[i] = clueOf(chooser.targets.get(i + 1));
    assert(clues[i].screen.length > 0 && clues[i].screen.every(Number.isSafeInteger));
    if (as === 'old') delete clues[i].screen;
  }
  const kindOf = i => steps[i]?.mode ? 'wait' : (steps[i] ?? way)[2] === undefined ? 'click' : 'input';
  const waitOf = step => ({ kind: 'wait', mode: step.mode, ...(step.mode === 'value' ? { column: steps.indexOf(step) + 1 } : { text: step.wait }), seconds: step.seconds ?? 30 });
  if (as === 'json') {
    const plan = makePlan({ name: '架空', origin, path: '/', steps: steps.map((step, i) => step.mode ? waitOf(step) : ({ kind: kindOf(i) === 'input' ? 'fill' : 'click', target: clues[i] })) });
    acceptPlansFile(JSON.parse(JSON.stringify(plansFile([plan])))).plans[0].steps.forEach(({ target }, i) => { if (target) clues[i] = target; });
  }
  // The worker, with one tab and one panel.
  const event = () => { const list = []; return { list, addListener: fn => list.push(fn) }; };
  const updated = event(), told = [], hears = [], wake = [];
  let doc = 0, page = null, link = null;
  const load = name => {
    link?.list.forEach(fn => fn());
    link = null;
    ++doc;
    const mine = page = openPage(surface, clock);
    mine.running = true;
    mine.leave = to => { if (page === mine) { load(to); updated.list.forEach(fn => fn(1, { status: 'complete' })); } };
    draw(mine, name);
  };
  const sandbox = { structuredClone, URL, Event, crypto, ...clock, setInterval: () => 1, clearInterval() {}, chrome: {
    runtime: { id: 'ext', getURL: path => 'chrome-extension://ext/' + path, getContexts: async () => [], getPlatformInfo: async () => {},
      connect: () => ({ disconnect() {}, onDisconnect: event(), onMessage: { addListener: fn => queueMicrotask(() => fn('ready')) } }) },
    tabs: { get: async id => ({ id, status: 'complete', url: origin + '/' }), update: async () => { log.push('open'); clock.setTimeout(() => page.leave(start), 50); }, onUpdated: updated, onDetached: event(), onRemoved: event(),
      connect() {
        const mine = page, heard = event();
        link = event();
        mine.port.postMessage = m => { const copy = structuredClone(m); if (page === mine) queueMicrotask(() => heard.list.forEach(fn => fn(copy))); };
        return { postMessage: m => mine.port.say(m), onMessage: heard, onDisconnect: link, disconnect() {} };
      } },
    scripting: { executeScript: async ({ world }) => [{ frameId: 0, documentId: 'doc-' + doc, result: world ? false : origin }] },
    permissions: { contains: async () => true, onRemoved: event() } } };
  vm.createContext(sandbox);
  vm.runInContext(router, sandbox);
  const panelScope = { isScopedUrl: () => true, verify: async () => ({ windowId: 1, documentId: 'panel', tabId: 1 }) };
  sandbox.createComboWebRouter({ panelScope, isDemoBusy: () => false }).connect({ name: 'combo-web-panel', sender: { id: 'ext', url: 'x' }, disconnect() {},
    onDisconnect: event(), onMessage: { addListener: fn => hears.push(fn) }, postMessage: m => {
      told.push(structuredClone(m));
      if (pause && m.kind === 'progress' && m.waiting === during) tell('pause');
      if (m.kind === 'paused') { pause(page, draw); pause = null; tell('resume'); }
      wake.forEach(fn => fn());
    } });
  const tell = action => hears.forEach(fn => fn({ action }));
  const say = async (message, ...kinds) => {
    const from = told.length;
    hears.forEach(fn => fn(message));
    for (;;) {
      const found = told.slice(from).find(m => [...kinds, 'end', 'refused'].includes(m.kind));
      if (found) return found;
      await new Promise(done => wake.push(done));
    }
  };
  load(start);
  const slot = i => kindOf(i) === 'input' ? i + 1 : String(i + 1);
  assert.equal((await say({ action: 'restore', origin, path: '/', numbers: [], workerPort: 'combo-web-worker:' + crypto.randomUUID(), targets: clues.flatMap((clue, i) => ({ role: kindOf(i), target: slot(i), mark: i + 1, clue })) }, 'bound')).kind, 'bound');
  const result = {}, gaps = []; // How long each row took to do something, by that clock.
  const ends = [];
  for (const [first, last] of parts) {
  if (ends.length && !result.code) await say({ action: 'reset' }, 'reset');
  for (const key of ['code', 'step']) delete result[key];
  const checked = await say({ action: 'workflow', steps: steps.map((step, i) => step.mode ? waitOf(step) : ({ kind: kindOf(i), target: slot(i), ...(step[2] === undefined ? {} : { column: i + 1 }) })),
    rows: Array.from({ length: last - first }, (_, row) => steps.flatMap((step, i) => cell(step, first + row) === undefined ? [] : [[i + 1, cell(step, first + row)]])),
    ...(way ? { home: { how: 'button', back: slot(steps.length) } } : home ? { home: { how: home } } : {}), ...(mark ? { mark, markSeconds: 1 } : {}) }, 'checked');
  assert.equal(checked.kind, 'checked', JSON.stringify(checked));
  for (let position = 1; position <= last - first; position++) {
    if (checked.bad?.some(x => x.position === position)) { ends.push('skipped'); continue; }
    const from = clock.performance.now(), count = log.length, begun = clock.setTimeout(function look() { if (log.length > count) gaps.push(clock.performance.now() - from); else if (gaps.length < position) clock.setTimeout(look, 20); });
    const { kind, code, step } = await say({ action: 'fill', position, ...(onward ? { onward } : {}) }, 'filled', 'stopped', 'review');
    clock.clearTimeout(begun);
    if (gaps.length < position) gaps.push(log.length > count ? clock.performance.now() - from : Infinity);
    ends.push(code ?? kind);
    if (kind === 'stopped') { Object.assign(result, { code, step }); break; }
  }
  }
  return { log: log.join(' '), ...result, ends, told, gaps, between: told.filter(m => m.kind === 'progress' && m.step === 0 && m.waiting).map(m => m.waiting), waits: told.filter(m => m.kind === 'progress' && m.waiting?.startsWith('former-')).length > 0 };
}
// Several scenes at once: [name, scene, what is pressed and written, why it stops at which step].
const all = scenes => Promise.all(scenes.map(async ([name, scene, log, stop]) => {
  const { waits, gaps, between, ends, told, ...found } = await run(scene);
  assert.deepEqual(found, { log, ...(stop ? { code: stop[0], step: stop[1] } : {}) }, name);
}));
// One after the other.
const each = async scenes => { for (const scene of scenes) await all([scene]); };

const button = (cls, { id = '', type = 'submit', words = '登録' } = {}) => '<button class=' + cls + (id && ' id=' + id) + ' type=' + type + '>' + words + '</button>';
const input = (cls, id) => '<input type=submit class=' + cls + ' id=' + id + ' value=登録>';
const field = (cls, { id = '', name = '', words = '品名' } = {}) => '<label>' + words + ' <input class=' + cls + (id && ' id=' + id) + (name && ' name=' + name) + '></label>';
const form = (...parts) => '<form>' + parts.join('') + '</form>';
const memo = field('m', { name: 'memo', words: '備考' }), done = '<p>完了</p>', title = '<h2>確認</h2>';
const slow = { to: 'k', ms: 1500 };
// Several rows need a value. The first step is the press here, so that it is looked for between two rows.
const [entry, confirm] = [form(memo, button('t')), form(title, field('r', { name: 'reason', words: '理由' }), button('c'))];
const lines = (on, more) => ({ screens: { e: entry, k: confirm }, steps: [['e', 't'], ['k', 'r', 'V'], ['k', 'c']], rows: 2, on: { 'e.t': slow, ...on }, ...more });
const line = 'e.t k.r=V k.c';
// An entry screen, then a confirm screen, and one step on each.
const two = (e, k, now, more) => ({ screens: { e, k, z: done }, steps: [['e', 't'], ['k', 'c']], on: { 'e.t': { ...slow, now }, 'e.b': slow, 'k.c': { to: 'z', ms: 0 } }, ...more });
const cases = {
  a: [form(memo, input('t', 'nt'), button('b', { id: 'nb' })), form(title, button('c', { id: 'n2' }))],
  b: [form(memo, button('t', { id: 'nt' }), button('b', { id: 'nb' })), form(title, button('c', { id: 'n2' })), (page, el) => el.remove()],
  c: [form(memo, button('t', { id: 'nt' })) + form(button('b', { id: 'nb' })), form(title, button('c', { id: 'n2' })), (page, el) => { el.textContent = '送信中'; }],
  e: [form(memo, button('t')), form(title, button('c'))],
  'e, no form is sent': [form(memo, button('t', { type: 'button' })), form(title, button('c', { type: 'button' }))],
  'e, the same id': [form(memo, button('t', { id: 'go' })), form(title, button('c', { id: 'go' }))],
};

test('a button of the former screen is not pressed again while the next one is slow to come', async () => {
  await all(Object.entries(cases).flatMap(([name, [e, k, now]]) => [undefined, 'json'].map(as => [name + ' ' + as, two(e, k, now, { as }), 'e.t k.c'])));
  const { waits } = await run(two(...cases.e));
  assert.equal(waits, true, 'the panel is told what is waited for');
});

test('what the former screen shows after the press does not make it the next one', async () => {
  const stop = button('x', { type: 'button', words: '中止' }), news = '<h2>お知らせ</h2>' + button('x', { type: 'button', words: '閉じる' });
  const [e, k] = cases.e, redraw = (page, el, draw) => draw(page, 'e');
  const working = (page, el, draw) => draw(page, 'busy');
  await all([
    ['drawn again', two(e, k, redraw), 'e.t k.c'],
    ['a, drawn again', two(cases.a[0], cases.a[1], redraw), 'e.t k.c'],
    // The screen while it works is one of its own, with the same fields and the same button.
    ...[['words', '<p>処理中です</p>' + e, k], ['a heading, and a button that the next one has too', '<h2>処理中</h2>' + e + stop, k + stop]]
      .map(([name, busy, k]) => [name, { ...two(e, k, working), screens: { e, k, busy, z: done } }, 'e.t k.c']),
    ['news on both screens at the run only', { ...two(e, k), start: 'en', screens: { e, k, en: news + e, kn: news + k, z: done },
      on: { 'en.t': { to: 'kn', ms: 1500 }, 'kn.c': { to: 'z', ms: 0 } } }, 'en.t kn.c'],
    ['only the number of a title differs otherwise', two(...['e', 'k'].map((x, i) => [cases.e[i], '受付 ' + (i + 1) + '／3'])), 'e.t k.c'],
  ]);
});

test('three screens, several rows, and another document', async () => {
  const next = cls => button(cls, { type: 'button', words: '次へ' }), [e, k] = cases.e;
  await all([
    ['three screens', { screens: { p: field('m', { name: 'a' }) + next('x'), q: field('m', { name: 'b', words: '住所' }) + next('y'), r: field('m', { name: 'c', words: '方法' }) + next('z'), z: done },
      steps: [['p', 'x'], ['q', 'y'], ['r', 'z']], on: { 'p.x': { to: 'q', ms: 1500 }, 'q.y': { to: 'r', ms: 1500 }, 'r.z': { to: 'z', ms: 0 } } }, 'p.x q.y r.z'],
    ['rows', lines({ 'k.c': { to: 'e', ms: 1500 } }, { rows: 3 }), [line, line, line].join(' ')],
    ['another document', { ...two(e, k), on: { 'e.t': { ...slow, nav: true }, 'k.c': { to: 'z', ms: 0 } } }, 'e.t k.c'],
    ['rows over documents', lines({ 'e.t': { ...slow, nav: true }, 'k.c': { to: 'e', ms: 1500, nav: true } }), line + ' ' + line],
  ]);
});

test('where the former screen stays or comes back, the run stops there and tells why', async () => {
  const [e, k] = cases.e;
  await all([
    ['it stays', { ...two(e, k), on: {} }, 'e.t', ['former-click', 2]],
    ['the server shows the same entry screen again', { ...two(e, k), on: { 'e.t': { to: 'e', ms: 300, nav: true } } }, 'e.t', ['former-click', 2]],
    // Between two rows: the button of the first step is not taken from the last screen.
    ['the last screen stays', lines(), line, ['former-click', 0]],
  ]);
});

test('one button in several steps is pressed as often as before (#92)', async () => {
  const plus = button('u', { type: 'button', words: '＋' }), one = form(memo, plus), steps = [['p', 'u'], ['p', 'u']];
  const row = n => field('r' + n, { name: 'item' + n, words: '品' + 'あいう'[n] });
  await all([undefined, 'old'].flatMap(as => [
    ['nothing changes', { as, screens: { p: one }, steps: [...steps, ['p', 'u']] }, 'p.u p.u p.u'],
    ['only a number in a heading differs', { as, screens: { p: '<h2>明細 5件</h2>' + one, q: '<h2>明細 12件</h2>' + one }, steps: [['p', 'u'], ['q', 'u']], start: 'p' }, 'p.u p.u'],
    ['every press adds a row', { as, screens: { p: form(row(0), plus), q: form(row(0), row(1), plus) }, steps, on: { 'p.u': { to: 'q', ms: 0 } } }, 'p.u q.u'],
    ['drawn again', { as, screens: { p: one }, steps, on: { 'p.u': { to: 'p', ms: 200 } } }, 'p.u p.u'],
    ['a field between them', { as, screens: { p: one }, steps: [['p', 'u'], ['p', 'm', 'V'], ['p', 'u']] }, 'p.u p.m=V p.u'],
    ['one screen, several rows', { as, screens: { p: one }, steps: [['p', 'm', 'V'], ['p', 'u']], rows: 3 }, 'p.m=V p.u p.m=V p.u p.m=V p.u'],
    ['another id each time', { as, screens: { p: form(memo, button('u', { id: 'i' })) }, steps, shuffle: true }, 'p.u p.u'],
  ]));
  // Decided: chosen in two states of one screen, it may stop after the first press. Chosen in one state, it does not.
  const news = '<h2>お知らせ</h2>' + one, link = '<a class=x>登録</a>', page = link + form(memo, button('u'));
  await all([
    ['the second one was chosen with news', { screens: { p: one, q: news }, steps: [['p', 'u'], ['q', 'u']], start: 'p' }, 'p.u', ['former-click', 2]],
    ['the first one was', { screens: { p: news, q: one }, steps: [['p', 'u'], ['q', 'u']], start: 'p' }, 'p.u', ['former-click', 2]],
    ['a link and a button of one screen, in two states', { screens: { p: page, q: '<h2>お知らせ</h2>' + page }, steps: [['p', 'x'], ['q', 'u']], start: 'p' }, 'p.x', ['former-click', 2]],
    ['in one state', { screens: { p: page }, steps: [['p', 'x'], ['p', 'u']] }, 'p.x p.u'],
  ]);
});

test('steps of an older version go on as before, and are safer only where that is certain', async () => {
  const as = 'old', [e, k] = cases.e, search = form(memo, '<input type=submit class=x value=登録>', button('u'));
  await all([
    ...['a', 'b', 'c'].map(name => [name, two(cases[name][0], cases[name][1], cases[name][2], { as }), 'e.t k.c']),
    ['e is only better once it is chosen again', two(e, k, undefined, { as }), 'e.t e.t'],
    ['a link and a button', { as, screens: { p: '<a class=x>登録</a>' + form(memo, button('u')) }, steps: [['p', 'x'], ['p', 'u']] }, 'p.x p.u'],
    ['two kinds of button', { as, screens: { p: search }, steps: [['p', 'x'], ['p', 'u']] }, 'p.x p.u'],
    // Their ids are others at every load: that one is gone tells nothing.
    ['two kinds of button, other ids', { as, shuffle: true, screens: { p: form(input('x', 'i1'), button('u', { id: 'i2' })) }, steps: [['p', 'x'], ['p', 'u']] }, 'p.x p.u'],
  ]);
});

test('a field of the former screen is not written over with what is meant for the next one (#115, scene 4)', async () => {
  const next = button('t', { id: 'nx', type: 'button', words: '次へ' }), named = { name: 'n' };
  const other = (words, name) => field('o', { words, name }), filled = 'e.a=V1 e.t k.c=V2';
  const make = (e, k, more) => ({ screens: { e: form(e, next), k: form(k, next) }, steps: [['e', 'a', 'V1'], ['e', 't'], ['k', 'c', 'V2']], order: [2, 0, 1], on: { 'e.t': slow }, ...more });
  const redraw = { on: { 'e.t': { ...slow, now: (page, el, draw) => draw(page, 'e') } } };
  const keeps = { on: { 'e.t': { ...slow, now: (page, el, draw) => { draw(page, 'e'); page.find('[class=a]')[0].current = 'V1'; } } } };
  const plain = [field('a', named), field('c', { ...named, id: 'p2' })], apart = [plain[0] + other('数量', 'w'), plain[1] + other('住所', 'v')];
  const ids = [field('a', { ...named, id: 'p1' }), field('c', { ...named, id: 'p2' })];
  await all([
    ...[undefined, 'json', 'old'].map(as => ['the screens look the same, ' + as, make(...plain, { as }), filled]),
    ['the same, drawn again with its value', make(...plain, keeps), filled],
    ['they differ', make(...apart), filled],
    ['they differ, drawn again', make(...apart, redraw), filled],
    ['every id is another one at the run', make(...ids, { shuffle: true, order: [0, 1, 2] }), filled],
    ['only the next one has no id', make(ids[0], field('c', named), { order: [0, 1, 2] }), filled],
    ['it stays', make(...apart, { on: {} }), 'e.a=V1 e.t', ['former-input', 3]],
    ['several rows', make(...apart, { rows: 3, steps: [['e', 'a', 'V1'], ['e', 't'], ['k', 'c', 'V2'], ['k', 's']], order: [2, 3, 0, 1],
      screens: { e: form(apart[0], next), k: form(apart[1], button('s', { id: 'reg', type: 'button' })) }, on: { 'e.t': slow, 'k.s': { to: 'e', ms: 1500 } } }), Array(3).fill(filled + ' k.s').join(' ')],
  ]);
  // One field that has another id by now, for two steps of an older version, with a click between: as before.
  await all([['one field twice', { as: 'old', shuffle: true, screens: { e: form(ids[0], next), k: form(field('a', { ...named, id: 'q1' }), next) },
    steps: [['e', 'a', 'V1'], ['e', 't'], ['k', 'a', 'V2']], start: 'e' }, 'e.a=V1 e.t e.a=V2']]);
});

test('a button of the former screen is not pressed because it was beside the one of the next screen (#115)', async () => {
  const find = '<label>番号 <input class=q id=q1></label><button type=button class=s id=s1>検索</button>', send = (cls, id) => '<button type=button class=' + cls + ' id=' + id + '>登録</button>';
  const entry = id => '<h1>検索</h1>' + form(find) + send('b', id);
  // The search is slow, and the former screen is drawn again with another id of its button.
  for (const id of ['b1', 'b7']) await all([['the button gets ' + id, { screens: { e: entry('b1'), e2: entry(id), k: '<h1>結果</h1><h2>今の人</h2>' + form(find) + send('t', 't1') + send('b', 'b1') },
    steps: [['e', 'q', 'A2'], ['e', 's'], ['k', 't']], on: { 'e.s': { to: 'e2', ms: 0 } } }, 'e.q=A2 e.s', ['former-last-click', 3]]]);
});

test('between two rows the way back is not pressed any earlier because the last screen is still there', async () => {
  // Both screens have a button "登録" without an id; the last screen also has the way back.
  const more = { screens: { e: entry, k: confirm + '<a class=back>戻る</a>' }, home: ['k', 'back'] };
  await all([['it moves on by itself', lines({ 'k.c': { to: 'e', ms: 700 } }, more), line + ' ' + line],
    ['it stays', lines({ 'k.back': { to: 'e', ms: 0 } }, more), line + ' k.back ' + line]]);
});

test('once a text was waited for, a name that is another one does not stop the run (#108)', async () => {
  const text = '以下の内容で登録します', until = { wait: text, mode: 'appear', seconds: 5 }, words = '<p>' + text + '</p>';
  // The only thing that is not on the entry screen is a name, another one than when the step was chosen.
  const names = (how, wait, more) => ({ screens: { e: entry, k0: '<h2>山田 様</h2>' + form(button('c')) + words, k: '<h2>佐藤 様</h2>' + form(button('c')) + words, z: done },
    steps: [['e', 't'], ...(wait ? [wait] : []), ['k0', 'c']], on: { 'e.t': how, 'k.c': { to: 'z', ms: 0 } }, ...more });
  const kept = [form(memo, button('t')), form(memo, button('c')) + words];
  const next = button('t', { id: 'nx', type: 'button', words: '次へ' }), item = (cls, id) => field(cls, { id, name: 'n' });
  const fields = wait => ({ shuffle: true, start: 'e', order: wait ? [3, 0, 1] : [2, 0, 1], steps: [['e', 'a', 'V1'], ['e', 't'], ...(wait ? [wait] : []), ['k0', 'c', 'V2']], on: { 'e.t': slow },
    screens: { e: form(item('a', ''), memo, next), k0: '<h2>山田 様</h2>' + form(item('c', 'p2'), next) + words, k: '<h2>佐藤 様</h2>' + form(item('c', 'p2'), next) + words } });
  const kinds = form('<input type=submit class=x id=i1 value=登録>', button('u', { id: 'i2' })) + words;
  await all([
    ...[{ to: 'k', ms: 0 }, slow, { ...slow, nav: true }].flatMap(how => [
      ['a name, no wait', names(how), 'e.t', ['former-click', 2]],
      ['a name', names(how, until), 'e.t k.c'],
      ['a name, from a file', names(how, until, { as: 'json' }), 'e.t k.c']]),
    ['some seconds tell nothing', names(slow, { mode: 'seconds', seconds: 1 }), 'e.t', ['former-click', 3]],
    ['nor does a text that goes', names(slow, { wait: 'ほかの文字', mode: 'vanish' }), 'e.t', ['former-click', 3]],
    ['the entry screen comes again', { ...names(slow, until), on: { 'e.t': { to: 'e', ms: 300, nav: true } } }, 'e.t', ['text', 2]],
    ['chosen in two states of one screen', { screens: { p: kept[0] + words, q: '<h2>お知らせ</h2>' + kept[0] + words }, steps: [['p', 't'], until, ['q', 't']], start: 'p' }, 'p.t', ['former-click', 3]],
    // All of the entry screen is on the next one too, and only a name is not: nothing tells that the entry screen is over.
    ...[[], [until]].map(wait => ['the next screen has all of the former one', { screens: { e: kept[0], k0: '<h2>山田 様</h2>' + kept[1], k: '<h2>佐藤 様</h2>' + kept[1] }, steps: [['e', 't'], ...wait, ['k0', 'c']], on: { 'e.t': slow } },
      'e.t', ['former-click', 2 + wait.length]]),
    ['a field, no wait', fields(), 'e.a=V1 e.t', ['former-input', 3]],
    ['a field', fields(until), 'e.a=V1 e.t k.c=V2'],
    // An older version chose these. Only the id of the second one is another each time.
    ...[[], [until]].map(wait => ['two kinds of button', { as: 'old', start: 'p', screens: { p0: kinds, p: kinds.replace('id=i2', 'id=i9') }, steps: [['p0', 'x'], ...wait, ['p0', 'u']] },
      'p.x', ['former-click', 2 + wait.length]]),
  ]);
  // Between two rows the first step is looked for before any wait: it helps at the end.
  const [entries, confirms] = ['山田', '佐藤', '鈴木'].reduce(([e, k], name, i) => [{ ...e, ['e' + i]: '<h2>' + name + ' 様</h2><p>登録する人</p>' + form(button('t')) }, { ...k, ['k' + i]: form(field('r', { name: 'reason' }), button('c')) }], [{}, {}]);
  const rows = (...steps) => ({ screens: { ...entries, ...confirms }, steps, rows: 2, start: 'e1', on: { 'e1.t': { to: 'k1', ms: 1500 }, 'k1.c': { to: 'e2', ms: 1500 }, 'e2.t': { to: 'k2', ms: 1500 } } });
  const three = [['e0', 't'], ['k0', 'r', 'V'], ['k0', 'c']], person = { ...until, wait: '登録する人' };
  await all([
    ['no wait', rows(...three), 'e1.t k1.r=V k1.c', ['former-click', 0]],
    ['at the beginning', rows(person, ...three), 'e1.t k1.r=V k1.c', ['former-click', 0]],
  ]);
  const last = rows(...three, person);
  await all([['at the end', { ...last, on: { ...last.on, 'k2.c': { to: 'e0', ms: 0 } } }, 'e1.t k1.r=V k1.c e2.t k2.r=V k2.c']]);
});

test('a text that is waited for and comes too early does not let a former screen be pressed or written over (#108)', async () => {
  const text = '登録しました', until = { wait: text, mode: 'appear', seconds: 5 }, words = '<p>' + text + '</p>';
  const name = (who, html) => '<h2>' + who + ' 様</h2>' + html + words;
  const back = (page, draw) => draw(page, 'e'), stay = () => {}, stop = ['former-click', 3];
  // The next screen differs from when its button was chosen by a name, as above.
  const make = (e, how, more) => ({ screens: { e, said: entry + words, k0: name('山田', form(button('c'))), k: name('佐藤', form(button('c'))), z: done },
    steps: [['e', 't'], until, ['k0', 'c']], on: { 'e.t': how, 'k.c': { to: 'z', ms: 0 } }, ...more });
  const next = button('t', { id: 'nx', type: 'button', words: '次へ' }), item = (cls, id) => form(field(cls, { id, name: 'n' }), ...(cls === 'a' ? [memo] : []), next);
  const fields = (e, how, more) => ({ shuffle: true, start: 'e', order: [3, 0, 1], steps: [['e', 'a', 'V1'], ['e', 't'], until, ['k0', 'c', 'V2']], on: { 'e.t': how },
    screens: { e, said: item('a', '') + words, k0: name('山田', item('c', 'p2')), k: name('佐藤', item('c', 'p2')) }, ...more });
  const says = { ...slow, now: (page, el, draw) => draw(page, 'said') }, nav = { nav: true }, both = 'e.a=V1 e.t k.c=V2';
  await all([
    ['1: the former screen has it too', make(entry + words, slow), 'e.t k.c'],
    ['1: from a file', make(entry + words, slow, { as: 'json' }), 'e.t k.c'],
    ['1: another document', make(entry + words, { ...slow, ...nav }), 'e.t k.c'],
    ['1: it stays', make(entry + words), 'e.t', stop],
    ['1: it comes again', make(entry + words, { to: 'e', ms: 300, ...nav }), 'e.t', stop],
    ['2: the former screen says it first', make(entry, says), 'e.t k.c'],
    ['2: another document', make(entry, { ...says, ...nav }), 'e.t k.c'],
    ['2: it stays', make(entry, { now: says.now }), 'e.t', stop],
    ['3: paused, back on the former screen', make(entry, slow, { pause: back }), 'e.t', stop],
    ['3: as another document', make(entry, slow, { pause: page => page.leave('e') }), 'e.t', stop],
    ['3: paused, and nothing else', make(entry, slow, { pause: stay }), 'e.t k.c'],
    ['a field, 1', fields(item('a', '') + words, slow), both],
    ['a field, 1, another document', fields(item('a', '') + words, { ...slow, ...nav }), both],
    ['a field, 1, it stays', fields(item('a', '') + words), 'e.a=V1 e.t', ['former-input', 4]],
    ['a field, 2', fields(item('a', ''), says), both],
    ['a field, 3', fields(item('a', ''), slow, { pause: back }), 'e.a=V1 e.t', ['former-input', 4]],
  ]);
  // A wait does not change what is known of the steps of an older version.
  await all(['a', 'b', 'c'].flatMap(key => ['', words].map(also => {
    const [e, k, now] = cases[key], scene = two(e + also, k + words, now, { as: 'old' });
    return ['older steps, ' + key + (also && ', the former screen has it too'), { ...scene, steps: [scene.steps[0], until, scene.steps[1]] }, 'e.t k.c'];
  })));
  // The last step waits, and the last screen has the text too: the first button of the next row is not taken from there.
  const rows = how => ({ screens: { e0: name('山田', form(button('t'))), e1: name('佐藤', form(button('t'))), e2: name('鈴木', form(button('t'))), k: confirm + words },
    steps: [['e0', 't'], ['k', 'r', 'V'], ['k', 'c'], until], rows: 2, start: 'e1', on: { 'e1.t': slow, 'e2.t': slow, 'k.c': how } });
  await all([['rows', rows({ to: 'e2', ms: 1500 }), 'e1.t k.r=V k.c e2.t k.r=V k.c'], ['rows, another document', rows({ to: 'e2', ms: 1500, ...nav }), 'e1.t k.r=V k.c e2.t k.r=V k.c'],
    ['rows, it stays', rows(), 'e1.t k.r=V k.c', ['former-click', 0]]]);
  // A wait counts for the click before it only, not for a later one with the same words.
  const third = more => ({ screens: { p: form(field('m', { name: 'a' }), button('x')), q: form(field('m', { name: 'b', words: '住所' }), button('y')) + words, r0: name('山田', form(button('z'))), r: name('佐藤', form(button('z'))) },
    steps: [['p', 'x'], until, ['q', 'y'], ...more, ['r0', 'z']], on: { 'p.x': { to: 'q', ms: 1500 }, 'q.y': { to: 'r', ms: 1500 } } });
  await all([['three screens, one wait', third([]), 'p.x q.y', ['former-click', 4]], ['three screens, two waits', third([until]), 'p.x q.y r.z']]);
});

test('news that only one of the two screens had when it was chosen: chosen again in one state, and with a wait, the run goes on (#108)', async () => {
  const text = '次だけの文字', until = { wait: text, mode: 'appear', seconds: 5 }, news = '<h2>お知らせ</h2>';
  const next = who => '<h2>' + who + ' 様</h2>' + form(button('c')) + '<p>' + text + '</p>';
  // Both screens have news at the run.
  const make = (e0, k0, ...wait) => ({ screens: { e0, k0, e: news + entry, k: news + next('佐藤') }, steps: [['e0', 't'], ...wait, ['k0', 'c']], start: 'e', on: { 'e.t': slow } });
  await all([
    ['in two states, with a wait', make(news + entry, next('山田'), until), 'e.t', ['former-click', 3]],
    ['both with news, no wait', make(news + entry, news + next('山田')), 'e.t', ['former-click', 2]],
    ['both with news, and a wait', make(news + entry, news + next('山田'), until), 'e.t k.c'],
    ['both without news, and a wait', make(entry, next('山田'), until), 'e.t k.c'],
  ]);
});

test('screens where a former one was used until 0.9.5, and what remains (#108, #118)', async () => {
  const early = { wait: '登録', mode: 'appear' }, sureOf = { ...early, wait: '次だけの文字' }, sureText = '<p>次だけの文字</p>', called = (who, html) => '<h2>' + who + ' 様</h2>' + html;
  const same = [form(memo, button('t')), form(memo, button('c'))];
  await all([
    ['nothing but plain words differs', two(same[0], '<p>以下の内容で登録します</p>' + same[1]), 'e.t e.t'],
    ['the other button has the id of the next one', two(form(memo, button('t', { id: 'nt' }), button('b', { id: 'n2' })), cases.a[1]), 'e.t e.b'],
    // The text is on the former screen too, and what only that one had when it was chosen is not there at the run either.
    // Since #118 also what was there right before the press is compared.
    ['a wait for a text of both screens, and names on both', { screens: { e0: called('山田', entry), e: called('佐藤', entry), k0: '<h2>確認 山田 様</h2>' + entry, k: '<h2>確認 佐藤 様</h2>' + entry },
      steps: [['e0', 't'], early, ['k0', 't']], start: 'e', on: { 'e.t': slow } }, 'e.t k.t'],
    ['a wait for a text that a screen in between has, without the fields', { screens: { e: entry, busy: form(button('t')) + '<p>登録しました</p>', k0: called('山田', form(button('c'))), k: called('佐藤', form(button('c'))) },
      steps: [['e', 't'], { ...early, wait: '登録しました' }, ['k0', 'c']], on: { 'e.t': { ...slow, now: (page, el, draw) => draw(page, 'busy') } } }, 'e.t k.c'],
    // A text that only the next screen has is what helps.
    ['names on both, the right text', { screens: { e0: called('山田', entry), e: called('佐藤', entry), k0: '<h2>確認 山田 様</h2>' + entry + sureText, k: '<h2>確認 佐藤 様</h2>' + entry + sureText },
      steps: [['e0', 't'], sureOf, ['k0', 't']], start: 'e', on: { 'e.t': slow } }, 'e.t k.t'],
    ['a screen in between without the fields, the right text', { screens: { e: entry, busy: form(button('t')) + '<p>登録しました</p>', k0: called('山田', form(button('c'))) + sureText, k: called('佐藤', form(button('c'))) + sureText },
      steps: [['e', 't'], sureOf, ['k0', 'c']], on: { 'e.t': { ...slow, now: (page, el, draw) => draw(page, 'busy') } } }, 'e.t k.c'],
  ]);
  // Only news that was there when it was chosen tells the entry screen from the next one, which has a heading of its own.
  const news = '<h2>お知らせ</h2>', sure = title + entry + sureText;
  const heading = (first, start, ...wait) => ({ screens: { n: news + entry, e: entry, k: sure }, steps: [[first, 't'], ...wait, ['k', 't']], start, on: { [start + '.t']: slow } });
  await all([
    ['a heading that stays, no wait', heading('n', 'e'), 'e.t k.t'],
    ['a heading that stays, and a wait for a text of both screens', heading('n', 'e', early), 'e.t k.t'],
    ['a heading that stays, and a wait for a text of the next one', heading('n', 'e', sureOf), 'e.t k.t'],
  ]);
  // A wait counts until the next click with the same words, also when another screen comes in between. Neither the
  // heading of the last screen nor what the first one had tells then that the one in between is still there: the last click does (#118).
  const only = wait => ({ ...early, wait }), first = only('途中の文字'), last = only('最後の文字'), words = ({ wait }) => '<p>' + wait + '</p>';
  const on = { 'p.t': { to: 'q', ms: 1500 }, 'q.i': { to: 'r', ms: 1500 } }, apart = { ...on, 'p.t': { ...on['p.t'], nav: true } }, print = button('i', { type: 'button', words: '印刷' });
  const between = (...waits) => ({ screens: { p: entry, q: form(print, button('b')) + words(first), r: title + form(button('c')) + words(last) },
    steps: [['p', 't'], ...waits.slice(0, 1).flat(), ['q', 'i'], ...waits.slice(1), ['r', 'c']], on });
  // The form has the same button on every screen: a field without its id is looked for beside that.
  const item = (cls, id) => field(cls, { id, name: 'n' }), next = cls => button(cls, { type: 'button', words: '次へ' });
  const written = (...waits) => {
    const steps = [['p', 'a', 'V1'], ['p', 't'], ...waits.slice(0, 1).flat(), ['q', 'i'], ...waits.slice(1), ['r', 'c', 'V2']];
    return { shuffle: true, start: 'p', steps, order: [steps.length - 1, 0, 1, steps.findIndex(step => step[1] === 'i')], on,
      screens: { p: form(item('a', ''), memo, next('t')), q: form(item('b', ''), next('i')) + words(first), r: title + form(item('c', 'p2'), next('u')) + words(last) } };
  };
  await all([
    ['a button of a screen in between, no wait', between(), 'p.t q.i r.c'],
    ['a button of a screen in between', between(first), 'p.t q.i r.c'],
    ['a button of a screen in between, a wait after each click', between(first, last), 'p.t q.i r.c'],
    ['a field of a screen in between, no wait', written(), 'p.a=V1 p.t q.i r.c=V2'],
    ['a field of a screen in between', written(first), 'p.a=V1 p.t q.i r.c=V2'],
    ['a field of a screen in between, a wait after each click', written(first, last), 'p.a=V1 p.t q.i r.c=V2'],
    // Another document knows nothing of the field that was written on the one before.
    ['a field of a screen in between that is another document, no wait', { ...written(), on: apart }, 'p.a=V1 p.t q.i r.c=V2'],
    ['a field of a screen in between that is another document, a wait after each click', { ...written(first, last), on: apart }, 'p.a=V1 p.t q.i r.c=V2'],
    // Between two rows: a button that no step means, on the last screen, with the words of the first step.
    ['a button of the last screen, a wait after each click', { screens: { p: entry, q: form(field('v', { name: 'reason', words: '理由' }), print) + words(first), r: title + form(button('b')) + words(last) }, steps: [['p', 't'], first, ['q', 'v', 'V'], ['q', 'i'], last], rows: 2, on },
      'p.t q.v=V q.i r.b', ['text', 2]],
    // No click before it had the same words: the last one is compared.
    ...[[], [first]].map(wait => ['another button before it', { screens: { p: form(print, button('b')), r: title + form(button('c')) + words(first) }, steps: [['p', 'i'], ...wait, ['r', 'c']], on: { 'p.i': { to: 'r', ms: 1500 } } }, 'p.i r.c']),
  ]);
});

// ---- The step that was clicked last, whatever its words (#118) ----
const until = (wait, seconds = 5) => ({ wait, mode: 'appear', seconds }), then = (to, ms = 0, more) => ({ to, ms, ...more });
const h2 = words => '<h2>' + words + '</h2>', p = words => '<p>' + words + '</p>', press = (cls, words, more) => button(cls, { type: 'button', words, ...more });
const calls = who => h2(who + ' 様'), news = h2('お知らせ'), print = press('i', '印刷');
const shows = name => (page, el, draw) => draw(page, name);

test('a button or field of the screen that was left is not taken after a button with other words (#118)', async () => {
  const q = form(field('m', { name: 'b', words: '住所' }), print, button('b')), one = form(button('c')), more = form(print, button('c')), less = form(print, button('b'));
  const two = (q, r0, r, how, screens) => ({ screens: { q, r0, r, ...screens }, start: 'q', steps: [['q', 'i'], ['r0', 'c']], on: { 'q.i': then('r', 1500, how) } });
  const fixed = [title + one, title + one], names = [calls('山田') + one, calls('佐藤') + one], next = cls => press(cls, '次へ');
  await each([
    ...[undefined, { nav: true }].flatMap(how => [['118-1 a heading', two(q, ...fixed, how), 'q.i r.c'], ['118-1 only a name', two(q, ...names, how), 'q.i r.c']]),
    ['118-1 a heading, all of the former one is there too', two(less, title + more, title + more), 'q.i r.c'],
    ['118-1 a name, all of the former one is there too', two(less, calls('山田') + more, calls('佐藤') + more), 'q.i r.c'],
    ['118-1 a heading while it works', two(q, ...fixed, { now: shows('busy') }, { busy: h2('処理中') + q }), 'q.i r.c'],
    ['118-1 the next one has only a part', two(q, one + p('確認'), one + p('確認')), 'q.i r.c'],
    ['118-1 a field', { screens: { q: form(field('b', { name: 'n' }), print, next('x')), r: title + form(field('c', { name: 'n' }), next('x')) }, steps: [['q', 'i'], ['r', 'c', 'V']], on: { 'q.i': then('r', 1500) } }, 'q.i r.c=V'],
    ['it stays', { ...two(q, ...fixed), on: {} }, 'q.i', ['former-last-click', 2]],
    ['a field, it stays', { screens: { q: form(field('b', { name: 'n' }), print, next('x')), r: title + form(field('c', { name: 'n' }), next('x')) }, steps: [['q', 'i'], ['r', 'c', 'V']] }, 'q.i', ['former-last-input', 2]],
    // The user pauses while the next screen is waited for.
    ['paused', { ...two(q, ...fixed), pause: () => {}, during: 'former-last-click' }, 'q.i r.c'],
    ['paused, and back on the former one', { ...two(q, ...fixed), pause: (page, draw) => draw(page, 'q'), during: 'former-last-click' }, 'q.i', ['former-last-click', 2]],
    ['paused, and back on it as another document', { ...two(q, ...fixed), pause: page => page.leave('q'), during: 'former-last-click' }, 'q.i', ['former-last-click', 2]],
  ]);
  const { waits } = await run(two(q, ...fixed));
  assert.equal(waits, true, 'the panel is told what is waited for');
});

test('a wait for a text counts for its own click only, also where a third screen follows (#118)', async () => {
  const text = '途中', q = form(field('m', { name: 'b', words: '住所' }), print, button('b')) + p(text), one = form(button('c'));
  const item = (cls, id) => field(cls, { id, name: 'n' }), next = cls => press(cls, '次へ');
  const fields = (nav, ...wait) => ({ shuffle: true, start: 'p', steps: [['p', 'a', 'V1'], ['p', 't'], ...wait, ['q', 'i'], ['r', 'c', 'V2']], order: wait.length ? [4, 0, 1, 3] : [3, 0, 1, 2],
    on: { 'p.t': then('q', 1500, { nav }), 'q.i': then('r', 1500) },
    screens: { p: form(item('a', ''), memo, next('t')), q: form(item('b', ''), next('i')) + p(text), r: title + form(item('c', 'p2'), next('u')) } });
  await each([
    ...[['a heading', title + one, title + one], ['only a name', calls('山田') + one, calls('佐藤') + one]].map(([name, r0, r]) => ['118-2 ' + name,
      { screens: { p: entry, q, r0, r }, steps: [['p', 't'], until(text), ['q', 'i'], ['r0', 'c']], on: { 'p.t': then('q', 1500), 'q.i': then('r', 1500) } }, 'p.t q.i r.c']),
    ['118-2 a field', fields(false, until(text)), 'p.a=V1 p.t q.i r.c=V2'],
    ['118-6 a field, another document, no wait', fields(true), 'p.a=V1 p.t q.i r.c=V2'],
  ]);
});

test('a text that comes too early lets nothing be pressed while nothing new is shown (#118)', async () => {
  const text = '登録しました', only = '次だけ', one = form(button('c')), all4 = form(memo, button('c'));
  const early = (e0, e, k0, k, wait, more) => ({ screens: { e0, e, k0, k, z: done, busy: form(button('t')) + p(text) }, start: 'e', steps: [['e0', 't'], until(wait), ['k0', 'c']], on: { 'e.t': then('k', 1500), 'k.c': then('z') }, ...more });
  const busy = { on: { 'e.t': then('k', 1500, { now: shows('busy') }), 'k.c': then('z') } }, both = ['山田', '佐藤'].map(who => h2('確認 ' + who + ' 様') + all4), names = ['山田', '佐藤'].map(calls);
  const right = [calls('山田') + one + p(only), calls('佐藤') + one + p(only)];
  await each([
    ['118-3A names on both screens', early(names[0] + entry, names[1] + entry, ...both, '登録'), 'e.t k.c'],
    ['118-3B a screen in between, only a name', early(entry, entry, names[0] + one, names[1] + one, text, busy), 'e.t k.c'],
    ['118-3B2 a screen in between, a heading', early(entry, entry, title + one, title + one, text, busy), 'e.t k.c'],
    ['118-3C the former one had news when it was chosen, only a name', early(news + entry, entry, names[0] + all4, names[1] + all4, '登録'), 'e.t k.c'],
    ['118-3C2 the same, a heading', early(news + entry, entry, title + all4, title + all4, '登録'), 'e.t k.c'],
    ['118-3b the text is written first', early(names[0] + entry, names[1] + entry, both[0] + p(only), both[1] + p(only), only), 'e.t k.c'],
    ['118-4 paused, and back on the former one', early(names[0] + entry, names[1] + entry, both[0] + p(only), both[1] + p(only), only, { pause: (page, draw) => draw(page, 'e') }), 'e.t', ['former-click', 3]],
    ['118 only a name, and the right text', early(entry, entry, ...right, only), 'e.t k.c'],
    ['118-3C the right text', early(news + entry, entry, names[0] + all4 + p(only), names[1] + all4 + p(only), only), 'e.t k.c'],
  ]);
});

test('a site of one screen takes two rows, and the ordinary ways to use a page do not stop (#118)', async () => {
  const key = (more) => field('k', { name: 'kw', words: '番号', ...more }), quantity = form(field('q', { name: 'qty', words: '数量' }), button('g'));
  const site = more => { const top = form(key(more), press('s', '検索')), r = top + h2('検索結果') + quantity; return { a: top, r, r2: r + p(text) }; }, text = '登録しました';
  const on = { 'a.s': then('r'), 'r.s': then('r'), 'r2.s': then('r'), 'r.g': then('r2') }, steps = [['a', 'k', 'V'], ['a', 's'], ['r', 'q', '5'], ['r', 'g']];
  const rows = (more, screens = site()) => ({ screens, start: 'a', steps, rows: 2, on, ...more });
  const top = site().a, person = who => top + calls(who) + quantity, row = 'a.k=V a.s r.q=5 r.g', twice = row + ' r2.k=V r2.s r.q=5 r.g';
  // Every page has the search, and it stays on the page of the details.
  const every = form(key(), press('s', '検索')), detail = every + h2('詳細') + form(memo, button('g'));
  const details = more => ({ screens: { a: every + h2('トップ'), r: detail, d: every + h2('完了') }, start: 'a', steps: [['a', 'k', 'V'], ['a', 's'], ['r', 'm', 'x'], ['r', 'g']], rows: 2, on: { 'a.s': then('r'), 'd.s': then('r'), ...more } });
  await each([
    ['A1 from the field to search', rows(), twice],
    ['A2 from the button to search', rows({ steps: steps.slice(1) }), 'a.s r.q=5 r.g r2.s r.q=5 r.g'],
    ['A3 a field with an id', rows({}, site({ id: 'kid' })), twice],
    ['A4 a wait at the end', rows({ steps: [...steps, until(text)] }), twice],
    ['A5 all chosen with the result', rows({ steps: steps.map(([, ...step]) => ['r', ...step]) }), twice],
    ['A7 a name with the result', rows({ steps: steps.map(([screen, ...step]) => [screen === 'r' ? 'r0' : screen, ...step]) }, { a: top, r0: person('山田'), r: person('佐藤'), r2: person('佐藤') + p(text) }), twice],
    ['N4 the details stay', details(), 'a.k=V a.s r.m=x r.g r.k=V r.s r.m=x r.g'],
    ['N5 another page comes', details({ 'r.g': then('d') }), 'a.k=V a.s r.m=x r.g d.k=V d.s r.m=x r.g'],
  ]);
  const A = form(memo, press('s', '検索'), button('b')), A2 = form(memo, field('r2', { name: 'row2', words: '明細' }), press('s', '検索'), button('b'));
  const same = (l, t, a, b, ms = 0, more) => ({ screens: { l, t, a, b }, start: 'a', steps: [['l', 's'], ['t', 'b']], on: { 'a.s': then('b', ms) }, ...more });
  const tabs = (first, second) => press('t1', '基本') + press('t2', '詳細') + (first ? form(field('x', { name: 'x', words: '氏名' })) : '') + (second ? form(field('y', { name: 'y', words: '住所' })) : '') + form(button('g'));
  const tab = chosen => ({ screens: { a: tabs(true, false), b: tabs(false, true) }, steps: [['a', 't2'], ['b', 'y', 'V'], [chosen, 'g']], on: { 'a.t2': then('b') } });
  const sum = who => calls(who) + form(field('m', { name: 'memo' }), press('k', '計算'), button('g'));
  const saved = words => form(press('v', words), button('g')), agree = usable => form(press('v', '同意'), usable ? button('g') : button('g').replace(' type', ' disabled type'));
  const lines = [form(field('m', { name: 'm1', words: 'あ' }), press('v', '＋')), form(field('m', { name: 'm1', words: 'あ' }), field('n', { name: 'm2', words: 'い' }), press('v', '＋'))];
  const step2 = (a, b, first, second) => ({ screens: { a, b }, steps: [['a', first], ['b', second]], on: { ['a.' + first]: then('b') } });
  const dialog = '<div role=dialog>' + title + press('o', 'はい') + '</div>', asks = form(memo, press('d', '確認'), button('g'));
  await each([
    ['F1 a name comes', same(A, calls('山田') + A, A, calls('佐藤') + A, 300), 'a.s b.b'],
    ['F1b a heading and a name come', same(A, title + calls('山田') + A, A, title + calls('佐藤') + A, 300), 'a.s b.b'],
    ['F2 nothing changes', same(A, A, A, A), 'a.s b.b'],
    ['F3c news only when the first was chosen', same(news + A, A, A, A), 'a.s b.b'],
    ['F5 a row is added', same(A, A2, A, A2, 300), 'a.s b.b'],
    ['C1 another tab of the page', tab('b'), 'a.t2 b.y=V b.g'], ['C2 chosen on the first tab', tab('a'), 'a.t2 b.y=V b.g'],
    ['C3 it is open already', { screens: { a: tabs(true, false), b: tabs(true, true) }, start: 'b', steps: [['a', 't2'], ['b', 'g']] }, 'b.t2 b.g'],
    ['D2 a sum, chosen for one person', { screens: { x: sum('山田'), a: sum('佐藤') }, start: 'a', steps: [['x', 'k'], ['x', 'g']] }, 'a.k a.g'],
    ['D4 the pressed button gets other words', step2(saved('保存'), saved('保存済み'), 'v', 'g'), 'a.v b.g'],
    ['D5 the button can be used from then on', step2(agree(false), agree(true), 'v', 'g'), 'a.v b.g'],
    ['D6 the second press was chosen with one more row (#92)', step2(...lines, 'v', 'v'), 'a.v b.v'],
    ['J1 older steps', { ...step2(form(press('s', '検索'), button('g')), h2('結果') + form(press('s', '検索'), button('g')), 's', 'g'), as: 'old' }, 'a.s b.g'],
    ['M1 a dialog opens and closes', { screens: { a: asks, b: asks + dialog }, steps: [['a', 'd'], ['b', 'o'], ['a', 'g']], on: { 'a.d': then('b'), 'b.o': then('a') } }, 'a.d b.o a.g'],
    ['M2 the same page as another document', { screens: { a: A }, steps: [['a', 's'], ['a', 'b']], on: { 'a.s': then('a', 300, { nav: true }) } }, 'a.s a.b'],
  ]);
  // Decided: chosen in two states of the page, it stops before the second step. Chosen in one, it does not.
  const stop = ['former-last-click', 2], none = A + p('該当なし'), found = calls('山田') + A;
  await each([
    ['F3 news when the first was chosen, and at the run', same(news + A, A, news + A, news + A), 'a.s', stop],
    ['F3b news only when the second was chosen', same(A, news + A, A, A), 'a.s', stop],
    ['F4 a result only when it was chosen', same(A, found, A, none), 'a.s', stop],
    ['F5b the first was chosen with one more row', same(A2, A, A, A2), 'a.s', stop],
    ['D1 a sum, chosen for two persons', { screens: { x: sum('山田'), y: sum('鈴木'), a: sum('佐藤') }, start: 'a', steps: [['x', 'k'], ['y', 'g']] }, 'a.k', stop],
    ['K1 F4 with a wait', same(A, found, A, none, 0, { steps: [['l', 's'], until('該当'), ['t', 'b']] }), 'a.s', ['former-last-click', 3]],
    ['K2 F4 with a field', same(A, found, A, none, 0, { steps: [['l', 's'], ['t', 'm', 'V']] }), 'a.s', ['former-last-input', 2]],
    ['K3 F3 with a field', { screens: { l: news + A, t: A }, steps: [['l', 's'], ['t', 'm', 'V']] }, 'l.s', ['former-last-input', 2]],
  ]);
});

test('the same person in two rows of a site of one screen: it stops where only the name tells the result, as a slow search looks the same (#118)', async () => {
  const find = press('s', '検索'), A = form(memo, find, button('b')), of = (who, html = A) => calls(who) + html, stop = ['former-last-click', 3];
  // a: before the first search. b, c: the result of the first and of the second row. The search is chosen on "first".
  const rows = (second, ms, { first = 'l', result = of, before = A, ...more } = {}) => ({ screens: { l: before, t: result('山田'), a: before, b: result('佐藤'), c: result(second) }, start: 'a',
    steps: [[first, 'm', 'V'], [first, 's'], ['t', 'b']], rows: 2, on: { 'a.s': then('b'), 'b.s': then('c', ms) }, ...more });
  const one = 'a.m=V a.s b.b', same = one + ' b.m=V b.s', both = same + ' c.b';
  await each([
    ['the same person', rows('佐藤', 0), same, stop],
    ['the same person, slow', rows('佐藤', 1500), same, stop],
    ['the same person is there before the first row', rows('佐藤', 0, { start: 'b' }), 'b.m=V b.s', stop],
    ['another person, slow: not sent for the former one', rows('鈴木', 1500), both],
    ['a heading that is always there with a result', rows('佐藤', 0, { result: who => h2('検索結果') + of(who) }), both],
    ['the button comes with the result', rows('佐藤', 0, { before: form(memo, find) }), both],
    ['the first screen comes back after each row', rows('佐藤', 0, { on: { 'a.s': then('b'), 'b.b': then('a') } }), one + ' ' + one],
    // This remains, so that the README does not propose it here: chosen on one screen, nothing tells the former person apart.
    ['both chosen with a result, another person, slow', rows('鈴木', 1500, { first: 't' }), same + ' b.b'],
  ]);
});

test('a slow search on one screen may still be sent for the former person: what remains, and what the README tells to do there (#118)', async () => {
  const find = (words = '検索') => press('s', words), A = form(memo, find(), button('b')), result = who => h2('検索結果') + calls(who) + A, name = who => calls(who) + A;
  // The worker counts its seconds by Date.now(): one of them is ten here, and the slow search takes 1.5.
  const pause = { mode: 'seconds', seconds: 1 }, text = wait => [until(wait)];
  const rows = (show, { first = 'l', wait = [], now, count = 2, ms = 1500 } = {}) => {
    const people = ['佐藤', '鈴木', '田中'].slice(0, count), screens = { l: A, t: show('山田'), a: A }, on = { 'a.s': then('r0') };
    people.forEach((who, i) => {
      screens['r' + i] = show(who);
      // While it searches: the former person, and other words on the button.
      screens['w' + i] = show(who).replace('検索</button>', '検索中…</button>');
      if (i + 1 < count) on['r' + i + '.s'] = then('r' + (i + 1), ms, now && { now: shows('w' + i) });
    });
    return { screens, start: 'a', steps: [[first, 'm', 'V'], [first, 's'], ...wait, ['t', 'b']], rows: count, on };
  };
  const right = 'a.m=V a.s r0.b r0.m=V r0.s r1.b';
  await each([
    // The heading was there before the press too, and still counts as something of the next screen.
    ['A-1 a heading that stays, three rows: the first person is sent three times', rows(result, { count: 3, ms: 5000 }), 'a.m=V a.s r0.b r0.m=V r0.s r0.b r0.m=V r0.s r0.b'],
    ['A-1 a wait for that heading', rows(result, { wait: text('検索結果') }), 'a.m=V a.s r0.b r0.m=V r0.s r0.b'],
    ['A-1 some seconds', rows(result, { wait: [pause] }), right],
    ['A-2 the button gets other words', rows(name, { now: true }), 'a.m=V a.s r0.b r0.m=V r0.s w0.b'],
    ['A-2 some seconds', rows(name, { now: true, wait: [pause] }), right],
    ['A-3 both chosen with a result', rows(name, { first: 't' }), 'a.m=V a.s r0.b r0.m=V r0.s r0.b'],
    ['A-3 some seconds', rows(name, { first: 't', wait: [pause] }), right],
    ['only plain words differ, some seconds', rows(who => A + p(who + ' 様'), { wait: [pause] }), right],
    ['older steps, some seconds', { ...rows(name, { wait: [pause] }), as: 'old' }, right],
    ['the same person, some seconds: it still stops', { ...rows(name, { wait: [pause] }), on: { 'a.s': then('r0') } }, 'a.m=V a.s r0.b r0.m=V r0.s', ['former-last-click', 4]],
  ]);
  // Only the second step was chosen with news, and news is there before and after the press: also within one row.
  // Chosen again on the one screen with news and a name, nothing is left to compare.
  const again = (...wait) => { const { screens, on } = told(news); return { screens, on, start: 'a', steps: [['t', 's'], ...wait, ['t', 'b']] }; };
  const told = chosen => ({ screens: { l: chosen + A, t: news + name('山田'), a: news + A, r: news + name('佐藤') }, start: 'a', steps: [['l', 's'], ['t', 'b']], on: { 'a.s': then('r', 1500) } });
  // Two screens, where the next one has all of the former one.
  const less = words => form(press('i', words), button('b')), printed = (...wait) => ({ screens: { q: less('印刷'), busy: less('印刷中…'), r: title + form(print, button('c')) + p('次だけ') },
    steps: [['q', 'i'], ...wait, ['r', 'c']], on: { 'q.i': then('r', 1500, { now: shows('busy') }) } });
  // A row of the list is taken away: chosen from two to one, done from three to two.
  const list = n => form(...['あ', 'い', 'う'].slice(0, n).map((words, i) => field('n' + i, { name: 'item' + i, words })), press('d', '行を削除'), button('g'));
  const less1 = (first, second) => ({ screens: { x: list(first), y: list(second), a: list(3), b: list(2) }, start: 'a', steps: [['x', 'd'], ['y', 'g']], on: { 'a.d': then('b') } });
  await each([
    ['A-1 news when the second was chosen, and all the time at the run', told(''), 'a.s a.b'],
    ['A-1 both chosen with news', told(news), 'a.s r.b'],
    ['A-1 both chosen with news and a name', again(), 'a.s a.b'],
    ['A-1 both chosen with news and a name, some seconds', again(pause), 'a.s r.b'],
    ['A-2 two screens', printed(), 'q.i busy.b'],
    ['A-2 two screens, a wait for a text of the next one', printed(...text('次だけ')), 'q.i r.c'],
    ['a row is taken away, chosen in two states', less1(2, 1), 'a.d', ['former-last-click', 2]],
    ['a row is taken away, chosen in one state', less1(2, 2), 'a.d b.g'],
  ]);
});

test('screens of more than 256 traits are compared by what was kept of both (#118)', async () => {
  const many = n => Array.from({ length: n }, (_, i) => press('z' + i, '明細' + i)).join(''), one = form(print, button('c'));
  const three = form(...['あ', 'い', 'う'].map((words, i) => field('a' + i, { name: 'a' + i, words })), print, button('b')), A = form(memo, press('s', '検索'), button('b'));
  const left = (n, q, r0, r) => ({ screens: { q: many(n) + q, r0: many(n) + r0, r: many(n) + r }, start: 'q', steps: [['q', 'i'], ['r0', 'c']], on: { 'q.i': then('r', 1500) } });
  const names = n => left(n, form(print, button('b')), calls('山田') + one, calls('佐藤') + one), fields = n => left(n, three, one, one);
  await each([
    ['G1 a heading', left(270, form(field('m', { name: 'b', words: '住所' }), print, button('b')), title + form(button('c')), title + form(button('c'))), 'q.i r.c'],
    ['G2 only a name', names(270), 'q.i r.c'], ['G3 three fields', fields(270), 'q.i r.c'],
    ...[255, 262, 300, 400].flatMap(n => [
      ['G4 F1, ' + n, { screens: { l: many(n) + A, t: many(n) + calls('山田') + A, a: many(n) + A, b: many(n) + calls('佐藤') + A }, start: 'a', steps: [['l', 's'], ['t', 'b']], on: { 'a.s': then('b') } }, 'a.s b.b'],
      // Of 400 the name is not among the numbers that were kept: this one remains.
      ['G5 only a name, ' + n, names(n), n === 400 ? 'q.i q.b' : 'q.i r.c'],
      ['G6 three fields, ' + n, fields(n), 'q.i r.c']]),
  ]);
});

test('what is known to remain after the last click is compared: the README tells what to do there (#118)', async () => {
  const same = id => [form(field('m', { name: 'b', words: '住所' }), print, button('b', { id })), title + form(button('c', { id }))], [q, r] = same('reg'), text = '登録しました';
  const less = form(print, button('b')), more = title + form(print, button('c')), busy = h2('処理中'), later = { 'q.i': then('r', 1500, { now: shows('busy') }) };
  const middle = { 'e.t': then('k', 1500, { now: shows('busy') }), 'k.c': then('z') };
  await each([
    ['B1 both buttons have one id', { screens: { q, r }, steps: [['q', 'i'], ['r', 'c']], on: { 'q.i': then('r', 1500) } }, 'q.i q.b'],
    ['B2 both fields have one id', { screens: { q: form(field('b', { id: 'n' }), press('i', '次へ')), r: title + form(field('c', { id: 'n' }), press('x', '次へ')) }, steps: [['q', 'i'], ['r', 'c', 'V']], on: { 'q.i': then('r', 1500) } }, 'q.i q.b=V'],
    ['118-1 a heading while it works, and the next one has all of the former one', { screens: { q: less, busy: busy + less, r: more }, steps: [['q', 'i'], ['r', 'c']], on: later }, 'q.i busy.b'],
    ['P1 the same with a wait for a text of the next one', { screens: { q: less, busy: busy + less, r: more + p('次だけ') }, steps: [['q', 'i'], until('次だけ'), ['r', 'c']], on: later }, 'q.i r.c'],
    ['118-3 a heading while it works, and the text comes with it', { screens: { e: entry, busy: busy + form(button('t')) + p(text), k0: calls('山田') + form(button('c')), k: calls('佐藤') + form(button('c')), z: done }, steps: [['e', 't'], until(text), ['k0', 'c']], on: middle }, 'e.t busy.t'],
    ['118-5 a button of the last screen that no step means', { screens: { p: entry, q: form(field('v', { name: 'reason', words: '理由' }), print), r: title + form(button('b')) }, steps: [['p', 't'], ['q', 'v', 'V'], ['q', 'i']], rows: 2, on: { 'p.t': then('q', 1500), 'q.i': then('r', 1500) } }, 'p.t q.v=V q.i r.b', ['missing', 2]],
  ]);
});

test('between two rows a text that was waited for is believed, as before: nothing more is compared (#118)', async () => {
  const text = '登録する人', words = p(text), named = (who, html) => calls(who) + html + words, item = (cls, id) => form(field(cls, { id, name: 'n' }), ...(cls === 'a' ? [memo] : []), press(cls + 'n', '次へ'));
  // The last step waits for a text that the last screen has too, and only names tell the screens apart: the first
  // step of the next row is done on the last screen. A text that only the screen after it has is what helps.
  const first = (who, sure) => named(who, form(memo, button('t'))) + sure, last = who => h2('確認 ' + who + ' 様') + form(memo, button('c')) + words;
  const rows = (wait, sure = '', on) => ({ screens: { e0: first('山田', sure), e1: first('佐藤', sure), k0: last('山田'), k: last('佐藤') }, steps: [['e0', 't'], until(text), ['k0', 'm', 'V'], ['k0', 'c'], until(wait)], rows: 2, start: 'e1',
    on: { 'e1.t': then('k', 300), ...on } });
  const line = 'e1.t k.m=V k.c';
  const fields = { shuffle: true, screens: { e: item('a', '') + words, k0: named('山田', item('c', 'p2')), k: named('佐藤', item('c', 'p2')) }, start: 'e',
    steps: [['e', 'a', 'V1'], ['e', 'an'], until(text), ['k0', 'c', 'V2'], ['k0', 'cn'], until(text)], order: [3, 4, 0, 1], rows: 2, on: { 'e.an': then('k', 300) } };
  await each([
    ['a text of both screens', rows(text), line + ' k.c', ['former-last-input', 3]],
    ['a text of the screen after it', rows('次の人', p('次の人'), { 'k.c': then('e1', 2500) }), line + ' ' + line],
    // The last screen goes back late, and has a button with the words of the first step that no step means. Until 0.9.6 that
    // one was pressed without the wait; now the last screen has some time to go (#116).
    ...[[], [until('最初だけ')]].map(wait => ['a button of the last screen, ' + wait.length + ' waits', { screens: { p: entry + p('最初だけ'), r: h2('結果') + form(field('v', { name: 'reason', words: '理由' }), button('b')) + '<a class=w>戻る</a>' },
      steps: [['p', 't'], ['r', 'v', 'V'], ['r', 'w'], ...wait], rows: 2, on: { 'p.t': then('r'), 'r.w': then('p', 1500) } }, 'p.t r.v=V r.w p.t r.v=V r.w']),
    ['a field', fields, 'e.a=V1 e.an k.c=V2 k.cn k.c=V1 k.cn', ['former-input', 4]],
  ]);
});

// ---- Between two rows: the way back, and where the next row begins (#116) ----
const back = '<a class=w>一覧へ戻る</a>', entered = form(memo, press('n', '次へ')), sent = title + form(button('c')) + back, over = h2('登録完了') + back, thanks = '登録しました';
const once = 'e.m=V e.n k.c', reg = (ms, home, more = {}) => ({ screens: { e: entered, k: sent, res: over, plain: sent + p(thanks), head: sent + h2(thanks), busy: h2('処理中') + sent }, start: 'e',
  steps: [['e', 'm', 'V'], ['e', 'n'], ['k', 'c'], ...(more.wait ?? [])], rows: 2, home, ...more, on: { 'e.n': then('k', 100), 'k.c': then('res', ms), ...Object.fromEntries(['res', 'k', 'plain', 'head', 'busy'].map(name => [name + '.w', then('e', 100)])), ...more.on } });
const withId = scene => ({ ...scene, screens: Object.fromEntries(Object.entries(scene.screens).map(([name, html]) => [name, html.replace('class=w', 'class=w id=ow')])) });
const stays = { on: { 'k.c': {} } }, says = { on: { 'k.c': then('plain', 300) } };

test('the way back is not used while the screen of the last click is still there, for some seconds (#116)', async () => {
  const chosen = { 'on the confirm screen': ['k', 'w'], 'on the last screen': ['res', 'w'] };
  await each([
    ...Object.entries(chosen).flatMap(([name, home]) => [300, 1200, 2500, 4500].map(ms => ['chosen ' + name + ', ' + ms, reg(ms, home), once + ' res.w ' + once])),
    ['another document', reg(0, ['k', 'w'], { on: { 'k.c': then('res', 1200, { nav: true }) } }), once + ' res.w ' + once],
    ['a heading while it works', reg(0, ['k', 'w'], { on: { 'k.c': then('res', 2500, { now: shows('busy') }) } }), once + ' res.w ' + once],
    ['the button goes first', reg(0, ['k', 'w'], { screens: { e: entered, k: sent, less: title + back, res: over }, on: { 'k.c': then('res', 2500, { now: shows('less') }) } }), once + ' res.w ' + once],
    ['plain words tell it', reg(0, ['k', 'w'], says), once + ' plain.w ' + once],
    ['a heading tells it', reg(0, ['head', 'w'], { on: { 'k.c': then('head', 300) } }), once + ' head.w ' + once],
    ['older steps', { ...reg(2500, ['k', 'w']), as: 'old' }, once + ' res.w ' + once],
    ['from a file', { ...reg(2500, ['k', 'w']), as: 'json' }, once + ' res.w ' + once],
    ['the way back has an id of its own', withId(reg(2500, ['k', 'w'])), once + ' res.w ' + once],
    ['opened again', reg(1500, 'open'), once + ' open ' + once],
    // Nothing changes: the way back is used after that time, as before.
    ['it stays', reg(0, ['k', 'w'], stays), once + ' k.w ' + once],
    ['it stays, older steps', { ...reg(0, ['k', 'w'], stays), as: 'old' }, once + ' k.w ' + once],
    ['it stays, opened again', reg(0, 'open', stays), once + ' open ' + once],
    // The way back is only on the last screen: it came, so nothing more is waited for.
    ['the confirm screen has no way back', reg(2500, ['res', 'w'], { screens: { e: entered, k: title + form(button('c')), res: over } }), once + ' res.w ' + once],
  ]);
  const { waits } = await run(reg(2500, ['k', 'w']));
  assert.equal(waits, true, 'the panel is told what is waited for');
});

test('chosen on the last screen, and that one does not come: the run stops before the way back and tells why (#116)', async () => {
  const stop = ['former-back', 0], who = name => calls(name) + form(button('c')) + back, named = (home, step = 'k0', ...wait) => reg(0, home, { screens: { e: entered, k0: who('山田'), k1: who('佐藤'), k: who('鈴木') },
    steps: [['e', 'm', 'V'], ['e', 'n'], [step, 'c'], ...wait], on: { 'e.n': then('k', 100), 'k.c': {}, 'k.w': then('e', 100) } });
  await each([
    ['it stays', reg(0, ['res', 'w'], stays), once, stop],
    ['it stays, from a file', { ...reg(0, ['res', 'w'], stays), as: 'json' }, once, stop],
    ['it comes later than the time to wait', reg(7000, ['res', 'w']), once + ' res.w ' + once],
    ['as before: an id of its own is not compared', withId(reg(0, ['res', 'w'], stays)), once + ' k.w ' + once],
    ['as before: older steps', { ...reg(0, ['res', 'w'], stays), as: 'old' }, once + ' k.w ' + once],
    ['a heading of an error is added', reg(0, ['res', 'w'], { screens: { e: entered, k: sent, res: over, bad: sent + h2('登録できません') }, on: { 'k.c': then('bad', 300) } }), once, stop],
    // Something of the confirm screen is gone, and the last screen has nothing but a name of its own: it did come.
    ['the last screen has another name than when the way back was chosen', reg(0, ['r1', 'w'], { screens: { e: entered, k0: title + who('山田'), k: title + who('鈴木'), r1: calls('佐藤') + p(thanks) + back, r: calls('鈴木') + p(thanks) + back },
      steps: [['e', 'm', 'V'], ['e', 'n'], ['k0', 'c']], on: { 'k.c': then('r', 300), 'r.w': then('e', 100) } }), once + ' r.w ' + once],
    // What the panel and the README tell to do: the last click and then the way back, both on the screen that is there.
    ['both chosen on the screen that stays', reg(0, ['k', 'w'], stays), once + ' k.w ' + once],
    ['only the way back, and a name is the difference', named(['k1', 'w']), once, stop],
    ['both, and a name', named(['k1', 'w'], 'k1'), once + ' k.w ' + once],
    ['opened again instead', { ...named('open'), home: 'open' }, once + ' open ' + once],
    ['a wait for the words that tell it', reg(0, ['res', 'w'], { ...says, wait: [until(thanks)] }), once + ' plain.w ' + once],
    ['the text of a success', reg(0, ['res', 'w'], { ...says, mark: thanks }), once + ' plain.w ' + once],
    // The screen changed, only not to the very one where the way back was chosen: no stop.
    ['another name in the heading that tells it', reg(0, ['last', 'w'], { screens: { e: entered, k: sent, last: sent + calls('山田'), now: sent + calls('佐藤') }, on: { 'k.c': then('now', 300), 'now.w': then('e', 100) } }), once + ' now.w ' + once],
  ]);
});

test('nothing is waited for once a text told it, and the time that rows take has a limit (#116)', async () => {
  // How long the second row took to do something, by the clock of the page.
  const gap = async (name, scene, least, most) => {
    const { gaps, code } = await run(scene);
    assert.equal(code, undefined, name);
    assert(gaps[1] >= least && gaps[1] <= most, name + ': ' + gaps[1]);
  };
  const quick = [0, 4500], slow = [4900, 9000], early = { ...stays, wait: [until('確認')] };
  await gap('the last screen comes', reg(0, ['k', 'w']), ...quick);
  await gap('it stays', reg(0, ['k', 'w'], stays), ...slow);
  await gap('it stays, opened again', reg(0, 'open', stays), ...slow);
  await gap('plain words', reg(0, ['k', 'w'], says), ...slow);
  await gap('plain words, a wait for them', reg(0, ['k', 'w'], { ...says, wait: [until(thanks)] }), ...quick);
  await gap('plain words, opened again, a wait for them', reg(0, 'open', { ...says, wait: [until(thanks)] }), ...quick);
  await gap('plain words, the text of a success', reg(0, ['k', 'w'], { ...says, mark: thanks }), ...quick);
  await gap('plain words, opened again, the text of a success', reg(0, 'open', { ...says, mark: thanks }), ...quick);
  await gap('a heading where the way back was chosen', reg(0, ['head', 'w'], { on: { 'k.c': then('head') } }), ...quick);
  await gap('a wait before the last click does not count', reg(0, ['k', 'w'], { ...stays, steps: [['e', 'm', 'V'], ['e', 'n'], until('確認'), ['k', 'c']] }), ...slow);
  await gap('a wait for a text of the confirm screen is believed', reg(0, ['k', 'w'], early), ...quick);
  await gap('some seconds tell nothing', reg(0, ['k', 'w'], { ...stays, wait: [{ mode: 'seconds', seconds: 1 }] }), ...slow);
  // The text of a success did not come: the row needs a look, and the screen may still be on its way.
  const late = reg(3500, ['k', 'w'], { mark: '登録完了', onward: true });
  await each([['the text of a success comes too late', late, once + ' res.w ' + once]]);
  await gap('the text of a success does not come', reg(0, ['k', 'w'], { ...stays, mark: thanks, onward: true }), ...slow);
  // A site of one screen, and pages that have the search everywhere.
  const find = form(field('k', { name: 'kw', words: '番号' }), press('s', '検索')), quantity = form(field('q', { name: 'qty', words: '数量' }), button('g')), result = find + h2('検索結果') + quantity;
  const site = more => ({ screens: { a: find, r: result }, start: 'a', steps: [['a', 'k', 'V'], ['a', 's'], ['r', 'q', '5'], ['r', 'g']], rows: 2, on: { 'a.s': then('r') }, ...more });
  await gap('A1 one screen', site(), 0, 3000);
  await gap('A5 all chosen with the result', site({ steps: [['r', 'k', 'V'], ['r', 's'], ['r', 'q', '5'], ['r', 'g']] }), 0, 3000);
  await gap('A9 one screen, opened again', site({ home: 'open' }), ...quick);
  const top = find + h2('トップ'), pages = more => site({ screens: { a: top, r: result, d: find + h2('完了') }, ...more });
  await gap('N5 a last page', pages({ on: { 'a.s': then('r'), 'd.s': then('r'), 'r.g': then('d') } }), 0, 3000);
  await gap('N4 the details stay', pages(), ...slow);
  // With a way back the first target must stay for a moment. It did, while it was waited for.
  const { between } = await run(pages({ home: 'open' }));
  assert.deepEqual([...new Set(between)], ['former-last-input']);
  await gap('N4 with a wait at the end', pages({ screens: { a: top, r: result, d: result + p(thanks) }, on: { 'a.s': then('r'), 'r.g': then('d') }, steps: [...site().steps, until(thanks)] }), 0, 3000);
  // The first target has an id of its own, on every page (C1).
  const own = scene => ({ ...scene, screens: Object.fromEntries(Object.entries(scene.screens).map(([name, html]) => [name, html.replace('class=k', 'class=k id=kid')])) });
  await each([['its own id, a last page that comes late', own(pages({ on: { 'a.s': then('r'), 'd.s': then('r'), 'r.g': then('d', 3000) } })), 'a.k=V a.s r.q=5 r.g d.k=V d.s r.q=5 r.g']]);
  // So it is with radio buttons, by the id of their form.
  const group = '<form id=way>' + ['甲', '乙'].map(words => '<label><input type=radio name=g class=k>' + words + '</label>').join('') + press('s', '検索') + '</form>', chosen = (html, more = '') => group + h2(html) + more;
  await each([['the id of a form', { screens: { a: chosen('トップ'), r: chosen('検索結果', quantity), d: chosen('完了') }, start: 'a', steps: [['a', 'k', '甲'], ['a', 's'], ['r', 'q', '5'], ['r', 'g']], rows: 2,
    on: { 'a.s': then('r'), 'd.s': then('r'), 'r.g': then('d', 3000) } }, 'a.k a.s r.q=5 r.g d.k d.s r.q=5 r.g']]);
  await gap('its own id, the details stay', own(pages()), ...slow);
  await gap('its own id, one screen', own(site()), 0, 3000);
  // All of the confirm screen stays and something is added, and the row ends with a field.
  const more = sent + h2('受付') + field('x', { name: 'note', words: '控え' });
  await gap('more on the same screen, a field at the end', reg(0, ['k', 'w'], { screens: { e: entered, k: sent, more }, steps: [['e', 'm', 'V'], ['e', 'n'], ['k', 'c'], ['more', 'x', 'V']], on: { 'k.c': then('more'), 'more.w': then('e', 100) } }), ...slow);
  await gap('the first step was chosen with news', site({ screens: { a: news + find, r: result, b: find }, start: 'b', on: { 'b.s': then('r') } }), ...slow);
});

test('the next row does not begin on the last screen of the former one while that may still go (#116)', async () => {
  const first = h2('入力') + form(memo, button('t')), rest = (...parts) => h2('結果') + form(...parts) + '<a class=w>戻る</a>', other = field('z', { name: 'zz', words: '区分' });
  const end = (p, r, steps, on) => ({ screens: { p, r }, steps, rows: 2, on: { 'p.t': then('r'), 'r.w': then('p', 1500), ...on } });
  const line = 'p.t r.z=V r.w', steps = [['p', 't'], ['r', 'z', 'V'], ['r', 'w']], fields = [['p', 'm', 'V'], ['p', 't'], ['r', 'w']], none = form(button('t'));
  // The last screen of these has a button with the words of the first step, that no step means.
  const three = (more = {}) => ({ screens: { p: entry + p('最初だけ'), q: form(field('v', { name: 'reason', words: '理由' }), print), r: title + form(button('b')) + '<a class=w>戻る</a>' }, steps: [['p', 't'], ['q', 'v', 'V'], ['q', 'i'], ...(more.last ?? [])], rows: 2,
    on: { 'p.t': then('q'), 'q.i': then('r'), 'r.w': then('p', 1500) }, ...more }), row = 'p.t q.v=V q.i', leave = ['r', 'w'], sure = until('最初だけ', 20);
  await each([
    ['N1 a button', end(first, rest(other, button('b')), steps), line + ' ' + line],
    ['N2 a field', end(first, rest(memo, press('b', '保存')), fields), 'p.m=V p.t r.w p.m=V p.t r.w'],
    ['N1 another document', end(first, rest(other, button('b')), steps, { 'r.w': then('p', 1500, { nav: true }) }), line + ' ' + line],
    ['N3 the first screen has nothing of its own: as before', end(none, rest(other, button('b')), steps), line + ' r.b r.z=V r.w'],
    ['N3 with a wait', end(none + p('最初だけ'), rest(other, button('b')), [...steps, sure]), line + ' ' + line],
    // It goes on where it was possible before, and does not stop: this remains.
    ['N1 it stays', end(first, rest(other, button('b')), steps, { 'r.w': {} }), line + ' r.b r.z=V r.w'],
    ['118-5 no click leads back', three(), row + ' r.b', ['missing', 2]],
    ['P2 a way back is not looked for where the first step is found', three({ home: ['r', 'w'] }), row + ' r.b', ['missing', 2]],
    // What the README tells to do.
    ['P3 a click that leads back at the end', three({ last: [leave] }), row + ' r.w ' + row + ' r.w'],
    // The confirm screen has it too, with an id: it is taken there, right after the send button, without a wait before it.
    ...[[], [until('登録完了')]].map(wait => ['P3 also on the confirm screen, ' + wait.length + ' waits', withId(reg(1500, undefined, { steps: [['e', 'm', 'V'], ['e', 'n'], ['k', 'c'], ...wait, ['res', 'w']], rows: 1 })), once + (wait.length ? ' res.w' : ' k.w')]),
    ['P3 later than the time to wait', three({ last: [leave], on: { ...three().on, 'r.w': then('p', 8000) } }), row + ' r.w r.b', ['missing', 2]],
    ['P3 later, with a wait', three({ last: [leave, sure], on: { ...three().on, 'r.w': then('p', 8000) } }), row + ' r.w ' + row + ' r.w'],
    ['P3 the text of a success is looked for after that click', three({ last: [leave], mark: '確認', on: { ...three().on, 'r.w': then('p', 300) } }), row + ' r.w', ['mark', 4]],
  ]);
});

test('what is known to remain between two rows (#116)', async () => {
  // Much later than the time to wait. The second row sends about 7 seconds after the first one did: the last screen of the first
  // row must not come just then, or whether that button is still there depends on the load of the computer.
  const late = 15000;
  const news2 = news + over;
  const find = form(field('k', { name: 'kw', words: '番号' }), press('s', '検索')), found = 'a.k=V a.s r.q=5 r.g';
  const everywhere = (own, how, ...wait) => ({ screens: { a: find + own, r: find + h2('検索結果') + form(field('q', { name: 'qty', words: '数量' }), button('g')), busy: find + h2('処理中'), d: find + h2('完了') }, start: 'a',
    steps: [['a', 'k', 'V'], ['a', 's'], ['r', 'q', '5'], ['r', 'g'], ...wait], rows: 2, on: { ...Object.fromEntries(['a', 'r', 'busy', 'd'].map(name => [name + '.s', then('r')])), 'r.g': then('d', 3000, how) } });
  const working = (how, ...wait) => reg(0, how === 'open' ? how : ['res', 'w'], { wait, screens: { e: entered, k: sent, busy: how === 'open' ? sent.replace('確認', '処理中') : sent.replace('登録</button>', '登録中…</button>'), res: over }, on: { 'k.c': then('res', 3000, { now: shows('busy') }) } });
  await each([
    ['E3 later than the time to wait, chosen on the confirm screen', reg(late, ['k', 'w']), once + ' k.w e.m=V e.n k.c'],
    ['E3 a wait helps', reg(7000, ['k', 'w'], { wait: [until('登録完了', 20)] }), once + ' res.w ' + once],
    ['E10 later than the time to wait, opened again', reg(late, 'open'), once + ' open ' + once],
    // The button gets other words, or the heading is another one while it works: the screen did change.
    ['other words on the button', working('back'), once + ' busy.w ' + once],
    ['another heading, opened again', working('open'), once + ' open ' + once],
    ['other words on the button, a wait helps', working('back', until('登録完了')), once + ' res.w ' + once],
    // Approved: only where all of the confirm screen stays is it a reason to stop, so that this one is left after that time.
    ['the button goes, and the last screen comes later than the time to wait', reg(0, ['res', 'w'], { screens: { e: entered, k: sent, less: title + back, res: over }, on: { 'k.c': then('res', late, { now: shows('less') }), 'less.w': then('e', 100) } }), once + ' less.w e.m=V e.n k.c'],
    ['an id of its own, later than the time to wait', withId(reg(late, ['res', 'w'])), once + ' k.w e.m=V e.n k.c'],
    ['an id of its own, a wait helps', withId(reg(7000, ['res', 'w'], { wait: [until('登録完了', 20)] })), once + ' res.w ' + once],
    // The search is on every page. The first one has nothing of its own, or all of the details go while it works.
    ...[[], [until('完了')]].flatMap(wait => [
      ['the first screen has nothing of its own, ' + wait.length + ' waits', everywhere('', {}, ...wait), found + (wait.length ? ' d' : ' r') + '.k=V' + (wait.length ? ' d' : ' r') + '.s r.q=5 r.g'],
      ['only that it works, ' + wait.length + ' waits', everywhere(h2('トップ'), { now: shows('busy') }, ...wait), found + (wait.length ? ' d' : ' busy') + '.k=V' + (wait.length ? ' d' : ' busy') + '.s r.q=5 r.g']]),
    ['the name of the person of whom the way back was chosen', reg(0, ['res', 'w'], { screens: { e: entered, k0: calls('山田') + sent, k: calls('佐藤') + sent, res: calls('佐藤') + over }, steps: [['e', 'm', 'V'], ['e', 'n'], ['k0', 'c']], on: { 'k.c': then('res', 3000) } }), once + ' k.w ' + once],
    // News on the last screen when the way back was chosen, and always at the run: it counts as something of the last screen.
    ['news that was there before', reg(4000, ['last', 'w'], { screens: { e: entered, k0: sent, k: news + sent, last: news2, res: news2 }, steps: [['e', 'm', 'V'], ['e', 'n'], ['k0', 'c']] }), once + ' k.w ' + once],
  ]);
  const { log } = await run(reg(1500, ['k', 'w'], { wait: [until('確認')] }));
  assert(log.startsWith(once + ' k.w'), 'E7 a wait for a text of the confirm screen: ' + log);
});

test('a pause between two rows adds no time and forgets nothing (#116)', async () => {
  const during = 'former-back', slow = reg(2500, ['k', 'w']);
  await each([
    ['paused while it waits', { ...slow, pause: () => {}, during }, once + ' res.w ' + once],
    // The user brings the first screen back.
    ['paused, and back on the first screen', { ...slow, pause: (page, draw) => draw(page, 'e'), during }, once + ' ' + once],
  ]);
  const { gaps, log } = await run({ ...reg(0, ['k', 'w'], stays), pause: () => {}, during });
  assert.equal(log, once + ' k.w ' + once);
  assert(gaps[1] < 9000, 'it is not waited for twice: ' + gaps[1]);
  // The same screen comes as another document: it has only what is left of that time.
  const again = await run(reg(0, ['k', 'w'], { on: { 'k.c': then('k', 4000, { nav: true }) } }));
  assert.equal(again.log, once + ' k.w ' + once);
  assert(again.gaps[1] > 4500 && again.gaps[1] < 7500, 'another document: ' + again.gaps[1]);
});

// ---- A wait for the value of the row (#121) ----
// One screen with a search, and a result that stays. brings: the thing that each search shows, one after the other, whatever is on
// screen; ms: how long it takes (each). keys: what is typed; values: what is waited for. busy: the screen while it searches.
const seek = form(field('m', { name: 'no', words: '番号' }), press('s', '検索'), button('b')), valueOf = (values, seconds = 5) => ({ mode: 'value', wait: values, seconds });
const headed = who => h2('検索結果') + h2(who + ' 様') + seek, named = who => h2(who + ' 様') + seek;
const found = ({ brings, keys = brings, values = brings, show = headed, ms = 1500, first = 'a', busy, more = {}, waits = [valueOf(values)], ...rest }) => () => {
  let count = 0;
  const screens = { a: seek, t: show('見本', -1), ...more }, search = { now: (page, el, draw) => {
    const n = count++, time = [ms].flat()[n] ?? [ms].flat().at(-1);
    if (n >= brings.length) return;
    if (busy && n) { screens['w' + n] = busy(show(brings[n - 1], n - 1), values[n]); draw(page, 'w' + n); }
    clock.setTimeout(() => draw(page, 'r' + n), time);
  } };
  brings.forEach((who, i) => { screens['r' + i] = show(who, i); });
  const on = Object.fromEntries([...Object.keys(screens), ...brings.map((_, i) => 'w' + i)].map(name => [name + '.s', search]));
  return { screens, start: 'a', rows: keys.length, steps: [[first, 'm', keys], [first, 's'], ...waits, ['t', 'b']], on, ...rest };
};
// What was sent, screen by screen, and how each row ended.
const sends = async scenes => {
  for (const [name, scene, log, ends] of scenes) {
    const got = await run(scene());
    assert.deepEqual([got.log.split(' ').filter(x => /\.(b|x)$/.test(x)).join(' '), got.ends.join(' ')], [log, ends], name);
  }
};
const ok = n => [Array.from({ length: n }, (_, i) => 'r' + i + '.b').join(' '), Array(n).fill('filled').join(' ')];
const people = ['佐藤', '鈴木', '田中'], twice = ['佐藤', '佐藤'], working = html => html.replace('検索</button>', '検索中…</button>');

test('a slow search on one screen: with a wait for the value of the row, each row is sent for its own thing (#121)', async () => {
  await sends([0, 1500, 4000].flatMap(ms => [
    ['1 a heading that stays, ' + ms, found({ brings: people, ms }), ...ok(3)],
    ['2 the button gets other words, ' + ms, found({ brings: people, ms, show: named, busy: working }), ...ok(3)],
    ['3 both chosen with a result, ' + ms, found({ brings: people, ms, show: named, first: 't' }), ...ok(3)],
  ]));
  const cells = (...all) => '<table><tr>' + all.map(x => '<td>' + x + '</td>').join('') + '</tr></table>';
  await sends([
    ['older steps', found({ brings: people, as: 'old' }), ...ok(3)],
    ['goods', found({ brings: ['ノート A4', 'ノート', '青りんご', 'りんご'], show: x => h2('検索結果') + p('品名：' + x) + seek }), ...ok(4)],
    ['a part of the former value', found({ brings: ['山田太郎', '山田'] }), ...ok(2)],
    ['two columns that are often the same, and a name', found({ brings: ['ノート', '鉛筆', '机'], show: (x, i) => h2('検索結果') + cells(1, i < 2 ? 1 : 2, x) + seek }), ...ok(3)],
    ['later than the limit', found({ brings: people, ms: [0, 9000], waits: [valueOf(people, 3)] }), 'r0.b', 'filled text'],
    ['nothing is found', found({ brings: ['佐藤', '×'], values: ['佐藤', '鈴木'], ms: 0 }), 'r0.b', 'filled text'],
    ['an empty value', found({ brings: ['佐藤', '田中'], keys: ['1', '2', '3'], values: ['佐藤', ' ', '田中'] }), 'r0.b r1.b', 'filled skipped filled'],
  ]);
});

test('what was there before the search does not count, except for the same thing in the row after it (#121)', async () => {
  const same = 'filled same', beside = (who, i) => headed(who) + p('担当：' + ['鈴木', '田中', '高橋'][Math.max(i, 0)]);
  const all = who => '<table><tr><td>佐藤</td></tr><tr><td>鈴木</td></tr></table>' + headed(who);
  await sends([0, 1500].flatMap(ms => [
    ['the same thing, only the name tells the result, ' + ms, found({ brings: twice, show: named, ms }), ms ? 'r0.b r0.b' : 'r0.b r1.b', 'filled filled'],
    ['the same thing, a heading, ' + ms, found({ brings: twice, ms }), ms ? 'r0.b r0.b' : 'r0.b r1.b', 'filled filled'],
    ['another one of the same name, ' + ms, found({ brings: twice, keys: ['1', '2'], ms }), 'r0.b', same],
    ['the same, only the name tells the result, ' + ms, found({ brings: twice, keys: ['1', '2'], show: named, ms }), 'r0.b', same],
    ['the same, by the number, ' + ms, found({ brings: twice, keys: ['1001', '1002'], values: ['1001', '1002'], show: (who, i) => headed(who) + p('番号：100' + (i + 1)), ms }), ...ok(2)],
  ]));
  // Sending shows words with the name, and then something else.
  const goesOn = (next, words) => () => {
    const scene = found({ brings: twice, more: { n: words + next } })();
    scene.on['r0.b'] = { now: (page, el, draw) => draw(page, 'n') };
    return scene;
  };
  await sends([
    ['the value stands beside the former one', found({ brings: ['佐藤', '鈴木'], show: beside }), ...ok(2)],
    ['the pages of a list', found({ brings: ['3', '1'], show: x => h2('検索結果') + p('番号：' + x) + p('1') + p('2') + p('3') + seek }), ...ok(2)],
    ['a list of all', found({ brings: ['佐藤', '鈴木'], show: all }), ...ok(2)],
    ['nothing but a list of all', found({ brings: ['佐藤', '鈴木'], show: () => all('見本') }), 'r0.b', same],
    ['it is there before the run', found({ brings: ['佐藤'], start: 'x', more: { x: headed('佐藤') } }), '', 'same'],
    // Every run begins anew: what is there is not taken for right.
    ['run one by one, two of one name', found({ brings: twice, keys: ['1', '2'], ms: [0, 1500], parts: [[0, 1], [1, 2]] }), 'r0.b', 'filled same'],
    ['stopped, and run again', found({ brings: [...twice, '佐藤'], keys: ['1', '2'], ms: [0, 9000, 9000], parts: [[0, 2], [1, 2]] }), 'r0.b', 'filled same same'],
    ['one by one, beside the former one', found({ brings: ['佐藤', '鈴木'], show: beside, ms: [0, 1500], parts: [[0, 1], [1, 2]] }), ...ok(2)],
    // The same thing again, but the screen went on after it was sent.
    ['the next one is shown after sending', goesOn(headed('鈴木'), p('登録しました：佐藤 様')), ...ok(2)],
    ['nothing is shown after sending', goesOn(h2('検索結果') + seek, p('登録しました：佐藤 様')), ...ok(2)],
    ['the row between them failed', found({ brings: ['佐藤', '鈴木', '佐藤'], keys: ['1', '2', '1'], onward: true, waits: [valueOf(['佐藤', '田中', '佐藤'], 3)] }), 'r0.b r2.b', 'filled text filled'],
  ]);
});

test('the value is read where the result is: not in a field of a step, also while that is closed (#121)', async () => {
  const inside = how => who => h2('検索結果') + form('<label>氏名 <input name=nm value=' + who + ' ' + how + '></label>') + seek;
  const closed = how => (html, next) => html.replace('name=no', 'name=no value=' + next + ' ' + how);
  await sends([
    ...['readonly', 'disabled'].flatMap(how => [
      ['a result in a field, ' + how, found({ brings: people, show: inside(how) }), ...ok(3)],
      ['the search is closed while it works, ' + how, found({ brings: ['1001', '1002'], show: x => h2('検索結果') + p('番号：' + x) + seek, busy: closed(how) }), ...ok(2)],
    ]),
    ['a field that can be written', found({ brings: ['佐藤'], show: inside('') }), '', 'text'],
  ]);
});

test('until the next click the value must stay; between two rows it tells nothing (#121)', async () => {
  const both = ['佐藤', '鈴木'], other = { x: headed('鈴木'), gone: h2('検索結果') + seek }, all = '<table><tr><td>佐藤</td></tr><tr><td>鈴木</td></tr></table>';
  await sends([
    ['paused while it waits', found({ brings: both, ms: 2500, pause: () => {} }), ...ok(2)],
    ...['x', 'gone'].map(name => ['paused, then ' + name, found({ brings: ['佐藤'], more: other, pause: (page, draw) => draw(page, name) }), '', 'gone']),
    ['paused, another one beside a list of all', found({ brings: ['佐藤'], more: { a: all + seek, x: all + headed('鈴木') }, show: who => all + headed(who), pause: (page, draw) => draw(page, 'x') }), '', 'gone'],
  ]);
  // The confirm screen shows the name too, and the way back is there: it is not used before the last screen comes.
  const confirms = who => title + p(who + ' 様') + form(button('b')) + back, screens = { e0: entered, e1: entered, e2: entered, t: confirms('見本') }, on = {};
  both.forEach((who, i) => {
    Object.assign(screens, { ['r' + i]: confirms(who), ['d' + i]: over + p(who + ' 様') });
    Object.assign(on, { ['e' + i + '.n']: then('r' + i, 300), ['r' + i + '.b']: then('d' + i, 2500), ['d' + i + '.w']: then('e' + (i + 1), 100), ['r' + i + '.w']: then('e' + (i + 1), 100) });
  });
  await sends([['a wait at the end', () => ({ screens, start: 'e0', rows: 2, on, home: ['t', 'w'], steps: [['e0', 'm', both], ['e0', 'n'], ['t', 'b'], valueOf(both)] }), ...ok(2)]]);
});

test('a wait for the value does not let a button of a former screen be pressed (#121)', async () => {
  // The entry screen shows the name too, and has a button with the words of the next one that no step means.
  const both = ['佐藤', '鈴木'], sum = field('q', { name: 'qty', words: '数量' }), entries = who => calls(who) + form(sum, press('k', '確認'), button('x'));
  const heading = who => calls(who) + title + form(sum, press('k', '確認'), button('b')), name = who => h2(who + ' 様の確認') + calls(who) + form(sum, press('k', '確認'), button('b'));
  const scene = (next, things, nav) => () => {
    const screens = { t: entries('見本'), u: next('見本'), e2: entries('次') }, on = {};
    things.forEach((who, i) => {
      Object.assign(screens, { ['e' + i]: entries(who), ['r' + i]: next(who) });
      on['e' + i + '.k'] = then('r' + i, 1500, { nav });
      on['r' + i + '.b'] = { now: (page, el, draw) => draw(page, 'e' + (i + 1)) };
    });
    return { screens, start: 'e0', rows: 2, on, steps: [['t', 'q', '5'], ['t', 'k'], valueOf(things), ['u', 'b']] };
  };
  await sends([
    ['the name is there already, and nothing new shows it', scene(heading, both), '', 'same'],
    ['another document', scene(heading, both, true), ...ok(2)], ['the same thing, another document', scene(heading, twice, true), ...ok(2)],
    ['only the name is new', scene(name, both), ...ok(2)], ['only the name is new, the same thing', scene(name, twice), ...ok(2)],
  ]);
  // A list, the details and a confirm screen, with a wait on each.
  const page = (words, who, ...parts) => h2(words) + '<table><tr><td>' + who + '</td></tr></table>' + form(...parts), look = form(field('m', { name: 'no', words: '番号' }), press('s', '検索'));
  const shown = who => ({ l: look + page('一覧', who, press('d', '詳細')), d: page('詳細', who, sum, press('k', '確認')), r: page('確認', who, button('b')) });
  for (const nav of [false, true]) for (const things of [both, twice]) await sends([['three screens', () => {
    const screens = { a0: look, a1: look, a2: look }, on = {};
    ['見本', ...things].forEach((who, i) => { for (const [key, html] of Object.entries(shown(who))) screens[key + (i ? i - 1 : 't')] = html; });
    for (const i of [0, 1]) Object.assign(on, { ['a' + i + '.s']: then('l' + i, 1500, { nav }), ['l' + i + '.d']: then('d' + i, 1500, { nav }), ['d' + i + '.k']: then('r' + i, 1500, { nav }), ['r' + i + '.b']: then('a' + (i + 1), 300, { nav }) });
    return { screens, start: 'a0', rows: 2, on, steps: [['a0', 'm', things], ['a0', 's'], valueOf(things), ['lt', 'd'], valueOf(things), ['dt', 'q', '5'], ['dt', 'k'], valueOf(things), ['rt', 'b']] };
  }, ...ok(2)]]);
});

test('the same thing twice counts only where all of the row before is there yet, and something was typed (#121)', async () => {
  const things = ['ノート', 'ノート'], list = (...all) => '<table>' + all.map(x => '<tr><td>' + x + '</td></tr>').join('') + '</table>', q = field('q', { name: 'qty', words: '数量' });
  // Sending goes on to the next thing, and a list of all stays. The value stands in a cell of its own, or as in the list.
  const goesOn = show => () => {
    const scene = found({ brings: things, show, more: { n: show('鉛筆') } })();
    scene.on['r0.b'] = { now: (page, el, draw) => draw(page, 'n') };
    return scene;
  };
  // Nothing is typed: a press shows the next one.
  const next = values => () => {
    const show = (who, i) => h2('受付') + p('氏名：' + who) + p('番号：' + (100 + i)) + form(press('s', '次へ')) + form(q, button('b')), on = { 'a.s': then('r0', 1500) }, screens = { a: form(press('s', '次へ')), t: show('見本', 9) };
    values.forEach((who, i) => { screens['r' + i] = show(who, i); if (i) on['r' + (i - 1) + '.s'] = then('r' + i, 1500); });
    return { screens, start: 'a', rows: values.length, on, steps: [['a', 's'], valueOf(values), ['t', 'q', '5'], ['t', 'b']] };
  };
  // All that the confirm screen shows is on the entry screen too, which has a button that no step means.
  const look = form(field('m', { name: 'no', words: '番号' }), press('s', '検索'));
  const part = values => () => {
    const entries = who => look + p('品名：' + who) + form(q, press('k', '確認'), press('x', '登録')), confirms = who => p('品名：' + who) + form(press('b', '登録')), screens = { t: entries('見本'), u: confirms('見本'), a0: look, a1: look, a2: look }, on = {};
    values.forEach((who, i) => { Object.assign(screens, { ['e' + i]: entries(who), ['r' + i]: confirms(who) });
      Object.assign(on, { ['a' + i + '.s']: then('e' + i, 300), ['e' + i + '.k']: then('r' + i, 1500), ['r' + i + '.b']: then('a' + (i + 1)) }); });
    return { screens, start: 'a0', rows: 2, on, steps: [['a0', 'm', values], ['a0', 's'], valueOf(values), ['t', 'q', '5'], ['t', 'k'], ['u', 'b']] };
  };
  // Two waits, with a press between them, on one screen.
  const twoWaits = (codes, names) => () => {
    const show = (code, who) => look + h2('検索結果') + p('番号：' + code) + p('品名：' + who) + form(press('d', '編集')), edits = (code, who) => show(code, who) + h2('編集') + form(button('b')), screens = { a: look, t: show('P-9', '見本'), u: edits('P-9', '見本') }, on = { 'a.s': then('l0', 300) };
    codes.forEach((code, i) => { Object.assign(screens, { ['l' + i]: show(code, names[i]), ['r' + i]: edits(code, names[i]) }); on['l' + i + '.d'] = then('r' + i); if (i) on['r' + (i - 1) + '.s'] = then('l' + i, 1500); });
    return { screens, start: 'a', rows: 2, on, steps: [['a', 'm', codes], ['a', 's'], valueOf(codes), ['t', 'd'], valueOf(names), ['u', 'b']] };
  };
  await sends([
    ['a list has it yet', goesOn(x => list('ノート', '鉛筆') + h2('検索結果') + p('品名：' + x) + seek), ...ok(2)],
    ['a list has it yet, written alike', goesOn(x => list('ノート', '鉛筆') + h2('検索結果') + list(x) + seek), ...ok(2)],
    ['nothing is typed, two of one name', next(twice), 'r0.b', 'filled same'], ['nothing is typed, other names', next(['佐藤', '鈴木']), ...ok(2)],
    ['the next screen is a part of the former one, the same thing', part(things), ...ok(2)], ['another thing', part(['ノート', '鉛筆']), ...ok(2)],
    ['another thing than searched for', found({ brings: ['ノート A4 方眼'], values: ['ノート A4'], show: x => h2('検索結果') + p('品名：' + x) + seek }), '', 'text'],
  ]);
  // The screen of the row before is right for the same thing, so that its button may be pressed before the search ends.
  for (const [codes, names] of [[['P-1', 'P-1'], things], [['P-1', 'P-2'], ['ノート', '鉛筆']]]) {
    const got = await run(twoWaits(codes, names)());
    assert.deepEqual(got.ends, ['filled', 'filled'], codes.join() + ' ' + got.log);
  }
});

test('a list of results and the details on one screen: a wait after the search and one before sending, as the README tells (#121)', async () => {
  const names = ['ノート', '鉛筆', '机'], codes = ['P-1', 'P-2', 'P-3'], look = form(field('m', { name: 'nm', words: '品名' }), press('s', '検索'));
  const scene = (waits, find, edit) => () => {
    const list = i => i === null ? '' : h2('検索結果') + '<table><tr><td>' + (names[i] ?? '見本') + '</td></tr></table>' + form(press('d', '編集'));
    const details = i => i === null ? '' : h2('詳細') + p('品番：' + (codes[i] ?? 'P-9')) + form(field('q', { name: 'qty', words: '数量' }), button('b'));
    const screens = {}, on = {}, all = [null, 0, 1, 2, 9];
    let left = null, right = null, count = 0;
    for (const i of all) for (const j of all) screens['l' + i + 'r' + j] = look + list(i) + details(j);
    const later = (page, draw, ms, work) => clock.setTimeout(() => { work(); draw(page, 'l' + left + 'r' + right); }, ms);
    for (const name of Object.keys(screens)) {
      on[name + '.s'] = { now: (page, el, draw) => { const i = count++; later(page, draw, find, () => { left = i; }); } };
      on[name + '.d'] = { now: (page, el, draw) => { const i = left; later(page, draw, edit, () => { right = i; }); } };
    }
    return { screens, start: 'lnullrnull', rows: 3, on, steps: [['lnullrnull', 'm', names], ['lnullrnull', 's'], ...(waits > 1 ? [valueOf(names)] : []), ['l9rnull', 'd'], valueOf(codes), ['l9r9', 'q', '5'], ['l9r9', 'b']] };
  };
  const right = ['l0r0.b l1r1.b l2r2.b', 'filled filled filled'];
  await sends([[1500, 0], [0, 1500], [1500, 1500]].map(([find, edit]) => ['search ' + find + ', details ' + edit, scene(2, find, edit), ...right]));
  await sends([['only the one before sending: it stops where the search is slow', scene(1, 1500, 0), 'l0r0.b', 'filled text']]);
});

test('what is known to remain with a wait for the value: the README tells which column to choose (#121)', async () => {
  const both = ['佐藤', '鈴木'], says = (html, next) => html + p('「' + next + '」を検索しています'), numbered = (who, i) => headed(who) + p('番号：100' + (i + 1)), numbers = ['1001', '1002'];
  await sends([
    ['the value is written before the result', found({ brings: both, busy: says }), 'r0.b w1.b', 'filled filled'],
    ['a column that only the result has', found({ brings: both, keys: ['1', '2'], busy: html => says(html, '2') }), ...ok(2)],
    ['two of one name, and words with it come late', found({ brings: twice, keys: ['1', '2'], busy: html => html + p('登録しました：佐藤 様') }), 'r0.b w1.b', 'filled filled'],
    ['nothing is found, and that says the value beside the former result', found({ brings: ['佐藤', '×'], values: both, show: (who, i) => who === '×' ? p('「鈴木」に一致するものはありません') + headed('佐藤') : headed(who) }), 'r0.b r1.b', 'filled filled'],
    // Sending shows the next thing, and one more line of what was sent, written like the result.
    ...[[], [{ mode: 'seconds', seconds: 1 }]].map(pause => ['the same thing, and the history grows, ' + pause.length, () => {
      const show = (who, ...sent) => h2('検索結果') + p(who) + seek + sent.map(x => p(x)).join(''), things = ['ノート', 'ノート'];
      const scene = found({ brings: things, show: who => show(who), more: { n: show('鉛筆', 'ノート') }, waits: [...pause, valueOf(things)] })();
      scene.on['r0.b'] = { now: (page, el, draw) => draw(page, 'n') };
      return scene;
    }, pause.length ? 'r0.b r1.b' : 'r0.b n.b', 'filled filled']),
    ['a column that is the same for all', found({ brings: both, values: ['一般', '一般'], show: who => headed(who) + p('一般') }), 'r0.b', 'filled same'],
    ['number and name, the number first', found({ brings: twice, keys: numbers, show: numbered, waits: [valueOf(numbers), valueOf(twice)] }), ...ok(2)],
    ['the name first', found({ brings: twice, keys: numbers, show: numbered, waits: [valueOf(twice), valueOf(numbers)] }), 'r0.b', 'filled same'],
  ]);
});

test('the value of a row goes to the page only, never back to the panel (#121)', async () => {
  const names = ['架空ノート', '架空鉛筆', '架空机'];
  const { told, ends } = await run(found({ brings: ['架空ノート', '架空鉛筆', '×'], keys: ['K-1', 'K-2', 'K-3'], waits: [valueOf(names, 2)] })());
  assert.deepEqual(ends, ['filled', 'filled', 'text']);
  assert.doesNotMatch(JSON.stringify(told), /架空|K-[123]/);
});
