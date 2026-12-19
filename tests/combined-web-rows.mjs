// Several rows in one go, in the unpacked ZIP (#51 B-2a). Each row must be sent exactly once.
import assert from 'node:assert/strict';

function tools({ page, act, choose, until, sendFixture }) {
  const from = sendFixture.posts().length;
  const status = async () => (await act())?.status ?? '';
  const says = text => until(async () => (await status()).includes(text), 'the panel did not say: ' + text, 40000)
    .catch(async error => { throw Error(error.message + ' / ' + await status()); });
  // The names that arrived since this scenario began, in order.
  const names = () => sendFixture.posts().slice(from).map(([path, body]) => path + ' ' + new URLSearchParams(body).get('name'));
  const prepare = async name => {
    await act('workflow', name);
    await until(async () => (await act()).start, 'the rows did not pass the check: ' + name);
    return (await act()).preview;
  };
  return { status, says, names, prepare,
    run: async name => { const shown = await prepare(name); await act('click', 'webStart'); return shown; },
    // Chooses the button or link that leads back.
    back: async selector => {
      await act('click', 'webReturnPress');
      await until(() => page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')),
        'choosing the way back did not start');
      const box = await page.locator(selector).first().boundingBox();
      assert(box, selector);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
    setup: async () => {
      await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#name', 1);
      await choose(page, { index: 1, kind: 'fill', column: 'B' }, '#kind', 2);
      await choose(page, { index: 2, kind: 'click' }, 'form button', 3); // It has no id.
    } };
}
const sent = rows => rows.map(row => '/entry-done ' + row);
const offered = ['戻るボタンを押す（おすすめ）', '最初のページを開き直す'];
const path = page => new URL(page.url()).pathname;

export async function verifyCombinedRows(scope) {
  const { page, act, until } = scope, { says, names, run, back, setup } = tools(scope);
  await setup();
  assert.match((await act()).list[2], /ボタン「登録する」/);
  assert.deepEqual((await act()).back, [], 'nothing is asked before a row was run');
  await run('1行だけ試す');
  await says('次の行へ進みました');
  assert.equal(path(page), '/entry-done');
  await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for');
  await back('.twin'); // Two links with the same words: never a guess.
  await says('対象外または重複');
  assert.equal(path(page), '/entry-done');
  await back('a[href="/entry-menu"]'); // Leads to a page without the form.
  await says('この戻り方は使えませんでした');
  assert.equal(path(page), '/entry-menu');
  assert.deepEqual((await act()).back, offered);
  await act('click', 'webReturnOpen');
  await says('最初の対象が見つかりました');
  assert.equal(path(page), '/entry');
  assert.equal(await page.locator('#name').inputValue(), '', 'trying types nothing');
  assert.deepEqual(names(), sent(['ROW-1']));
  console.log('COMBO_WEB_RETURN_TRY_PASS: button and links without an id; a double is refused; each way back is tried on the spot');

  // Without a way back the run stops after the first row, before anything of the next one.
  await act('click', 'webReturnChange');
  const shown = await run('最後まで実行');
  assert.match(shown, /／3件[^]*値が欄に合わないため飛ばす行：1件（3行目）/);
  await says('4行目の前で止まりました');
  assert.deepEqual(names(), sent(['ROW-1', 'ROW-2']));
  assert.equal(path(page), '/entry-done');
  await back('a[href="/entry"]');
  await says('最初の対象が見つかりました');
  const rest = await run('最後まで実行');
  assert.match(rest, /／2件[^]*次の行への戻り方：印\d+：リンク「続けて登録」を押す/);
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(1500);
  assert.deepEqual(names(), sent(['ROW-1', 'ROW-2', 'ROW-4', 'ROW-5']), 'each row is sent exactly once, in order');
  assert.match((await act()).result, /全体：実行済み（未確認）4・飛ばした1$/);
  console.log('COMBO_WEB_ROWS_PASS: input, send, result page, back by the link, row after row; each sent once, a bad one passed over');
}

export async function verifyCombinedReopen(scope) {
  const { page, act } = scope, { says, names, run, setup } = tools(scope);
  await setup();
  await run('最後まで実行');
  await says('2行目の前で止まりました');
  await act('click', 'webReturnOpen');
  await says('最初の対象が見つかりました');
  await run('最後まで実行');
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(1500);
  assert.deepEqual(names(), sent(['OPEN-1', 'OPEN-2', 'OPEN-3']));
  // From the result page, with the way back known: the run goes back by itself. The row is stated to be done.
  const again = await tools(scope).prepare('1行だけ試す');
  assert.match(again, /この行は実行済み（未確認）です。[^]*開始すると、先に最初のページへ戻ります/);
  assert.equal(path(page), '/entry-done', 'not before the start');
  await act('click', 'webCancel');
  await says('中止しました');
  assert.equal(names().length, 3);
  console.log('COMBO_WEB_REOPEN_PASS: the first page is opened again between the rows; each sent once');
}

// A link that opens another tab: the click counts as done, and only the first tab is used.
export async function verifyCombinedNewTab(scope) {
  const { page, choose, context } = scope, { says, names, run } = tools(scope), before = context.pages();
  await choose(page, { index: 0, kind: 'click' }, '#beside', 1);
  await run('実行');
  await says('クリックまで実行しました');
  await page.waitForTimeout(1500);
  assert.equal(path(page), '/entry-done');
  const opened = context.pages().filter(other => !before.includes(other));
  for (const other of opened) {
    assert.equal(await other.evaluate(() => document.querySelectorAll('[data-csvbroin-marks]').length + (document.getElementById('name')?.value ?? '').length), 0);
    await other.close();
  }
  assert.deepEqual(names(), []);
  console.log('COMBO_WEB_NEW_TAB_PASS: the click is done, nothing is written to another tab; tabs opened: ' + opened.length);
}

export async function verifyCombinedManyRows(scope) {
  const { page, act, choose, until, sendFixture, view, panelUrl } = scope, { says, run, prepare } = tools(scope);
  const before = sendFixture.accepted().length, cases = () => sendFixture.accepted().slice(before);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
  await run('最後まで実行');
  await says('最後の行まで終わりました。実行済み（未確認）25件。');
  await page.waitForTimeout(1000);
  const all = Array.from({ length: 25 }, (_, i) => 'STAY-' + (i + 1));
  assert.deepEqual(cases(), all, 'each of the 25 rows is sent exactly once, in order');
  assert.deepEqual((await act()).back, [], 'a page that stays needs no way back');

  // The real table: the first row is deleted, one is edited, one is added. Only the added one is left to run.
  const table = work => view.evaluate(({ url, work }) => {
    const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url);
    const $ = id => side.document.getElementById(id), cell = row => $('grid').querySelectorAll('tr')[row].querySelector('td button').click();
    if (work === 'delete') { while (!$('previous').disabled) $('previous').click(); cell(2); $('delRow').click(); $('accept').click(); }
    if (work === 'edit') { cell(2); $('edit').click(); $('cell').value = 'EDITED'; $('commitCell').click(); }
    if (work === 'add') { $('addRow').click(); $('edit').click(); $('cell').value = 'STAY-26'; $('commitCell').click(); while (!$('previous').disabled) $('previous').click(); cell(2); }
    return $('summary').textContent;
  }, { url: panelUrl(), work });
  await act('click', 'webTable');
  await table('delete');
  await table('edit');
  assert.match(await table('add'), /25行/);
  await act('back');
  const shown = await prepare('最後まで実行');
  assert.match(shown, /／1件\n[^]*25行目\n1列目: STAY-26[^]*実行済み（未確認）のため飛ばす行：24件[^]*実行した後に値を変えた行：1件（1行目）/);
  await act('click', 'webStart');
  await says('最後の行まで終わりました。実行済み（未確認）1件。');
  await until(() => cases().length === 26, 'the added row was not sent');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), [...all, 'STAY-26']);
  console.log('COMBO_WEB_MANY_ROWS_PASS: 25 rows on a page that stays, each sent once; edits of the table never mix up what was run');
}

