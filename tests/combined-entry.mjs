// Issue #51: the ordinary Web panel and the tutorial (bundled demo) panel must not be mistaken for each other.
import assert from 'node:assert/strict';
import { buttons, kindButton, parts as places } from './combined-panel-driver.mjs';

const demoOnly = '#opsTab, #planTab, #runTab, #opsPane, #planPane, #runPane, #diagnostics, #runDiagnostics';
// The ordinary Web panel is one screen: no tabs; these are the buttons it starts with, and those at the steps.
const firstButtons = ['CSVを読み込む', 'Excelから貼り付ける', '新しい表を作る', 'CSVを使わずに手順を作る'];
const mainButtons = ['CSVを読み込む', 'Excelから貼り付ける', '連続で選ぶ', '＋追加', '1行だけ試す', '最後まで実行'];
const narrow = { width: 280, height: 700 };
const widths = [280, 360, 400];

export async function fits(page, where) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const out = [...document.querySelectorAll('h1, h2, h3, p, a, button, summary, select, li, ol, ul, label, input, #webSheet, #webSheet *, #webRowResult, #webReturn, #webWait')]
      .filter(el => !el.closest('.grid') && el.getClientRects().length)
      .filter(el => { const r = el.getBoundingClientRect(); return r.left < 0 || r.right > width + 0.5; })
      .map(el => el.id || el.textContent.slice(0, 20));
    if (document.documentElement.scrollWidth > width) out.push('page ' + document.documentElement.scrollWidth);
    return out;
  });
  assert.deepEqual(over, [], where + ' does not fit a narrow panel');
}

// Walks the real keyboard order and returns every focused element.
async function tabStops(page, forbidden) {
  const stops = new Set();
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(selector => {
      const el = document.activeElement;
      return { id: el?.id || el?.tagName || '', forbidden: Boolean(el?.closest(selector)) };
    }, forbidden);
    assert(!stop.forbidden, 'the keyboard reached ' + stop.id);
    stops.add(stop.id);
  }
  return stops;
}

