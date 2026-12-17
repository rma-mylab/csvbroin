// Dedicated temporary extension and profile. No HTTP server, profile edits,
// private settings APIs, security-disabling flags, or file access by host permission.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { buildKit, windowsTarget } from './demo-file-kit.mjs';

// A fixed C: drive fixture is appropriate only on a disposable hosted runner.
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
  const { ext, demo, target } = await buildKit('C:/'); // mkdir fails if already present
  assert.equal(pathToFileURL(demo).href, windowsTarget);
  const original = JSON.parse(await readFile(new URL('../src/manifest.json', import.meta.url), 'utf8'));
  {
    const m = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
    assert.deepEqual(m.permissions, ['sidePanel']);
    assert(!m.host_permissions && !m.optional_host_permissions && !m.optional_permissions);
    assert.deepEqual(m.content_security_policy, original.content_security_policy);
    assert.equal(m.content_scripts.length, 1);
    const [rule] = m.content_scripts;
    assert.equal(rule.all_frames, false);
    assert.deepEqual(rule.matches, [windowsTarget]);
    assert.deepEqual(rule.include_globs, [windowsTarget]);
    assert(!/[?*#]/.test(target));
    for (const file of ['content.js', 'run-content.js', 'worker.js', 'local-fixture.js']) {
      assert((await readFile(join(ext, file), 'utf8')).includes(windowsTarget));
    }
  }
  console.log('FILE_KIT_PASS: fixed Windows fixture and package; no host permission; original CSP');
  const html = await readFile(demo, 'utf8');
  const alternate = join(root, 'demo.html');
  await writeFile(alternate, html);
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
    console.log('FILE_OTHER_PASS: identical form under another path, no injected scripts or operation');
    await writeFile(demo, html.replace('架空の物品確認', '異なる検証用画面'));
    await refuse(view, target, true);
    console.log('FILE_CHANGED_PASS: unexpected initial DOM at the exact path, no operation');
    await writeFile(demo, html);

    await view.bringToFront();
    await view.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
    const native = action => view.evaluate(action => {
      const views = chrome.extension.getViews().filter(v => v !== window && v.location.href === location.href);
      if (views.length !== 1 || views[0].document.readyState !== 'complete') return null;
      const doc = views[0].document;
      const el = id => doc.getElementById(id);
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
    const page = await openFile(target, true);
    // The Windows file renderer can still report true with setOffline(true).
    // Do not override navigator. Check actual requests and block HTTP(S) and WS.
    console.log('FILE_NAVIGATOR_ONLINE: ' + await page.evaluate(() => navigator.onLine));
    async function select(action) {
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
    await select('pick');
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
    await select('pick');
    await until(async () => (await native())?.ready, 'manual reselection');
    assert.equal(await page.locator('#item').inputValue(), '');
    await native('apply');
    await until(async () => (await native())?.status.includes('照合しました'), 'manual apply');
    assert.equal(await page.locator('#item').inputValue(), '架空の品名 101');
    console.log('FILE_PICK_PASS: native panel, worker, top-frame selection and verified Japanese input');
    await select('planPick');
    await until(async () => (await native())?.planned, 'plan selection');
    await native('prepare');
    await until(async () => (await native())?.runnable, 'prepare');
    assert.equal(await page.locator('#item').inputValue(), '架空の品名 101');
    await native('start');
    await until(async () => (await native())?.finished, 'one-row run');
    assert.equal(await page.locator('#item').inputValue(), '架空の品名 001');
    assert.equal(await page.locator('#planDemoClicks').getAttribute('data-count'), '0');
    console.log('FILE_RUN_PASS: explicit single row, no registration');
    await page.close();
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
