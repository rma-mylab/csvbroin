import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildOfflineRegistrationCheck } from './offline-registration-kit.mjs';
import { buildCombinedCheck } from './combined-check-kit.mjs';
import { comboSites, comboFixture, comboParts, openViewer, verifyComboWeb } from './combined-web.mjs';
import { verifyCombinedEntry } from './combined-entry.mjs';
import { verifyCombinedToolbarScope } from './combined-toolbar-scope.mjs';
import { verifyCombinedTutorial } from './combined-tutorial.mjs';
import {createSendFixture,sendPaths} from './combined-web-send-fixture.mjs';
const combined = process.env.CSVBROIN_COMBINED === '1';
// The combined scenarios are in parts that share no state (#95). Without CSVBROIN_PART this process packs the
// ZIP and starts one process for each part, side by side, all testing that one file. With it, only that part
// runs, to try a change by hand; nothing is kept then.
const part = process.env.CSVBROIN_PART;
assert(!part || (combined && comboParts.includes(part)),
  'CSVBROIN_PART is one of ' + comboParts.join(', ') + ', with CSVBROIN_COMBINED=1');
// Besides verifyComboWeb, these two have scenarios of their own below.
assert(['start', 'screens'].every(name => comboParts.includes(name)), 'a part with scenarios of its own is gone');
// The ZIP of the process that started this one. That process has printed what it checked in it.
const packed = process.env.CSVBROIN_ZIP;
assert(!packed || part, 'CSVBROIN_ZIP is for the processes of the parts');
const checked = packed ? () => {} : console.log;

const tmp = await mkdtemp(join(tmpdir(), 'csvbroin-offline-registration-'));
let context;
async function until(check, label, ms = 15000) {
  const limit = Date.now() + ms;
  do {
    const value = await check();
    if (value) return value;
    await delay(50);
  } while (Date.now() < limit);
  throw Error(label);
}
const sha256 = data => createHash('sha256').update(data).digest('hex');

// One process and one browser for each part. Their lines are passed through as they come. A part has passed
// only if it ended without an error and said that it tested the very file that this process packed.
async function runParts(zip, hash) {
  const passed = await Promise.all(comboParts.map(name => new Promise((done, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, CSVBROIN_PART: name, CSVBROIN_ZIP: zip }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tested = false;
    for (const input of [child.stdout, child.stderr]) createInterface({ input }).on('line', line => {
      if (line === 'COMBO_PART_DONE: ' + name + ' zip=' + hash) tested = true;
      console.log('[' + name + '] ' + line);
    });
    child.on('error', reject);
    child.on('close', code => done(code === 0 && tested));
  })));
  assert.deepEqual(comboParts.filter((_, i) => !passed[i]), [], 'these parts did not pass');
}