// Putting a table in, and the table screen (#94): a paste, a file that is not UTF-8, another table, and what is folded in.
async function verifyTableScreen({ page, origin, shots }) {
  const button = name => page.getByRole('button', { name, exact: true }), seen = id => page.locator('#' + id).isVisible(), text = id => page.locator('#' + id).textContent();
  const paste = value => page.evaluate(value => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, value);
  const picture = async (name, heights = [760]) => {
    for (const width of [280, 360]) for (const height of heights) {
      await page.setViewportSize({ width, height });
      await fits(page, name + ' at ' + width);
      shots?.push({ name: name + ' / ' + width + 'px', width, data: (await page.screenshot({ fullPage: true })).toString('base64') });
    }
    await page.setViewportSize(narrow);
  };
  const grid = () => page.evaluate(() => [...document.querySelectorAll('#grid tr')].map(row => [...row.children].map(cell => cell.textContent.trim())));
  const cells = [['氏名', '数量', '区分'], ['架空一郎', '3', '新規'], ['架空二郎', '5"', '継続'], ['"架空" 三郎', '250', '新規'], ['架空四郎', '1', '新規'], ['架空五郎', '25', '継続']];
  const excel = rows => rows.map(row => row.join('\t')).join('\r\n') + '\r\n';

  await page.goto(origin + 'panel-tab.html');
  await until(() => seen('webBegin'), 'how to begin was not shown');
  await picture('T1 before a table');
  // The button turns into the box, which has the focus; Escape and the button below it lead back.
  await button('Excelから貼り付ける').click();
  assert.deepEqual([await page.evaluate(() => document.activeElement.id), await seen('webPaste'), await seen('webPasteNote')], ['pasteArea', false, true]);
  await page.keyboard.type('abc');
  assert.equal(await page.locator('#pasteArea').inputValue(), '', 'nothing can be typed in');
  await picture('T2 the box to paste into');
  await page.locator('#webPasteStop').focus(); // Also from the button below the box.
  await page.keyboard.press('Escape');
  assert.deepEqual([await page.evaluate(() => document.activeElement.id), await seen('pasteArea')], ['webPaste', false]);
  await button('Excelから貼り付ける').click();
  // What cannot be read is told there, and the box stays.
  await paste('a\tb\r\nc\r\n');
  assert.deepEqual([await text('webCsvStatus'), await seen('pasteArea'), await seen('dataPane'), await seen('webRetry')], ['2行目の列数が一致しません。', true, false, false]);
  await paste(excel(cells));
  assert.deepEqual([await seen('dataPane'), await seen('webPane'), await text('dataStatus'), await text('summary')],
    [true, false, '5行・3列を貼り付けました。列がずれていないか確認してください。', '表：5行・3列']);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'summary', 'the keyboard goes on from the table');
  assert.deepEqual(await grid(), [['行', 'A列', 'B列', 'C列'], ['見出し', ...cells[0]], ...cells.slice(1).map((row, i) => [i + 1 + '行目', ...row])]);
  assert.deepEqual([await seen('webSwapBox'), await seen('webPages'), await seen('delRow')], [false, false, false]);
  await picture('T3 pasted');
  await page.setViewportSize(narrow);
  await page.locator('#grid td button', { hasText: '250' }).click();
  await page.evaluate(() => { document.getElementById('searchBox').open = document.getElementById('webTableMore').open = true; });
  assert.deepEqual([await text('delRow'), await text('delColumn')], ['3行目を削除', 'B列を削除']);
  assert.equal(await text('webCellAt'), '3行目・B列 数量');
  await picture('T4 search and the rest, opened');
  await button('B列を削除').click();
  assert.equal(await text('question'), 'B列を削除しますか？');
  await page.locator('#reject').click();
  await page.evaluate(() => { document.getElementById('searchBox').open = document.getElementById('webTableMore').open = false; });

  // Another table from there. One that was changed is asked about, and stays if it is not to go.
  await button('＋行').click();
  await button('データを切り替える').click();
  assert.equal(await page.locator('#webSwap').getAttribute('aria-expanded'), 'true');
  for (const name of ['CSVを読み込む', 'Excelから貼り付ける', '新しい表を作る']) assert(await button(name).isVisible(), name);
  await picture('T5 another table');
  assert((await tabStops(page, demoOnly)).has('webSwapPaste'));
  await page.locator('#webSwapPaste').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pasteArea');
  await paste('見出し\r\n値\r\n');
  await until(() => seen('confirm'), 'nothing was asked before the table went');
  await page.locator('#reject').click();
  assert.equal(await text('summary'), '表：6行・3列');
  await page.locator('#pasteArea').focus();
  await paste('見出し\r\n値\r\n');
  await page.locator('#accept').click();
  assert.deepEqual([await text('summary'), await text('dataStatus'), await seen('webSwapBox')], ['表：1行・1列', '1行・1列を貼り付けました。列がずれていないか確認してください。', false]);

  // The same with a file: the screen stays, and the keyboard goes on from the new table.
  await button('データを切り替える').click();
  await page.locator('#webSwapLoad').focus();
  await page.locator('#sourceFile').setInputFiles({ name: 'next.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b,c\n1,2,3\n') });
  await until(async () => (await text('summary')) === '表：1行・3列', 'the file did not replace the table');
  assert.deepEqual([await page.evaluate(() => document.activeElement.id), await seen('dataPane'), await seen('webSwapBox')], ['summary', true, false]);

  // A file in Shift_JIS: never read as such by itself.
  const file = bytes => page.locator('#sourceFile').setInputFiles({ name: 'excel.csv', mimeType: 'text/csv', buffer: Buffer.from(bytes) });
  const shiftJis = [0x8e, 0x81, 0x96, 0xbc, 0x0d, 0x0a, 0x89, 0xcb, 0x8b, 0xf3, 0x0d, 0x0a]; // 氏名, 架空
  await page.goto(origin + 'panel-tab.html');
  await file(shiftJis);
  await until(() => seen('webRetry'), 'reading it as Shift_JIS was not offered');
  assert.deepEqual([await text('webCsvStatus'), await seen('webBegin')], ['このファイルはUTF-8では読めませんでした。Excelで保存したCSVなら、Shift_JISのことがあります。', true]);
  await picture('T6 not UTF-8');
  await button('Shift_JISで読み直す').click();
  await until(async () => (await text('webRowValues')) === '架空', 'the file was not read as Shift_JIS');
  assert.deepEqual([await seen('webRetry'), await page.locator('#encoding').inputValue(), await seen('webTable')], [false, 'utf-8', true]);
  // Neither of the two: no button that leads nowhere.
  await page.goto(origin + 'panel-tab.html');
  await file([0x61, 0xff, 0xfe, 0x0a]);
  await until(() => seen('webRetry'), 'reading it as Shift_JIS was not offered');
  await page.locator('#webRetry').press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'webLoad', 'the keyboard goes on from a place that stays');
  await until(async () => (await text('webCsvStatus')) === 'このファイルはShift_JISでは読めませんでした。', 'the second refusal was not told');
  assert.deepEqual([await seen('webRetry'), await seen('webBegin')], [false, true]);

  // No heading row, a new table, and the table taken away.
  const heading = page.getByRole('checkbox', { name: '1行目を見出しにする' });
  await button('Excelから貼り付ける').click();
  await paste(excel(cells.slice(1)));
  assert.deepEqual([await text('summary'), await heading.isChecked()], ['表：4行・3列', true]);
  await heading.uncheck();
  assert.deepEqual([await text('summary'), (await grid())[1], await text('dataStatus')], ['表：5行・3列（見出しなし）', ['1行目', ...cells[1]], '1行目も、登録する行にしました。']);
  assert.equal(await page.locator('#grid tr.chosen th').textContent(), '1行目', 'the first row to run is the one in view');
  await picture('T8 no heading');
  // The next table in place of one without a heading has none either, and this is told.
  await button('データを切り替える').click();
  await page.locator('#webSwapPaste').click();
  await paste(excel(cells.slice(1, 3)));
  assert.deepEqual([await text('summary'), await text('dataStatus')], ['表：2行・3列（見出しなし）', '2行・3列を貼り付けました。列がずれていないか確認してください。前の表と同じく、見出しなしで読み込みました。']);
  await page.locator('#webTableMore summary').click();
  await button('表を消す').click();
  await page.locator('#accept').click();
  assert.deepEqual([await seen('workspace'), await seen('webSwap'), await seen('webSwapBox')], [false, false, true]);
  await picture('T7 no table on the table screen');
  await button('新しい表を作る').click();
  assert.deepEqual([await text('summary'), await seen('webSwapBox')], ['表：1行・2列', false]);
  await button('手順に戻る').click();
  assert.deepEqual([await seen('webPane'), await text('webCsvStatus')], [true, '']);
  // Only a heading was copied.
  await page.goto(origin + 'panel-tab.html');
  await button('Excelから貼り付ける').click();
  await paste('氏名\t数量\r\n');
  assert.match(await text('dataStatus'), /^貼り付けたのは1行だけなので、見出しとして扱いました。/);
  assert.deepEqual([await heading.isDisabled(), await text('webHeaderNote')], [true, '1行だけの表では切り替えられません。']);

  // Rewriting cells with the real keyboard (#94 4b).
  await page.goto(origin + 'panel-tab.html');
  await button('Excelから貼り付ける').click();
  await paste(excel(cells));
  const cell = (row, column) => page.locator('#grid tr').nth(row + 1).locator('td button').nth(column), at = () => text('webCellAt');
  const box = page.locator('#webCell'), focus = () => page.evaluate(() => document.activeElement.id), values = async () => (await grid()).slice(1).map(row => row.slice(1));
  assert.deepEqual([await seen('webCellHint'), await seen('webCellBox')], [true, false]);
  await cell(3, 1).click();
  assert.deepEqual([await at(), await box.inputValue(), await focus(), await seen('webCellHint'), await text('dataStatus')], ['3行目・B列 数量', '250', 'webCell', false, '']);
  assert.deepEqual([await page.locator('#webCellSettle').isDisabled(), await page.locator('#webCellUndo').isDisabled()], [true, true]);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('100');
  assert.deepEqual(await values(), cells, 'only typed');
  await picture('T9 rewriting a cell', [760, 400]);
  await page.keyboard.press('Enter');
  const now = cells.map(row => row.slice());
  now[3][1] = '100';
  assert.deepEqual([await values(), await at(), await box.inputValue(), await focus()], [now, '4行目・B列 数量', '1', 'webCell']);
  // Escape takes back what was typed; Shift+Enter is a line break.
  await page.keyboard.type('9');
  await page.keyboard.press('Escape');
  assert.deepEqual([await box.inputValue(), await values()], ['1', now]);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('2');
  await button('確定').click();
  now[4][1] = '1↵2';
  assert.deepEqual([await values(), await at(), await focus()], [now, '4行目・B列 数量', 'webCell']);
  // Japanese text: the Enter that ends the conversion settles nothing.
  await cell(5, 0).click();
  await page.keyboard.press('Control+A');
  const keys = await page.context().newCDPSession(page);
  await keys.send('Input.imeSetComposition', { text: 'かくう', selectionStart: 3, selectionEnd: 3 });
  await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
  assert.deepEqual([await at(), await values(), await box.inputValue()], ['5行目・A列 氏名', now, 'かくう']);
  await keys.send('Input.insertText', { text: '架空六郎' });
  assert.deepEqual([await at(), await values(), await box.inputValue()], ['5行目・A列 氏名', now, '架空六郎']);
  await page.keyboard.press('Enter'); // The last row: settled, and the cell stays.
  now[5][0] = '架空六郎';
  assert.deepEqual([await at(), await values()], ['5行目・A列 氏名', now]);
  // Any other button settles first: another cell, a button of the screen, one that asks, and the way back.
  await box.fill('架空七郎');
  await cell(1, 2).click();
  now[5][0] = '架空七郎';
  assert.deepEqual([await at(), await values()], ['1行目・C列 区分', now]);
  await box.fill('継続');
  await page.locator('#webTableMore summary').click();
  now[1][2] = '継続';
  assert.deepEqual([await values(), await page.locator('#webTableMore').evaluate(node => node.open)], [now, true]);
  await box.fill('終了');
  await button('1行目を削除').click();
  assert.equal(await text('question'), '1行目を削除しますか？');
  await page.locator('#accept').click();
  now.splice(1, 1);
  assert.deepEqual([await values(), await seen('webCellBox')], [now, false], 'the cell that is gone is let go');
  // The heading itself.
  await cell(0, 1).click();
  await box.fill('個数');
  await page.keyboard.press('Enter');
  now[0][1] = '個数';
  assert.deepEqual([await at(), await values()], ['1行目・B列 個数', now]);
  // A value that cannot be put in: nothing is pressed, switched or pasted over it, by the mouse or by the keyboard.
  await box.fill('悪い\u0001値');
  for (const press of [() => page.locator('#webBack').click(), () => cell(2, 0).click(), () => heading.click(), () => button('＋行').click(), () => page.locator('#webBack').press('Enter'),
    () => page.locator('#webSwap').press('Space'), () => box.press('Enter'), () => button('確定').click()]) {
    await press();
    assert.deepEqual([await seen('dataPane'), await at(), await focus(), await heading.isChecked(), await seen('webSwapBox'), await values(), await text('webCellError')],
      [true, '1行目・B列 個数', 'webCell', true, false, now, 'この値は入れられません。使えない文字が入っています。']);
  }
  await picture('T10 a value that cannot be put in', [760, 400]);
  // The screen itself does not go away either, without any click to hear of.
  await page.evaluate(() => document.getElementById('webBack').onclick());
  assert.deepEqual([await seen('dataPane'), await seen('webPane'), await box.inputValue(), await values()], [true, false, '悪い\u0001値', now]);
  await button('元に戻す').click();
  assert.deepEqual([await box.inputValue(), await text('webCellError'), await focus()], ['5"', '', 'webCell']);
  // What was typed while the box to paste into is open is not lost either: it is settled before the question.
  await button('データを切り替える').click();
  await page.locator('#webSwapPaste').click();
  await box.fill('6"');
  await page.locator('#pasteArea').focus();
  await paste('見出し\r\n値\r\n');
  now[1][1] = '6"';
  assert.deepEqual([await seen('confirm'), await values()], [true, now]);
  await page.locator('#reject').click();
  // Found by the search: shown in the box, while the button keeps the focus.
  await page.locator('#searchBox summary').click();
  await page.locator('#find').fill('五');
  await page.locator('#find').fill('250');
  await button('次を探す').click();
  assert.match(await text('dataStatus'), /一致するセルはありません/);
  await page.locator('#find').fill('100');
  await button('次を探す').click();
  assert.deepEqual([await at(), await focus()], ['2行目・B列 個数', 'findNext']);
  assert.equal(await text('dataStatus'), '', 'what the search said before is gone');
  // The heading is switched and back: what was typed is settled, and the box closes, so that it never names another cell than the table marks.
  const marked = () => page.evaluate(() => document.querySelector('#grid td.current button').getAttribute('aria-label'));
  for (const [r, c, on, name] of [[2, 1, false, '3行目・B列 '], [3, 1, true, '3行目・B列 '], [1, 0, false, '1行目・A列 '], [0, 0, true, '1行目・A列 '], [0, 2, false, '1行目・C列 '], [1, 2, true, '1行目・C列 ']]) {
    // The first rows by their place on screen: the heading is the first when there is one.
    await cell(r, c).click();
    now[r][c] = '値' + r + c + on;
    await box.fill(now[r][c]);
    await heading.click();
    assert.deepEqual([await heading.isChecked(), await seen('webCellBox'), await values()], [on, false, now]);
    assert((await marked()).startsWith(name), await marked());
    await page.locator('#grid td.current button').click();
    assert.equal((await at()).split(' ')[0], name.trim(), 'the box opens for the marked cell');
  }
  // What was told by the number of a row is void once the rows are counted otherwise. A run gets nothing while something is typed.
  const inside = work => page.evaluate(async work => {
    const data = await import('./data.mjs');
    if (work === 'ran') data.webMarkRun();
    if (work === 'rows') try { return data.webRunRows(true).length; } catch (error) { return error.message; }
    return data.scenarioTableView().generation;
  }, work);
  let generation = await inside();
  const counted = async () => { const former = generation; generation = await inside(); return generation !== former; };
  await heading.uncheck();
  assert(await counted(), 'the heading was switched');
  await heading.check();
  assert(await counted());
  await cell(1, 1).click();
  await box.fill('7');
  assert.equal(await inside('rows'), 'ROW_INVALID');
  await button('元に戻す').click();
  assert.equal(await inside('rows'), 4);
  assert.equal(await counted(), false);
  await cell(4, 0).click();
  await button('4行目を削除').click();
  await page.locator('#accept').click();
  now.pop();
  assert(await counted(), 'a row was deleted');
  // A file does not go over a value that cannot be put in.
  await cell(1, 0).click();
  await box.fill('悪い\u0001値');
  await page.locator('#sourceFile').setInputFiles({ name: 'next.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b,c\n1,2,3\n') });
  await page.waitForTimeout(300);
  assert.deepEqual([await values(), await box.inputValue(), await page.locator('#dataControls').isDisabled(), await seen('confirm')], [now, '悪い\u0001値', false, false]);
  await button('元に戻す').click();
  // The heading is fixed for the table that was run, not for the next one.
  await inside('ran');
  assert.equal(await heading.isDisabled(), true);
  await page.locator('#pasteArea').focus(); // Still open from before.
  await paste(excel(cells));
  await page.locator('#accept').click();
  now.splice(0, now.length, ...cells.map(row => row.slice()));
  assert.deepEqual([await heading.isDisabled(), await values()], [false, now]);
  await cell(2, 1).click();
  await button('＋行').click();
  assert.equal(await at(), '6行目・B列 数量');
  await box.fill('最後');
  await button('手順に戻る').click();
  await button('表を開く').click();
  now.push(['', '最後', '']);
  assert.deepEqual([await values(), await seen('webCellHint')], [now, true], 'settled by leaving');
  console.log('COMBO_TABLE_SCREEN_PASS: a paste, a file in Shift_JIS, another table, no heading row, a new table, and none');
}