// ---- The text that tells a success, going on, saving, and a page loaded again (#51 B-2b) ----
const inPanel = ({ view, panelUrl }, work, value) => view.evaluate(async ({ url, work, value }) => {
  const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url);
  const $ = id => side.document.getElementById(id);
  if (work === 'save') {
    const { createObjectURL } = side.URL;
    let blob;
    side.URL.createObjectURL = made => { blob = made; return createObjectURL.call(side.URL, made); };
    try { $('webSave').click(); } finally { side.URL.createObjectURL = createObjectURL; }
    return { bytes: Array.from(new Uint8Array(await blob.arrayBuffer())), note: $('webSaveNote').textContent };
  }
  const states = () => [...$('grid').querySelectorAll('th[data-row]')].map(cell => cell.querySelector('.web-state')?.textContent ?? '');
  if (work === 'states') return { states: states(), sum: $('webTableResult').textContent, unsaved: $('webSaveNote').textContent,
    question: $('confirm').open ? $('question').textContent : '' };
  if (work === 'pages') {
    const from = side.performance.now();
    for (let i = 0; i < value; i++) { $('previous').click(); $('grid').getBoundingClientRect(); }
    return { ms: side.performance.now() - from, states: states() };
  }
}, { url: panelUrl(), work, value });

// The page stays and writes the same words again for each row, without taking them away first.
export async function verifyCombinedMark(scope) {
  const { page, act, choose, until, sendFixture } = scope, { says, run, prepare } = tools(scope);
  const before = sendFixture.accepted().length, cases = () => sendFixture.accepted().slice(before);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
  await act('configure', { webMark: '受付' });
  assert.match(await run('最後まで実行'), /成功の目印：「受付」/);
  await says('3行目の手順2で止まりました：目印の文字は前から出ていたため'); // The site answered, but left the old words.
  assert.deepEqual(cases(), ['M-1', 'M-2', 'OLD-3']);
  assert.match((await act()).result, /全体：成功2・要確認1・未実行3$/);
  console.log('COMBO_WEB_MARK_STAY_PASS: the same words written again count for each row; words that only stayed do not');

  // The next row, and on after a row that needs a look.
  const shown = await prepare('次の行から続ける');
  assert.match(shown, /／3件\n[^]*4行目\n1列目: NG-4/);
  assert.match(shown, /目印の文字は、今のページにも出ています/);
  await act('configure', { webOnward: true });
  await act('click', 'webStart');
  await says('最後の行まで終わりました。成功2件・要確認1件。要確認の行：1件（4行目）。');
  await page.waitForTimeout(1000);
  assert.deepEqual(cases(), ['M-1', 'M-2', 'OLD-3', 'NG-4', 'M-5', 'M-6'], 'each row is sent exactly once, in order');
  console.log('COMBO_WEB_ONWARD_PASS: on with the next row after a stop, and past a row without the text; nothing sent twice');

  const { bytes, note } = await inPanel(scope, 'save'), text = new TextDecoder().decode(new Uint8Array(bytes));
  assert.deepEqual(bytes.slice(0, 3), [0xef, 0xbb, 0xbf]);
  const rows = text.split('\r\n');
  assert.equal(rows[0], '行番号,結果,止まった手順,理由,時刻');
  assert.deepEqual(rows.slice(1, -1).map(row => row.split(',').slice(0, 3).join()), ['1,成功,', '2,成功,', '3,要確認,2', '4,要確認,2', '5,成功,', '6,成功,']);
  assert(rows.slice(1, -1).every(row => /,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row)));
  assert.doesNotMatch(text, /M-|OLD-|NG-|依頼番号|「|http|invalid/);
  assert.match(note, /保存を依頼しました/);
  await act('click', 'webTable');
  const table = await inPanel(scope, 'states');
  assert.deepEqual(table.states, ['', '成功', '成功', '要確認', '要確認', '成功', '成功']);
  assert.equal(table.sum, '全体：成功4・要確認2');
  await act('back');
  console.log('COMBO_WEB_RESULT_FILE_PASS: the file holds row, result, step, reason and time only; the table shows the results in words');
}

