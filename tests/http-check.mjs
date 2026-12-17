import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { chromium } from 'playwright';
import { buildHttpCheck } from '../scripts/build-http-check.mjs';


// Deterministically invalidate the real worker's start path before a lookup
// completes. Browser cases below cover the already-selected race separately.
async function verifyEarlyScope(worker) {
  const event = () => {
    const listeners = [];
    return { addListener(fn) { listeners.push(fn); }, emit(...args) { return listeners.map(fn => fn(...args)); } };
  };
  for (const phase of ['context', 'tab']) {
    for (const hazard of ['activate', 'navigate']) {
      let suspended, release;
      const gate = new Promise(resolve => { release = resolve; });
      const started = new Promise(resolve => { suspended = resolve; });
      const delayAt = async (where, result) => {
        if (phase === where) { suspended(); await gate; }
        return result;
      };
      const output = [];
      const url = 'chrome-extension://prototype/panel.html';
      const p = { name: 'http-check-panel', sender: { id: 'prototype', url,
        ...(phase === 'tab' ? { documentId: 'panel' } : {}) },
        onMessage: event(), onDisconnect: event(), postMessage(value) { output.push(value); } };
      let injected = 0;
      const chrome = {
        runtime: { id: 'prototype', getURL: () => url, onInstalled: event(), onConnect: event(),
          getContexts: () => delayAt('context', [{ windowId: -1, documentId: 'panel', documentUrl: url }]) },
        sidePanel: { setPanelBehavior: async () => {} },
        windows: { get: async () => ({ type: 'normal', focused: true }),
          getAll: async () => [{ id: 4 }], onFocusChanged: event() },
        tabs: { query: () => delayAt('tab', [{ id: 8, status: 'complete', url: sites[0] + '/mock' }]),
          onActivated: event(), onUpdated: event(), onRemoved: event() },
        permissions: { contains: async () => true, onRemoved: event() },
        scripting: { async executeScript() { ++injected; return []; } },
      };
      runInNewContext(worker, { chrome, URL });
      chrome.runtime.onConnect.emit(p);
      p.onMessage.emit({ action: 'begin' });
      const [pending] = p.onMessage.emit({ action: 'pick', hint: 4 });
      await started;
      if (hazard === 'activate') chrome.tabs.onActivated.emit({ windowId: 4, tabId: 8 });
      else chrome.tabs.onUpdated.emit(8, { status: 'loading' }, { windowId: 4 });
      release();
      await pending;
      assert.equal(injected, 0);
      assert.equal(output.length, 1);
      assert.equal(output[0].code, 'context');
    }
  }
  console.log('HTTP_CHECK_EARLY_SCOPE_PASS: tab activation or navigation during window/active lookup is refused before injection');
}

const root = await mkdtemp(join(tmpdir(), 'csvbroin-http-check-'));
const sites = ['http://a.csvbroin.invalid', 'https://b.csvbroin.invalid'];
const html = '<!DOCTYPE html><link rel="icon" href="data:,"><title>架空の操作デモ</title>' +
  '<form id="fixture"><label>品名<input id="item"></label><label>メモ<textarea id="note"></textarea></label>' +
  '<label>地区<select id="region"><option value="">未選択</option><option value="N">北部</option></select></label>' +
  '<input id="secret" type="password"><input id="verification" autocomplete="one-time-code">' +
  '<input id="dup" class="first"><input id="dup"><iframe srcdoc="<input id=inside>"></iframe>' +
  '<button type="submit">登録</button></form>' +
  '<script>window.effects=[];const f=document.getElementById("fixture");' +
  'for(const t of ["input","change","click","submit"])f.addEventListener(t,e=>{' +
  'window.effects.push([t,e.target.id,e.target.value]);if(t==="submit")e.preventDefault();});</script>';