// Layout, keyboard and accessibility of both documents, rendered at a narrow panel width.
async function until(check, message) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(done => setTimeout(done, 50));
  }
  throw Error(message);
}
export async function verifyCombinedEntry({ context, origin, shots }) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setViewportSize(narrow);
    const button = name => page.getByRole('button', { name, exact: true });

    // Extension module loads do not appear reliably in Resource Timing. Observe parsed scripts instead.
    const cdp = await context.newCDPSession(page);
    const resources = [];
    cdp.on('Debugger.scriptParsed', ({ url }) => {
      if (url.startsWith(origin)) resources.push(new URL(url).pathname);
    });
    try {
      await cdp.send('Debugger.enable');
      await page.goto(origin + 'panel-tab.html');
    } finally { await cdp.detach(); }
    assert.equal(await page.locator('nav, #dataTab, #webTab, #pick, #planPick, ' + demoOnly).count(), 0,
      'the ordinary panel must not contain even hidden demo controls');
    assert(resources.includes('/combo-web-panel.mjs'), 'the ordinary panel module was not observed');
    const legacyScripts = resources.filter(path =>
        /^\/(panel\.js|record-contract\.js|(?:plan|scenario|record-plan|run-panel|batch-panel|diagnostics-panel)\.mjs)$/.test(path));
    assert.deepEqual(legacyScripts, [], 'the ordinary panel loaded demo scripts');
    assert(await page.evaluate(() => document.getElementById('aboutVersion').textContent === chrome.runtime.getManifest().version));
    // Bypass disabled buttons: the table itself must still reject a switch during a run or a read.
    assert.deepEqual(await page.evaluate(async url => {
      const data = await import(url);
      const controls = document.getElementById('dataControls');
      const attempt = () => {
        data.openWebTable();
        return document.getElementById('dataPane').hidden && !document.getElementById('webPane').hidden;
      };
      data.setWebTableLocked(true);
      const locked = attempt();
      data.setWebTableLocked(false);
      controls.disabled = true;
      const reading = attempt();
      controls.disabled = false;
      return [locked, reading];
    }, origin + 'data.mjs'), [true, true]);
    for (const name of firstButtons) assert(await button(name).isVisible(), name + ' is missing');
    for (const name of [buttons.add, buttons.one, buttons.all]) assert.equal(await button(name).count(), 0, name + ' before there is a table');
    // Without the permission of Chrome that comes first; then the file. One button is filled.
    const filled = () => page.locator('#webPane button.primary:visible').allTextContents();
    assert.deepEqual(await filled(), ['ChromeでHTTP(S)を許可']);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 700 });
      await fits(page, 'before a table at ' + width);
    }
    await page.setViewportSize(narrow);
    const starts = await tabStops(page, demoOnly);
    for (const id of ['webGrant', 'webLoad', 'webPaste', 'webNew', 'webSkip', 'openTutorial']) assert(starts.has(id), 'keyboard must reach ' + id + ' before a table');
    // A file that cannot be read is told there, at once and in view.
    await page.locator('#sourceFile').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from([0x61, 0xff, 0xfe, 0x0a]) });
    await until(() => page.evaluate(() => { const note = document.getElementById('webCsvStatus'), box = note.getBoundingClientRect(); return note.dataset.error === 'true' && note.textContent && box.top >= 0 && box.bottom <= innerHeight; }), 'the file that could not be read was not told');
    // What the two folded parts hold, opened, at the narrowest panel.
    await page.evaluate(() => { for (const id of ['webSaved', 'webSavedMore', 'webRules']) document.getElementById(id).open = true; });
    for (const name of ['JSONに書き出す', 'JSONを読み込む', 'すべて削除', 'すべて外す', '許可を取り消す']) assert(await button(name).isVisible(), name);
    await fits(page, 'the saved steps and the notes');
    await page.evaluate(() => { for (const id of ['webSaved', 'webSavedMore', 'webRules']) document.getElementById(id).open = false; });
    await button('CSVを使わずに手順を作る').click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'webEditTitle', 'the keyboard goes on from the heading');
    for (const name of mainButtons) assert(await button(name).isVisible(), name + ' is missing');
    assert(await button('CSVを読み込む').isEnabled() && await button('＋追加').isEnabled());
    assert(await button('最後まで実行').isDisabled() && await button('連続で選ぶ').isDisabled(), 'nothing to run or to assign yet');
    assert(await page.locator('#dataPane').isHidden());
    for (const name of ['操作確認', '操作設定', '同梱架空受付', 'デモの操作設定', 'デモの受付'])
      assert.equal(await button(name).count(), 0, name + ' is still reachable from the ordinary Web panel');
    const link = page.getByRole('link', { name: 'チュートリアル（練習ページ）を開く', exact: true });
    assert.equal(await link.getAttribute('href'), 'tutorial.html');
    assert((await page.locator('#tutorialEntry').textContent()).includes('どこにも送信しません'));
    assert.equal(await page.locator('a[href="offline-demo.html"]').count(), 0, 'the former demo has no entry here');
    assert(await page.locator('#webGuide').isHidden(), 'no guide without the practice page');
    const stops = await tabStops(page, demoOnly);
    for (const id of ['webLoad', 'webPaste', 'webNew', 'openTutorial']) assert(stops.has(id), 'keyboard must reach ' + id);
    // A table with long names, then steps of every kind, at the narrowest and widest panel.
    await page.locator('#sourceFile').setInputFiles({ name: 'long.csv', mimeType: 'text/csv',
      buffer: Buffer.from('依頼番号という長い見出しの列,備考\n' + 'SAMPLE-'.repeat(12) + ',架空\n') });
    await until(async () => (await page.locator('#webRowLabel').textContent()).includes('1行目'), 'the row did not show');
    for (const kind of ['fill', 'fill', 'click', 'scroll', 'wait']) {
      await button(buttons.add).click();
      await fits(page, 'the choice of what to add');
      if (kind === 'click') { // Taking it back is apart from the kinds.
        await button('追加を取り消す').click();
        assert.equal(await page.locator(places.kind).count(), 0);
        await button(buttons.add).click();
      }
      await page.locator(kindButton(kind)).click();
      // This page is not a panel Chrome opened, so no selection can start.
      await until(async () => button(buttons.add).isEnabled(), 'the refused selection did not end');
    }
    // Typing the text to wait for: the field stays while the panel updates around it.
    const text = page.getByLabel('5：待つ文字');
    assert(await text.evaluate(el => el === document.activeElement), 'a new wait step is ready for its text');
    await page.keyboard.type('とても長い架空の受付完了メッセージが画面に表示されるまで待つ');
    assert.equal((await text.inputValue()).length, 30);
    await page.evaluate(() => document.dispatchEvent(new Event('csv-changed')));
    assert(await text.evaluate(el => el === document.activeElement), 'an update took the field away');
    await page.locator(places.name).first().click();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 700 });
      await fits(page, 'ordinary Web panel at ' + width);
      // The bar keeps clear of the end of the screen, however high it is at this width.
      await until(() => page.evaluate(() => {
        scrollTo(0, document.documentElement.scrollHeight);
        const last = [...document.querySelectorAll('footer, #tutorialEntry')].map(el => el.getBoundingClientRect().bottom);
        return Math.max(...last) <= document.getElementById('webBar').getBoundingClientRect().top;
      }), 'the bar hides the end of the screen at ' + width);
    }
    // A bar that changes its height in every frame: nothing is logged (#72). The last part makes sure that it would be seen here.
    const logged = await page.evaluate(async () => {
      const seen = [], frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      addEventListener('error', event => seen.push(event.message));
      const status = document.getElementById('webStatus'), former = status.textContent;
      for (let i = 0; i < 30; i++) { status.textContent = '長い文。'.repeat(i % 3 * 20 + 1); await frame(); }
      status.textContent = former;
      for (let i = 0; i < 3; i++) await frame();
      const own = seen.splice(0), box = document.body.appendChild(document.createElement('div'));
      const bad = new ResizeObserver(() => { box.style.height = box.offsetHeight + 1 + 'px'; });
      bad.observe(box);
      for (let i = 0; i < 3; i++) await frame();
      bad.disconnect(); box.remove();
      return { own, control: seen.length > 0, bar: document.documentElement.style.getPropertyValue('--web-bar') === document.getElementById('webBar').offsetHeight + 'px' };
    });
    assert.deepEqual(logged, { own: [], control: true, bar: true });
    await page.setViewportSize(narrow);
    // What is shown before the start and between rows, with everything it can hold.
    const parts = ['webTotalRow', 'webRun', 'webOutcome', 'webOutcomeSave', 'webSaveRow', 'webMarkRow', 'webSheet', 'webOptions', 'webSpeedRow', 'webMore', 'webMoreToggle', 'webPauseRow', 'webBlankRow', 'webOnwardRow', 'webAgainRow', 'webOptions', 'webRowResult', 'webReturn', 'webReturnPress', 'webReturnOpen', 'webReturnChange', 'webReturnCancel'];
    await page.evaluate(ids => {
      for (const id of ids) document.getElementById(id).hidden = false;
      document.getElementById('webAgainText').textContent = '成功・実行済み・要確認の行（2000件）も実行する';
      document.getElementById('webRowState').textContent = 'この行：実行済み（未確認）';
      document.getElementById('webRowReason').textContent = '手順20：目印の文字は前から出ていたため、この行で出たものか見分けられません。';
      document.getElementById('webRowResult').dataset.state = 'done';
      document.getElementById('webTotal').textContent = '全体：成功1000・実行済み（未確認）500・飛ばした200・要確認200・未実行100';
      document.getElementById('webTotalNote').textContent = 'まだ保存していません';
      document.getElementById('webRunTitle').textContent = document.getElementById('webOutcomeTitle').textContent = '2000行目「ABCDEFGHIJKLMNOPQRS…」が登録されたか、ページで確認してください';
      document.getElementById('webSaveNote').textContent = '結果はまだ保存していません。パネルを閉じるか、別の表に切り替えると消えます。';
    }, parts);
    for (const id of parts) assert(await page.locator('#' + id).isVisible(), id);
    await fits(page, 'the confirmation and the way back');
    // Headings, names and explanations as a screen reader gets them; every box by keyboard.
    for (const name of ['実行する内容', '実行方法']) assert.equal(await page.getByRole('heading', { name, exact: true }).count(), 1, name);
    assert(await page.getByRole('region', { name: '実行する内容' }).isVisible());
    for (const [id, name] of [['webPause', '行ごとに止める'], ['webBlank', '空のセルは入力しない（元の値を残す）'], ['webOnward', '要確認でも次の行へ進む'],
      ['webAgain', '成功・実行済み・要確認の行（2000件）も実行する']]) {
      const box = page.getByRole('checkbox', { name, exact: true });
      assert.equal(await box.getAttribute('id'), id);
      assert.equal(await box.getAttribute('aria-describedby'), id + 'Note');
      assert((await page.locator('#' + id + 'Note').textContent()).length > 10);
      assert.equal(await box.isChecked(), false);
    }
    const boxes = await tabStops(page, demoOnly);
    for (const id of ['webPause', 'webBlank', 'webOnward', 'webAgain', 'webReturnPress', 'webReturnCancel']) assert(boxes.has(id), 'keyboard must reach ' + id);
    await page.evaluate(ids => { for (const id of ids) document.getElementById(id).hidden = true; }, parts);
    await button('表を開く').click();
    assert(await page.locator('#webPane').isHidden());
    assert((await tabStops(page, demoOnly)).has('webBack'));
    await fits(page, 'table screen');
    await page.evaluate(() => document.querySelectorAll('#grid th[data-row]').forEach(cell => {
      const badge = document.createElement('span');
      Object.assign(badge, { className: 'web-state', textContent: '実行済み（未確認）' }).dataset.state = 'done';
      cell.append(badge);
    }));
    await fits(page, 'table screen with results');
    await button('手順に戻る').click();
    assert(await page.locator('#dataPane').isHidden() && await button('最後まで実行').isVisible());
    // Another kind of table over these steps: one question, by keyboard, within the narrow panel.
    await page.locator('#sourceFile').setInputFiles({ name: 'other.csv', mimeType: 'text/csv',
      buffer: Buffer.from('別の長い見出しの列,もう一つの列\nSAMPLE-009,架空\n') });
    const question = page.locator('#webReplace');
    await until(async () => question.isVisible(), 'no question before replacing the table');
    await fits(page, 'question before replacing the table');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'webReplaceCancel');
    const reached = await tabStops(page, demoOnly);
    for (const id of ['webReplaceKeep', 'webReplaceClear', 'webReplaceCancel'])
      assert(reached.has(id), 'keyboard must reach ' + id);
    await page.keyboard.press('Escape');
    await until(async () => question.isHidden(), 'Escape did not close the question');
    assert(!(await page.locator('#webRowValues').textContent()).includes('SAMPLE-009'));

    await verifyTableScreen({ page, origin, shots });

    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

