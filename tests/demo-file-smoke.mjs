// Dedicated temporary extension and profile. No HTTP server, profile edits,
// private settings APIs, security-disabling flags, or file access by host permission.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { runInNewContext } from 'node:vm';
import { buildKit, demoName, demoMatch } from './demo-file-kit.mjs';
import { verifyNativeFileBatch } from './demo-file-batch.mjs';

// Exercise the Windows file URL and standard Chromium permission on a disposable host.
assert.equal(process.platform, 'win32');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const root = await mkdtemp(join(tmpdir(), 'csvbroin-file-'));
let ctx;
async function until(check, name) {
  for (let n = 0; n < 100; n++) {
    if (await check()) return;
    await delay(75);
  }
  throw Error(name);
}
try {
  const { root: kitRoot, ext, demo } = await buildKit(root);
  const license = await readFile(new URL('../LICENSE', import.meta.url));
  assert.match(license.toString('utf8'), /^MIT License\r?\n\r?\nCopyright \(c\) 2026 R\.Matsu\r?\n/);
  assert.deepEqual(await readFile(join(kitRoot, 'LICENSE')), license);
  const target = pathToFileURL(demo).href;
  const original = JSON.parse(await readFile(new URL('../src/manifest.json', import.meta.url), 'utf8'));
  {
    const m = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
    assert.deepEqual(m.permissions, ['sidePanel']);
    assert(!m.host_permissions && !m.optional_host_permissions && !m.optional_permissions);
    assert.deepEqual(m.content_security_policy, original.content_security_policy);
    assert.equal(m.content_scripts.length, 1);
    const [rule] = m.content_scripts;
    assert.equal(rule.all_frames, false);
    assert.equal(m.version, '0.1.1');
    assert.deepEqual(rule.matches, [demoMatch]);
    assert.deepEqual(rule.include_globs, [demoMatch]);
    assert.deepEqual(rule.js, ['local-scope.js', 'local-fixture.js', 'content.js', 'record-contract.js', 'run-content.js']);
    const source = await readFile(join(ext, 'local-scope.js'), 'utf8');
    const allowed = runInNewContext(source + '\ncsvbroinLocalUrl', { URL });
    assert.equal(allowed(target), true);
    for (const url of [
      'file://host/share/' + demoName, 'file:////host/share/' + demoName,
      'https://example.invalid/' + demoName, 'file:///C:/not-' + demoName,
      target + '?', target + '#', target + '.bak',
    ]) assert.equal(allowed(url), false);
    console.log('FILE_SCOPE_PASS: fixed basename only, reject network and noncanonical URL variants');
  }
  // Deterministic race test of the generated run router. No product test hook:
  // model only the asynchronous Chrome API boundary and its activation event.
  for (const mode of ['run-panel', 'batch-panel']) {
    let resolveTab, enteringTabQuery;
    const queryInFlight = new Promise(resolve => { enteringTabQuery = resolve; });
    const calls = [], replies = [];
    const globals = {
      setTimeout, clearTimeout,
      chrome: {
        runtime: {},
        tabs: { sendMessage: async tabId => { calls.push(tabId); return true; } },
      },
    };
    const createRouter = runInNewContext(
      await readFile(join(ext, 'record-contract.js'), 'utf8') + '\n' +
      await readFile(join(ext, 'run-worker.js'), 'utf8') + '\ncreateRunRouter', globals);
    const panel = 'chrome-extension://test/panel.html';
    const router = createRouter({
      demo: () => true, panel, activeTab: () => {
        enteringTabQuery();
        return new Promise(resolve => { resolveTab = resolve; });
      },
      panelDocument: async () => 'panel-doc', otherBusy: () => false,
    });
    let onMessage, onDisconnect;
    assert(router.connect({
      name: mode, sender: { url: panel },
      postMessage: message => replies.push(JSON.stringify(message)),
      onMessage: { addListener: callback => { onMessage = callback; } },
      onDisconnect: { addListener: callback => { onDisconnect = callback; } },
    }));
    const ordinal = mode === 'batch-panel' ? { ordinal: 1 } : {};
    onMessage({ action: 'prepare', windowId: 1, ...ordinal,
      steps: [{ type: 'fill', targetKey: 'item', value: '架空の品名' }] });
    await queryInFlight;
    router.activate(102, 2); // a different window must not cancel this one
    assert.deepEqual(replies, []);
    router.activate(102, 1); // switch from one valid fixture tab to the other
    resolveTab(102);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [], 'must never bind the newly selected demo tab');
    assert.deepEqual(replies.map(reply => JSON.parse(reply)),
      [{ phase: 'end', code: 'CONTEXT', count: 0, outcome: 'not-run', ...ordinal }]);
    onDisconnect();
  }
  console.log('FILE_BIND_RACE_PASS: early tab switch before lookup resolution stops run and batch');
  console.log('FILE_KIT_PASS: portable Windows fixture and package; no host permission; original CSP');
  const html = await readFile(demo, 'utf8');
  const alternate = join(root, 'not-' + demoName);
  const renamed = join(root, '任意の 展開場所');
  const unrelated = join(root, '同名の別ファイル');
  await mkdir(renamed);
  await mkdir(unrelated);
  const second = join(renamed, demoName);
  const wrong = join(unrelated, demoName);
  await writeFile(alternate, html);
  await writeFile(second, html);
  await writeFile(wrong, html.replace('架空の物品確認', '異なる検証用画面'));
  const external = [];
  let origin, details, toggle;
  async function launch() {
    ctx = await chromium.launchPersistentContext(join(root, 'profile'), {
      channel: 'chromium', headless: true, chromiumSandbox: true,
      args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext],
    });
    ctx.setDefaultTimeout(10000);
    console.log('FILE_BROWSER: Chromium ' + ctx.browser()?.version());
    ctx.on('request', request => {
      if (/^https?:/.test(request.url())) external.push('http');
    });
    await ctx.route(/^https?:/, route => route.abort());
    await ctx.routeWebSocket(/^wss?:/, socket => { external.push('ws'); return socket.close(); });
    await ctx.setOffline(true);
    if (!origin) {
      const service = ctx.serviceWorkers().find(w => w.url().endsWith('/worker.js')) ??
        await ctx.waitForEvent('serviceworker', { predicate: w => w.url().endsWith('/worker.js'), timeout: 15000 });
      origin = 'chrome-extension://' + new URL(service.url()).hostname + '/';
    }
    const id = new URL(origin).hostname;
    details = ctx.pages()[0] ?? await ctx.newPage();
    await details.goto('chrome://extensions/?id=' + id);
    toggle = details.locator('extensions-detail-view #allow-on-file-urls cr-toggle');
    await toggle.waitFor({ state: 'visible' });
  }
  await launch();
  async function openPanel(allow) {
    await details.bringToFront();
    const before = await toggle.evaluate(t => t.checked);
    console.log('FILE_SETTING: before=' + before + ', expected=' + allow);
    if (before !== allow) {
      await toggle.click();
      await until(() => toggle.evaluate((t, expected) => t.checked === expected, allow), 'file switch');
    }
    // Re-read the actual setting after the standard UI reloaded the unpacked
    // extension. An optimistic web component update alone is not sufficient.
    await details.reload();
    await toggle.waitFor({ state: 'visible' });
    assert.equal(await toggle.evaluate(t => t.checked), allow, 'Chrome did not retain file setting');
    if (!allow) {
      // A permission change reloads the extension. Verify the immediate denial,
      // then restart normally with the same untouched profile and verify both
      // that the extension remains usable and the permission stays disabled.
      const deniedTab = await openFile(target, false);
      await deniedTab.close();
      console.log('FILE_OFF_IMMEDIATE_PASS: no injected scripts after switching off');
      await ctx.close();
      await launch();
      assert.equal(await toggle.evaluate(t => t.checked), false, 'file setting changed on restart');
    }
    const view = await ctx.newPage();
    await view.goto(origin + 'panel.html');
    await view.locator('#opsTab').waitFor();
    const actual = await view.evaluate(() => chrome.extension.isAllowedFileSchemeAccess());
    assert.equal(actual, allow, 'extension did not reflect file setting');
    console.log('FILE_SETTING_CONFIRMED: ' + actual);
    return view;
  }

  async function openFile(url, expectScript) {
    const page = await ctx.newPage();
    const session = await ctx.newCDPSession(page);
    const parsed = new Set();
    session.on('Debugger.scriptParsed', e => {
      if (e.url.startsWith(origin)) parsed.add(e.url.slice(origin.length));
    });
    await session.send('Debugger.enable');
    await page.goto(url);
    await page.bringToFront();
    await page.locator('#item').waitFor();
    if (expectScript) await until(() => parsed.has('content.js') && parsed.has('run-content.js'), 'file scripts missing');
    else assert.equal(parsed.size, 0, 'unexpected script on disallowed local file');
    // Keep the observer until the disposable page closes.
    return page;
  }

  async function refuse(panel, url, expectScript) {
    const page = await openFile(url, expectScript);
    await panel.evaluate(() => {
      document.getElementById('opsTab').click();
      document.getElementById('pick').click();
    });
    await until(() => panel.evaluate(() => !document.getElementById('pick').disabled &&
      document.getElementById('state').textContent.startsWith('停止')), 'not stopped');
    assert(await panel.locator('#apply').isDisabled());
    assert.equal(await page.locator('#csvbroin-picker').count(), 0);
    assert.equal(await page.locator('#item').inputValue(), '');
    assert.equal(await page.locator('#result').textContent(), '未確認');
    await page.close();
  }

  async function checkAllowed() {
    const view = await openPanel(true);
    await refuse(view, pathToFileURL(alternate).href, false);
    console.log('FILE_OTHER_PASS: identical form under a different filename, no scripts or operation');
    await refuse(view, pathToFileURL(wrong).href, true);
    console.log('FILE_CHANGED_PASS: same filename with mismatched initial DOM, no operation');

    await view.bringToFront();
    await view.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
    const native = action => view.evaluate(action => {
      const views = chrome.extension.getViews().filter(v => v !== window && v.location.href === location.href);
      if (views.length !== 1 || views[0].document.readyState !== 'complete') return null;
      const doc = views[0].document;
      const el = id => doc.getElementById(id);
      if (action === 'about') {
        const about = el('about');
        if (about.open) throw Error('About should start collapsed');
        about.querySelector('summary').click();
        const version = about.open && el('aboutVersion').textContent;
        about.querySelector('summary').click();
        return version;
      }
      if (action === 'pick') { el('opsTab').click(); el('pick').click(); }
      if (action === 'apply') { el('value').value = '架空の品名 101'; el('apply').click(); }
      if (action === 'planPick') {
        el('dataTab').click(); el('createTable').click();
        el('planTab').click(); el('planPick').click();
      }
      if (action === 'prepare') {
        el('planUseTarget').click();
        el('planSourceType').value = 'constant';
        el('planSourceType').dispatchEvent(new views[0].Event('change'));
        el('planAdd').click(); el('runTab').click(); el('runPrepare').click();
      }
      if (action === 'start') el('runStart').click();
      return { ready: !el('apply').disabled, status: el('state').textContent, planned: !el('planUseTarget').disabled,
        runnable: !el('runStart').disabled, finished: el('runStatus').textContent.includes('1件を照合') };
    }, action);
    await until(async () => Boolean(await native()), 'no native panel');
    assert.equal(await native('about'), JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8')).version);
    console.log('FILE_ABOUT_PASS: native panel uses the packaged version; MIT License copied unchanged');
    const page = await openFile(target, true);
    // The Windows file renderer can still report true with setOffline(true).
    // Do not override navigator. Check actual requests and block HTTP(S) and WS.
    console.log('FILE_NAVIGATOR_ONLINE: ' + await page.evaluate(() => navigator.onLine));
    async function select(page, action) {
      const item = page.locator('#item');
      await item.scrollIntoViewIfNeeded();
      const box = await item.boundingBox();
      await native(action);
      try {
        await page.locator('#csvbroin-picker').waitFor({ state: 'visible' });
      } catch (err) {
        console.log('FILE_SELECTION_STATE: ' + (await native())?.status);
        throw err;
      }
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await select(page, 'pick');
    await until(async () => (await native())?.ready, 'manual selection');
    // A cloned form can reproduce all attributes but is not the chosen form.
    const old = await page.evaluateHandle(() => {
      const form = document.getElementById('demo');
      form.replaceWith(form.cloneNode(true));
      return form;
    });
    await native('apply');
    await until(async () => (await native())?.status.startsWith('停止'), 'stale form not stopped');
    assert.equal((await native()).ready, false);
    assert.equal(await old.evaluate(form => form.querySelector('#item').value), '');
    assert.equal(await page.locator('#item').inputValue(), '');
    assert.equal(await page.locator('#planDemoClicks').getAttribute('data-count'), '0');
    await old.dispose();
    console.log('FILE_REPLACED_PASS: replaced form after selection; old and new inputs untouched');
    await page.reload();
    await select(page, 'pick');
    await until(async () => (await native())?.ready, 'manual reselection');
    assert.equal(await page.locator('#item').inputValue(), '');
    await native('apply');
    await until(async () => (await native())?.status.includes('照合しました'), 'manual apply');
    assert.equal(await page.locator('#item').inputValue(), '架空の品名 101');
    console.log('FILE_PICK_PASS: native panel, worker, top-frame selection and verified Japanese input');
    await select(page, 'planPick');
    await until(async () => (await native())?.planned, 'plan selection');
    await native('prepare');
    await until(async () => (await native())?.runnable, 'prepare');
    assert.equal(await page.locator('#item').inputValue(), '架空の品名 101');
    await native('start');
    await until(async () => (await native())?.finished, 'one-row run');
    assert.equal(await page.locator('#item').inputValue(), '架空の品名 001');
    assert.equal(await page.locator('#planDemoClicks').getAttribute('data-count'), '0');
    console.log('FILE_RUN_PASS: explicit single row, no registration');
    await verifyNativeFileBatch({ view, page, until, downloads: join(root, 'batch-downloads') });
    await page.close();

    const other = await openFile(pathToFileURL(second).href, true);
    await select(other, 'pick');
    await until(async () => (await native())?.ready, 'selection in renamed folder');
    await native('apply');
    await until(async () => (await native())?.status.includes('照合しました'), 'apply in renamed folder');
    assert.equal(await other.locator('#item').inputValue(), '架空の品名 101');
    console.log('FILE_SECOND_PATH_PASS: verified input from another folder with Japanese and spaces');

    await select(other, 'pick');
    await until(async () => (await native())?.ready, 'selection before URL change');
    await other.evaluate(() => { location.hash = 'other'; });
    await native('apply');
    await until(async () => (await native())?.status.startsWith('停止'), 'changed full URL not stopped');
    assert.equal(await other.locator('#item').inputValue(), '架空の品名 101');
    assert.equal((await native()).ready, false);
    assert.equal(await other.locator('#events').getAttribute('data-input'), '1');
    assert.equal(await other.locator('#events').getAttribute('data-change'), '1');
    assert.equal(await other.locator('#planDemoClicks').getAttribute('data-count'), '0');
    console.log('FILE_URL_CHANGED_PASS: same document changed URL, no additional input or click');
    await other.close();
    await view.close();
  }
  const failures = [];
  try { await checkAllowed(); } catch (err) { failures.push(err); }
  try {
    const denied = await openPanel(false);
    await denied.locator('#localNotice').filter({ hasText: 'ファイルへのアクセスが無効です。' }).waitFor();
    await refuse(denied, target, false);
    await denied.close();
    console.log('FILE_OFF_PASS: regular Chrome setting off, no content script or operation');
  } catch (err) { failures.push(err); }
  assert.deepEqual(external, []);
  console.log('FILE_OFFLINE_PASS: no observed HTTP(S) or WS requests');
  if (failures.length) throw new AggregateError(failures, 'Windows file checks');
} finally {
  await ctx?.close();
  await rm(root, { recursive: true, force: true });
}