async function main() {
  const source = join(tmp, 'staging'), extract = join(tmp, 'extract'), zip = packed ?? join(tmp, 'registration-check.zip');
  await mkdir(source);
  await (combined ? buildCombinedCheck : buildOfflineRegistrationCheck)(source);
  const archiver = fileURLToPath(new URL('./archive-offline-registration.py', import.meta.url));
  if (!packed) execFileSync('python', [archiver, 'pack', source, zip], { stdio: 'inherit' });
  execFileSync('python', [archiver, 'extract', extract, zip], { stdio: 'inherit' });
  const root = join(extract, 'csvbroin-registration-check'), extension = join(root, 'extension');
  const modeFiles = combined ? ['README.html', 'tutorial-data.csv', 'くわしい説明.txt'] : ['demo-data.csv', 'trial-plan.json'];
  if (combined) {
    const manual = await readFile(join(root, 'README.html'), 'utf8');
    assert.doesNotMatch(manual, /<(script|iframe|object|embed|form)\b|\bon\w+\s*=|url\(|href=(?!"#)|src=(?!"data:image\/png;base64,)/i);
    assert.equal(manual.match(/<img src="data:image\/png;base64,iVBORw0KGgo/g)?.length, 8);
  }
  assert.deepEqual((await readdir(root)).sort(), ['LICENSE', 'README.txt', 'extension', ...modeFiles].sort());
  const runtimeFiles = (await readdir(extension)).sort();
  assert(!runtimeFiles.some(name => /playwright|fixture-client\.js|content\.js$|test|node_modules/.test(name) &&
    !['run-content.js', 'terminal-content.js', 'offline-fixture-client.js'].includes(name)));
  if (combined) {
    // Independent inventory of the extracted ZIP, including nested directories.
    const expected = [
      'author-icon.webp', 'combo-panel-scope.js', 'combo-web-panel.mjs', 'combo-web-router.js',
      'combo-web-surface.js', 'combo-workflow-entry.mjs', 'data.mjs', 'icons', 'manifest.json',
      'panel-tab.html', 'panel.css', 'table.mjs', 'tutorial.css', 'tutorial.html', 'tutorial.js',
      'web-outcome-view.mjs', 'web-plan-columns.mjs', 'web-plans.mjs', 'web-preflight.mjs', 'web-preview.mjs', 'web-reasons.mjs', 'web-reload.mjs', 'web-results.mjs', 'web-run-view.mjs',
      'web-saved.mjs', 'web-screen.mjs', 'web-step-view.mjs', 'web-store.mjs', 'web-table.mjs', 'web-target-name.mjs',
      'web-tutorial.mjs', 'web-values.mjs', 'web-workflow.mjs', 'worker.js', 'workflow-adapter.mjs',
      'workflow-ui.css', 'workflow-ui.mjs',
    ];
    assert.deepEqual(runtimeFiles, expected.sort());
    assert.deepEqual((await readdir(join(extension, 'icons'))).sort(),
      [16, 24, 32, 48, 128].map(size => 'icon-' + size + '.png').sort());
    for (const name of expected.filter(name => name !== 'icons')) await readFile(join(extension, name));
    checked('COMBO_FILES_PASS: exact Web and practice inventory, no legacy assets');
  }
  for (const dir of ['', 'extension']) {
    const actual = await readdir(join(root, dir), { withFileTypes: true });
    for (const file of actual.filter(entry => entry.isFile()))
      assert.deepEqual(await readFile(join(root, dir, file.name)), await readFile(join(source, dir, file.name)));
  }
  const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  const ordinary = JSON.parse(await readFile(new URL('../src/manifest.json', import.meta.url), 'utf8'));
  const iconFiles = sizes => Object.fromEntries(sizes.map(size => [size, `icons/icon-${size}.png`]));
  assert.deepEqual(manifest.icons, iconFiles([16, 32, 48, 128]));
  assert.deepEqual(manifest.action.default_icon, iconFiles([16, 24, 32]));
  assert.deepEqual(manifest.icons, ordinary.icons);
  assert.deepEqual(manifest.action.default_icon, ordinary.action.default_icon);
  for (const [size, path] of Object.entries({ ...manifest.icons, ...manifest.action.default_icon })) {
    const image = await readFile(join(extension, path));
    assert.deepEqual(image, await readFile(join(source, 'extension', path)), path);
    assert.deepEqual(image, await readFile(new URL('../src/' + path, import.meta.url)), path);
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path);
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [Number(size), Number(size)], path);
  }
  checked('EXTENSION_ICONS_ZIP_PASS: all five manifest PNGs match src and staging');
  assert.deepEqual(manifest.permissions, combined ? ['sidePanel', 'scripting'] : ordinary.permissions);
  assert.deepEqual(manifest.content_security_policy, ordinary.content_security_policy);
  for (const key of ['host_permissions', 'optional_permissions', 'content_scripts']) assert(!Object.hasOwn(manifest, key));
  if (combined) assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
  else assert(!Object.hasOwn(manifest, 'optional_host_permissions'));
  const archive = await readFile(zip);
  checked('OFFLINE_REG_ZIP_PASS: ' + sha256(archive) +
    ' bytes=' + archive.length + ' production permissions and CSP unchanged');
  if (combined && !part) {
    await runParts(zip, sha256(archive));
    console.log('COMBO_ZIP_PASS: unpacked kit, shared CSV, Web transfer and legacy rejection, no outside requests or non-fixture submission');
    // Keep the very file that was unpacked and passed above, never a rebuilt one.
    if (process.env.CSVBROIN_KEEP_ZIP) {
      const kept = join(process.env.CSVBROIN_KEEP_ZIP, 'csvbroin-' + manifest.version + '.zip');
      await mkdir(process.env.CSVBROIN_KEEP_ZIP, { recursive: true });
      await copyFile(zip, kept, constants.COPYFILE_EXCL);
      const hash = sha256(await readFile(kept));
      assert.equal(hash, sha256(archive));
      console.log('COMBO_ZIP_KEPT: sha256=' + hash + ' bytes=' + archive.length);
    }
    return;
  }
  const { csv, plan } = combined ? {
    csv: (await readFile(new URL('./fixtures/run/valid.csv', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
  } : {
    csv: await readFile(join(root, 'demo-data.csv'), 'utf8'),
    plan: await readFile(join(root, 'trial-plan.json'), 'utf8'),
  };

  let extensionArgs = extension;
  if (combined) {
    // Only the disposable test copy is granted the two intercepted fake
    // hosts. The exact ZIP handles the ungranted and practice paths.
    const mock = join(tmp, 'mock-hosts');
    await cp(extension, mock, { recursive: true });
    await writeFile(join(mock, 'manifest.json'), JSON.stringify({ ...manifest, key: undefined, host_permissions: comboSites.map(s => s + '/*') }));
    extensionArgs += ',' + mock;
  }
  context = await chromium.launchPersistentContext(join(tmp, 'profile'), {
    channel: 'chromium', headless: true, chromiumSandbox: true,
    args: ['--disable-extensions-except=' + extensionArgs, '--load-extension=' + extensionArgs,
      ...(combined ? ['--enable-unsafe-extension-debugging'] : [])],
  });
  context.setDefaultTimeout(15000);
  const outside = [], errors = [];
  const sendFixture = combined ? createSendFixture() : null;
  await context.route(/^https?:/, route => {
    const request = route.request();
    const url = new URL(request.url());
    if (sendFixture && comboSites.includes(url.origin) && sendPaths.includes(url.pathname))
      return sendFixture.routeRequest(route);
    if (combined && request.method() === 'GET' && comboSites.includes(url.origin)) {
      const body = url.pathname === '/shared-fields' ? comboFixture.replace('<input id="pass"',
        '<label>担当 <input id="owner"></label><label>控え <input id="copy"></label>' +
        '<label>予備 <input id="spare"></label><div id="view-point">表示位置</div><input id="pass"') : comboFixture;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    }
    outside.push(request.url());
    return route.abort();
  });
  await context.routeWebSocket(/^wss?:/, socket => { outside.push(socket.url()); return socket.close(); });
  await context.setOffline(true);
  await until(() => context.serviceWorkers().length >= (combined ? 2 : 1), 'packaged service worker unavailable', 20000);
  const workers = await Promise.all(context.serviceWorkers().map(async worker => ({
    worker, granted: await worker.evaluate(() => Boolean(chrome.runtime.getManifest().host_permissions)),
  })));
  const worker = workers.find(entry => !entry.granted)?.worker;
  assert(worker);
  const origin = 'chrome-extension://' + new URL(worker.url()).hostname + '/';
  // The fixed key gives the same id from any folder, so that saved steps are found again.
  if (combined) assert.equal(origin, 'chrome-extension://jdfljalbhnebhmfhncplpapndlephaab/');
  const legacy = { context, origin, csv, plan, outside, errors };
  if (!combined) return verifyLegacyPanel(legacy);

  const shots = [];
  if (part === 'start') await verifyCombinedEntry({ context, origin, shots });
  const viewer = await openViewer(context, origin);
  viewer.on('pageerror', error => errors.push(error.message));
  await viewer.bringToFront();
  assert(!Object.hasOwn(manifest, 'side_panel'));
  await assert.rejects(viewer.evaluate(async () => chrome.sidePanel.open({
    windowId: (await chrome.windows.getCurrent()).id,
  })), 'a tab without a panel of its own must not show the former demo');
  if (part === 'screens') await verifyCombinedTutorial({ context, viewer, origin, csv: await readFile(join(root, 'tutorial-data.csv'), 'utf8'), until, shots });
  const granted = workers.find(entry => entry.granted)?.worker;
  assert(granted);
  const grantedOrigin = 'chrome-extension://' + new URL(granted.url()).hostname + '/';
  if (part === 'start') {
    const grantedViewer = await openViewer(context, grantedOrigin);
    await verifyCombinedToolbarScope({ context, viewer: grantedViewer, until, sites: comboSites });
    await grantedViewer.close();
  }
  await verifyComboWeb({ part, context, ungrantedViewer:viewer, grantedOrigin, csv, until, sendFixture, shots });
  console.log('COMBO_WEB_VIEWER_PASS: ' + part + ' without the legacy panel');
  if (part === 'start') await verifyLegacyRejection({ context, viewer });
  assert.deepEqual(outside, []);
  assert.deepEqual(errors, []);
  console.log('COMBO_PART_DONE: ' + part + ' zip=' + sha256(archive));
}

async function verifyLegacyPanel(kit) {
  const { context, origin, errors } = kit;
  const viewer = await context.newPage();
  viewer.on('pageerror', error => errors.push(error.message));
  await viewer.goto(origin + 'panel.html');
  await viewer.bringToFront();
  const openDefault = () => viewer.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
  await openDefault();

  const act = (action = 'state', payload) => viewer.evaluate(({ action, payload }) => {
    const views = chrome.extension.getViews().filter(v => v !== window && v.location.href === location.href);
    if (views.length !== 1 || views[0].document.readyState !== 'complete') return null;
    const side = views[0], $ = id => side.document.getElementById(id);
    const click = id => {
      if (!$(id) || $(id).disabled || !$(id).getClientRects().length) throw Error('unavailable: ' + id);
      $(id).click();
    };
    const upload = (id, name, data, type) => {
      const files = new side.DataTransfer();
      files.items.add(new side.File([data], name, { type }));
      $(id).files = files.files;
      $(id).dispatchEvent(new side.Event('change', { bubbles: true }));
    };
    if (action === 'click') click(payload);
    else if (action === 'csv') {
      click('dataTab');
      $('importBox').open = true;
      upload('sourceFile', 'demo-data.csv', payload, 'text/csv');
    } else if (action === 'plan') {
      click('planTab');
      upload('planFile', 'trial-plan.json', payload, 'application/json');
    } else if (action === 'auto') $('demoStrategy').value = 'auto';
    else if (action === 'reload') side.location.reload();
    return {
      spellcheck: side.document.body.getAttribute('spellcheck'), translate: side.document.body.getAttribute('translate'),
      externalLinks: side.document.querySelectorAll('a[href^="http"]').length,
      runStatus: $('runStatus').textContent, runStart: !$('runStart').disabled,
      status: $('batchStatus').textContent, data: $('dataStatus').textContent, workspaceShown: !$('workspace').hidden,
      planReady: $('planLoad').open, start: !$('batchStart').disabled,
      next: !$('demoContinue').disabled, retry: !$('batchRetry').disabled, resume: !$('batchResume').disabled,
      rows: [...$('batchRows').children].map(row => row.textContent),
      webStatus: $('webStatus')?.textContent,
      pickStatus: side.document.querySelector('[data-workflow-pick-status]')?.textContent ?? '',
    };
  }, { action, payload });

  await until(async () => Boolean(await act()), 'native packaged panel unavailable');
  await demoScenarios({ ...kit, viewer, act });
}

// Only the standalone registration ZIP contains this panel and demo.
async function demoScenarios({ context, viewer, origin, act, csv, plan, outside, errors }) {
  const panelSettings = await act();
  assert.equal(panelSettings.spellcheck, 'false');
  assert.equal(panelSettings.translate, 'no');
  assert.equal(panelSettings.externalLinks, 0);
  const opening = context.waitForEvent('page');
  await act('click', 'openOfflineDemo');
  const page = await opening;
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForURL(origin + 'offline-demo.html');
  await page.bringToFront();
  const ready = async () => until(async () => (await page.locator('#offlineReady').textContent()).includes('試験できます'),
    'owned demo tab did not bind');
  await ready();
  async function loadTableAndPlan() {
    await act('csv', csv);
    await until(async () => (await act())?.data.includes('表を作成'), 'bundled CSV did not load');
    await act('plan', plan);
    await until(async () => (await act())?.planReady, 'bundled plan did not load');
    await act('click', 'planLoadCommit');
    await act('click', 'runTab');
  }
  const wait = text => until(async () => (await act())?.status.includes(text),
    'expected panel state: ' + text);
  async function prepare(auto = false) {
    await page.bringToFront();
    if (auto) await act('auto');
    await act('click', 'batchPrepare');
    try { await until(async () => (await act())?.start, 'did not prepare'); }
    catch (error) { throw Error(error.message + ': ' + (await act())?.status); }
  }
  const item = () => page.locator('#item').inputValue();
  const receipt = () => page.locator('#demoReceipt').getAttribute('data-receipt');
  const start = async (auto = false) => {
    if (auto) await act('click', 'demoConsent');
    await act('click', 'batchStart');
  };
  await loadTableAndPlan();
  assert.equal(await page.locator('body').getAttribute('spellcheck'), 'false');
  assert.equal(await page.locator('body').getAttribute('translate'), 'no');

  const unapproved = await context.newPage(); // about:blank, not the bundled extension document.
  await unapproved.bringToFront();
  await act('click', 'batchPrepare');
  await wait('未実行で停止');
  assert.equal(await item(), '');
  assert.equal(await receipt(), '0');
  assert(!(await act()).start);
  await unapproved.close();
  console.log('OFFLINE_REG_TARGET_PASS: no input or receipt from a non-demo active tab');

  await prepare();
  assert.equal(await item(), '');
  await start();
  await wait('架空デモ上の登録ボタン');
  assert.equal(await item(), '架空品A');
  assert.equal(await receipt(), '0');
  const submit = page.locator('#demoRegister');
  await submit.click();
  await wait('次の行に進んでください');
  assert.equal(await receipt(), '1');
  assert.equal(await item(), '架空品A');
  assert((await act()).next);
  await act('click', 'demoContinue');
  await wait('架空デモ上の登録ボタン');
  assert.equal(await item(), '000123');
  await submit.click();
  await wait('全行の架空受付');
  assert.equal(await receipt(), '2');
  console.log('OFFLINE_REG_MANUAL_PASS: bundled CSV, receipt then explicit next row, two local simulated receipts');

  await page.reload(); await ready();
  await prepare(true);
  await act('click', 'batchStart');
  assert.match((await act()).status, /自動受付と対象件数を確認/);
  assert.equal(await item(), '');
  await start(true);
  await wait('全行の架空受付');
  assert.equal(await item(), '000123');
  assert.equal(await receipt(), '2');
  assert.deepEqual((await act()).rows, ['1行目：今回の架空受付を照合済み', '2行目：今回の架空受付を照合済み']);
  console.log('OFFLINE_REG_AUTO_PASS: actual packaged demo, explicit consent, two local simulated receipts');

  // Reuse the same demo document. Its in-memory receiver must reject the
  // same fictional records even after a new preparation and trial key.
  await prepare(true);
  await start(true);
  await wait('結果不明の行は再送しません');
  assert.equal(await receipt(), '2');
  assert.equal(await item(), '架空品A');
  let ended = await act();
  assert.match(ended.rows[0], /結果不明/);
  assert.match(ended.rows[1], /未処理/);
  assert(!ended.next && !ended.resume && !ended.retry);
  console.log('OFFLINE_REG_DEDUP_PASS: same open demo rejects a repeat and ignores its older receipt');

  await act('reload');
  await until(async () => (await act())?.workspaceShown === false, 'reloaded packaged panel unavailable');
  await page.reload(); await ready();
  await loadTableAndPlan();
  await page.locator('#withholdReceipt').check();
  await prepare(true);
  await start(true);
  await wait('結果不明の行は再送しません');
  ended = await act();
  assert.match(ended.rows[0], /結果不明/);
  assert.match(ended.rows[1], /未処理/);
  assert(!ended.next && !ended.resume && !ended.retry);
  assert.equal(await item(), '架空品A');
  assert.equal(await receipt(), '0');
  assert.deepEqual(outside, []);
  assert.deepEqual(errors, []);
  console.log('OFFLINE_REG_UNKNOWN_PASS: withheld receipt, no next/retry, no observed HTTP(S)/WS');
}

// Use a real default side panel without a tab binding or any legacy scripts.
async function verifyLegacyRejection({ context, viewer }) {
  await viewer.bringToFront();
  await viewer.evaluate(async () => chrome.sidePanel.setOptions({ path: 'manifest.json', enabled: true }));
  await viewer.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
  const legacy = await context.newPage();
  await legacy.goto(comboSites[0]+'/legacy-panel-negative');
  await legacy.bringToFront();
  await until(() => viewer.evaluate(() => chrome.extension.getViews().some(v =>
    v !== window && v.location.href === location.href && v.document.readyState === 'complete')), 'default panel missing');
  await viewer.evaluate(async () => {
    const panel = chrome.extension.getViews().find(v => v !== window && v.location.href === location.href);
    const { id: windowId } = await panel.chrome.windows.getCurrent();
    for (const name of ['run-panel', 'batch-panel', 'combo-web-panel']) {
      await new Promise((resolve, reject) => {
        const port = panel.chrome.runtime.connect({ name });
        const timer = setTimeout(() => { port.disconnect(); reject(Error(name + ' still connected')); }, 4000);
        port.onDisconnect.addListener(() => { void panel.chrome.runtime.lastError; clearTimeout(timer); resolve(); });
        port.onMessage.addListener(() => { clearTimeout(timer); reject(Error(name + ' unexpectedly answered')); });
        port.postMessage(name === 'combo-web-panel' ? { action: 'bind', target: '1', role: 'scroll', mark: 1 }
          : { action: 'prepare', windowId, ordinal: 1, steps: [] });
      });
    }
  });
  console.log('COMBO_LEGACY_REJECT_PASS: default panel cannot connect to either legacy port');
  assert.deepEqual(await legacy.evaluate(()=>window.comboEvents),[]);
  assert.equal(await legacy.evaluate(()=>[...document.documentElement.children].some(node=>node.style?.cursor==='crosshair')),false);
  console.log('COMBO_TOOLBAR_DEFAULT_REJECT_PASS: default pane cannot start a Web selection');
  await legacy.close();
}

try {
  await main();
} finally {
  await context?.close();
  await rm(tmp, { recursive: true, force: true });
}