// The page moves on two seconds after the press; until then the old form can still be typed into.
export async function verifyCombinedMarkMoves(scope) {
  const { page, act, how } = scope, { says, names, run, back, setup } = tools(scope);
  await setup();
  await act('configure', { webMark: '受付しました' });
  await run('1行だけ試す');
  await says('目印の文字を確認しました');
  assert.equal(path(page), '/slow-done');
  if (how === 'open') await act('click', 'webReturnOpen');
  else await back('a');
  await says('最初の対象が見つかりました');
  await run('最後まで実行');
  await says('最後の行まで終わりました。成功2件。');
  await page.waitForTimeout(2500);
  assert.deepEqual(names(), ['SLOW-1', 'SLOW-2', 'SLOW-3'].map(row => '/slow-done ' + row), 'the way back must not take a send back');
  assert.match((await act()).result, /全体：成功3$/);
  console.log('COMBO_WEB_MARK_MOVE_PASS (' + how + '): a page that moves on late; the way back waits for the text, each row sent once');
}

// Choosing in the list sends the form to the same page at once.
export async function verifyCombinedSelfReload(scope) {
  const { page, act, until, sendFixture, site } = scope, { says, names, run, setup } = tools(scope);
  await setup();
  await run('1行だけ試す');
  await says('次の行へ進みました');
  assert.equal(path(page), '/entry-done');
  assert.deepEqual(names(), ['/depend LOAD-1', '/entry-done LOAD-1']);
  assert.match(sendFixture.posts().at(-1)[1], /kind=N/);
  // This one forgets the name.
  await page.goto(site + '/depend-lost');
  await until(async () => (await act()).list.every(step => !step.includes('ありません')), 'the targets were not found again');
  await run('1行だけ試す');
  await says('2行目の手順2で止まりました：ページが読み込み直され、入力した値が残っていません');
  await page.waitForTimeout(1000);
  assert.deepEqual(names().slice(2), ['/depend-lost LOAD-2'], 'nothing is typed again and nothing is sent');
  assert.equal(await page.locator('#name').inputValue(), '');
  assert.match((await act()).result, /全体：実行済み（未確認）1・要確認1$/);
  console.log('COMBO_WEB_SELF_RELOAD_PASS: goes on where the page kept the values, stops where it did not');
}

