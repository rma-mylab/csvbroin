import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { buildRegistrationCheck, registrationDemo, fictionalReceipt } from './registration-demo-kit.mjs';

const root = await mkdtemp(join(tmpdir(), 'csvbroin-registration-ci-'));
let browser;
const requests = [], accepted = [];
const byAttempt = new Set(), byRecord = new Set();
const hold = () => { let release; const promise = new Promise(r => { release = r; }); return { promise, release }; };
let waiting = null, releaseHold = null;
async function until(check, reason, timeout = 15000) {
  const end = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(50);
  } while (Date.now() < end);
  throw Error(reason);
}
try {
  const { extension, html, client } = await buildRegistrationCheck(root);
  const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.permissions, ['sidePanel']);
  assert(!manifest.host_permissions && !manifest.optional_host_permissions);
  assert.deepEqual(manifest.content_scripts[0].include_globs, [registrationDemo]);
  browser = await chromium.launchPersistentContext(join(root, 'profile'), {
    channel: 'chromium', headless: true, chromiumSandbox: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  browser.setDefaultTimeout(15000);
  const outside = [];
  const originPrefix = new URL(registrationDemo).origin;
  await browser.route(/^https?:/, async route => {
    const request = route.request(), url = request.url();
    if (url === registrationDemo && request.method() === 'GET')
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    if (url === originPrefix + '/csvbroin-fictional-client.js' && request.method() === 'GET')
      return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: client });
    if (url === originPrefix + '/favicon.ico') return route.fulfill({ status: 404 });
    if (url !== fictionalReceipt || request.method() !== 'POST') {
      outside.push([request.method(), url]);
      return route.abort();
    }
    const row = request.postDataJSON();
    assert.deepEqual(Object.keys(row).sort(), ['attempt', 'item', 'note', 'region']);
    assert.match(row.attempt, /^[a-f0-9-]{36}$/);
    const dedup = JSON.stringify([row.item, row.note, row.region]);
    const repeat = byAttempt.has(row.attempt) || byRecord.has(dedup);
    requests.push({ ...row, repeat });
    if (repeat) return route.fulfill({ status: 409, json: { reason: 'fictional duplicate' } });
    byAttempt.add(row.attempt);
    byRecord.add(dedup);
    const number = String(accepted.length + 1);
    accepted.push({ ...row, number });
    if (waiting && row.item === waiting.item) {
      const latched = waiting;
      latched.reached.release();
      await latched.reply.promise;
    }
    return route.fulfill({ json: { attempt: row.attempt, number } });
  });
  await browser.routeWebSocket(/^wss?:/, ws => { outside.push(['WS', ws.url()]); return ws.close(); });
  await browser.setOffline(true);
  const worker = browser.serviceWorkers().find(x => x.url().endsWith('/worker.js')) ??
    await browser.waitForEvent('serviceworker', { predicate: x => x.url().endsWith('/worker.js'), timeout: 20000 });
  const panelUrl = 'chrome-extension://' + new URL(worker.url()).hostname + '/panel.html';
  const page = await browser.newPage();
  let panel;
  async function reset() {
    await panel?.close();
    panel = await browser.newPage();
    await panel.goto(panelUrl);
    await page.goto(registrationDemo);
    await page.bringToFront();
  }
  const el = id => panel.locator('#' + id);
  const click = id => panel.evaluate(id => {
    const button = document.getElementById(id);
    if (!button || button.disabled) throw Error('unavailable: ' + id);
    button.click();
  }, id);
  const status = () => el('batchStatus').textContent();
  const awaitStatus = text => until(async () => (await status()).includes(text), 'batch state: ' + text);
  const item = () => page.locator('#item').inputValue();
  const register = () => page.locator('#demoRegister').click();
  const list = () => el('batchRows').locator('li').allTextContents();
  const upload = (name, value) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(value) });
  async function prepare(csv, strategy) {
    await el('sourceFile').setInputFiles(upload('架空台帳.csv', csv));
    await until(async () => (await el('dataStatus').textContent()).includes('表を作成'), 'CSV did not load');
    await click('planTab');
    const columns = ['item', 'note', 'region'].map((headingKey, i) => ({ slot: 'c' + (i + 1), headingKey }));
    const steps = columns.map(({ slot, headingKey }) => ({
      type: headingKey === 'region' ? 'select' : 'fill', targetKey: headingKey, source: { kind: 'column', slot },
    }));
    await el('planFile').setInputFiles(upload('架空設定.json', JSON.stringify({
      version: 1, scope: 'issue-3-demo', columns, steps,
    })));
    await el('planLoad').waitFor({ state: 'visible' });
    await click('planLoadCommit');
    await click('runTab');
    assert.equal(await el('demoStrategy').inputValue(), 'manual');
    if (strategy === 'auto') await el('demoStrategy').selectOption('auto');
    await page.bringToFront();
    await click('batchPrepare');
    await until(() => el('batchStart').isEnabled(), 'batch did not prepare: ' + strategy);
    assert.equal(await item(), '');
    assert.equal(await page.locator('#demoRegister').isDisabled(), true);
  }
  const columns = '品名,メモ,地区\n';
  await reset();
  await prepare(columns + 'M001,架空の甲,N\nM002,,S\n', 'manual');
  assert.equal(requests.length, 0);
  await click('batchStart');
  await awaitStatus('架空デモ上の登録ボタン');
  assert.equal(await item(), 'M001');
  assert.equal(requests.length, 0);
  assert(await el('demoContinue').isDisabled());
  await click('batchPause');
  await register();
  await awaitStatus('次の行に進んでください');
  assert.equal(await item(), 'M001');
  assert.equal(requests.length, 1);
  assert.equal(accepted.length, 1);
  assert.equal(await el('batchResume').isDisabled(), true);
  assert.equal(await el('demoContinue').isEnabled(), true);
  await click('demoContinue');
  await awaitStatus('架空デモ上の登録ボタン');
  assert.equal(await item(), 'M002');
  assert.equal(await page.locator('textarea').inputValue(), '');
  await register();
  await awaitStatus('全行の架空受付');
  assert.deepEqual(accepted.slice(0, 2).map(x => x.item), ['M001', 'M002']);
  assert.deepEqual(await list(), ['1行目：今回の架空受付を照合済み', '2行目：今回の架空受付を照合済み']);
  console.log('FICTIONAL_MANUAL_PASS: each row waits for a new receipt and explicit next-row action');

  await reset();
  await page.locator('#demoReceipt').evaluate(element => {
    element.dataset.attempt = '00000000-0000-4000-8000-000000000000';
    element.dataset.receipt = '2';
    element.textContent = '過去の架空受付番号：2';
  });
  waiting = { item: 'A001', reached: hold(), reply: hold() };
  releaseHold = waiting.reply.release;
  await prepare(columns + 'A001,架空の乙,N\nA002,,S\n', 'auto');
  await click('batchStart');
  assert.match(await status(), /自動受付と対象件数を確認/);
  assert.equal(requests.length, 2);
  await click('demoConsent');
  await click('batchStart');
  await until(async () => requests.some(x => x.item === 'A001'), 'auto did not issue once');
  await waiting.reached.promise;
  assert.equal(await item(), 'A001');
  assert.match((await list())[0], /確認待ち/);
  assert.equal(requests.length, 3);
  await click('batchPause');
  releaseHold();
  releaseHold = null;
  waiting = null;
  await awaitStatus('一時停止しました');
  assert.equal(await item(), 'A001');
  assert.equal(requests.length, 3);
  await click('batchResume');
  await awaitStatus('全行の架空受付');
  assert.deepEqual(accepted.map(x => x.item), ['M001', 'M002', 'A001', 'A002']);
  assert.deepEqual(await list(), ['1行目：今回の架空受付を照合済み', '2行目：今回の架空受付を照合済み']);
  assert.equal(await page.locator('#planDemoClicks').getAttribute('data-count'), '0'); // requestSubmit did not click
  console.log('FICTIONAL_AUTO_PASS: explicit consent, single fixed POST per row, stale success ignored, pause/resume');

  await reset();
  await prepare(columns + 'A001,架空の乙,N\n重複後の禁止行,,S\n', 'auto');
  await click('demoConsent');
  await click('batchStart');
  await awaitStatus('結果不明の行は再送しません');
  assert.deepEqual(requests.map(x => [x.item, x.repeat]), [
    ['M001', false], ['M002', false], ['A001', false], ['A002', false], ['A001', true],
  ]);
  assert.equal(accepted.length, 4);
  assert.match((await list())[0], /結果不明/);
  assert.match((await list())[1], /未処理/);
  assert(await el('batchRetry').isDisabled());
  assert(await el('batchResume').isDisabled());
  console.log('FICTIONAL_DEDUP_PASS: a new session cannot re-receive the same fictional record; no replay or later row');

  await reset();
  await prepare(columns + 'R001,置換する架空欄,N\n置換後の禁止行,,S\n', 'manual');
  await click('batchStart');
  await awaitStatus('架空デモ上の登録ボタン');
  await page.locator('#demoRegister').waitFor();
  await until(() => page.locator('#demoRegister').isEnabled(), 'manual control was not armed');
  await page.locator('#demoRegister').evaluate(button => button.replaceWith(button.cloneNode(true)));
  await register();
  await awaitStatus('結果不明の行は再送しません');
  assert.equal(requests.length, 5);
  assert.equal(accepted.length, 4);
  assert(await el('demoContinue').isDisabled());
  console.log('FICTIONAL_IDENTITY_PASS: after replacement, user click sends nothing; no later row');

  await reset();
  waiting = { item: 'L001', reached: hold(), reply: hold() };
  releaseHold = waiting.reply.release;
  await prepare(columns + 'L001,切替する架空欄,N\n切替後の禁止行,,S\n', 'auto');
  await click('demoConsent');
  await click('batchStart');
  await until(async () => requests.some(x => x.item === 'L001'), 'interruption did not reach fixed receipt');
  await waiting.reached.promise;
  const other = await browser.newPage();
  await other.bringToFront();
  await awaitStatus('結果不明の行は再送しません');
  releaseHold(); releaseHold = null; waiting = null;
  await other.close();
  assert.deepEqual(requests.map(x => x.item), ['M001', 'M002', 'A001', 'A002', 'A001', 'L001']);
  assert.match((await list())[1], /未処理/);
  assert(await el('demoContinue').isDisabled());
  console.log('FICTIONAL_STOP_PASS: a sent row stays unknown on tab switching; no resend or later row');

  // Defensive receiver checks. The previous row was accepted by the
  // controlled receiver before the browser lost its acknowledgement.
  const lost = accepted.at(-1);
  assert.equal(lost.item, 'L001');
  await page.bringToFront();
  const replay = await page.evaluate(async data => {
    const result = await fetch('/csvbroin-fictional-receipt', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    return result.status;
  }, { attempt: lost.attempt, item: lost.item, note: lost.note, region: lost.region });
  assert.equal(replay, 409);
  assert.equal(requests.at(-1).attempt, lost.attempt);
  assert.equal(requests.at(-1).repeat, true);
  await reset();
  await prepare(columns + 'L001,切替する架空欄,N\n不明行の後続禁止,,S\n', 'auto');
  await click('demoConsent');
  await click('batchStart');
  await awaitStatus('結果不明の行は再送しません');
  assert.equal(accepted.length, 5);
  assert.equal(requests.length, 8);
  assert.equal(requests.at(-1).item, 'L001');
  assert.notEqual(requests.at(-1).attempt, lost.attempt);
  assert.equal(requests.at(-1).repeat, true);
  assert.match((await list())[1], /未処理/);
  assert.deepEqual(outside, []);
  console.log('FICTIONAL_UNKNOWN_DEDUP_PASS: receiver rejects the old key and a new session for the same unknown record');
} finally {
  releaseHold?.();
  await browser?.close();
  await rm(root, { recursive: true, force: true });
}