export async function verifyLegacyEntry({ context, origin }) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setViewportSize(narrow);
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(origin + 'panel.html');
    const banner = page.getByRole('region', { name: 'チュートリアル（架空デモ）' });
    assert(await banner.isVisible());
    const guide = await banner.textContent();
    for (const text of ['チュートリアル（架空デモ）', '通常のWebページには作用しません', 'アイコンを押してください'])
      assert(guide.includes(text), 'tutorial guide is missing: ' + text);
    assert(await page.evaluate(() => Boolean(document.getElementById('tutorialBanner').compareDocumentPosition(
      document.querySelector('nav')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'the tutorial guide must be at the top');
    assert.deepEqual(await page.locator('nav button:visible').allTextContents(),
      ['データ', 'デモの操作設定', 'デモの受付']);
    assert.equal(await button('通常Web転記').count(), 0);
    for (const name of ['データ', 'デモの操作設定', 'デモの受付']) {
      await button(name).click();
      await tabStops(page, '#webTab, #webPane');
      await fits(page, 'tutorial panel, ' + name);
    }
    assert.deepEqual(errors, []);
    console.log('COMBO_ENTRY_PASS: one Web screen, demo screens unreachable, tutorial labelled, narrow layout');
  } finally { await page.close(); }
}

// The same entries in the native panel that the toolbar opened on an ordinary page.
export async function verifyCombinedToolbarEntry({ viewer, panelUrl }) {
  const seen = await viewer.evaluate(({ url, demoOnly }) => {
    const [panel] = chrome.extension.getViews().filter(v => v !== window && v.location.href === url);
    const d = panel.document;
    return {
      buttons: [...d.querySelectorAll('nav button, #webPane button')].filter(el => el.getClientRects().length &&
        !el.closest('details:not([open])') && // Closed: not on screen, though it has a box.
        !['webGrant', 'webRevoke', 'webRelease'].includes(el.id)).map(el => el.textContent),
      demo: [...d.querySelectorAll(demoOnly)].map(el => el.id),
    };
  }, { url: panelUrl, demoOnly });
  assert.deepEqual(seen, { buttons: firstButtons, demo: [] });
  console.log('COMBO_TOOLBAR_ENTRY_PASS: toolbar panel on an ordinary page offers only the one Web screen');
}
