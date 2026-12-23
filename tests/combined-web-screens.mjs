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
// the screen where it is chosen; or { wait, mode, seconds }: waits for that text. on: 'screen.class' -> { now(page), to, ms, nav }: what a press does at once,
// and which screen comes how much later; nav: as another document. as: how the steps are kept ('json',
// 'old': without screens). shuffle: other ids at the run. rows: how many. pause(page, draw): the user pauses while
// a text is waited for, does this once the run has paused, and lets it go on.
async function run({ screens, steps, order = steps.flatMap((step, i) => step.mode ? [] : [i]), start = steps[0][0], on = {}, as, shuffle, rows = 1, home, pause }) {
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
  const kindOf = i => steps[i]?.mode ? 'wait' : (steps[i] ?? home)[2] === undefined ? 'click' : 'input';
  const waitOf = ({ wait, mode, seconds = 30 }) => ({ kind: 'wait', mode, text: wait, seconds });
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
    onDisconnect: event(), onMessage: { addListener: fn => hears.push(fn) }, postMessage: m => {
      told.push(structuredClone(m));
      if (pause && m.kind === 'progress' && m.waiting === 'text') tell('pause');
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
  assert.equal((await say({ action: 'restore', origin, path: '/', targets: clues.flatMap((clue, i) => ({ role: kindOf(i), target: slot(i), mark: i + 1, clue })) }, 'bound')).kind, 'bound');
  const result = {};
  const checked = await say({ action: 'workflow', steps: steps.map((step, i) => step.mode ? waitOf(step) : ({ kind: kindOf(i), target: slot(i), ...(step[2] === undefined ? {} : { column: i + 1 }) })),
    rows: Array.from({ length: rows }, () => steps.flatMap((step, i) => step[2] === undefined ? [] : [[i + 1, step[2]]])),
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

test('what is known to remain: the README tells what to do there', async () => {
  const early = { wait: '登録', mode: 'appear' }, sureOf = { ...early, wait: '次だけの文字' }, sureText = '<p>次だけの文字</p>', called = (who, html) => '<h2>' + who + ' 様</h2>' + html;
  const same = [form(memo, button('t')), form(memo, button('c'))];
  await all([
    ['nothing but plain words differs', two(same[0], '<p>以下の内容で登録します</p>' + same[1]), 'e.t e.t'],
    ['the other button has the id of the next one', two(form(memo, button('t', { id: 'nt' }), button('b', { id: 'n2' })), cases.a[1]), 'e.t e.b'],
    // The text is on the former screen too, and what only that one had when it was chosen is not there at the run either.
    ['a wait for a text of both screens, and names on both', { screens: { e0: called('山田', entry), e: called('佐藤', entry), k0: '<h2>確認 山田 様</h2>' + entry, k: '<h2>確認 佐藤 様</h2>' + entry },
      steps: [['e0', 't'], early, ['k0', 't']], start: 'e', on: { 'e.t': slow } }, 'e.t e.t'],
    ['a wait for a text that a screen in between has, without the fields', { screens: { e: entry, busy: form(button('t')) + '<p>登録しました</p>', k0: called('山田', form(button('c'))), k: called('佐藤', form(button('c'))) },
      steps: [['e', 't'], { ...early, wait: '登録しました' }, ['k0', 'c']], on: { 'e.t': { ...slow, now: (page, el, draw) => draw(page, 'busy') } } }, 'e.t busy.t'],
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
    ['a heading that stays, and a wait for a text of both screens', heading('n', 'e', early), 'e.t e.t'],
    ['a heading that stays, and a wait for a text of the next one', heading('n', 'e', sureOf), 'e.t k.t'],
  ]);
  // A wait counts until the next click with the same words, also when another screen comes in between: neither the
  // heading of the last screen nor what the first one had tells then that the one in between is still there.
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
    ['a button of a screen in between', between(first), 'p.t q.i q.b'],
    ['a button of a screen in between, a wait after each click', between(first, last), 'p.t q.i r.c'],
    ['a field of a screen in between, no wait', written(), 'p.a=V1 p.t q.i r.c=V2'],
    ['a field of a screen in between', written(first), 'p.a=V1 p.t q.i q.b=V2'],
    ['a field of a screen in between, a wait after each click', written(first, last), 'p.a=V1 p.t q.i r.c=V2'],
    // Another document knows nothing of the field that was written on the one before.
    ['a field of a screen in between that is another document, no wait', { ...written(), on: apart }, 'p.a=V1 p.t q.i q.b=V2'],
    ['a field of a screen in between that is another document, a wait after each click', { ...written(first, last), on: apart }, 'p.a=V1 p.t q.i r.c=V2'],
    // Between two rows: a button that no step means, on the last screen, with the words of the first step.
    ['a button of the last screen, a wait after each click', { screens: { p: entry, q: form(field('v', { name: 'reason', words: '理由' }), print) + words(first), r: title + form(button('b')) + words(last) }, steps: [['p', 't'], first, ['q', 'v', 'V'], ['q', 'i'], last], rows: 2, on },
      'p.t q.v=V q.i r.b', ['text', 2]],
    // No click before it had the same words: nothing is compared.
    ...[[], [first]].map(wait => ['another button before it', { screens: { p: form(print, button('b')), r: title + form(button('c')) + words(first) }, steps: [['p', 'i'], ...wait, ['r', 'c']], on: { 'p.i': { to: 'r', ms: 1500 } } }, wait.length ? 'p.i r.c' : 'p.i p.b']),
  ]);
});
