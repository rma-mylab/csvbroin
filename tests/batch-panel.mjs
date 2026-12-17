import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyBatch({ panel, page, push }) {
  const at = id => panel.locator('#' + id);
  const upload = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const text = () => at('batchRows').locator('li').allTextContents();
  const state = rx => panel.waitForFunction(pattern =>
    new RegExp(pattern).test(document.querySelector('#batchStatus').textContent), rx);
  const requests = n => page.waitForFunction(n => document.querySelector('#demoSearchResult').dataset.request === n, String(n));
  const complete = () => page.evaluate(() => {
    const out = document.querySelector('#demoSearchResult');
    out.dataset.completed = out.dataset.request;
    out.textContent = '架空の検索結果：入力できます';
    out.hidden = false;
  });
  await push('dataTab');
  await at('importBox').evaluate(el => { el.open = true; });
  await at('hasHeader').evaluate(el => { el.checked = true; });
  const hadTable = await at('workspace').isVisible();
  await at('sourceFile').setInputFiles(upload('batch.csv', '品名\n0001\n0002\n'));
  if (hadTable) {
    await at('confirm').waitFor({ state: 'visible' });
    await push('accept');
  }
  await page.evaluate(() => {
    const form = document.querySelector('#demo'), search = document.querySelector('#demoSearch');
    const out = document.querySelector('#demoSearchResult');
    window.batchInputs = [];
    window.batchRegisters = 0;
    form.addEventListener('input', e => { if (e.target.id === 'item') window.batchInputs.push(e.target.value); });
    document.querySelector('#demoRegister').addEventListener('click', () => { window.batchRegisters++; });
    search.onclick = () => {
      out.dataset.request = String(Number(out.dataset.request) + 1);
      out.hidden = true;
    };
  });

  const fill = { type: 'fill', targetKey: 'item', source: { kind: 'column', slot: 'c1' } };
  const preview = { type: 'click', targetKey: 'preview', purpose: 'preview' };
  const delayed = [{ type: 'click', targetKey: 'search', purpose: 'search' },
    { type: 'wait', conditionKey: 'demo-search-result', timeoutMs: 4000 }, fill, preview];
  async function configure(steps) {
    await push('planTab');
    await at('planFile').setInputFiles(upload('batch.json', JSON.stringify({ version: 1, scope: 'issue-3-demo',
      steps, columns: [{ slot: 'c1', headingKey: 'item' }] })));
    await at('planLoad').waitFor({ state: 'visible' });
    await push('planLoadCommit');
    await push('runTab');
    await page.bringToFront();
  }
  async function prepare() {
    await push('batchPrepare');
    await state('確認して開始');
  }
  await configure(delayed);
  await prepare();
  assert.equal(await page.locator('#item').inputValue(), '');
  await push('batchStart');
  await requests(1);
  await push('batchPause');
  await complete();
  await state('一時停止しました');
  assert.deepEqual(await text(), ['1行目：照合済み（登録なし）', '2行目：未処理']);
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001']);
  await push('batchResume');
  await requests(2);
  await complete();
  await state('全行を照合');
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002']);
  assert.equal(await page.locator('#result').getAttribute('data-count'), '2');
  console.log('BATCH_ORDER_PASS: two rows, explicit start, pause at boundary, resume, no registration');

  await configure([fill, preview]);
  await prepare();
  await page.evaluate(() => {
    const item = document.querySelector('#item');
    item.replaceWith(item.cloneNode(true));
  });
  await push('batchStart');
  await state('この1行だけ明示的に再試行');
  assert.deepEqual(await text(), ['1行目：未実行のまま停止', '2行目：未処理']);
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002']);
  await push('batchRetry');
  await state('一時停止しました');
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002', '0001']);
  assert.match((await text())[1], /未処理/);
  await push('batchStop');
  console.log('BATCH_RETRY_PASS: guaranteed no-effect retry is explicit and limited to the failed row');

  await configure(delayed);
  await prepare();
  await push('batchStart');
  await requests(3);
  const other = await page.context().newPage();
  try {
    await other.bringToFront();
    await state('対象の画面が変わった|中断|一部だけ|接続');
  } finally {
    await other.close();
    await page.bringToFront();
  }
  assert((await text())[0].match(/結果不明|一部照合済み/));
  assert.match((await text())[1], /未処理/);
  assert(await at('batchRetry').isDisabled());
  assert(await at('batchResume').isDisabled());
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002', '0001']);
  assert.equal(await page.evaluate(() => window.batchRegisters), 0);
  console.log('BATCH_STOP_PASS: switched tab during issued row; no later row, retry or registration');
  // Use the actual panel controls. The fixture operations above already ran.
  await at('runDiagnostics').evaluate(el => { el.open = true; });
  assert(await at('runDiagnosticSave').isDisabled());
  await push('runDiagnosticShow');
  const diagnosticText = await at('runDiagnosticPreview').textContent();
  const events = JSON.parse(diagnosticText).events;
  const done = (operation, outcome, row) => events.some(e => e.operation === operation &&
    e.outcome === outcome && (row === undefined || row === e.rowNumber));
  assert(done('single_run', 'verified'));
  assert(done('single_run', 'partial'));
  assert(done('batch_run', 'verified', 2));
  assert(done('batch_run', 'not_executed', 1));
  assert(done('batch_run', (await text())[0].includes('結果不明') ? 'unknown' : 'partial', 1));
  assert(!/"0001"|"0002"|127\.0\.0\.1|batch\.csv|別の部品/.test(diagnosticText));
  const downloadEvent = panel.waitForEvent('download');
  await push('runDiagnosticSave');
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), 'csvbroin-run-diagnostics.json');
  assert.deepEqual(await readFile(await download.path()), Buffer.from(diagnosticText, 'utf8'));
  await push('runDiagnosticCancel');
  assert(await at('runDiagnosticPreview').isHidden());
  assert(await at('runDiagnosticSave').isDisabled());
  await push('runDiagnosticShow');
  assert.equal(await at('runDiagnosticPreview').textContent(), diagnosticText);
  await push('runDiagnosticClear');
  await push('runDiagnosticShow');
  assert.deepEqual(JSON.parse(await at('runDiagnosticPreview').textContent()).events, []);
  console.log('RUN_DIAGNOSTIC_PASS: terminal outcomes, displayed rows, bounded safe fields and explicit local save');

}
