import assert from 'node:assert/strict';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const csvName = 'csvbroin-batch-results.csv';
const logName = 'csvbroin-run-diagnostics.json';
const fixture = name => new URL('./fixtures/run/' + name, import.meta.url);

// Reuse the existing Chromium, real side panel, disposable Windows profile
// and approved local fictional page. No server or additional browser launch.
export async function verifyNativeFileBatch({ view, page, until, downloads }) {
  const invalid = await readFile(fixture('invalid-region.csv'), 'utf8');
  const valid = await readFile(fixture('valid.csv'), 'utf8');
  const expected = valid.trimEnd().split(/\r?\n/).slice(1).map(line => line.split(','));
  assert.deepEqual(expected, [['架空品A', '確認用', 'N'], ['000123', '', 'S']]);
  assert.equal(invalid.trimEnd(), valid.trimEnd().replace(/,S$/, ',X'));
  const plan = {
    version: 1, scope: 'issue-3-demo',
    columns: [{ slot: 'c1', headingKey: 'item' }, { slot: 'c2', headingKey: 'note' },
      { slot: 'c3', headingKey: 'region' }],
    steps: [{ type: 'fill', targetKey: 'item', source: { kind: 'column', slot: 'c1' } },
      { type: 'fill', targetKey: 'note', source: { kind: 'column', slot: 'c2' } },
      { type: 'select', targetKey: 'region', source: { kind: 'column', slot: 'c3' } }],
  };

  const panel = (action = 'state', payload) => view.evaluate(({ action, payload }) => {
    const views = chrome.extension.getViews().filter(v => v !== window && v.location.href === location.href);
    if (views.length !== 1 || views[0].document.readyState !== 'complete') throw Error('native side panel unavailable');
    const native = views[0], doc = native.document;
    const el = id => doc.getElementById(id);
    const click = id => {
      const button = el(id);
      if (!button || button.disabled || !button.getClientRects().length) throw Error('unavailable panel control: ' + id);
      button.click();
    };
    const change = (id, name, text, type) => {
      const transfer = new native.DataTransfer();
      transfer.items.add(new native.File([text], name, { type }));
      el(id).files = transfer.files;
      el(id).dispatchEvent(new native.Event('change', { bubbles: true }));
    };
    if (action === 'csv') {
      click('dataTab');
      el('importBox').open = true;
      el('hasHeader').checked = true;
      change('sourceFile', 'invalid-region.csv', payload, 'text/csv');
    } else if (action === 'plan') {
      click('planTab');
      change('planFile', 'windows-e2e-plan.json', payload, 'application/json');
    } else if (action === 'trial') {
      click('runTab');
      el('batchRange').value = 'all';
      el('batchRange').dispatchEvent(new native.Event('change', { bubbles: true }));
      el('runDiagnostics').open = true;
      click('runDiagnosticClear');
    } else if (action === 'jump') {
      const buttons = el('preflightIssues').querySelectorAll('button');
      if (el('preflightIssues').hidden || buttons.length !== 1) throw Error('unexpected actionable issues');
      buttons[0].click();
    } else if (action === 'correct') {
      click('edit');
      if (el('cell').value !== 'X') throw Error('not the failing region cell');
      el('cell').value = payload;
      click('commitCell');
      click('runTab');
    } else if (action === 'click') {
      click(payload);
    }
    return {
      replacing: el('confirm').open,
      loadingPlan: el('planLoad').open,
      dataStatus: el('dataStatus').textContent,
      summary: el('summary').textContent,
      selection: el('selection').textContent,
      focusedCell: doc.activeElement === doc.querySelector('#grid td.current button'),
      dataShown: !el('dataPane').hidden,
      batchStatus: el('batchStatus').textContent,
      start: !el('batchStart').disabled,
      save: !el('batchResultSave').disabled,
      issues: el('preflightIssues').hidden ? [] :
        [...el('preflightIssues').querySelectorAll('button')].map(button => button.textContent),
      rows: [...el('batchRows').children].map(row => row.textContent),
      diagnosticText: el('runDiagnosticPreview').textContent,
      diagnosticSave: !el('runDiagnosticSave').disabled,
    };
  }, { action, payload });

  // Route Chromium's real downloads into an empty disposable CI folder.
  // Do not intercept links/Blob construction or change extension/site permissions.
  await mkdir(downloads);
  const browser = view.context().browser();
  assert(browser);
  const cdp = await browser.newBrowserCDPSession();
  try {
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await page.bringToFront();
    await page.evaluate(() => {
      const form = document.getElementById('demo');
      window.windowsBatchEffects = [];
      for (const type of ['input', 'change', 'click', 'submit']) {
        form.addEventListener(type, event => {
          window.windowsBatchEffects.push([type, event.target.dataset.planKey || null, event.target.value ?? null]);
        }, { capture: true });
      }
    });
    const effects = () => page.evaluate(() => window.windowsBatchEffects);
    await panel('csv', invalid);
    await until(async () => (await panel()).replacing, 'Windows batch CSV replacement not offered');
    await panel('click', 'accept');
    assert.match((await panel()).dataStatus, /表を作成/);
    assert.match((await panel()).summary, /2行 × 3列.*見出しあり/);
    await panel('plan', JSON.stringify(plan));
    await until(async () => (await panel()).loadingPlan, 'Windows batch plan import not offered');
    await panel('click', 'planLoadCommit');
    await panel('trial');

    await panel('click', 'batchPrepare');
    let state = await panel();
    assert.deepEqual(state.issues, ['2行目・3列目：選択肢にない値']);
    assert.equal(state.start, false);
    assert.equal(state.save, false);
    assert.deepEqual(await effects(), []);
    await panel('jump');
    state = await panel();
    assert.equal(state.dataShown, true);
    assert.match(state.selection, /2行・3列/);
    assert.equal(state.focusedCell, true);
    await panel('correct', expected[1][2]);
    assert.deepEqual((await panel()).issues, []);
    assert.deepEqual(await effects(), []);
    console.log('FILE_BATCH_PREFLIGHT_PASS: invalid CSV, exact cell focus, manual correction, no target effects');

    await panel('click', 'batchPrepare');
    await until(async () => (await panel()).start, 'corrected Windows batch did not prepare');
    assert.equal((await panel()).save, false);
    assert.deepEqual(await effects(), []);
    await panel('click', 'batchStart');
    await until(async () => (await panel()).batchStatus.includes('全行を照合'), 'explicit Windows batch did not complete');
    assert.deepEqual(await effects(), expected.flatMap(row => ['item', 'note', 'region'].flatMap((key, i) =>
      [['input', key, row[i]], ['change', key, row[i]]])));
    assert.deepEqual((await panel()).rows, ['1行目：照合済み（登録なし）', '2行目：照合済み（登録なし）']);
    assert.equal(await page.locator('#planDemoClicks').getAttribute('data-count'), '0');
    console.log('FILE_BATCH_RUN_PASS: two rows with verified input/change, no click, no submit, no registration');

    async function download(name, control) {
      await panel('click', control);
      let bytes;
      await until(async () => {
        try { bytes = await readFile(join(downloads, name)); return true; }
        catch (error) { if (error.code === 'ENOENT') return false; throw error; }
      }, 'real Windows download did not complete: ' + name);
      return bytes;
    }
    assert.deepEqual(await readdir(downloads), []);
    assert.equal((await panel()).save, true);
    const csv = await download(csvName, 'batchResultSave');
    assert.deepEqual(csv, Buffer.from('\uFEFF行番号,結果\r\n1,照合済み（登録なし）\r\n2,照合済み（登録なし）\r\n', 'utf8'));
    assert.equal((await panel()).diagnosticSave, false);
    state = await panel('click', 'runDiagnosticShow');
    assert.equal(state.diagnosticSave, true);
    const log = await download(logName, 'runDiagnosticSave');
    assert.deepEqual(log, Buffer.from(state.diagnosticText, 'utf8'));
    const text = log.toString('utf8');
    const diagnostic = JSON.parse(text);
    assert.deepEqual(Object.keys(diagnostic).sort(), ['chromiumMajor', 'dropped', 'events', 'extensionVersion', 'schemaVersion']);
    const { schemaVersion, dropped, events } = diagnostic;
    assert.equal(schemaVersion, 1);
    assert.equal(dropped, 0);
    assert(events.some(e => e.operation === 'batch_run' && e.phase === 'prepare' &&
      e.code === 'OPTION_INVALID' && e.outcome === 'not_executed'));
    assert.deepEqual(events.filter(e => e.operation === 'batch_run' && e.code === 'COMPLETE' && e.outcome === 'verified')
      .map(e => e.rowNumber), [1, 2]);
    const allowed = new Set(['sequence', 'elapsedMs', 'operation', 'phase', 'code', 'outcome', 'summary', 'rowNumber']);
    assert(events.every(e => Object.keys(e).every(key => allowed.has(key))));
    for (const forbidden of ['品名', 'メモ', '地区', '架空品A', '確認用', '000123', 'invalid-region.csv',
      'valid.csv', 'windows-e2e-plan.json', 'csvbroin-local-check-demo.html', 'file://', 'http://', 'https://']) {
      assert(!text.includes(forbidden), 'diagnostic included non-exportable data');
    }
    assert.deepEqual((await readdir(downloads)).sort(), [csvName, logName].sort());
    await panel('click', 'runDiagnosticCancel');
    assert.equal((await panel()).diagnosticSave, false);
    console.log('FILE_BATCH_EXPORT_PASS: real CSV/JSON bytes, fixed rows, redacted diagnostic preview equals file');
  } finally {
    await cdp.detach();
  }
}
