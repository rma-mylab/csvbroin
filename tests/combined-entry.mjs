// Issue #51: the ordinary Web panel and the tutorial (bundled demo) panel must not be mistaken for each other.
import assert from 'node:assert/strict';
import { buttons, kindButton, parts as places } from './combined-panel-driver.mjs';

const demoOnly = '#opsTab, #planTab, #runTab, #opsPane, #planPane, #runPane, #diagnostics, #runDiagnostics';
// The ordinary Web panel is one screen: no tabs; these are the buttons it starts with, and those at the steps.
const firstButtons = ['CSVを読み込む', '貼り付け・新しい表で始める', 'CSVを使わずに手順を作る'];
const mainButtons = ['CSVを読み込む', '表を開く', '連続で選ぶ', '＋追加', '1行だけ試す', '最後まで実行'];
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

// Layout, keyboard and accessibility of both documents, rendered at a narrow panel width.
async function until(check, message) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(done => setTimeout(done, 50));
  }
  throw Error(message);
}
export async function verifyCombinedEntry({ context, origin }) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setViewportSize(narrow);
    const button = name => page.getByRole('button', { name, exact: true });

    await page.goto(origin + 'panel-tab.html');
    assert.equal(await page.locator('nav button:visible').count(), 0, 'the ordinary Web panel has no tabs to switch');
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
    for (const id of ['webGrant', 'webLoad', 'webTable', 'webSkip', 'openTutorial']) assert(starts.has(id), 'keyboard must reach ' + id + ' before a table');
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
    for (const id of ['webLoad', 'webTable', 'openTutorial']) assert(stops.has(id), 'keyboard must reach ' + id);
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
      document.getElementById('webRunTitle').textContent = document.getElementById('webOutcomeTitle').textContent = '2000行目「ABCDEFGHIJKLMNOPQRS…」が登録されたか、ページで確かめてください';
      document.getElementById('webSaveNote').textContent = '結果はまだ保存していません。パネルを閉じるか、別の表に替えると消えます。';
    }, parts);
    for (const id of parts) assert(await page.locator('#' + id).isVisible(), id);
    await fits(page, 'the confirmation and the way back');
    // Headings, names and explanations as a screen reader gets them; every box by keyboard.
    for (const name of ['実行する内容', '実行のしかた']) assert.equal(await page.getByRole('heading', { name, exact: true }).count(), 1, name);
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
      demo: [...d.querySelectorAll(demoOnly)].filter(el => el.getClientRects().length).map(el => el.id),
    };
  }, { url: panelUrl, demoOnly });
  assert.deepEqual(seen, { buttons: firstButtons, demo: [] });
  console.log('COMBO_TOOLBAR_ENTRY_PASS: toolbar panel on an ordinary page offers only the one Web screen');
}
