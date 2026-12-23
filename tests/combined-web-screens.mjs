// A next screen that is slow to come (#108): the real worker and the real page script, over pages made from
// HTML. The panel is played by the test, and the clock runs ten times as fast. Every scene tells what was
// pressed and written, in order: a button of the former screen must not be pressed a second time.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { after, test } from 'node:test';
import { buildCombinedCheck } from './combined-check-kit.mjs';
import { openPage } from './mini-page.mjs';
import { acceptPlansFile, clueOf, makePlan, plansFile } from '../prototype/combined-check/web-plans.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-screens-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const [router, surface] = await Promise.all(['router', 'surface'].map(name => readFile(join(extension, 'combo-web-' + name + '.js'), 'utf8')));
const origin = 'https://sample.invalid', fast = 10;
const clock = { setTimeout: (fn, ms = 0) => setTimeout(fn, ms / fast), clearTimeout, performance: { now: () => performance.now() * fast } };

// screens: name -> HTML, or [HTML, title]. Every step is [screen, class, value]: the class names the element, on
// the screen where it is chosen. on: 'screen.class' -> { now(page), to, ms, nav }: what a press does at once,
// and which screen comes how much later; nav: as another document. as: how the steps are kept ('json',
// 'old': without screens). shuffle: other ids at the run. rows: how many.
async function run({ screens, steps, order = steps.keys(), start = steps[0][0], on = {}, as, shuffle, rows = 1, home }) {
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
  const chooser = openPage(surface);
  for (const i of [...order, ...(home ? [steps.length] : [])]) {
    const [screen, cls, value] = steps[i] ?? home;
    draw(chooser, screen);
    const answer = chooser.choose(i + 1, chooser.find('[class=' + cls + ']')[0], value === undefined ? 'click' : 'input');
    assert.equal(answer.kind, 'mapped', JSON.stringify([screen, cls, answer]));
    clues[i] = clueOf(chooser.targets.get(i + 1));
    assert(clues[i].screen.length > 0 && clues[i].screen.every(Number.isSafeInteger));
    if (as === 'old') delete clues[i].screen;
  }
  const kindOf = i => (steps[i] ?? home)[2] === undefined ? 'click' : 'input';
  if (as === 'json') {
    const plan = makePlan({ name: '架空', origin, path: '/', steps: steps.map((_, i) => ({ kind: kindOf(i) === 'input' ? 'fill' : 'click', target: clues[i] })) });
    acceptPlansFile(JSON.parse(JSON.stringify(plansFile([plan])))).plans[0].steps.forEach(({ target }, i) => { clues[i] = target; });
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
    runtime: { id: 'ext', getURL: path => 'chrome-extension://ext/' + path, getContexts: async () => [], getPlatformInfo: async () => {} },
    tabs: { get: async id => ({ id, status: 'complete', url: origin + '/' }), onUpdated: updated, onDetached: event(), onRemoved: event(),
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
    onDisconnect: event(), onMessage: { addListener: fn => hears.push(fn) }, postMessage: m => { told.push(structuredClone(m)); wake.forEach(fn => fn()); } });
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
  assert.equal((await say({ action: 'restore', origin, path: '/', targets: clues.map((clue, i) => ({ role: kindOf(i), target: slot(i), mark: i + 1, clue })) }, 'bound')).kind, 'bound');
  const result = {};
  const checked = await say({ action: 'workflow', steps: steps.map(([, , value], i) => ({ kind: kindOf(i), target: slot(i), ...(value === undefined ? {} : { column: i + 1 }) })),
    rows: Array.from({ length: rows }, () => steps.flatMap(([, , value], i) => value === undefined ? [] : [[i + 1, value]])),
    ...(home ? { home: { how: 'button', back: slot(steps.length) } } : {}) }, 'checked');
  assert.equal(checked.kind, 'checked', JSON.stringify(checked));
  for (let position = 1; position <= rows; position++) {
    const { kind, code, step } = await say({ action: 'fill', position }, 'filled', 'stopped');
    if (kind !== 'filled') { Object.assign(result, { code, step }); break; }
  }
  return { log: log.join(' '), ...result, waits: told.filter(m => m.kind === 'progress' && m.waiting?.startsWith('former-')).length > 0 };
}
// Several scenes at once: [name, scene, what is pressed and written, why it stops at which step].
const all = scenes => Promise.all(scenes.map(async ([name, scene, log, stop]) => {
  const { waits, ...found } = await run(scene);
  assert.deepEqual(found, { log, ...(stop ? { code: stop[0], step: stop[1] } : {}) }, name);
}));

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

test('between two rows the way back is not pressed any earlier because the last screen is still there', async () => {
  // Both screens have a button "登録" without an id; the last screen also has the way back.
  const more = { screens: { e: entry, k: confirm + '<a class=back>戻る</a>' }, home: ['k', 'back'] };
  await all([['it moves on by itself', lines({ 'k.c': { to: 'e', ms: 700 } }, more), line + ' ' + line],
    ['it stays', lines({ 'k.back': { to: 'e', ms: 0 } }, more), line + ' k.back ' + line]]);
});

test('what is known to remain: the README tells what to do there', async () => {
  const same = [form(memo, button('t')), form(memo, button('c'))];
  await all([
    ['nothing but plain words differs', two(same[0], '<p>以下の内容で登録します</p>' + same[1]), 'e.t e.t'],
    ['the other button has the id of the next one', two(form(memo, button('t', { id: 'nt' }), button('b', { id: 'n2' })), cases.a[1]), 'e.t e.b'],
  ]);
});