// The longest table, 2000 rows with its header; nearly all rows are passed over at once.
export async function verifyCombinedLongTable(scope) {
  const { page, act, choose, until } = scope, { says, run } = tools(scope);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#kind', 1);
  await run('最後まで実行');
  await says('最後の行まで終わりました。実行済み（未確認）2件・飛ばした1997件。');
  await act('click', 'webTable');
  const last = await inPanel(scope, 'states');
  assert.equal(last.states.at(-1), '実行済み（未確認）');
  assert.match(last.unsaved, /まだ保存していません/);
  const { ms, states } = await inPanel(scope, 'pages', 100);
  assert.deepEqual(states.filter(state => state !== '飛ばした'), []);
  assert(ms < 5000, 'the table is slow with 2000 results: ' + ms);
  // Another table: the results that were not saved are told in the question that is there already.
  await act('csv', 'kind\nN\n');
  await until(async () => (await inPanel(scope, 'states')).question.startsWith('保存していない実行結果は消えます。'), 'the loss was not told');
  await act('back');
  assert.match((await act()).result, /飛ばした1997$/, 'nothing changes before the answer');
  console.log('COMBO_WEB_LONG_TABLE_PASS: 1999 rows and a header, with a result each; 100 pages of the table in ' + Math.round(ms) + ' ms');
}

// Empty cells keep what the fields hold, also in the first step.
export async function verifyCombinedBlankCells(scope) {
  const { page, act, sendFixture } = scope, { says, prepare, setup } = tools(scope), from = sendFixture.posts().length;
  await setup();
  assert.match(await prepare('最後まで実行'), /／1件\n[^]*値が欄に合わないため飛ばす行：1件（1行目）/);
  await act('configure', { webBlank: true });
  assert.match((await act()).preview, /／2件\n[^]*2列目: （空欄：入力しません）/);
  await act('click', 'webStart');
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(1000);
  assert.deepEqual(sendFixture.posts().slice(from), [['/edit', 'name=EDIT-1&kind=S'], ['/edit', 'name=FORMER&kind=N']]);
  console.log('COMBO_WEB_BLANK_PASS: the fields of empty cells keep their values and are sent with them');
}
