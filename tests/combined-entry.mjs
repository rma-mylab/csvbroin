// Issue #51: the ordinary Web panel and the tutorial (bundled demo) panel must not be mistaken for each other.
import assert from 'node:assert/strict';

const demoOnly = '#opsTab, #planTab, #runTab, #opsPane, #planPane, #runPane, #diagnostics, #runDiagnostics';
const mainButtons = ['データ', '通常Web転記'];
const narrow = { width: 280, height: 700 };

async function fits(page, where) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const out = [...document.querySelectorAll('h1, p, a, button, summary')]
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
export async function verifyCombinedEntry({ context, origin }) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setViewportSize(narrow);
    const button = name => page.getByRole('button', { name, exact: true });

    await page.goto(origin + 'panel-tab.html');
    assert.deepEqual(await page.locator('nav button:visible').allTextContents(), mainButtons,
      'the ordinary Web panel must offer only the data and Web entries');
    for (const name of mainButtons) assert(await button(name).isEnabled());
    for (const name of ['操作確認', '操作設定', '同梱架空受付', 'デモの操作設定', 'デモの受付'])
      assert.equal(await button(name).count(), 0, name + ' is still reachable from the ordinary Web panel');
    const link = page.getByRole('link', { name: 'チュートリアル（架空デモ）を開く', exact: true });
    assert.equal(await link.count(), 1);
    assert(await page.evaluate(() => Boolean(document.querySelector('nav').compareDocumentPosition(
      document.getElementById('openOfflineDemo')) & Node.DOCUMENT_POSITION_FOLLOWING)),
    'the tutorial link must stay below the main entries');
    assert((await page.locator('#tutorialEntry').textContent()).includes('アイコンを押'));
    for (const name of mainButtons) {
      await button(name).click();
      const stops = await tabStops(page, demoOnly);
      for (const id of ['dataTab', 'webTab', 'openOfflineDemo']) assert(stops.has(id), 'keyboard must reach ' + id);
      assert.equal(await page.locator(demoOnly).filter({ visible: true }).count(), 0);
      await fits(page, 'ordinary Web panel, ' + name);
    }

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
    console.log('COMBO_ENTRY_PASS: two Web entries only, demo screens unreachable, tutorial labelled, narrow layout');
  } finally { await page.close(); }
}

// The same entries in the native panel that the toolbar opened on an ordinary page.
export async function verifyCombinedToolbarEntry({ viewer, panelUrl }) {
  const seen = await viewer.evaluate(({ url, demoOnly }) => {
    const [panel] = chrome.extension.getViews().filter(v => v !== window && v.location.href === url);
    const d = panel.document;
    return {
      buttons: [...d.querySelectorAll('nav button')].filter(el => el.getClientRects().length && !el.disabled)
        .map(el => el.textContent),
      demo: [...d.querySelectorAll(demoOnly)].filter(el => el.getClientRects().length).map(el => el.id),
    };
  }, { url: panelUrl, demoOnly });
  assert.deepEqual(seen, { buttons: mainButtons, demo: [] });
  console.log('COMBO_TOOLBAR_ENTRY_PASS: toolbar panel on an ordinary page offers only the two Web entries');
}
