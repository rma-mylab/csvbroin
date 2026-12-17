import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyBatch({ panel, page, push }) {
  const at = id => panel.locator('#' + id);
  const upload = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const text = () => at('batchRows').locator('li').allTextContents();
  const filename = 'csvbroin-batch-results.csv';
  const resultSave = at('batchResultSave');
  const resultDownloads = [];
  panel.on('download', download => {
    if (download.suggestedFilename() === filename) resultDownloads.push(download);
  });
  const setRange = value => at('batchRange').evaluate((el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  async function saveResult(rows) {
    const before = resultDownloads.length;
    assert(await resultSave.isEnabled());
    const waiting = panel.waitForEvent('download', download => download.suggestedFilename() === filename);
    await push('batchResultSave');
    const download = await waiting;
    assert.equal(await download.failure(), null);
    assert.equal(resultDownloads.length, before + 1);
    assert.deepEqual(await readFile(await download.path()), Buffer.from('\uFEFF行番号,結果\r\n' + rows, 'utf8'));
  }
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
  await at('sourceFile').setInputFiles(upload('batch.csv', '品名,CSV_HEADER_CANARY\n0001,CSV_VALUE_CANARY\n0002,別の架空値\n'));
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
    assert(await resultSave.isDisabled());
    assert.equal(await at('batchResultStatus').textContent(), '');
  }
  assert(await resultSave.isDisabled()); // the earlier unstarted preparation is not exportable
  await configure(delayed);
  await setRange('all');
  await prepare();
  assert.equal(await page.locator('#item').inputValue(), '');
  await push('batchStart');
  await requests(1);
  assert(await resultSave.isDisabled());
  await push('batchPause');
  await complete();
  await state('一時停止しました');
  assert(await resultSave.isDisabled());
  assert.deepEqual(await text(), ['1行目：照合済み（登録なし）', '2行目：未処理']);
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001']);
  await push('batchResume');
  await requests(2);
  await complete();
  await state('全行を照合');
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002']);
  assert.equal(await page.locator('#result').getAttribute('data-count'), '2');
  console.log('BATCH_ORDER_PASS: two rows, explicit start, pause at boundary, resume, no registration');
  assert.equal(resultDownloads.length, 0);
  await saveResult('1,照合済み（登録なし）\r\n2,照合済み（登録なし）\r\n');

  await push('dataTab');
  await at('grid').locator('td button').filter({ hasText: /^0002$/ }).evaluate(el => el.click());
  await configure([fill]);
  await setRange('current');
  await prepare();
  await push('batchStart');
  await state('全行を照合');
  assert.deepEqual(await text(), ['2行目：照合済み（登録なし）']);
  await saveResult('2,照合済み（登録なし）\r\n');
  await setRange('all');

  await configure([fill, preview]);
  await prepare();
  await page.evaluate(() => {
    const item = document.querySelector('#item');
    item.replaceWith(item.cloneNode(true));
  });
  await push('batchStart');
  await state('この1行だけ明示的に再試行');
  assert.deepEqual(await text(), ['1行目：未実行のまま停止', '2行目：未処理']);
  assert(await resultSave.isDisabled()); // live, with an explicit retry still available
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002', '0002']);
  await push('batchRetry');
  await state('一時停止しました');
  assert(await resultSave.isDisabled());
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002', '0002', '0001']);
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
  const ended = await text();
  assert.match(ended[0], /^1行目：(結果不明・再送不可|一部照合済み・再送不可)$/);
  assert.equal(ended[1], '2行目：未処理');
  assert(await resultSave.isEnabled());
  await panel.evaluate(() => {
    window.originalBatchObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => { throw Error('CSV_EXPORT_FAILURE_CANARY'); };
  });
  try {
    await push('batchResultSave');
    assert.match(await at('batchResultStatus').textContent(), /保存を開始できません/);
    assert.equal(resultDownloads.length, 2);
    assert.deepEqual(await text(), ended);
    assert(await resultSave.isEnabled()); // only the file can be retried
  } finally {
    await panel.evaluate(() => {
      URL.createObjectURL = window.originalBatchObjectURL;
      delete window.originalBatchObjectURL;
    });
  }
  const first = ended[0].includes('結果不明') ? '結果不明・再送不可' : '一部照合済み・再送不可';
  await saveResult('1,' + first + '\r\n2,未処理\r\n');
  assert(await at('batchRetry').isDisabled());
  assert(await at('batchResume').isDisabled());
  assert.deepEqual(await page.evaluate(() => window.batchInputs), ['0001', '0002', '0002', '0001']);
  assert.equal(await page.evaluate(() => window.batchRegisters), 0);
  console.log('BATCH_STOP_PASS: switched tab during issued row; no later row, retry or registration');
  console.log('BATCH_RESULTS_PASS: finished-only CSV, actual row numbers, fixed fields, failure isolation, no automatic save or replay');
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
