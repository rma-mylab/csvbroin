import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyPreflight({ panel, page, push }) {
  const at = id => panel.locator('#' + id);
  const list = at('preflightIssues');
  const originalRange = await at('batchRange').inputValue();
  const buttons = list.getByRole('button');
  const upload = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const range = value => at('batchRange').evaluate((el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  const column = (row, col) => at('grid').locator('td button[aria-label^="' + row + '行・' + col + '列 "]');
  const edit = async value => {
    await push('edit');
    await at('cell').evaluate((el, text) => { el.value = text; }, value);
    await push('commitCell');
  };
  const loadTable = async csv => {
    await push('dataTab');
    const replace = await at('workspace').isVisible();
    await at('importBox').evaluate(el => { el.open = true; });
    await at('hasHeader').evaluate(el => { el.checked = true; });
    await at('sourceFile').setInputFiles(upload('precheck-fixture.csv', csv));
    if (replace) {
      await at('confirm').waitFor({ state: 'visible' });
      await push('accept');
    }
    await panel.waitForFunction(() => !document.getElementById('dataControls').disabled);
    assert.match(await at('dataStatus').textContent(), /表を作成/);
  };
  const values = (await readFile(new URL('./fixtures/run/invalid-region.csv', import.meta.url), 'utf8')).trimEnd();
  const [head, valid, invalid] = values.split(/\r?\n/);
  const privateMarker = 'PRECHECK_CELL_MARKER' + 'x'.repeat(80);
  const fixture = [
    head + ',PRECHECK_HEADING_MARKER', valid + ',', invalid + ',',
    ...Array(10).fill(valid + ','), privateMarker + ',,PRECHECK_OPTION_MARKER,',
  ];
  await loadTable(fixture.join('\n'));
  await push('planTab');
  await at('planFile').setInputFiles(upload('precheck.json', JSON.stringify({ version: 1, scope: 'issue-3-demo',
    columns: [{ slot: 'c1', headingKey: 'item' }, { slot: 'c2', headingKey: 'region' }],
    steps: [
      { type: 'fill', targetKey: 'item', source: { kind: 'column', slot: 'c1' } },
      { type: 'select', targetKey: 'region', source: { kind: 'column', slot: 'c2' } },
    ],
  })));
  await at('planLoad').waitFor({ state: 'visible' });
  await push('planLoadCommit');
  await push('runTab');
  await page.bringToFront();
  await page.evaluate(() => {
    window.preflightEffects = [];
    for (const type of ['input', 'change', 'click', 'submit']) {
      document.querySelector('#demo').addEventListener(type, () => window.preflightEffects.push(type), true);
    }
  });
  const unchanged = async () => assert.deepEqual(await page.evaluate(() => window.preflightEffects), []);
  const item13 = '13行目・1列目：文字数・改行・文字種を確認';
  const region13 = '13行目・3列目：選択肢にない値';
  await range('all');
  await push('batchPrepare');
  assert.deepEqual(await buttons.allTextContents(), ['2行目・3列目：選択肢にない値', item13, region13]);
  assert(await at('batchStart').isDisabled());
  assert((await at('batchRows').locator('li').count()) === 0);
  assert(!String(await list.textContent()).includes('PRECHECK_'));
  await unchanged();

  await list.getByRole('button', { name: region13, exact: true }).evaluate(el => el.click());
  assert.equal(await at('dataTab').getAttribute('aria-pressed'), 'true');
  assert.match(await at('selection').textContent(), /13行・3列/);
  assert(await column(13, 3).evaluate(el => el === document.activeElement));
  assert(await list.isHidden());
  await push('runTab');
  await push('runPrepare');
  assert.deepEqual(await buttons.allTextContents(), [item13, region13]);
  assert(await at('runStart').isDisabled());
  await unchanged();
  await range('current');
  assert(await list.isHidden()); // range switch also invalidates the shared list
  await push('runPrepare');
  await list.getByRole('button', { name: region13, exact: true }).evaluate(el => el.click());
  await edit('S');
  await column(13, 1).evaluate(el => el.click());
  await edit('修正済みの架空品');
  await push('runTab');
  assert(await list.isHidden());
  assert(await at('batchStart').isDisabled());
  await push('batchPrepare');
  await panel.waitForFunction(() => !document.getElementById('batchStart').disabled);
  assert.match(await at('batchStatus').textContent(), /13 行目/);
  assert(await list.isHidden());
  await unchanged(); // corrected row still needs an explicit start
  await push('batchStop');

  await loadTable([head, ...Array(20).fill(valid), invalid].join('\n'));
  await push('runTab');
  await range('all');
  await push('batchPrepare');
  assert.match(await at('batchStatus').textContent(), /20行まで/);
  assert(await list.isHidden());
  await push('dataTab');
  await push('next');
  await column(21, 3).evaluate(el => el.click());
  await push('runTab');
  await range('current');
  await push('batchPrepare');
  assert.deepEqual(await buttons.allTextContents(), ['21行目・3列目：選択肢にない値']);
  await loadTable(head + ',地区\n' + valid + ',N');
  await push('runTab');
  await push('batchPrepare');
  assert.match(await at('batchStatus').textContent(), /操作設定で列の対応/);
  assert(await list.isHidden());
  assert(await at('batchStart').isDisabled());
  await unchanged();

  await at('runDiagnostics').evaluate(el => { el.open = true; });
  await push('runDiagnosticShow');
  const diagnostic = await at('runDiagnosticPreview').textContent();
  assert(!diagnostic.includes('PRECHECK_'));
  assert(JSON.parse(diagnostic).events.some(e => e.operation === 'single_run' &&
    e.code === 'VALUE_INVALID' && e.outcome === 'not_executed'));
  await push('runDiagnosticCancel');
  await at('runDiagnostics').evaluate(el => { el.open = false; });
  await range(originalRange);
  console.log('PREFLIGHT_PASS: aggregate invalid cells, exact paginated focus, stale list removal, 20-row guard and selected row 21, no input/click, redacted logs');
}
