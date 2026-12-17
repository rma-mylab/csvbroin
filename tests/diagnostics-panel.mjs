import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyDiagnostics({ panel, page, context, push, choose, apply, stopped }) {
  const marker = 'FAKE_CSVBROIN_DIAG_4fd2';
  const at = id => panel.locator('#' + id);
  await panel.bringToFront();
  await push('dataTab');
  if (await at('workspace').isVisible()) {
    await push('discard');
    await push('accept');
  }
  await at('sourceFile').setInputFiles({
    name: marker + '.csv', mimeType: 'text/csv', buffer: Buffer.from('品名\n' + marker + '\n'),
  });
  await at('grid').locator('td.current').waitFor();
  assert.equal(await at('grid').locator('td.current').textContent(), marker);
  await push('opsTab');
  await at('diagnostics').evaluate(details => { details.open = true; });
  await push('diagnosticClear');

  const unresolved = windowId => panel.evaluate(windowId => new Promise(resolve => {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(msg => { resolve(msg); port.disconnect(); });
    port.postMessage({ action: 'pick', windowId });
  }), windowId);
  const invalid = await unresolved(-1);
  assert.equal(invalid.diagnosticCode, 'PANEL_WINDOW_INVALID');
  assert.match(invalid.text, /操作するウィンドウを確認できません/);
  const mismatch = await unresolved(2147483647);
  assert.equal(mismatch.diagnosticCode, 'PANEL_WINDOW_MISMATCH');
  assert.match(mismatch.text, /操作するウィンドウを確認できません/);
  const notDemo = await context.newPage();
  try {
    await notDemo.bringToFront();
    await push('pick');
    await stopped();
    assert.match(await at('state').textContent(), /架空デモとの接続を確認できません/);
  } finally { await notDemo.close(); }
  await page.bringToFront();
  await context.setOffline(true);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await page.locator('label[for="item"]').evaluate((label, value) => { label.textContent = value; }, marker);
  await choose('#item');
  assert((await at('target').textContent()).includes(marker), 'canary did not reach the non-diagnostic target display');
  await page.locator('#item').evaluate(input => { input.after(input.cloneNode()); });
  await apply(marker, false);
  assert.deepEqual(await page.locator('#item').evaluateAll(items => items.map(item => item.value)), ['', '']);
  await page.locator('#item').last().evaluate(input => input.remove());

  await choose('#preview');
  await page.evaluate(value => history.pushState({}, '', '?auth=' + value), marker);
  await stopped();
  await page.evaluate(() => history.replaceState({}, '', '/csvbroin-demo.html'));

  await choose('#preview');
  await page.locator('#preview').evaluate((button, value) => {
    button.addEventListener('click', () => history.pushState({}, '', '?auth=' + value), { once: true });
  }, marker);
  await apply('', false);
  assert.match(await at('state').textContent(), /結果が不明.*再操作する前に対象画面で結果を確認/);
  assert.equal(await page.locator('#result').textContent(), '確認 1 回');
  await page.evaluate(() => history.replaceState({}, '', '/csvbroin-demo.html'));

  await panel.bringToFront();
  await push('diagnosticShow');
  const preview = await at('diagnosticPreview').textContent();
  assert(preview && !preview.includes(marker), 'private canary leaked in preview');
  const parsed = JSON.parse(preview);
  assert(parsed.events.some(e => e.code === 'CONTENT_UNAVAILABLE' && e.outcome === 'not_executed'));
  assert(parsed.events.some(e => e.code === 'TARGET_AMBIGUOUS' && e.outcome === 'not_executed'));
  assert(parsed.events.some(e => e.code === 'CONTEXT_CHANGED' && e.outcome === 'not_executed'));
  assert.equal(parsed.events.at(-1).operation, 'check_button');
  assert.equal(parsed.events.at(-1).outcome, 'unknown');

  await push('diagnosticCancel');
  assert(await at('diagnosticPreview').isHidden());
  assert(await at('diagnosticSave').isDisabled());
  await push('diagnosticShow');
  assert.equal(await at('diagnosticPreview').textContent(), preview);

  await panel.evaluate(value => {
    window.restoreObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => { throw new Error(value); };
  }, marker);
  try {
    await push('diagnosticSave');
    const status = await at('diagnosticStatus').textContent();
    assert.match(status, /保存を開始できません/);
    assert(!status.includes(marker), 'exception text leaked in save status');
    assert.match(await at('state').textContent(), /停止/);
    assert.equal(await page.locator('#result').textContent(), '確認 1 回');
  } finally {
    await panel.evaluate(() => {
      URL.createObjectURL = window.restoreObjectURL;
      delete window.restoreObjectURL;
    });
  }

  const event = panel.waitForEvent('download');
  await push('diagnosticSave');
  const download = await event;
  assert.equal(download.suggestedFilename(), 'csvbroin-diagnostics.json');
  assert.deepEqual(await readFile(await download.path()), Buffer.from(preview, 'utf8'));
  await push('diagnosticClear');
  assert(await at('diagnosticPreview').isHidden());
  assert(await at('diagnosticSave').isDisabled());
  await push('diagnosticShow');
  assert.deepEqual(JSON.parse(await at('diagnosticPreview').textContent()).events, []);
  await push('diagnosticCancel');
  await push('dataTab');
  await push('discard');
  await push('accept');
  await push('opsTab');
  await page.bringToFront();
  assert.equal(await page.locator('#result').textContent(), '確認 1 回');
  console.log('DIAGNOSTICS_PASS: offline stops, execution certainty, canaries excluded, preview/file bytes, cancel/clear/save failure');
}
