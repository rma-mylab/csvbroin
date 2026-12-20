import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { demoUrl } from './serve-demo.mjs';
import { verifyData } from './data-panel.mjs';
import { verifyDiagnostics } from './diagnostics-panel.mjs';
import { verifyRun } from './run-panel.mjs';
import { verifyBatch } from './batch-panel.mjs';
import { verifyPreflight } from './preflight-panel.mjs';
import { verifyPlan } from './plan-panel.mjs';

const dir = await mkdtemp(join(tmpdir(), 'csvbroin-mv3-'));
const src = resolve('src');
const errors = [], external = [];
let context, panel, page;
let demoResponses = 0;

async function waitFor(check, name, timeout = 5000) {
  const until = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(50);
  } while (Date.now() < until);
  throw Error(name + ': ' + await state() + ' / ' + errors.join('; '));
}
const state = () => panel.locator('#state').textContent();
// Drive the real extension page in a background tab without activating it.
// Browser chrome, toolbar/pinning and manual focus are not simulated by this.
const push = id => panel.evaluate(id => {
  const element = document.getElementById(id);
  if (!element || element.disabled) throw Error('unexpected disabled control: ' + id);
  element.click();
}, id);
const stopped = async () => {
  await waitFor(() => panel.locator('#pick').isEnabled(), 'session not closed');
  assert(await panel.locator('#apply').isDisabled());
  assert(await panel.locator('#scroll').isDisabled());
  await waitFor(() => page.locator('#csvbroin-picker').count().then(n => n === 0), 'shield not removed');
};
async function begin() {
  await push('pick');
  await waitFor(async () => (await state()).startsWith('選択中'), 'not picking');
  assert(await panel.locator('#dataTab').isDisabled());
}
async function choose(selector, allowed = true) {
  const el = page.locator(selector);
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  assert(box);
  await begin();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x + 2, y);
  await page.mouse.move(x, y);
  if (allowed) {
    const outline = page.locator('#csvbroin-picker > div');
    await outline.waitFor({ state: 'visible', timeout: 3000 });
    const rect = await outline.boundingBox();
    assert(Math.abs(rect.x - box.x) < 2 && Math.abs(rect.width - box.width) < 2, 'hover outline');
  }
  await page.mouse.click(x, y);
  if (allowed) {
    await waitFor(() => panel.locator('#apply').isEnabled(), 'not selected: ' + selector);
    assert.equal(await page.locator('#csvbroin-picker').count(), 0);
  } else {
    await stopped();
    assert.match(await state(), /停止/);
  }
}
async function apply(value = '', success = true) {
  await panel.evaluate(v => { document.getElementById('value').value = v; }, value);
  await push('apply');
  await stopped();
  assert.match(await state(), success ? /照合しました/ : /停止/);
}

