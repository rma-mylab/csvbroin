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
  await says('最後の行まで終わりました。実行済み2件。');
  await page.waitForTimeout(1500);
  assert.deepEqual(names(), sent(['ROW-1', 'ROW-2', 'ROW-4', 'ROW-5']), 'each row is sent exactly once, in order');
  assert.match((await act()).result, /全体：実行済み4・飛ばした1$/);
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
  await says('最後の行まで終わりました。実行済み2件。');
  await page.waitForTimeout(1500);
  assert.deepEqual(names(), sent(['OPEN-1', 'OPEN-2', 'OPEN-3']));
  // From the result page, with the way back known: the run goes back by itself. The row is stated to be done.
  const again = await tools(scope).prepare('1行だけ試す');
  assert.match(again, /この行は実行済みです。[^]*開始すると、先に最初のページへ戻ります/);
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
  await says('最後の行まで終わりました。実行済み25件。');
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
  assert.match(shown, /／1件\n[^]*25行目\n1列目: STAY-26[^]*実行済みのため飛ばす行：24件[^]*実行した後に値を変えた行：1件（1行目）/);
  await act('click', 'webStart');
  await says('最後の行まで終わりました。実行済み1件。');
  await until(() => cases().length === 26, 'the added row was not sent');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), [...all, 'STAY-26']);
  console.log('COMBO_WEB_MANY_ROWS_PASS: 25 rows on a page that stays, each sent once; edits of the table never mix up what was run');
}