let context;
async function until(check, label) {
  for (let n = 0; n < 160; n++) {
    if (await check()) return;
    await delay(50);
  }
  throw Error(label);
}
try {
  const denied = join(root, 'denied'), granted = join(root, 'mock-granted');
  await mkdir(denied); await mkdir(granted);
  const a = await buildHttpCheck(denied), b = await buildHttpCheck(granted);
  const original = JSON.parse(await readFile(join(a.extension, 'manifest.json'), 'utf8'));
  assert.deepEqual(original.permissions, ['sidePanel', 'scripting']);
  assert.deepEqual(original.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert(!original.host_permissions && !original.content_scripts);
  await verifyEarlyScope(await readFile(join(a.extension, 'worker.js'), 'utf8'));
  // Standard install-time grants in just this disposable CI copy, limited
  // to two intercepted, reserved .invalid hosts. No prompt is bypassed in
  // the packed extension, and one unchanged copy stays ungranted.
  const allowed = sites.map(site => site + '/*');
  await writeFile(join(b.extension, 'manifest.json'),
    JSON.stringify({ ...original, name: 'csvbroin mock hosts (CI only)', host_permissions: allowed }));
  const ext = a.extension + ',' + b.extension;
  context = await chromium.launchPersistentContext(join(root, 'profile'), {
    channel: 'chromium', headless: true, chromiumSandbox: true,
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext],
  });
  context.setDefaultTimeout(10000);
  const outside = [];
  await context.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (!sites.includes(url.origin)) { outside.push(url.origin); return route.abort(); }
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
  });
  await context.routeWebSocket(/^wss?:/, socket => { outside.push('ws'); return socket.close(); });
  await context.setOffline(true);
  await until(() => context.serviceWorkers().length >= 2, 'both prototype workers did not start');
  const binaries = new Map();
  for (const worker of context.serviceWorkers()) {
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
    binaries.set(Boolean(manifest.host_permissions), 'chrome-extension://' + new URL(worker.url()).hostname + '/');
  }
  assert.equal(binaries.size, 2);
  async function open(granted) {
    const tab = await context.newPage();
    await tab.goto(binaries.get(granted) + 'panel.html');
    await tab.bringToFront();
    await tab.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
    const run = (action = '', arg) => tab.evaluate(async ({ action, arg }) => {
      const views = chrome.extension.getViews().filter(v => v !== window && v.location.href === location.href);
      if (views.length !== 1 || views[0].document.readyState !== 'complete') return null;
      const panel = views[0], $ = id => panel.document.getElementById(id);
      if (action === 'bindings') {
        const win = await panel.chrome.windows.getCurrent();
        const windows = await panel.chrome.windows.getAll({ windowTypes: ['normal'] });
        const [active] = await panel.chrome.tabs.query({ active: true, windowId: win.id });
        const side = await panel.chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] });
        return { hintedWindow: win.id, windowType: win.type, focused: win.focused, windows: windows.map(w => w.id),
          panelContexts: side.map(x => x.windowId), hasActive: Boolean(active), tabStatus: active?.status,
          hasTabUrl: Boolean(active?.url) };
      }
      if (action === 'load') {
        const transfer = new panel.DataTransfer();
        transfer.items.add(new panel.File(['品名,メモ,地区\n000123,架空のメモ,N'], 'fictional.csv', { type: 'text/csv' }));
        $('source').files = transfer.files;
        $('source').dispatchEvent(new panel.Event('change', { bubbles: true }));
      }
      if (action === 'column') {
        $('column').value = arg;
        $('column').dispatchEvent(new panel.Event('input', { bubbles: true }));
      }
      if (action === 'click') {
        if ($(arg).disabled) throw Error('disabled: ' + arg);
        $(arg).click();
      }
      return { pick: !$('pick').disabled, apply: !$('apply').disabled,
        status: $('status').textContent, target: $('target').textContent };
    }, { action, arg });
    await until(async () => Boolean(await run()), 'native HTTP panel missing');
    await run('load');
    await until(async () => (await run())?.pick, 'CSV not ready');
    return { run, tab };
  }

  const page = await context.newPage(), other = await context.newPage();
  const scripts = new Set();
  for (const p of [page, other]) {
    const cdp = await context.newCDPSession(p);
    cdp.on('Debugger.scriptParsed', e => { if (e.url.endsWith('/surface.js')) scripts.add(e.url); });
    await cdp.send('Debugger.enable');
  }
  const events = p => p.evaluate(() => window.effects);
  const noEvents = async p => assert.deepEqual(await events(p), []);
  await page.goto(sites[0] + '/home');
  await other.goto(sites[1] + '/home');
  await noEvents(page); await noEvents(other);
  assert.equal(scripts.size, 0);
  const ungranted = await open(false);
  await page.bringToFront();
  const bindings = await ungranted.run('bindings');
  assert.equal(bindings.hasActive, true);
  assert.equal(bindings.hasTabUrl, false);
  await ungranted.run('click', 'pick');
  try {
    await until(async () => (await ungranted.run())?.status.includes('標準のサイト許可'), 'ungranted scope did not reject');
  } catch (err) {
    throw Error(err.message + ': ' + (await ungranted.run())?.status + '; test binding ' + JSON.stringify(bindings));
  }
  assert.equal(scripts.size, 0);
  await noEvents(page);
  await ungranted.tab.close();

  const { run } = await open(true);
  const waitStatus = text => until(async () => (await run())?.status.includes(text), 'expected panel state: ' + text);
  async function choose(p, selector, column = '1') {
    await p.bringToFront();
    await run('column', column);
    await run('click', 'pick');
    await until(async () => (await run())?.status.includes('入力欄を指定'), 'selection not started');
    // Wait for the injected overlay by its visible crosshair before sending
    // a real pointer gesture; never dispatch a fixture element's click.
    await until(() => p.evaluate(() => Array.from(document.documentElement.children)
      .some(e => e.style?.cursor === 'crosshair')), 'top frame overlay absent');
    const box = await p.locator(selector).boundingBox();
    assert(box);
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  const picked = () => until(async () => (await run())?.apply, 'selection not confirmed');
  await choose(page, '#item');
  await picked();
  assert.match((await run()).target, /a\.csvbroin\.invalid/);
  await noEvents(page);
  await other.bringToFront();
  await waitStatus('停止しました');
  assert.equal((await run()).apply, false);
  await noEvents(page); await noEvents(other);

  for (const [selector, column, value] of [['#item', '1', '000123'], ['#note', '2', '架空のメモ'], ['#region', '3', 'N']]) {
    await choose(other, selector, column);
    await picked();
    assert.match((await run()).target, /b\.csvbroin\.invalid/);
    await run('click', 'apply');
    await waitStatus('入力して照合');
    assert.equal(await other.locator(selector).inputValue(), value);
  }
  assert.deepEqual(await events(other), ['item', 'note', 'region'].flatMap((key, i) =>
    ['input', 'change'].map(type => [type, key, ['000123', '架空のメモ', 'N'][i]])));
  await noEvents(page);

  await choose(page, '#item');
  await picked();
  await page.goto(sites[1] + '/moved');
  await waitStatus('停止しました');
  assert.equal((await run()).apply, false);
  await noEvents(page);
  for (const selector of ['.first', '#secret', '#verification', 'iframe']) {
    await choose(page, selector);
    await waitStatus('対象欄が');
    assert.equal((await run()).apply, false);
  }
  await choose(page, '#item'); await picked();
  await page.evaluate(() => { const item = document.getElementById('item'); item.replaceWith(item.cloneNode()); });
  await run('click', 'apply'); await waitStatus('対象欄が');
  await noEvents(page);
  await choose(page, '#item'); await picked();
  await run('click', 'apply'); await waitStatus('入力して照合');
  assert.equal(await page.locator('#item').inputValue(), '000123');
  assert.deepEqual(await events(page), [['input', 'item', '000123'], ['change', 'item', '000123']]);
  assert.deepEqual(outside, []);
  console.log('HTTP_CHECK_PASS: real side panel, absent permission, no early injection, active normal HTTP(S) tabs, confirmed text/textarea/select, tab and document changes, ambiguity/replacement/sensitive or embedded denial, no click/submit on target');
} finally {
  await context?.close();
  await rm(root, { recursive: true, force: true });
}
