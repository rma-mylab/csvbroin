// How a field without an id or name, or with an id that changes, is found again (#51 C-1b), with
// the real page script over pages made from HTML. The worst that may happen is that the wrong
// field is written: every case also looks at all other fields.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildCombinedCheck } from './combined-check-kit.mjs';
import { openPage as openMiniPage } from './mini-page.mjs';
import { virtualClock } from './virtual-clock.mjs';
import { acceptPlan } from '../prototype/combined-check/web-plans.mjs';
import { numberOf, wordsNumber } from '../prototype/combined-check/web-values.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-web-find-'));
after(() => rm(root, { recursive: true, force: true }));
const { extension } = await buildCombinedCheck(root);
const code = await readFile(join(extension, 'combo-web-surface.js'), 'utf8');
// Nobody waits for the clock of the pages. performance is the real one here: how long a large page takes is measured.
const clock = virtualClock(), { setTimeout } = clock, openPage = code => openMiniPage(code, clock);
const fieldsOf = page => page.find('input,select,textarea').filter(x => !['hidden', 'submit', 'button'].includes(x.type));
const touched = page => fieldsOf(page).filter(x => x.events.length || x.clicks);
// Chooses the field marked with "me" on the first page and writes into it on the second one.
// Returns the place of the field that was written there, or why none was.
async function moved(first, second = first, { value = 'X', title = ['', ''] } = {}) {
  const page = openPage(code);
  page.show(first, title[0]);
  const chosen = page.choose(1, page.find('[me]')[0]);
  assert.equal(chosen.kind, 'mapped', JSON.stringify(chosen) + first);
  page.show(second, title[1]);
  const result = await page.step(1, value), all = fieldsOf(page), changed = touched(page);
  if (result !== 'done') {
    assert.deepEqual(changed, [], 'nothing may be written where it stops');
    return result;
  }
  assert.equal(changed.length, 1);
  return all.indexOf(changed[0]);
}
const clueOf = (html, role = 'input') => {
  const page = openPage(code);
  page.show(html);
  const answer = page.choose(1, page.find('[me]')[0], role);
  return page.targets.get(1) ?? answer;
};
const heading = html => clueOf(html).heading;
const form = (inner, button = '登録') => '<form>' + inner + '<button>' + button + '</button></form>';
const table = (...rows) => '<table><tbody>' + rows.map(cells => '<tr>' + cells.map(cell => cell.startsWith('<t') && !cell.startsWith('<te') ? cell : '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table>';

test('an OK selected in a completion dialog waits for that dialog and never clicks an outside OK', async () => {
  const page = openPage(code);
  const ok = '<button type=button>OK</button>';
  const dialog = (message, buttons) => '<div id=confirmation role=dialog aria-label="確認"><p>' + message + '</p>' + buttons + '</div>';
  const complete = (buttons = ok) => dialog('処理完了', buttons);
  const other = dialog('削除しますか？', ok);
  page.show(ok + complete());
  assert.equal(page.choose(1, page.find('button')[1], 'click').kind, 'mapped');
  const clue = page.targets.get(1);
  const { plan } = acceptPlan(JSON.parse(JSON.stringify({ format: 'csvbroin-web-plan', version: 2, name: '架空',
    origin: 'https://sample.invalid', path: '/', steps: [{ kind: 'click', target: clue }] })));
  page.targets.set(1, { ...plan.steps[0].target, mark: 1 });

  page.show(ok + other);
  assert.equal((await page.ask('watch', 1, { mode: 'appear', text: '処理完了', limit: 0 })).kind, 'stuck');
  assert.equal(await page.step(1), 'missing');
  assert.deepEqual(page.find('button').map(button => button.clicks), [0, 0]);

  page.show(ok + other);
  setTimeout(() => page.show(ok + other + complete()), 20);
  assert.equal((await page.ask('watch', 1, { mode: 'appear', text: '処理完了', limit: 800 })).kind, 'ready');
  assert.equal(await page.step(1), 'done');
  assert.deepEqual(page.find('button').map(button => button.clicks), [0, 0, 1]);

  for (const replacement of [other, complete()]) {
    page.show(ok + complete());
    assert.equal((await page.ask('ready', 1)).kind, 'ready');
    page.show(ok + replacement);
    const { kind, why } = await page.ask('act', 1);
    assert.deepEqual([kind, why], ['notyet', 'changed']);
    assert.deepEqual(page.find('button').map(button => button.clicks), [0, 0]);
  }

  for (const [tag, attr] of [['a', 'href="#"'], ['span', 'aria-hidden="true"']]) {
    const message = text => dialog('<' + tag + ' ' + attr + '>' + text + '</' + tag + '>', ok);
    page.show(ok + message('処理完了'));
    assert.equal(page.choose(1, page.find('button')[1], 'click').kind, 'mapped');
    page.show(ok + message('削除しますか？'));
    assert.equal(await page.step(1), 'missing');
    assert.deepEqual(page.find('button').map(button => button.clicks), [0, 0]);

    page.show(ok + message('処理完了'));
    assert.equal((await page.ask('ready', 1)).kind, 'ready');
    page.find(tag)[0].textContent = '削除しますか？';
    const { kind, why } = await page.ask('act', 1);
    assert.deepEqual([kind, why], ['notyet', 'changed']);
    assert.deepEqual(page.find('button').map(button => button.clicks), [0, 0]);
  }

  page.show(ok + complete());
  assert.equal(page.choose(1, page.find('button')[1], 'click').kind, 'mapped');

  for (const ambiguous of [complete(ok + ok), complete() + complete()]) {
    page.show(ok + ambiguous);
    assert.equal(await page.step(1), 'many');
    assert(page.find('button').every(button => button.clicks === 0));
  }

  const identified = '<button type=button id=accept>OK</button>';
  page.show('<dialog open id=completion>' + identified + '</dialog>');
  assert.equal(page.choose(2, page.find('button')[0], 'click').kind, 'mapped');
  page.show(identified + '<dialog id=completion>' + identified + '</dialog>');
  assert.equal(await page.step(2), 'blocked');
  page.show(identified + '<dialog open id=completion>' + identified + '</dialog>');
  assert.equal((await page.ask('ready', 2)).kind, 'ready');
  page.show(identified + '<dialog open id=completion>' + identified + identified + '</dialog>');
  const { kind, why } = await page.ask('act', 2);
  assert.deepEqual([kind, why], ['notyet', 'many']);
  assert(page.find('button').every(button => button.clicks === 0));
});

// ---- Headings ----
test('each form of heading that is clear gives the heading; the field is written on the next page', async () => {
  const cases = [
    ['<label>氏名 <input me></label>', '氏名'],
    ['<label>区分 <select me><option>北</option><option>南</option></select></label>', '区分'],
    ['<input me aria-label="氏名">', '氏名'],
    ['<span id="a">氏名</span><b id="b">（漢字）</b><input me aria-labelledby="a b">', '氏名 （漢字）'],
    ['氏名： <input me>', '氏名：'],
    ['<p><span>氏<b>名</b></span> <font>（必須）</font><input me> 全角で入力</p>', '氏名 （必須）'],
    ['<label>氏名</label><input me>', '氏名'], // A label without "for".
    ['氏名 <input><br>住所 <input me><br>', '住所'],
    ['開始 <input> 終了 <input me>', '終了'],
    ['<dl><dt>氏名</dt><dd><input></dd><dt>住所</dt><dd><input me></dd></dl>', '住所'],
    [table(['氏名', '<input>'], ['住所', '<input me> 番地まで']), '住所'],
    [table(['氏名', '<input>', '電話', '<input me>']), '電話'],
    [table(['氏名', '<select><option>山</option></select>', '備考', '<textarea me></textarea>']), '備考'],
    [table(['<th>氏名</th>', '<input me type=tel>']), '氏名'],
    [table(['品名', '数量'], ['<input>', '<input me>']), '数量'],
    [table(['<th>品名</th>', '<th>数量</th>'], ['1', '<input me>']), '数量'],
    [table(['同意', '<input type=checkbox me>']), '同意'],
    ['<label><input type=checkbox me> 同意する</label>', '同意する'],
    ['<input type=checkbox> 東 <input type=checkbox me> 西', '西'],
    ['東 <input type=checkbox> 西 <input type=checkbox me>', '西'],
    [table(['<input type=checkbox>', '東', '<input type=checkbox me>', '西']), '西'],
  ];
  for (const [html, expected] of cases) {
    assert.equal(heading(html), wordsNumber(expected), html);
    const clue = clueOf(html), at = await moved(form('前 <input placeholder=x><hr>') + form(html), form('前 <input placeholder=x><hr>') + form(html + '<hr>新しい欄 <input>'), { value: html.includes('checkbox') ? '1' : html.includes('select me') ? '南' : 'X' });
    assert(Number.isSafeInteger(at) && at > 0, html + ' ' + at);
    assert.equal(clue.place, undefined);
  }
});

test('words that could belong to another field are no heading; then the place is used', () => {
  for (const html of [
    '電話 <input>-<input me>-<input>', '<input>年<input me>月<input>日', '期間 <input me> から <input> まで', '<input me> 円',
    '<p>説明の文です</p><input me>', '氏名<br><input me>', '<div>氏名</div><div><input me></div>',
    '<h2>申請者</h2><input me>', '<input me placeholder="氏名" title="氏名" value="氏名">', '10 <input me>', '〒 <input me>',
    '<button type=button>検索</button><input me>', 'あ'.repeat(201) + ' <input me>',
    '<label for=b>氏名</label><input me><input id=b aria-label=ほか>', // The label is another field's.
    table(['電話', '<input me>-<input>']), table(['氏名', '<input>', '<input me>']), table(['山田', '<input me>', '<input>'], ['', '<input>', '<input>']),
    table(['<td colspan=2>申請の内容</td>'], ['<input me>', '<input>']), '<img alt="氏名"><input me>',
    table(['東', '<input type=checkbox me>', '西']), '東 <input type=checkbox me> 西',
  ]) {
    const { heading, place } = clueOf(html);
    assert.equal(heading, 0, html);
    assert(place.at >= 1 && place.at <= place.of && Number.isSafeInteger(place.page), html);
  }
});

test('values, choices and what was typed are in no clue', () => {
  const page = openPage(code);
  page.show(form(table(['<select><option selected>SECRET1</option></select><textarea>SECRET2</textarea>', '<input me value="SECRET3">'], ['<output>SECRET4</output><span contenteditable>SECRET5</span>', '<input class=b>'])));
  for (const x of fieldsOf(page)) x.current = 'SECRET6';
  for (const selector of ['[me]', '[class=b]']) page.choose(1, page.find(selector)[0]);
  const before = JSON.stringify([...page.targets.values()]);
  assert(!JSON.stringify(page.port.sent).includes('SECRET'));
  for (const x of fieldsOf(page)) x.current = 'OTHER';
  page.choose(1, page.find('[class=b]')[0]);
  assert.equal(JSON.stringify([...page.targets.values()]), before, 'they change nothing either');
});

test('two fields of one kind with one heading: neither can be chosen, and a double that comes later stops', async () => {
  const page = openPage(code), twin = form('氏名 <input me><br>氏名 <input><br>');
  for (const html of [twin, '<label>氏名 <input me></label>' + form(table(['氏名', '<input>'])),
    table(['<th>品名</th>', '<th>数量</th>'], ['<input>', '<input me>'], ['<input>', '<input>']),
    table(['<td rowspan=2>住所</td>', '<input me>'], ['<input>']), '<p>氏名 <input me></p><p hidden>氏名 <input></p>']) {
    page.show(html);
    const answer = page.choose(1, page.find('[me]')[0]);
    assert.deepEqual([answer.kind, answer.why], ['rejected', 'many'], html);
  }
  assert.equal(await moved(form('氏名 <input me>'), twin), 'many');
  assert.equal(await moved(form('氏名 <input me>'), form('氏名 <select><option>X</option></select><br>氏名 <input>')), 1, 'another kind is another field');
  assert.equal(await moved(form('氏名 <input me>'), form('住所 <input>')), 'missing');
  assert.equal(await moved(form('氏名 <input me>'), form('氏名 <input type=tel>')), 'missing');
});

test('a field without a name is refused while several have the same one; only checkboxes are told apart by their words', () => {
  const page = openPage(code);
  page.show('甲 <input name=a me><br>乙 <input name=a>');
  assert.equal(page.choose(1, page.find('[me]')[0]).why, 'many');
  page.show('甲 <input name=a me>');
  page.choose(1, page.find('[me]')[0]);
  assert.deepEqual(page.targets.get(1), { role: 'input', type: 'text', id: '', name: 'a', label: 0, mark: 1,
    screen: ['name\ntext\na', 'field\ntext\n甲', 'title\n'].map(numberOf).sort((a, b) => a - b) }, 'one name alone is enough, as before');
});

// ---- Place ----
test('a field that only its place tells is found while the page is the same, and stops after any change', async () => {
  const row = (text, field) => '<tr><td>' + text + '</td><td>' + field + '</td></tr>';
  const make = (...rows) => form('<table><tbody>' + rows.join('') + '</tbody></table>');
  const a = row('電話', '<input me>-<input>'), b = row('氏名', '<input name=n>'), c = row('', '<input name=c>'), d = row('', '<input name=d>');
  const first = make(a, b, c, d);
  assert.equal(await moved(first), 0);
  assert.equal(await moved(first, '<p>登録しました 12:34</p>' + first + '<p>合計 3件</p>'), 0, 'a message before or after the fields does not matter');
  const search = '<form><input name=q></form>';
  assert.equal(await moved(search + first, search + '<p>受け付けました</p>' + first), 1, 'nor does one between two forms');
  for (const [what, second] of Object.entries({
    more: make(a, b, c, d, row('', '<input>')), before: make(row('', '<input>'), a, b, c, d), fewer: make(a, b, c), 'fewer inside': make(row('電話', '<input me>'), b, c, d),
    order: make(b, a, c, d), 'order of others': make(a, b, d, c), words: make(row('FAX', '<input me>-<input>'), b, c, d), kind: make(row('電話', '<input type=tel>-<input>'), b, c, d),
    'kind of another': make(a, b, c, row('', '<input name=d type=date>')), 'another kind more': make(a, b, c, d, row('', '<select><option>X</option></select>')),
    layout: form('電話<input>-<input>' + make(b, c, d)), button: make(a, b, c, d).replace('登録', '検索'),
    'words between': make(a, '<tr><td>保護者</td></tr>', b, c, d),
  })) assert.equal(await moved(first, second), 'missing', what);
  assert.equal(await moved(first, first, { title: ['入力', '検索'] }), 'missing', 'another page with the same fields');
  const people = names => make(...names.map(name => row(name, '<input' + (name === '山田' ? ' me' : '') + '> <input>')));
  assert.equal(await moved(people(['山田', '佐藤']), people(['佐藤', '山田'])), 'missing', 'the rows changed places');
  const images = (...names) => form(names.map(name => '<p><img alt="' + name + '"><input' + (name === '氏名' ? ' me' : '') + '></p>').join(''));
  assert.equal(await moved(images('住所', '氏名')), 1);
  assert.equal(await moved(images('住所', '氏名'), images('氏名', '住所')), 'missing');
});

test('targets found by place are told to the panel, on the page and before the run', async () => {
  const page = openPage(code);
  page.show(form('<input me><br>住所 <input class=b>'));
  page.choose(1, page.find('[me]')[0]);
  page.choose(2, page.find('[class=b]')[0]);
  assert.deepEqual(page.look(), { kind: 'present', missing: [], placed: [1] });
  assert.deepEqual(page.check([2, 1], ['X', 'X']).placed, [2], 'the number of the step');
  page.show(form('住所 <input>'));
  assert.deepEqual(page.look(), { kind: 'present', missing: [1], placed: [1] });
  assert.deepEqual([page.check([2, 1]).later, page.check([2, 1]).placed], [[2], [2]], 'also when it is on a later page');
  page.forget();
  page.show('<input me id=x1>');
  page.choose(1, page.find('[me]')[0]);
  assert.equal(page.check([1]).placed, undefined, 'its id finds it');
  page.show('<input id=x2>');
  assert.deepEqual(page.check([1]).placed, [1], 'the id is another one now');
});

test('what the page writes beside a field while it is filled does not matter for that field', async () => {
  const page = openPage(code);
  page.show(form('<input me> <span>残り10文字</span> <input>'));
  const [el] = page.find('[me]'), [count] = page.find('span');
  page.choose(1, el);
  el.effect = () => { count.textContent = '残り9文字'; };
  assert.equal(await page.step(1, 'X'), 'done');
  assert.deepEqual([el.value, el.events], ['X', ['input', 'change']]);
  assert.equal((await page.ask('ready', 1, { value: 'X' })).why, 'missing', 'but the next row does not start on a page that is different');
});

// ---- Ids that change ----
test('with an id the id decides unless its heading is another field now; when it is gone, name, kind, heading and buttons must agree', async () => {
  const one = (id, name = ' name=n', words = '氏名', type = 'text', button = '登録') => form(words + ' <input me id=' + id + name + ' type=' + type + '>', button);
  assert.equal(await moved(one('a1'), '品名 <input name=n><br>' + one('a1', '', '別名', 'text', '検索')), 1, 'the id, though its name, heading and buttons are others');
  assert.equal(await moved(one('a1'), '氏名 <input name=n><br>' + one('a1', '', '別名', 'text', '検索')), 'shifted', 'the heading is on another field (#138)');
  assert.equal(await moved(one('a1'), one('b7')), 0);
  assert.equal(await moved(one('a1'), form('氏名 <input id=b1 name=x><br>氏名 <input id=b2 name=n>')), 1, 'the name decides, not the heading');
  for (const [second, why] of [[one('b7', ' name=n', '住所'), 'missing'], [one('b7', ' name=n', '氏名', 'tel'), 'missing'], [one('b7', ' name=m'), 'missing'],
    [one('b7', ' name=n', '氏名', 'text', '検索'), 'missing'], [form('氏名 <input id=b1 name=n><br>住所 <input id=b2 name=n>'), 'many']]) assert.equal(await moved(one('a1'), second), why, second);
  // Without a name: the heading. Without both: the place.
  const bare = id => one(id, '');
  assert.equal(await moved(bare('a1'), bare('b7')), 0);
  assert.equal(await moved(bare('a1'), form('氏名 <input id=b1><br>氏名 <input id=b2>')), 'many');
  assert.equal(await moved(one('a1', '', ''), one('b7', '', '')), 0);
  assert.equal(await moved(one('a1', ' name=n', ''), one('b7', ' name=n', '')), 0);
  assert.equal(await moved(one('a1', ' name=n', ''), form('<input id=b7 name=n><input>')), 'missing');
});

test('a field of another page that is called the same is neither taken for the target nor refused as chosen', async () => {
  const wizard = (id, words = '氏名') => form(words + ' <input me id=' + id + ' name=n>', '次へ'), page = openPage(code);
  page.show(wizard('p1'));
  page.choose(1, page.find('input')[0]);
  page.show(wizard('p2')); // Cannot be told from the first one with another id, until it is chosen too.
  assert.equal(page.choose(2, page.find('input')[0]).kind, 'mapped');
  assert.deepEqual(page.look().missing, [1]);
  page.show(wizard('p1'));
  assert.deepEqual(page.look().missing, [2]);
  assert.equal(await page.step(2, 'X'), 'missing');
  assert.deepEqual(page.check([1, 2]).later, [2]);
  // The search on the list that follows.
  assert.equal(await moved(wizard('a'), form('氏名 <input id=q name=n>', '検索')), 'missing');
  // Two that would do on the page before do not stop the check.
  page.show(form('氏名 <input id=x name=n><br>氏名 <input id=y name=n>', '検索') + '<input id=first>');
  page.choose(3, page.find('#first')[0]);
  assert.deepEqual(page.check([3, 2]).later, [2]);
});

test('a button or link with an id that changes is found by its words beside the same buttons', async () => {
  const page = openPage(code), step = async html => { page.show(html); const why = await page.step(1); return [why, page.find('button,a,input').map(x => x.clicks)]; };
  const two = (a, b) => form('<button type=button id=' + a + '>検索</button><input type=submit value=保存 id=' + b + '>');
  for (const [html, clicks] of [[two('a1', 'b1'), [0, 1, 0]], ['<a id=a1>開く</a><a id=b1>閉じる</a>', [0, 1]]]) {
    page.forget();
    page.show(html);
    page.choose(1, page.find('#b1')[0], 'click');
    assert.deepEqual(await step(html.replace('a1', 'x8').replace('b1', 'x9')), ['done', clicks], html);
  }
  page.forget();
  page.show(two('a1', 'b1'));
  page.choose(1, page.find('input')[0], 'click');
  for (const [html, why] of [[two('a1', 'x') + two('y', 'z'), 'many'], [two('a1', 'x').replace('保存', '登録'), 'missing'], [form('<input type=submit value=保存 id=x><input type=submit value=戻る>'), 'missing'],
    [two('a1', 'x').replace('type=submit', 'type=button'), 'missing'], [two('a1', 'b1').replace('保存', '登録'), 'changed']]) {
    const [found, clicks] = await step(html);
    assert.equal(found, why, html);
    assert(clicks.every(x => !x));
  }
});

test('the next button of the page before is not pressed for the one that is waited for', async () => {
  const page = openPage(code), wizard = id => form('<button id=' + id + '>次へ</button>');
  page.show(wizard('next1'));
  page.choose(1, page.find('button')[0], 'click');
  page.show(wizard('next2'));
  assert.equal(page.choose(2, page.find('button')[0], 'click').kind, 'mapped');
  page.show(wizard('next1')); // Not gone yet after the press.
  assert.equal(await page.step(2), 'missing');
  assert.equal(page.find('button')[0].clicks, 0);
  // Several of the same words on a page before do not stop the check either.
  page.show('<a id=first>始める</a>' + form('<button id=x>次へ</button><button id=y>次へ</button>'));
  page.choose(3, page.find('a')[0], 'click');
  assert.deepEqual(page.check([3, 2]).later, [2]);
});

// ---- Several buttons of the same words, and the id of a chosen one is another (#97) ----
// The clues as they are after being saved and opened again, on a page that has chosen nothing.
function reopen(page, marks) {
  const { plan } = acceptPlan(JSON.parse(JSON.stringify({ format: 'csvbroin-web-plan', version: 1, name: '架空',
    origin: 'https://sample.invalid', path: '/', steps: marks.map((mark, i) => {
      const target = page.targets.get(mark);
      return target.role === 'click' ? { kind: 'click', target } : { kind: 'fill', column: i + 1, header: null, target };
    }) })));
  const opened = openPage(code), targets = plan.steps.map((step, i) => ({ ...step.target, mark: marks[i] }));
  for (const target of targets) opened.targets.set(target.mark, target);
  opened.port.say({ action: 'targets', targets });
  return opened;
}
const buttonsOf = page => page.find('button,a');
const presses = page => buttonsOf(page).map(x => x.clicks);
const one = id => '<button id=' + id + '>追加</button>';
const layouts = [
  (x, y) => '<form>' + one(x) + one(y) + '</form>',
  (x, y) => '<form>' + one(x) + '</form><form>' + one(y) + '</form>',
  (x, y) => '<a id=' + x + '>追加</a><a id=' + y + '>追加</a>',
];

test('a button is not pressed because the others of its words belong to other steps', async () => {
  const stops = async (page, layout) => {
    const answer = page.check([1, 2]);
    assert.deepEqual([answer.kind, answer.code, answer.step, answer.why], ['refused', 'target', 1, 'many'], layout);
    assert.equal(await page.step(1), 'many', layout);
    assert.deepEqual(presses(page), [0, 0], layout);
  };
  for (const twins of layouts) {
    const page = openPage(code), layout = twins('i1', 'other');
    // One button, chosen for a step before and after its id changed.
    page.show(layout);
    page.choose(1, buttonsOf(page)[0], 'click');
    page.show(twins('i2', 'other'));
    assert.equal(page.choose(2, buttonsOf(page)[0], 'click').kind, 'mapped', layout);
    await stops(page, layout);
    const opened = reopen(page, [1, 2]);
    opened.show(twins('i2', 'other'));
    await stops(opened, layout);
    assert.equal(await opened.step(2), 'done');
    assert.deepEqual(presses(opened), [1, 0], layout);

    // Two buttons, one step each, then the first one gets another id. This stops as well.
    page.forget();
    page.show(layout);
    page.choose(1, buttonsOf(page)[0], 'click');
    page.choose(2, buttonsOf(page)[1], 'click');
    page.show(twins('i2', 'other'));
    await stops(page, layout);

    // One button of those words, in two steps with one clue: it is found by its words both times.
    page.forget();
    const alone = twins('i1', 'other').replace('id=other>追加', 'id=other>削除');
    page.show(alone);
    page.choose(1, buttonsOf(page)[0], 'click');
    page.choose(2, buttonsOf(page)[0], 'click');
    page.show(alone.replace('i1', 'i9'));
    assert.deepEqual([await page.step(1), await page.step(2)], ['done', 'done'], layout);
    assert.deepEqual(presses(page), [2, 0], layout);
  }
});

test('the other button is not pressed either when the id and the buttons beside the chosen one both change', async () => {
  const page = openPage(code), twins = (x, more = '') => '<form>' + one(x) + more + '</form><form>' + one('other') + '</form>';
  page.show(twins('i1'));
  page.choose(1, page.find('#i1')[0], 'click');
  page.show(twins('i2', '<button id=more>消去</button>'));
  page.choose(2, page.find('#i2')[0], 'click');
  assert.equal(await page.step(1), 'many');
  assert.deepEqual(presses(page), [0, 0, 0]);
});

test('neither of the send buttons of one screen is pressed for the step of the next one while that is slow to come', async () => {
  const send = id => '<button id=' + id + '>登録</button>', after = '<form>' + send('n2') + '</form>';
  for (const before of ['<form>' + send('nt') + '<p>内容</p>' + send('nb') + '</form>', '<form>' + send('nt') + '</form><form>' + send('nb') + '</form>',
    '<form>' + send('reg1') + '</form>']) {
    const page = openPage(code);
    page.show(before);
    page.choose(1, buttonsOf(page)[0], 'click');
    page.show(after);
    page.choose(2, buttonsOf(page)[0], 'click');
    page.show(before);
    const first = buttonsOf(page);
    assert.deepEqual(page.check([1, 2]).later, [2], before);
    assert.equal(await page.step(1), 'done');
    assert.notEqual(await page.step(2), 'done', before);
    let next;
    setTimeout(() => { page.show(after); next = buttonsOf(page); }, 150);
    assert.equal((await page.ask('ready', 2, { limit: 5000 })).kind, 'ready', before);
    assert.equal((await page.ask('act', 2)).kind, 'done');
    assert.deepEqual([first.map(x => x.clicks), next.map(x => x.clicks)], [first.map((_, i) => Number(!i)), [1]], before);
  }
});

// ---- Several fields or groups that are called the same, and the id of a chosen one is another (#107) ----
const box = (cls, id, { name = '', words = '品名', kind = 'input' } = {}) => {
  const attrs = ' class=' + cls + ' id=' + id + (name && ' name=' + name);
  return '<label>' + words + ' ' + (kind === 'select' ? '<select' + attrs + '><option></option><option>V</option></select>' :
    '<input' + attrs + (kind === 'checkbox' ? ' type=checkbox>' : '>')) + '</label><br>';
};
const choices = (cls, id, button = '登録') => '<form id=' + id + '><label><input type=radio name=g class=' + cls + '>甲</label><label><input type=radio name=g class=' +
  cls + '>乙</label><button>' + button + '</button></form>';
const own = (page, cls) => page.find('[class=' + cls + ']')[0];
const written = page => [...new Set(touched(page).map(el => el.getAttribute('class')))].join();
const named = { name: 'n' };
// Each makes a page of X and Y from the id of X.
const twinFields = [
  { value: 'V', make: x => form(box('x', x, named) + box('y', 'other', named)) },
  { value: 'V', make: x => form(box('x', x)) + form(box('y', 'other')) },
  { value: 'V', make: x => form(box('x', x, { kind: 'select' }) + box('y', 'other', { kind: 'select' })) },
  { value: '1', make: x => form(box('x', x, { ...named, kind: 'checkbox' }) + box('y', 'other', { ...named, kind: 'checkbox' })) },
  { value: '乙', make: x => choices('x', x) + choices('y', 'other') },
];
// Chooses each [html, class] for the step of its place, one after the other.
function chosen(...picks) {
  const page = openPage(code);
  picks.forEach(([html, cls], i) => {
    if (html) page.show(html);
    assert.equal(page.choose(i + 1, own(page, cls)).kind, 'mapped', html + cls);
  });
  return page;
}
async function refusedFirst(page, value, html) {
  const answer = page.check([1, 2], [value, value]);
  assert.deepEqual([answer.kind, answer.code, answer.step, answer.why], ['refused', 'target', 1, 'many'], html);
  assert.equal(await page.step(1, value), 'many', html);
  assert.equal(written(page), '', html);
}

test('a field or a group is not written because the others of its name or heading belong to other steps', async () => {
  for (const { value, make } of twinFields) {
    const before = make('i1'), after = make('i2');
    // X, chosen for a step before and after its id changed; also saved and opened again.
    const page = chosen([before, 'x'], [after, 'x']), opened = reopen(page, [1, 2]);
    opened.show(after);
    for (const at of [page, opened]) {
      await refusedFirst(at, value, after);
      // In the other order the run can start, and stops at the step that cannot be told.
      assert.deepEqual(at.check([2, 1], [value, value]).later, [2], after);
      assert.deepEqual(at.look().missing, [1]);
      assert.equal(at.choose(1, own(at, 'x')).kind, 'rejected', 'one field is no target of two steps');
      assert.equal(await at.step(2, value), 'done', after);
      assert.equal(await at.step(1, value), 'many', after);
      assert.equal(written(at), 'x', after);
    }
    // X and Y, one step each, then X gets another id: the clues are the same as above.
    const apart = chosen([before, 'x'], [null, 'y']);
    apart.show(after);
    await refusedFirst(apart, value, after);
  }
});

test('what counts as called the same: the name, or else the heading, whatever else changed with the id', async () => {
  const pair = (x, y, button = '登録') => form(x, button) + form(y), y = box('y', 'other', named);
  // The same name under another heading, a form with another button, no heading at all.
  for (const [before, after] of [
    [pair(box('x', 'i1', named), box('y', 'other', { ...named, words: '数量' })), pair(box('x', 'i2', named), box('y', 'other', { ...named, words: '数量' }))],
    [pair(box('x', 'i1', named), y, '検索'), pair(box('x', 'i2', named), y, '検索')],
    [choices('x', 'f1', '検索') + choices('y', 'other'), choices('x', 'f2', '検索') + choices('y', 'other')],
    [form('<input class=x id=i1 name=n><input class=y id=other name=n>'), form('<input class=x id=i2 name=n><input class=y id=other name=n>')],
  ]) {
    const page = chosen([before, 'x'], [null, 'y']);
    page.show(after);
    await refusedFirst(page, before.includes('radio') ? '乙' : 'V', after);
  }
  // X got another heading or other buttons too, so that only Y is as X was.
  for (const [before, after] of [
    [pair(box('x', 'i1', named), y), pair(box('x', 'i2', { ...named, words: '品名（必須）' }), y)],
    [pair(box('x', 'i1', named), y), pair(box('x', 'i2', named), y, '更新')],
    [pair(box('x', 'i1'), box('y', 'other')), pair(box('x', 'i2'), box('y', 'other'), '更新')],
    [choices('x', 'f1') + choices('y', 'other'), choices('x', 'f2', '更新') + choices('y', 'other')],
  ]) await refusedFirst(chosen([before, 'x'], [after, 'x']), before.includes('radio') ? '乙' : 'V', after);
  // Another name tells them apart, and so does the place where there is neither name nor heading.
  for (const make of [x => form(box('x', x, named) + box('y', 'other', { name: 'm' })), x => form('<input class=x id=' + x + '><input class=y id=other>')]) {
    const page = chosen([make('i1'), 'x'], [null, 'y']);
    page.show(make('i2'));
    assert.deepEqual([await page.step(1, 'V'), await page.step(2, 'W')], ['done', 'done']);
    assert.deepEqual([own(page, 'x').value, own(page, 'y').value], ['V', 'W']);
  }
});

test('the only field or group of its name, in two steps, is found for both when its id changes', async () => {
  for (const [value, make] of [['V', id => form(box('x', id, named))], ['乙', id => choices('x', id)]]) {
    const page = chosen([make('i1'), 'x'], [make('i2'), 'x']);
    page.show(make('i3'));
    assert.equal(page.check([1, 2], [value, value]).kind, 'checked');
    for (const mark of [1, 2]) assert.equal(await page.step(mark, value), 'done');
    assert.equal(written(page), 'x');
  }
});

test('what is meant for the next screen is not written into the other field of this one while that is slow to come', async () => {
  for (const [value, before, after] of [
    ['V', form(box('a', 'p1', named) + box('b', 'q1', named), '次へ'), form(box('c', 'p2', named), '次へ')],
    ['乙', choices('a', 'p1', '次へ') + choices('b', 'q1', '次へ'), choices('c', 'p2', '次へ')],
  ]) for (const slow of [false, true]) {
    const page = chosen([before, 'a'], [after, 'c']);
    page.show(before);
    page.find('button')[0].attrs.id = 'next';
    assert.equal(page.choose(3, page.find('button')[0], 'click').kind, 'mapped');
    const { kind, later } = page.check([1, 3, 2], [value, '', value]);
    assert.deepEqual([kind, later], ['checked', [3]], 'the run can start');
    assert.equal(await page.step(1, value), 'done');
    assert.equal(await page.step(3), 'done');
    const other = own(page, 'b');
    if (slow) setTimeout(() => page.show(after), 150); else page.show(after);
    assert.equal((await page.ask('ready', 2, { value, limit: 5000 })).kind, 'ready');
    assert.equal((await page.ask('act', 2, { value })).kind, 'done');
    assert.deepEqual([written(page), other.events, other.clicks], ['c', [], 0], before);
  }
});

test('between two rows and inside a row, a field whose id changed is not told by what the other steps leave over', async () => {
  const { make } = twinFields[1], page = chosen([make('i1') + '<a id=back class=back>戻る</a>', 'x'], [null, 'y']);
  assert.equal(page.choose(3, own(page, 'back'), 'click').kind, 'mapped');
  const home = async extra => { const { kind, at, why } = await page.ask('home', 1, { first: page.targets.get(1), back: null, stay: 0, patience: 0, ...extra }); return [kind, at ?? why]; };
  page.show(make('i2') + '<a id=back>戻る</a>');
  assert.deepEqual(await home(), ['stuck', 'many']);
  assert.deepEqual(await home({ back: page.targets.get(3) }), ['ready', 'back'], 'the way back is taken');
  assert.deepEqual(await home({ back: page.targets.get(3), unique: true }), ['stuck', 'many'], 'not right after a pause');
  // X gets another id while Y is written.
  page.show(make('i1'));
  assert.equal(await page.step(1, 'V'), 'done');
  own(page, 'y').effect = () => { own(page, 'x').attrs.id = 'i2'; };
  assert.equal(await page.step(2, 'W'), 'reverted');
  assert.deepEqual([own(page, 'x').value, own(page, 'y').value], ['V', 'W']);
});

// ---- The id is on another field now (#138) ----
const line = (cls, id, words, more = '') => '<p><label for=' + id + '>' + words + '</label><input class=' + cls + ' id=' + id + ' ' + more + '></p>';
// Chooses x, and y where there is one, on the first page, and looks at the second one: with the steps as chosen and as
// saved. What the check says, and for each step the class of the field that was written, or why it stopped.
async function numbered(before, after, value = 'V') {
  const page = openPage(code), marks = [], ends = [];
  page.show(form(before));
  for (const cls of ['x', 'y']) {
    const el = page.find('input,select,textarea').find(field => field.getAttribute('class') === cls);
    if (el) assert.equal(page.choose(marks.push(marks.length + 1), el).kind, 'mapped', before);
  }
  for (const at of [reopen(page, marks), page]) {
    at.show(form(after));
    const { kind, why, step, shifted, renamed, later } = at.check(marks, marks.map(() => value)), did = [];
    for (const mark of marks) {
      const known = new Map(fieldsOf(at).map(el => [el, el.events.length + el.clicks]));
      const end = await at.step(mark, value), hit = fieldsOf(at).filter(el => el.events.length + el.clicks > known.get(el)).map(el => el.getAttribute('class'));
      assert.equal(hit.length, end === 'done' ? 1 : 0, after);
      did.push(end === 'done' ? hit[0] : end);
    }
    ends.push([kind === 'refused' ? [why, step] : { ...(shifted ? { shifted } : {}), ...(renamed ? { renamed } : {}), later }, did.join()]);
  }
  assert.deepEqual(ends[0], ends[1], 'saved and opened again: ' + after);
  return ends[0];
}
const refused = ['shifted', 1], fine = { later: [] }, called = { renamed: [1], later: [] };

test('a field that got the id of the chosen one is not written while that one is elsewhere on the page (#138)', async () => {
  const cell = (cls, id, words) => '<tr><td>' + words + '</td><td><input class=' + cls + ' id=' + id + '></td></tr>', rows = (...all) => '<table><tbody>' + all.join('') + '</tbody></table>';
  const area = (cls, id, words) => '<p><label for=' + id + '>' + words + '</label><textarea class=' + cls + ' id=' + id + '></textarea></p>';
  for (const [name, before, after, check, did, value] of [
    ['one more before it', line('x', 'f1', '氏名') + line('y', 'f2', '住所'), line('n', 'f1', '会員番号') + line('x', 'f2', '氏名') + line('y', 'f3', '住所'), refused, 'shifted,shifted'],
    ['names go along with the ids', line('x', 'f1', '氏名', 'name=f1'), line('n', 'f1', '会員番号', 'name=f1') + line('x', 'f2', '氏名', 'name=f2'), refused, 'shifted'],
    ['two changed places', line('x', 'f1', '氏名') + line('y', 'f2', '住所'), line('y', 'f1', '住所') + line('x', 'f2', '氏名'), refused, 'shifted,shifted'],
    ['only a later one', line('x', 'f1', '氏名') + line('y', 'f2', '住所'), line('x', 'f1', '氏名') + line('n', 'f2', '電話') + line('y', 'f3', '住所'), { shifted: [2], later: [] }, 'x,shifted'],
    ['checkboxes', line('x', 'f1', '会員', 'type=checkbox'), line('n', 'f1', '法人', 'type=checkbox') + line('x', 'f2', '会員', 'type=checkbox'), refused, 'shifted', '1'],
    ['longer texts', area('x', 'f1', '備考'), area('n', 'f1', '理由') + area('x', 'f2', '備考'), refused, 'shifted'],
    ['a row more in a table', rows(cell('x', 'q1', '甲'), cell('n', 'q2', '乙')), rows(cell('n', 'q1', '丙'), cell('x', 'q2', '甲'), cell('n', 'q3', '乙')), refused, 'shifted'],
    ['it is not shown', line('x', 'f1', '氏名'), line('n', 'f1', '会員番号') + '<div hidden>' + line('x', 'f2', '氏名') + '</div>', refused, 'shifted'],
  ]) assert.deepEqual(await numbered(before, after, value), [check, did], name);
});

test('a field whose words changed is written as before, and told (#138)', async () => {
  const x = line('x', 'f1', '氏名'), y = line('n', 'f2', '住所');
  for (const [name, before, after, check, did = 'x'] of [
    ['nothing changed', x + y, x + y, fine],
    ['must be filled now', x + y, line('x', 'f1', '氏名（必須）') + y, called],
    ['other words', x + y, line('x', 'f1', 'お名前') + y, called],
    ['no words any more', x + y, '<p><input class=x id=f1></p>' + y, called],
    ['how many letters are left', line('x', 'f1', '備考（残り200文字）') + y, line('x', 'f1', '備考（残り150文字）') + y, called],
    ['the words are on a field of another kind', x + y, line('x', 'f1', 'お名前') + '<p><label for=s1>氏名</label><textarea id=s1></textarea></p>', called],
    // It is gone, and nothing on the page tells that: known, and only told.
    ['the next one moved up', x + y, line('n', 'f1', '住所'), called, 'n'],
    // Two of one name, and none that is told by its name.
    ['two that are called the same', x + line('n', 'f2', '氏名'), x + line('n', 'f2', '氏名'), fine],
    ['no heading when it was chosen', '<p>電話 <input class=x id=f1>-<input id=f2></p>', '<p>内線 <input class=x id=f1></p>', fine],
    ['a new id', x + y, line('x', 'g1', '氏名') + y, fine],
  ]) assert.deepEqual(await numbered(before, after), [check, did], name);
});

test('a target whose id is on a field of the former screen is waited for (#138)', async () => {
  const page = openPage(code), next = form(line('x', 'f1', '住所')), former = form(line('n', 'f1', '氏名') + line('n', 'f2', '住所'));
  page.show(next);
  page.choose(1, page.find('input')[0]);
  page.show(former);
  const old = page.find('input');
  assert.equal(page.look().missing.length, 1, 'no mark on the wrong one');
  setTimeout(() => page.show(next), 300);
  assert.equal((await page.ask('ready', 1, { value: 'V', limit: 10000 })).kind, 'ready');
  assert.equal((await page.ask('act', 1, { value: 'V' })).kind, 'done');
  assert(old.every(el => !el.events.length));
  assert.deepEqual(touched(page).map(el => el.id), ['f1']);
});

test('a value that was written is still looked after when the words or the ids change (#138)', async () => {
  const x = line('x', 'f1', '電話'), y = line('y', 'f2', '電話'), send = '<button type=button>次へ</button>';
  const open = () => {
    const page = openPage(code);
    page.show(form(x + y) + send);
    page.choose(1, page.find('input')[0]);
    page.choose(2, page.find('button').at(-1), 'click');
    return page;
  };
  // The same field is called otherwise: it holds the value, so that the click is done.
  const page = open(), [first] = page.find('input');
  assert.equal(await page.step(1, 'V'), 'done');
  page.find('label')[0].textContent = '電話（自宅）';
  assert.equal(await page.step(2), 'done');
  assert.equal(first.value, 'V');
  // Also when it is called so while it is written.
  const other = open();
  other.find('input')[0].effect = () => { other.find('label')[0].textContent = '電話（自宅）'; };
  assert.equal(await other.step(1, 'V'), 'done');
  // The page was built again with other ids, without the value: nothing is sent.
  const third = open();
  assert.equal(await third.step(1, 'V'), 'done');
  third.show(form(line('n', 'f1', '会員番号') + line('x', 'f2', '電話')) + send);
  assert.equal(await third.step(2), 'reverted');
  assert.equal(third.find('button').at(-1).clicks, 0);
});

test('after the ids have shifted every step can be chosen again, one after the other (#138)', async () => {
  const page = openPage(code), at = id => page.find('input').find(el => el.id === id);
  page.show(form(line('x', 'f1', '氏名') + line('y', 'f2', '住所')));
  page.choose(1, at('f1'));
  page.choose(2, at('f2'));
  page.show(form(line('y', 'f1', '住所') + line('x', 'f2', '氏名')));
  assert.equal(page.choose(3, at('f1')).kind, 'rejected', 'a new step does not get the field of another one');
  assert.equal(page.choose(1, at('f2')).kind, 'mapped');
  assert.equal(page.choose(2, at('f2')).kind, 'rejected', 'it is that of the first step now');
  assert.equal(page.choose(2, at('f1')).kind, 'mapped');
  assert.deepEqual(page.look().missing, []);
  assert.deepEqual([await page.step(1, 'A'), await page.step(2, 'B')], ['done', 'done']);
  assert.deepEqual([at('f1').value, at('f2').value], ['B', 'A']);
});

test('the field that has the id now does not count for the value of the written one with a value of its own (#138)', async () => {
  const send = '<button type=button>登録</button>';
  // While it is written the page puts another field before it, which gets its id.
  for (const [kind, value, first, moved, end] of [['type=number', '5', '1', '', 'reverted'], ['type=tel', '0312345678', '119', '', 'reverted'], ['type=date', '2026-01-02', '2025-12-31', '', 'reverted'],
    ['type=number', '5', '1', '5', 'reverted'], ['', '5', '1', '', 'reverted'],
    // The same value, or the same in the form of the site.
    ['type=number', '5', '5', '', 'done'], ['type=tel', '0312345678', '03-1234-5678', '', 'done']]) {
    const page = openPage(code), what = [kind, value, first, moved].join();
    page.show(form(line('x', 'f1', '数量', kind)) + send);
    page.choose(1, page.find('input')[0]);
    page.find('input')[0].effect = type => {
      if (type === 'change') page.show(form(line('n', 'f1', '箱数', kind + ' value=' + first) + line('x', 'f2', '数量', kind + (moved && ' value=' + moved))) + send);
    };
    assert.equal(await page.step(1, value), end, what);
  }
  // The same element: whatever the site made of the value, as before.
  const page = openPage(code), x = line('x', 'f1', '数量', 'type=number'), y = line('n', 'f2', '重さ', 'type=number');
  page.show(form(x + y));
  page.choose(1, page.find('input')[0]);
  const [own] = page.find('input');
  own.effect = type => { if (type === 'change') { own.value = '10'; [page.find('label')[0].textContent, page.find('label')[1].textContent] = ['箱数', '数量']; } };
  assert.equal(await page.step(1, '5'), 'done');
});

test('steps can be chosen again where the fields changed places and one is called otherwise (#138)', () => {
  const page = openPage(code), at = id => page.find('input').find(el => el.id === id);
  page.show(form(line('x', 'f1', '氏名') + line('y', 'f2', '住所')));
  page.choose(1, at('f1'));
  page.choose(2, at('f2'));
  page.show(form(line('y', 'f1', 'ご住所') + line('x', 'f2', '氏名')));
  assert.equal(page.choose(1, at('f2')).kind, 'rejected', 'that of the second step, which is found by its id');
  assert.equal(page.choose(2, at('f1')).kind, 'mapped');
  assert.equal(page.choose(1, at('f2')).kind, 'mapped');
});

test('choosing a step again on another page does not get it the field of a former step (#138)', () => {
  const page = openPage(code), at = id => page.find('input').find(el => el.id === id);
  page.show(form(line('x', 'f1', '氏名')));
  page.choose(1, at('f1'));
  page.show(form(line('y', 'f1', '電話') + line('n', 'f2', '氏名')));
  assert.equal(page.choose(3, at('f1')).kind, 'rejected');
  assert.equal(page.choose(3, at('f2')).kind, 'mapped');
  assert.equal(page.choose(3, at('f1')).kind, 'rejected', 'its own field is here: nothing has shifted for it');
});

// A table with a row for each article: its name comes once the code is typed, and the words of the row change what its
// fields are called. rebuilt: the page builds the table anew for that. left: a first cell that gets words too.
const articles = ({ tag, named, left }, rows, name = '') => '<table><tbody><tr>' + [...(left ? ['区分'] : []), 'コード', '商品名', '数量'].map(words => '<' + tag + '>' + words + '</' + tag + '>').join('') + '</tr>' +
  Array.from({ length: rows }, (_, i) => '<tr>' + (left ? '<td class=says' + i + '>' + (i ? '' : name) + '</td>' : '') + ['c', 'q'].map(key => '<td><input id=' + key + i + (named ? ' name=' + key + i : '') + '></td>')
    .join('<td class=says' + i + '>' + (i ? '' : name) + '</td>') + '</tr>').join('') + '</tbody></table>';
async function fillArticles(make, { chosen, now, rebuilt, old }) {
  const page = openPage(code), at = id => page.find('input').find(el => el.id === id), show = (rows, name) => page.show(form(articles(make, rows, name)));
  show(chosen);
  for (const [i, id] of ['c0', 'q0'].entries()) assert.equal(page.choose(i + 1, at(id)).kind, 'mapped');
  page.choose(3, page.find('button')[0], 'click');
  if (old) for (const target of page.targets.values()) delete target.kin;
  const run = reopen(page, [1, 2, 3]), of = id => run.find('input').find(el => el.id === id);
  run.show(form(articles(make, now)));
  of('c0').effect = type => {
    if (type !== 'change') return;
    const { value } = of('c0');
    if (rebuilt) { run.show(form(articles(make, now, '商品甲'))); of('c0').value = value; }
    else for (const cell of run.find('td')) if (cell.getAttribute('class') === 'says0') cell.textContent = '商品甲';
  };
  const ends = [];
  for (const [mark, value] of [[1, 'A'], [2, '5'], [3]]) ends.push(await run.step(mark, value));
  return [ends.join(), run.find('input').map(el => el.value).join()];
}

test('a row whose words come while it is filled is not taken for one that has shifted (#138)', async () => {
  for (const tag of ['td', 'th']) for (const left of [false, true]) for (const named of [false, true]) for (const rebuilt of [false, true]) {
    const make = { tag, left, named }, what = JSON.stringify({ ...make, rebuilt });
    assert.deepEqual(await fillArticles(make, { chosen: 2, now: 2, rebuilt }), ['done,done,done', 'A,5,,'], what);
    if (tag === 'th' && !left) continue; // The head stays: nothing changes.
    // More rows than when it was chosen: those are new. What was typed stays, and nothing is typed elsewhere.
    assert.deepEqual(await fillArticles(make, { chosen: 1, now: 2, rebuilt }), ['done,shifted,done', 'A,,,'], what);
    // Chosen by an older version, which kept nothing of the others where there is a name.
    if (named) assert.deepEqual(await fillArticles(make, { chosen: 2, now: 2, rebuilt, old: true }), ['done,shifted,done', 'A,,,'], what);
  }
});

test('the fields that were called the same all along, and a new one (#138)', async () => {
  const two = (first, second, more = '') => line('x', 'f1', first, 'name=a') + line('n', 'f2', second, 'name=b') + more;
  for (const [name, before, after, check, did] of [
    ['only the chosen one is called otherwise', two('電話', '電話'), two('電話（自宅）', '電話'), called, 'x'],
    ['one more before both', two('電話', '電話'), line('n', 'f1', '会員番号', 'name=a') + line('x', 'f2', '電話', 'name=b') + line('n', 'f3', '電話', 'name=c'), refused, 'shifted'],
    // All have one name: those of that name are not those of that heading.
    ['one name for all', line('x', 'f1', '氏名', 'name=v') + line('n', 'f2', '住所', 'name=v'), line('n', 'f1', '会員番号', 'name=v') + line('x', 'f2', '氏名', 'name=v') + line('n', 'f3', '住所', 'name=v'), refused, 'shifted'],
    ['the id is on one without a heading', two('氏名', '住所'), '<p>電話 <input class=n id=f1 name=a>-<input id=f9></p>' + line('x', 'f2', '氏名', 'name=b'), refused, 'shifted'],
    ['others without an id', line('x', 'f1', '電話', 'name=a') + '<p>電話 <input></p>', line('x', 'f1', '電話（自宅）', 'name=a') + '<p>電話 <input></p>', called, 'x'],
    ['one more of them than can be kept', line('x', 'f1', '電話', 'name=a') + Array.from({ length: 256 }, (_, i) => line('n', 'g' + i, '電話')).join(''),
      line('x', 'f1', '電話（自宅）', 'name=a') + line('n', 'new', '電話'), called, 'x'],
  ]) assert.deepEqual(await numbered(before, after), [check, did], name);
});

// ---- What was beside the chosen one, and the chosen one is gone (#115) ----
const plain = (cls, id) => '<p><input class=' + cls + (id && ' id=' + id) + '></p>';
const press = (cls, id) => '<button type=button class=' + cls + (id && ' id=' + id) + '>選択</button>';
// Chooses X on the first page and does the step on the second one, as chosen and from saved steps.
// Returns what was written or pressed, or why it stopped, once if both are the same.
async function after115(before, after, { value = 'V', role = 'input' } = {}) {
  const page = openPage(code), ends = [];
  page.show(before);
  assert.equal(page.choose(1, own(page, 'x'), role).kind, 'mapped', before);
  for (const at of [reopen(page, [1]), page]) {
    at.show(after);
    const end = await at.step(1, role === 'click' ? undefined : value), did = [...new Set(at.find('input,select,button').filter(el => el.events.length || el.clicks).map(el => el.getAttribute('class')))].join();
    if (end !== 'done') assert.equal(did, '', 'nothing may be done where it stops: ' + after);
    ends.push(end === 'done' ? did : end);
  }
  assert.equal(ends[0], ends[1], after);
  return ends[0];
}
const clicks = { role: 'click' }, same = { ...named, kind: 'checkbox' };

test('once the chosen one is gone, the other one that was called the same is not taken for it (#115)', async () => {
  const x = box('x', 'i1'), y = box('y', 'y1'), must = box('x', 'i2', { words: '品名（必須）' });
  for (const [before, after, end, more] of [
    // Another id and another heading at once.
    [form(x + y), form(must + y), 'missing'],
    [form(x + y), form(must + box('y', 'y2')), 'many'],
    // Gone: the other one has its id still, or another one.
    [form(x + y), form(y), 'missing'],
    [form(x + y), form(box('y', 'y2')), 'many'],
    [form(box('x', 'i1', named) + box('y', 'y1', named)), form(box('y', 'y1', named)), 'missing'],
    [form(box('x', 'i1', same) + box('y', 'y1', same)), form(box('y', 'y1', same)), 'missing', { value: '1' }],
    [choices('x', 'f1') + choices('y', 'g1'), choices('y', 'g1'), 'missing', { value: '乙' }],
    [choices('x', 'f1') + choices('y', 'g1'), choices('y', 'g2'), 'many', { value: '乙' }],
    // By the place only, and the two have changed places.
    [form(plain('x', 'i1') + plain('y', 'y1')), form(plain('y', 'y1') + plain('x', 'i2')), 'missing'],
    [form(plain('x', '') + plain('y', 'y1')), form(plain('y', 'y1') + plain('x', '')), 'missing'],
    // Buttons and links.
    [form(press('x', 'b1') + press('y', 'c1')), form(press('y', 'c1')), 'missing', clicks],
    [form(press('x', 'b1') + press('y', '')), form(press('y', '')), 'missing', clicks],
    ['<a class=x id=l1>選択</a><a class=y id=l2>選択</a>', '<a class=y id=l2>選択</a>', 'missing', clicks],
    [form(box('x', 'i1', { kind: 'select' }) + box('y', 'y1', { kind: 'select' })), form(box('y', 'y1', { kind: 'select' })), 'missing'],
    // Any of several others.
    ...['p1', 'p2', 'p3', 'p4'].map((id, _, ids) => [form(x + ids.map(id => box('y', id)).join('')), form(box('y', id)), 'missing']),
  ]) assert.equal(await after115(before, after, more), end, before + ' > ' + after);
});

test('of more buttons than are kept, none is pressed once the id of the chosen one is gone (#115)', async () => {
  const ids = Array.from({ length: 257 }, (_, i) => 'p' + i).sort((a, b) => wordsNumber(a) - wordsNumber(b));
  assert.equal(await after115(form(press('x', 'b1') + ids.map(id => press('y', id)).join('')), form(press('y', ids.at(-1))), clicks), 'missing');
});

test('an id that is another one at every load still finds the only one, and a list may have another length (#115)', async () => {
  const other = (id, words = '数量') => box('z', id, { words });
  for (const [before, after, more] of [
    [form(box('x', 'i1') + other('z1')), form(box('x', 'i2') + other('z2'))],
    [form(box('x', 'i1', named) + box('z', 'z1', { name: 'm' })), form(box('x', 'i2', named) + box('z', 'z2', { name: 'm' }))],
    // The new id is the one that another heading had.
    [form(box('x', 'i1') + other('i2')), form(box('x', 'i2') + other('i3'))],
    [form(box('x', 'i1', { ...same, words: '東' }) + box('y', 'y1', { ...same, words: '西' })), form(box('x', 'i2', { ...same, words: '東' })), { value: '1' }],
    [form(plain('x', 'i1') + plain('z', 'z1')), form(plain('x', 'i2') + plain('z', 'z2'))],
    [choices('x', 'f1'), choices('x', 'f2'), { value: '乙' }],
    // The chosen one is there, whatever is not beside it any more.
    [form(box('x', 'i1') + box('y', 'y1')), form(box('x', 'i1'))],
    [form(press('x', 'b1')), form(press('x', 'b2')), clicks],
    [form(press('x', 'r1') + press('y', 'r2') + press('y', 'r3')), form(press('x', 'r9')), clicks],
  ]) assert.equal(await after115(before, after, more), 'x', before + ' > ' + after);
});

test('what stops since then, and what is known to remain, where nothing tells the two apart (#115)', async () => {
  const x = form(box('x', 'i1') + box('y', 'y1'));
  for (const [before, after, end, more] of [
    // The chosen one is right, and stops.
    [x, form(box('x', 'i2')), 'many'],
    [form(box('x', 'i1', named) + box('y', 'y1', { ...named, words: '数量' })), form(box('x', 'i2', named)), 'many'],
    [form(box('x', 'q1') + box('y', 'q2') + box('y', 'q3')), form(box('x', 'q9')), 'many'],
    [form(plain('x', 'a1') + plain('z', 'a2')), form(plain('x', 'a2') + plain('z', 'a3')), 'missing'],
    // Another one is written or pressed.
    [x, form(box('y', 'i1')), 'y'],
    [form(box('x', 'i1')), form(box('y', 'y1')), 'y'],
    [form(box('x', 'i1') + box('y', 'y1', { words: '備考' })), form(box('y', 'y1')), 'y'],
    [form(plain('x', 'i1') + plain('y', 'y1')), form(plain('y', 'y2') + plain('x', 'i2')), 'y'],
    [form(plain('x', '') + plain('y', '')), form(plain('y', '') + plain('x', '')), 'y'],
    [form(press('x', 'b1') + press('y', 'c1')), form(press('y', 'c2')), 'y', clicks],
  ]) assert.equal(await after115(before, after, more), end, before + ' > ' + after);
  // Steps of an older version do not know what was beside: as before, until they are chosen again.
  const page = openPage(code);
  page.show(x);
  page.choose(1, own(page, 'x'));
  const { beside, ...old } = page.targets.get(1);
  assert.deepEqual(beside, [wordsNumber('y1')]);
  page.targets.set(1, old);
  page.port.say({ action: 'targets', targets: [old] });
  page.show(form(box('y', 'y1')));
  assert.equal(await page.step(1, 'V'), 'done');
  assert.equal(written(page), 'y');
});

test('a later step that may mean the last one of several does not keep the run from starting (#115)', () => {
  const next = '<button type=button class=n id=n>次へ</button>';
  for (const [make, value] of [[(cls, id) => form(box(cls, id)), 'V'], [choices, '乙']]) {
    const page = chosen([make('x', 'i1') + make('y', 'y1'), 'x']);
    page.show(next + make('z', 'z9'));
    assert.equal(page.choose(2, own(page, 'n'), 'click').kind, 'mapped');
    const { kind, later } = page.check([2, 1], ['', value]);
    assert.deepEqual([kind, later], ['checked', [2]], value);
  }
});

test('what looks after values and former screens still sees what is left over (#115)', async () => {
  const held = (page, extra) => page.ask('held', 1, { fields: [{ target: page.targets.get(1), value: 'V1' }], must: null, limit: 3500, ...extra });
  const go = '<button type=button class=s id=s1>検索</button>', both = form(box('x', 'i1') + box('y', 'y1'));
  // Loaded again in the middle of a row, and what was typed is gone: the steps after it must not be done.
  for (const [before, after, typed, kind] of [
    [both, form(box('y', 'y1')), '', 'stuck'],
    [both, form(box('y', 'y2')), '', 'stuck'],
    [form(plain('x', 'a1') + plain('z', 'a2')), form(plain('x', 'a2') + plain('z', 'a3')), '', 'stuck'],
    [form(plain('x', 'a1') + plain('z', 'a2')), form(plain('x', 'a2') + plain('z', 'a3')), 'V1', 'ready'],
    // Nothing of that name: it was on the former page.
    [both, form(box('z', 'z1', { words: '数量' })), '', 'ready'],
  ]) {
    const page = chosen([before, 'x']);
    page.show(after + go);
    const left = own(page, 'x') ?? own(page, 'y');
    if (left) left.value = typed;
    assert.equal((await held(page)).kind, kind, after + typed);
    assert.equal(page.choose(2, own(page, 's'), 'click').kind, 'mapped');
    if (kind === 'ready') assert.equal(await page.step(2), 'done');
  }
  // It was not there at first, and comes empty.
  const late = chosen([both, 'x']);
  late.show(go);
  assert.equal(late.choose(2, own(late, 's'), 'click').kind, 'mapped');
  assert.equal((await held(late)).kind, 'ready');
  late.show(form(box('y', 'y1')) + go);
  assert.notEqual(await late.step(2), 'done');
  assert.equal(own(late, 's').clicks, 0);
  // The field to search was built again and is closed: it holds what was typed, not what was found.
  const search = chosen([both + go, 'x']);
  assert.equal(search.choose(2, own(search, 's'), 'click').kind, 'mapped');
  assert.deepEqual([await search.step(1, 'A2'), await search.step(2)], ['done', 'done']);
  search.show(form('<label>品名 <input class=x id=i2 readonly value=A2></label>') + go);
  assert.equal((await search.ask('watch', 1, { target: undefined, mode: 'value', value: 'A2', known: [], limit: 300 })).kind, 'stuck');
  // Every way to the target tells it from what is left over: a field that is left alone because the cell is empty, though nobody
  // can type into the other one, and the same thing as in the row before (#121).
  for (const [left, extra] of [[box('y', 'y1').replace('<input', '<input readonly'), { value: '', blank: true }], [box('y', 'y1'), { value: 'V1', same: true }]]) {
    const page = chosen([both, 'x']), { screen } = page.targets.get(1), { same, ...rest } = extra;
    const ready = () => page.ask('ready', 1, { ...rest, ...(same ? { last: { same: screen, was: screen } } : {}) });
    assert.equal((await ready()).kind, 'ready', left);
    page.show(form(left));
    assert.equal((await ready()).why, 'missing', left);
  }
  // The former screen was built again: what is meant for the next one is not written there.
  const next = '<h1>確認</h1>' + form(box('c', 'w1')) + go, entry = inner => '<h1>入力</h1>' + form(inner) + go;
  const page = chosen([next, 'c'], [entry(box('x', 'i1') + box('y', 'y1')), 'x']);
  assert.equal(page.choose(3, own(page, 's'), 'click').kind, 'mapped');
  assert.deepEqual([await page.step(2, 'V1'), await page.step(3)], ['done', 'done']);
  page.show(entry(box('x', 'i2')));
  own(page, 'x').value = 'V1';
  assert.equal(await page.step(1, 'V3'), 'former-input');
  assert.equal(own(page, 'x').value, 'V1');
});

// ---- Checkboxes of one name ----
test('checkboxes of one name are told apart by their words', async () => {
  const list = (...names) => form(names.map(x => '<label><input type=checkbox name=opt' + (x === '西' ? ' me' : '') + '> ' + x + '</label>').join(''));
  const { name, heading } = clueOf(list('東', '西', '南'));
  assert.deepEqual([name, heading], ['opt', wordsNumber('西')]);
  assert.equal(await moved(list('東', '西', '南'), list('南', '北', '西'), { value: 'TRUE' }), 2);
  assert.equal(await moved(list('東', '西'), list('西'), { value: '1' }), 0);
  for (const [second, why] of [[list('東', '南'), 'missing'], [list('東'), 'missing'], [list('西', '西'), 'many'], [list('西').replace('opt', 'other'), 'missing']])
    assert.equal(await moved(list('東', '西'), second, { value: '1' }), why);
  assert.equal(await moved(list('東', '西').replace('name', 'id=a1 name').replace(/name(?==opt me)/, 'id=a2 name'), list('南', '西').replace('name', 'id=b1 name').replace(/name(?==opt me)/, 'id=b2 name'), { value: '1' }), 1, 'also when their ids change');
  const page = openPage(code);
  for (const html of [list('西', '西'), '<input type=checkbox name=opt me><input type=checkbox name=opt>', '甲 <input type=checkbox name=opt me> 乙 <input type=checkbox name=opt> 丙']) {
    page.show(html);
    assert.equal(page.choose(1, page.find('[me]')[0]).why, 'many', html);
  }
});

// ---- Radio buttons ----
const radio = '<input type=radio name=sex>';
test('words only beside radio buttons count where one rule tells them apart for the whole group', async () => {
  const good = [
    radio + ' 男　' + radio + ' 女', '男 ' + radio + '　女 ' + radio, radio + '男<br>' + radio + '<span>女</span><br>',
    '<p>' + radio + '男</p><p>' + radio + '女</p>', '<label>' + radio + '</label>男 <label>' + radio + '</label>女',
    table(['性別', radio + '男 ' + radio + '女']), table([radio, '男', radio, '女']), table([radio, '男'], [radio, '女']), table(['男', radio, '女', radio]),
    radio + '男 ' + radio + '女 <input name=other>',
  ];
  for (const html of good) {
    const page = openPage(code);
    page.show(form(html));
    const all = page.find('[name=sex]');
    assert.equal(page.choose(1, all[0]).kind, 'mapped', html);
    assert.equal(await page.step(1, '女'), 'done', html);
    assert.deepEqual(all.map(x => x.checked), [false, true], html);
    assert.equal(page.check([1], ['男女']).code, 'value');
  }
});

test('where it is not clear for every button, the group is not chosen', () => {
  const page = openPage(code);
  for (const html of [
    '性別 ' + radio + '男 ' + radio + '女', radio + '男 ' + radio, radio + ' ' + radio + ' 女', '男 ' + radio + ' 女 ' + radio + ' 不明', radio + '<br>男<br>' + radio + '<br>女',
    '男 ' + radio + '<br>' + radio + ' 女', table(['性別', radio, '男', radio, '女']), table([radio, '', '男', radio, '', '女']), table([radio, '男', '備考', radio, '女', '備考']),
    radio + radio,
  ]) {
    page.show(form(html));
    for (const el of page.find('[name=sex]')) assert.equal(page.choose(1, el).kind, 'rejected', html);
  }
  // Where one button has a label, only labels count: the others have no words to choose by.
  page.show(form('<label>' + radio + ' 甲</label>' + radio + ' 乙'));
  assert.equal(page.choose(1, page.find('[name=sex]')[0]).kind, 'mapped');
  assert.equal(page.check([1], ['乙']).code, 'value');
  assert.equal(page.check([1], ['甲']).kind, 'checked');
  // Without a name they are no group.
  page.show(form('<input type=radio> 男 <input type=radio> 女'));
  assert.equal(page.choose(2, page.find('input')[0]).kind, 'rejected');
});

test('a group is found when the id of its form changes, if it is the only one of its name', async () => {
  const group = (attrs, button = '登録') => '<form ' + attrs + '>' + radio + '男 ' + radio + '女<button>' + button + '</button></form>';
  const go = async second => {
    const page = openPage(code);
    page.show(group('id=f1'));
    page.choose(1, page.find('[name=sex]')[0]);
    page.show(second);
    const why = await page.step(1, '女');
    return [why, page.find('[name=sex]').map(x => x.checked).join()];
  };
  assert.deepEqual(await go(group('id=f1') + group('id=f2')), ['done', 'false,true,false,false'], 'its own id decides first');
  assert.deepEqual(await go(group('id=f2')), ['done', 'false,true']);
  for (const [second, why] of [[group('id=f2') + group('id=f3'), 'many'], [group('id=f2') + group('name=g'), 'many'], [group('name=g'), 'missing'], [group(''), 'missing'],
    [group('id=f2', '検索'), 'missing'], ['<form id=f2><button>登録</button></form>', 'missing']]) assert.equal((await go(second))[0], why, second);
});

// ---- Many fields ----
// The time may grow with the number of fields, but no faster. What reads the whole page once for every field takes a
// hundred times as long for ten times the fields, and a large page stands still. So a large page is compared with a
// small one that is looked at ten times as often. A limit in seconds told more of the computer, and of what else it did
// at the time, than of the code (#138). Code that is slower by the same factor on every page is not noticed here.
test('ten times as many fields take about ten times as long to look at, not a hundred times', () => {
  const pageOf = length => {
    const page = openPage(code), rows = Array.from({ length }, (_, i) => ['項目' + i, '<input>', '備考' + i, '<input type=checkbox>' + (i % 2 ? '' : ' 済')]);
    page.show(form(table(...rows, ['', '<input me>-<input class=b>'])) + form(table(['品名', '数量'], ...Array.from({ length }, () => ['<input>', '<input>']))));
    return page;
  };
  const time = (page, times) => {
    const from = performance.now();
    for (let i = 0; i < times; i++) {
      page.choose(1, page.find('[me]')[0]);
      page.choose(2, page.find('input')[0]);
      page.look();
      assert.equal(page.check([1, 2], ['X', 'X']).kind, 'checked');
    }
    return performance.now() - from;
  };
  time(pageOf(10), 20); // The first looks are slower: nothing is compiled yet.
  // Larger and larger, so that code that is far too slow is told early and not after many minutes.
  for (const length of [100, 400, 1500]) {
    const small = pageOf(length / 10), large = pageOf(length), said = [];
    // One right after the other, so that a busy computer slows down both. Something may still come between them: what two
    // of three say counts. Seen: about 1.1 for this code, and 1.7 or more where something is not kept but read again.
    let fine = 0, slow = 0;
    while (fine < 2 && slow < 2) {
      const few = time(small, 10), many = time(large, 1), ratio = many / few;
      if (ratio < 1.5) fine++; else slow++;
      said.push(Math.round(few) + ' and ' + Math.round(many) + ' ms, ratio ' + ratio.toFixed(2));
    }
    console.log('# ' + fieldsOf(small).length + ' fields ten times and ' + fieldsOf(large).length + ' fields once: ' + said.join('; '));
    assert(slow < 2, 'the time grows faster than the number of fields: ' + said.join('; '));
  }
});

// ---- Saved steps (#51 C-2) ----
test('clues that were saved as text and read again find the same elements, and each is named when it is there', async () => {
  const inner = table(['氏名', '<input me>', '電話', '<input> - <input me>'], ['配送', '<input type=radio name=way value=1 me>標準 <input type=radio name=way value=2>急ぎ']);
  const page = openPage(code), html = form(inner, '登録');
  page.show(html);
  const roles = ['input', 'input', 'input', 'click'];
  for (const [i, el] of [...page.find('[me]'), ...page.find('button')].entries()) assert.equal(page.choose(i + 1, el, roles[i]).kind, 'mapped');
  const raw = { format: 'csvbroin-web-plan', version: 1, name: 'x', origin: 'https://a.invalid', path: '/p', steps: [...page.targets.values()].map((clue, i) =>
    roles[i] === 'click' ? { kind: 'click', target: clue } : { kind: 'fill', column: i + 1, header: null, target: clue }) };
  const text = JSON.stringify(acceptPlan(raw).plan);
  for (const word of ['氏名', '電話', '配送', '標準', '登録']) assert(!text.includes(word), 'words of the page are saved: ' + word);
  const next = openPage(code);
  next.show('<p>ほかのページ</p>');
  const targets = JSON.parse(text).steps.map(({ target }, i) => ({ ...target, mark: i + 1 }));
  next.port.say({ action: 'begin', targets, marks: true, unnamed: [1, 2, 3, 4] });
  assert.deepEqual(next.look(), { kind: 'present', missing: [1, 2, 3, 4], placed: [2] });
  next.show(html);
  assert.deepEqual(next.look(), { kind: 'present', missing: [], placed: [2], named: [{ mark: 1, shape: 'input', name: '氏名' }, { mark: 2, shape: 'input' },
    { mark: 3, shape: 'input' }, { mark: 4, shape: 'button', name: '登録' }] });
  assert.deepEqual(touched(next), [], 'nothing is written by looking');
  targets.forEach(target => next.targets.set(target.mark, target));
  assert.equal(await next.step(1, 'X'), 'done');
  assert.equal(await next.step(2, '0001'), 'done');
  assert.deepEqual(fieldsOf(next).slice(0, 3).map(x => x.value), ['X', '', '0001']);
});
