import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const version = require('playwright/package.json').version;
const dir = await mkdtemp(join(tmpdir(), 'csvbroin-browser-smoke-'));
let context;
try {
  const pageFile = join(dir, 'fixture.html');
  await writeFile(pageFile, `<!doctype html><html lang="ja"><meta charset="utf-8">
    <title>架空の入力画面</title>
    <label for="name">氏名</label><input id="name">
    <button id="search" type="button">確認</button><output id="result"></output>
    <script>document.querySelector('#search').addEventListener('click', () => {
      document.querySelector('#result').textContent = document.querySelector('#name').value;
    });</script></html>`, 'utf8');
  // Use the full bundled Chromium channel, not the separate headless shell.
  context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    channel: 'chromium', headless: true, timeout: 30000,
  });
  const page = context.pages()[0] ?? await context.newPage();
  const cdp = await context.newCDPSession(page);
  const browserInfo = await cdp.send('Browser.getVersion');
  await cdp.detach();
  console.log('PLAYWRIGHT_VERSION=' + version);
  console.log('CHROMIUM_VERSION=' + browserInfo.product);
  await page.goto(pathToFileURL(pageFile).href);
  assert.equal(await page.title(), '架空の入力画面');
  await page.getByLabel('氏名').fill('テスト利用者');
  assert.equal(await page.locator('#name').inputValue(), 'テスト利用者');
  await page.getByRole('button', { name: '確認' }).click();
  assert.equal(await page.locator('#result').textContent(), 'テスト利用者');
  console.log('BROWSER_SMOKE_PASS: local file, DOM, Japanese input, click, result');
} finally {
  try { await context?.close(); } finally { await rm(dir, { recursive: true, force: true }); }
}