try {
  const demoHtml = await readFile(new URL('./csvbroin-demo.html', import.meta.url));
  context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    channel: 'chromium', headless: true, timeout: 30000, viewport: { width: 1100, height: 760 },
    args: ['--disable-extensions-except=' + src, '--load-extension=' + src],
  });
  context.setDefaultTimeout(5000);
  context.on('weberror', err => errors.push(err.error().message));
  context.on('request', request => {
    const url = new URL(request.url());
    if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && url.origin !== new URL(demoUrl).origin) {
      external.push(url.protocol);
    }
  });
  // This is a test fixture only. There is no listener and unmatched HTTP
  // requests never go to the network, even when Chromium is online.
  await context.route(/^https?:/, route => {
    const request = route.request();
    if (request.url() === demoUrl && request.method() === 'GET' && request.isNavigationRequest()) {
      demoResponses++;
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
        headers: { 'cache-control': 'no-store' }, body: demoHtml });
    }
    return route.abort();
  });
  const worker = context.serviceWorkers().find(w => w.url().endsWith('/worker.js')) ??
    await context.waitForEvent('serviceworker', { predicate: w => w.url().endsWith('/worker.js'), timeout: 15000 });
  const id = new URL(worker.url()).hostname;
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['sidePanel']);
  assert(!manifest.host_permissions?.length);
  assert.equal(manifest.side_panel.default_path, 'panel.html');
  const configured = await worker.evaluate(() => chrome.sidePanel.getOptions({}));
  assert.equal(configured.path, 'panel.html');
  assert.notEqual(configured.enabled, false);
  panel = context.pages()[0] ?? await context.newPage();
  await panel.goto('chrome-extension://' + id + '/panel.html');
  const icon = await panel.evaluate(async () => {
    const img = new Image();
    img.src = chrome.runtime.getURL(chrome.runtime.getManifest().action.default_icon['16']);
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  });
  assert.deepEqual(icon, [16, 16]);
  // Use the production panel document for keyboard and narrow-width checks.
  const about = panel.locator('#about');
  const aboutSummary = about.locator('summary');
  assert.equal(await aboutSummary.textContent(), 'このアプリについて');
  assert(await about.locator('a').isHidden(), 'About starts collapsed');
  await panel.setViewportSize({ width: 280, height: 760 });
  await aboutSummary.press('Space');
  assert(await about.locator('a').isVisible(), 'keyboard opens About');
  assert(await aboutSummary.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle === 'solid'));
  assert.equal(await about.locator('#aboutVersion').textContent(), manifest.version);
  assert.equal(await about.locator('#aboutCopyright').textContent(), '© 2026 R.Matsu (MIT License)');
  assert.equal(await about.locator('a').getAttribute('href'), 'https://github.com/rma-mylab/csvbroin');
  assert.equal(await about.locator('a').getAttribute('rel'), 'noopener noreferrer');
  assert(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'narrow panel has horizontal overflow');
  await aboutSummary.press('Space');
  assert(await about.locator('a').isHidden(), 'keyboard closes About');
  await panel.setViewportSize({ width: 1100, height: 760 });
  console.log('ABOUT_PANEL_PASS: keyboard, narrow panel, installed version and explicit GitHub link');
  await waitFor(() => worker.evaluate(async () =>
    (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick), 'toolbar configuration');
  console.log('MV3_PASS: worker, sidePanel path/behavior, limited permissions');
  page = await context.newPage();
  await page.goto(demoUrl);
  await page.bringToFront();
  assert.equal(await page.title(), '架空フォーム | csvbroin');
  assert.equal(demoResponses, 1);
  console.log('SERVERLESS_FIXTURE_PASS: exact navigation served in memory; no HTTP listener');
  await context.setOffline(true);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await panel.bringToFront();
  await verifyData(panel);
  await verifyPlan({ panel, page, push });
  await page.bringToFront();
  await page.evaluate(() => {
    window.observed = [];
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'submit']) {
      document.addEventListener(type, () => window.observed.push(type), true);
    }
  });
  await choose('#preview');
  assert.deepEqual(await page.evaluate(() => window.observed), []);
  assert.equal(await page.locator('#result').textContent(), '未確認');
  await push('cancel');
  await stopped();
  const box = await page.locator('#preview').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await begin();
  await page.mouse.dblclick(x, y, { delay: 30 });
  await waitFor(() => panel.locator('#apply').isEnabled(), 'double click selection');
  await push('cancel');
  await stopped();
  for (const cancelBy of ['Escape', 'panel']) {
    await begin();
    await page.mouse.move(x, y);
    await page.mouse.down();
    if (cancelBy === 'Escape') await page.keyboard.press('Escape');
    else await push('cancel');
    await stopped();
    await page.mouse.up();
  }
  assert.deepEqual(await page.evaluate(() => window.observed), [], 'no gesture leaked to demo');
  assert.equal(await page.locator('#result').textContent(), '未確認');
  await page.locator('#preview').click();
  assert.equal(await page.locator('#result').textContent(), '確認 1 回');
  console.log('PICKER_PASS: hover, single/double click suppression, mid-press cancel/Escape, normal click restored');

  const fixture = [['#item', '架空の品名 001'], ['textarea', '二行\nテスト'], ['select', 'N']];
  for (const [selector, value] of fixture) {
    await choose(selector);
    await apply(value);
    assert.equal(await page.locator(selector).inputValue(), value);
  }
  assert.equal(await page.locator('#events').textContent(), 'input: 3 / change: 3');
  await choose('#bottom');
  await page.evaluate(() => window.scrollTo(0, 0));
  assert(await page.locator('#bottom').evaluate(el => el.getBoundingClientRect().top >= innerHeight));
  await push('scroll');
  await waitFor(async () => (await state()).includes('対象を表示'), 'scroll verification');
  assert(await page.locator('#bottom').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await push('cancel');
  await stopped();
  await choose('#preview');
  await apply();
  assert.equal(await page.locator('#result').textContent(), '確認 2 回');
  assert.equal(await page.evaluate(() => window.observed.includes('submit')), false);
  console.log('FORM_PASS: offline panel → worker → content; ID/name/label, text/textarea/select, input/change, scroll, verified non-submit click');

  await choose('#item');
  await page.evaluate(() => {
    const first = document.querySelector('#item');
    first.after(first.cloneNode());
  });
  await apply('禁止', false);
  assert.match(await state(), /一意/);
  assert.deepEqual(await page.locator('#item').evaluateAll(list => list.map(x => x.value)), [fixture[0][1], fixture[0][1]]);
  await page.locator('#item').last().evaluate(el => el.remove());
  await choose('#item');
  await page.locator('#replace').click();
  await apply('禁止', false);
  assert.equal(await page.locator('#item').inputValue(), fixture[0][1]);
  await choose('#preview');
  await page.locator('#preview').evaluate(el => { el.type = 'submit'; });
  await apply('', false);
  assert.equal(await page.locator('#result').textContent(), '確認 2 回');
  assert.equal(await page.evaluate(() => window.observed.includes('submit')), false);
  await page.locator('#preview').evaluate(el => { el.type = 'button'; });
  await choose('select');
  await apply('invalid', false);
  assert.equal(await page.locator('select').inputValue(), 'N');
  await choose('#item');
  await page.locator('#item').evaluate(el => {
    el.addEventListener('input', () => { el.value = '画面側の変更'; }, { once: true });
  });
  await apply('試験', false);
  assert.match(await state(), /入力結果/);
  assert.equal(await page.locator('#events').textContent(), 'input: 4 / change: 3');
  console.log('IDENTITY_PASS: duplicate, rebuilt element, changed button type, invalid option, site-rewritten value stopped');

  for (const selector of ['#urgent', '#regular', '#custom', 'iframe', '#shadow input']) {
    await choose(selector, false);
  }
  assert.equal(await page.locator('#urgent').isChecked(), false);
  assert.equal(await page.locator('#regular').isChecked(), false);
  assert.equal(await page.locator('#shadow input').inputValue(), '');
  assert.equal(await page.frameLocator('iframe').locator('input').inputValue(), '');
  console.log('LIMITS_PASS: checkbox/radio, custom surrogate, iframe and open Shadow DOM refused');

  await choose('#preview');
  await page.evaluate(() => history.pushState({}, '', '?other'));
  await stopped();
  await push('pick');
  await stopped();
  assert.match(await state(), /停止/);
  assert.equal(await page.locator('#result').textContent(), '確認 2 回');
  await page.evaluate(() => history.replaceState({}, '', '/csvbroin-demo.html'));
  await choose('#preview');
  const other = await context.newPage();
  await other.bringToFront();
  await stopped();
  await push('pick'); // about:blank: no permitted content script
  await stopped();
  assert.match(await state(), /権限/);
  assert.equal(await page.locator('#result').textContent(), '確認 2 回');
  await other.close();
  await page.bringToFront();
  await context.setOffline(false);
  await choose('#preview');
  await page.reload();
  await stopped();
  assert.equal(await page.locator('#result').textContent(), '未確認');
  console.log('SCOPE_PASS: changed URL, other active tab, no receiver on ungranted page, same-URL reload');
  await verifyDiagnostics({ panel, page, context, push, choose, apply, stopped });

  // Open the browser-owned panel separately. Probe its extension document,
  // not the toolbar, physical display or native focus behavior.
  await context.setOffline(true);
  await panel.evaluate(async () => {
    const { id: windowId } = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId });
  });
  await waitFor(() => worker.evaluate(async () => {
    const views = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] });
    return views.length === 1 && views[0].documentUrl === chrome.runtime.getURL('panel.html');
  }), 'no SIDE_PANEL document');
  console.log('SIDE_PANEL_PASS: open resolved and one SIDE_PANEL panel.html context');
  // The initial extension tab and the sole additional panel must not be confused.
  const native = action => panel.evaluate(action => {
    const views = chrome.extension.getViews().filter(v => v !== window && v.location.href === location.href);
    if (views.length !== 1) return null;
    const doc = views[0].document;
    if (doc.readyState !== 'complete') return null;
    if (action === 'data') {
      if (doc.getElementById('dataPane').hidden) throw Error('data pane hidden');
      doc.getElementById('createTable').click();
      doc.getElementById('edit').click();
      doc.getElementById('cell').value = '架空001';
      doc.getElementById('commitCell').click();
      if (doc.querySelector('td.current').textContent !== '架空001') throw Error('native panel edit');
      doc.getElementById('opsTab').click();
    }
    if (action === 'pick') doc.getElementById('pick').click();
    if (action === 'apply') {
      doc.getElementById('value').value = '架空の品名 002';
      doc.getElementById('apply').click();
    }
    if (action === 'diagnostics') {
      doc.getElementById('opsTab').click();
      doc.getElementById('diagnostics').open = true;
      doc.getElementById('diagnosticShow').click();
      return doc.getElementById('diagnosticPreview').textContent;
    }
    if (action === 'planPick') {
      doc.getElementById('planTab').click();
      doc.getElementById('planPick').click();
    }
    if (action === 'planAdd') {
      doc.getElementById('planUseTarget').click();
      doc.getElementById('planSourceType').value = 'constant';
      doc.getElementById('planSourceType').dispatchEvent(new views[0].Event('change'));
      doc.getElementById('planAdd').click();
    }
    if (action === 'runPrepare') {
      doc.getElementById('runTab').click();
      doc.getElementById('runPrepare').click();
    }
    if (action === 'runStart') doc.getElementById('runStart').click();
    return { selected: !doc.getElementById('apply').disabled, state: doc.getElementById('state').textContent,
      runReady: !doc.getElementById('runStart').disabled, runStatus: doc.getElementById('runStatus').textContent,
      planReady: !doc.getElementById('planUseTarget').disabled,
      planCount: doc.getElementById('planSteps').children.length };
  }, action);
  await waitFor(async () => Boolean(await native('status')), 'panel document not exposed');
  assert(await native('data'));
  assert(await panel.locator('#workspace').isHidden(), 'data leaked to ordinary tab');
  console.log('SIDE_PANEL_DATA_PASS: create/edit in actual SIDE_PANEL document, isolated from extension tab');
  await page.bringToFront();
  await page.locator('#item').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.visibilityState), 'visible');
  const panelInfo = await panel.evaluate(async () => {
    const [view] = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] });
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    const other = chrome.extension.getViews().find(v => v !== window && v.location.href === location.href);
    const current = await other.chrome.windows.getCurrent();
    return { viewWindow: view?.windowId, viewTab: view?.tabId, currentWindow: current.id,
      activeWindow: active?.windowId, status: active?.status };
  });
  console.log('SIDE_PANEL_BINDING', panelInfo);
  // Observe only metadata availability on the test panel; never log document IDs or input.
  await worker.evaluate(() => {
    function observe(port) {
      if (port.name !== 'panel') return;
      globalThis.panelSender = { hasTab: Boolean(port.sender.tab), hasDocumentId: Boolean(port.sender.documentId) };
      chrome.runtime.onConnect.removeListener(observe);
    }
    chrome.runtime.onConnect.addListener(observe);
  });
  await native('pick');
  try {
    await page.locator('#csvbroin-picker').waitFor({ state: 'visible' });
  } catch (error) {
    console.error('SIDE_PANEL_STATE', await native('status'), await worker.evaluate(() => globalThis.panelSender));
    throw error;
  }
  console.log('SIDE_PANEL_SENDER', await worker.evaluate(() => globalThis.panelSender));
  const item = await page.locator('#item').boundingBox();
  await page.mouse.click(item.x + item.width / 2, item.y + item.height / 2);
  await waitFor(async () => (await native('status'))?.selected, 'panel did not receive selection');
  assert(await panel.locator('#apply').isDisabled(), 'selection leaked to ordinary tab');
  await native('apply');
  await waitFor(async () => (await native('status'))?.state.includes('照合しました'), 'panel apply failed');
  assert.equal(await page.locator('#item').inputValue(), '架空の品名 002');
  console.log('SIDE_PANEL_DOCUMENT_PASS: distinct panel DOM → worker → demo → panel; toolbar, pixels and focus not asserted');
  if (panelInfo.viewWindow === -1) {
    const second = await panel.evaluate(() => chrome.windows.create({ url: 'about:blank', focused: false }));
    try {
      await page.bringToFront();
      await native('pick');
      await waitFor(async () => (await native('status'))?.state.startsWith('停止'), 'ambiguous window accepted');
      assert.equal(await page.locator('#csvbroin-picker').count(), 0);
      assert.equal(await page.locator('#item').inputValue(), '架空の品名 002');
      console.log('MULTI_WINDOW_PASS: no guessing when the owning window is ambiguous');
    } finally {
      await panel.evaluate(id => chrome.windows.remove(id), second.id);
    }
  }
  const nativeDiagnosticsBeforePlan = await native('diagnostics');
  assert(JSON.parse(nativeDiagnosticsBeforePlan).events.some(event => event.code === 'ACTION_VERIFIED'));
  await page.bringToFront();
  await native('planPick');
  await page.locator('#csvbroin-picker').waitFor({ state: 'visible' });
  const itemForPlan = await page.locator('#item').boundingBox();
  await page.mouse.click(itemForPlan.x + itemForPlan.width / 2, itemForPlan.y + itemForPlan.height / 2);
  await waitFor(async () => (await native('status'))?.planReady, 'native panel plan did not receive target');
  const planned = await native('planAdd');
  assert.equal(planned.planCount, 1);
  assert.equal(planned.selected, false);
  assert.equal(await page.locator('#item').inputValue(), '架空の品名 002');
  console.log('SIDE_PANEL_PLAN_PASS: real SIDE_PANEL configures one step and does not execute it');
  const nativeDiagnosticsAfterPlan = await native('diagnostics');
  assert.equal(nativeDiagnosticsAfterPlan, nativeDiagnosticsBeforePlan, 'plan actions must not reach the diagnostic buffer');
  console.log('SIDE_PANEL_DIAGNOSTICS_PASS: manual operation recorded in actual SIDE_PANEL; plan excluded');
  await native('runPrepare');
  await waitFor(async () => (await native('status'))?.runReady, 'native panel run did not prepare');
  assert.equal(await page.locator('#item').inputValue(), '架空の品名 002');
  await native('runStart');
  await waitFor(async () => (await native('status'))?.runStatus.includes('1件を照合'), 'native panel run did not finish');
  assert.equal(await page.locator('#item').inputValue(), '架空の品名 001');
  assert.equal(await native('diagnostics'), nativeDiagnosticsBeforePlan, 'run must not change the diagnostic buffer');
  console.log('SIDE_PANEL_RUN_PASS: real SIDE_PANEL authorizes execution separately; diagnostics unchanged');
  await verifyRun({ panel, page, push });
  await context.setOffline(false);
  await page.reload();
  await context.setOffline(true);
  await verifyPreflight({ panel, page, push });
  await verifyBatch({ panel, page, push });
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log('EXTENSION_PASS: no observed external HTTP(S)/WS requests or unhandled page errors');
} catch (error) {
  console.error('PAGE_ERRORS', errors);
  throw error;
} finally {
  await context?.close();

  await rm(dir, { recursive: true, force: true });
}
