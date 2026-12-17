import assert from 'node:assert/strict';

export async function verifyRun({ panel, page, push }) {
  const at = id => panel.locator('#' + id);
  const source = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const status = () => at('runStatus').textContent();
  const done = code => panel.waitForFunction(rx =>
    new RegExp(rx).test(document.getElementById('runStatus').textContent), code);
  await push('dataTab');
  await at('importBox').evaluate(el => { el.open = true; });
  await at('hasHeader').evaluate(el => { el.checked = true; });
  const editInProgress = await at('workspace').isVisible();
  await at('sourceFile').setInputFiles(source('run.csv', '品名,メモ,地区\n999,触らない,S\n0012,架空のメモ,N\n'));
  if (editInProgress) {
    await at('confirm').waitFor({ state: 'visible' });
    await push('accept');
  }
  await at('grid').locator('td button').filter({ hasText: '0012' }).evaluate(el => el.click());
  const search = { type: 'click', targetKey: 'search', purpose: 'search' };
  const wait = { type: 'wait', conditionKey: 'demo-search-result', timeoutMs: 1200 };
  const fill = { type: 'fill', targetKey: 'item', source: { kind: 'column', slot: 'c1' } };
  const note = { type: 'fill', targetKey: 'note', source: { kind: 'column', slot: 'c2' } };
  const region = { type: 'select', targetKey: 'region', source: { kind: 'column', slot: 'c3' } };
  const preview = { type: 'click', targetKey: 'preview', purpose: 'preview' };
  const register = { type: 'click', targetKey: 'register', purpose: 'register' };
  const select = (targetKey, key) => ({ type: 'select', targetKey, source: { kind: 'constant', key } });
  const columns = { c1: 'item', c2: 'note', c3: 'region' };
  async function configure(steps) {
    const slots = [...new Set(steps.filter(s => s.source?.kind === 'column').map(s => s.source.slot))];
    await push('planTab');
    await at('planFile').setInputFiles(source('run.json', JSON.stringify({ version: 1, scope: 'issue-3-demo', steps,
      columns: slots.map(slot => ({ slot, headingKey: columns[slot] })) })));
    await at('planLoad').waitFor({ state: 'visible' });
    await push('planLoadCommit');
    await push('runTab');
    await page.bringToFront();
  }
  async function prepare() {
    await push('runPrepare');
    await done('開始してください');
    assert(await at('dataTab').isDisabled());
  }
  const item = page.locator('#item'), clicks = page.locator('#planDemoClicks'), out = page.locator('#demoSearchResult');
  await page.evaluate(() => {
    window.fixtureRunInputs = [];
    document.querySelector('#item').addEventListener('input', () => {
      const output = document.querySelector('#demoSearchResult');
      window.fixtureRunInputs.push({ request: output.dataset.request, completion: output.dataset.completed });
    });
    const result = document.querySelector('#demoSearchResult');
    result.dataset.request = result.dataset.completed = '3';
    result.hidden = false;
    result.textContent = '架空の検索結果：入力できます';
  });
  await configure([search, wait, fill, note, region, select('enabled', 'enabledOn'), select('priority', 'priorityUrgent'),
    { type: 'scroll', targetKey: 'bottom' }, preview, { type: 'assert', conditionKey: 'demo-preview-result' }]);
  const originalName = await item.inputValue(), startClicks = await clicks.getAttribute('data-count');
  await prepare();
  assert.match(await at('runQuote').textContent(), /2行目/);
  assert.match(await at('runSteps').textContent(), /0012/);
  assert.equal(await item.inputValue(), originalName);
  assert.equal(await clicks.getAttribute('data-count'), startClicks);
  await push('runStart');
  await done('10件を照合');
  assert.equal(await item.inputValue(), '0012');
  assert.equal(await page.locator('textarea').inputValue(), '架空のメモ');
  assert.equal(await page.locator('select').inputValue(), 'N');
  assert.equal(await page.locator('#demoEnabled').isChecked(), true);
  assert.equal(await page.locator('#demoPriority').isChecked(), false);
  assert.equal(await page.locator('#demoPriorityOther').isChecked(), true);
  assert.equal(await clicks.getAttribute('data-count'), String(Number(startClicks) + 1));
  assert.deepEqual(await page.evaluate(() => window.fixtureRunInputs), [{ request: '4', completion: '4' }]);
  const lastCount = await clicks.getAttribute('data-count');
  console.log('RUN_PASS: selected CSV row, fresh delayed search, five controls, scroll and non-registration verification');

  await configure([fill, register]);
  await push('runPrepare');
  assert.match(await status(), /登録の手順は実行できません/);
  const rejection = await panel.evaluate(async () => {
    const { id: windowId } = await chrome.windows.getCurrent();
    return new Promise(resolve => {
      const port = chrome.runtime.connect({ name: 'run-panel' });
      const results = [];
      port.onMessage.addListener(message => {
        results.push(message);
        if (results.length === 1) {
          port.postMessage({ action: 'prepare', windowId, steps: [{ type: 'assert', conditionKey: 'item-visible' }] });
        } else {
          resolve(results);
          port.disconnect();
        }
      });
      port.postMessage({ action: 'prepare', windowId, steps: [{ type: 'click', targetKey: 'register', purpose: 'register' }] });
    });
  });
  assert.deepEqual(rejection.map(({ code, outcome }) => [code, outcome]), [['INVALID', 'not-run'], ['PROTOCOL', 'not-run']]);
  assert.equal(await clicks.getAttribute('data-count'), lastCount);

  await configure([fill, preview]);
  await prepare();
  await page.evaluate(() => {
    const field = document.querySelector('#item');
    const fresh = field.cloneNode(true);
    fresh.value = '別の部品';
    field.replaceWith(fresh);
  });
  await push('runStart');
  await done('未実行');
  assert.equal(await item.inputValue(), '別の部品');
  assert.equal(await clicks.getAttribute('data-count'), lastCount);
  await prepare();
  const other = await page.context().newPage();
  try {
    await other.bringToFront();
    await done('未実行');
    assert(await at('runStart').isDisabled());
  } finally { await other.close(); }
  await page.bringToFront();
  console.log('RUN_GUARD_PASS: registration denied in UI and worker, replaced node and switched tab stop before effects');

  // Only the request starts; this control intentionally never announces a completion.
  await page.evaluate(() => {
    document.querySelector('#demoSearch').onclick = () => {
      const output = document.querySelector('#demoSearchResult');
      output.dataset.request = String(Number(output.dataset.request) + 1);
    };
  });
  await configure([search, { ...wait, timeoutMs: 100 }, fill, preview]);
  const before = await out.getAttribute('data-request');
  const beforePreview = await page.locator('#result').getAttribute('data-count');
  await prepare();
  await push('runStart');
  await done('待機時間を超えました');
  assert.match(await status(), /画面で結果を確認/);
  assert.equal(await out.getAttribute('data-request'), String(Number(before) + 1));
  assert.equal(await item.inputValue(), '別の部品');
  assert.equal(await page.locator('#result').getAttribute('data-count'), beforePreview);
  assert(await at('runPrepare').isDisabled());
  await push('runAcknowledge');
  assert(await at('runPrepare').isEnabled());
  console.log('RUN_TIMEOUT_PASS: stale completion rejected; subsequent actions and automatic retry remain stopped');

  await configure([search, { ...wait, timeoutMs: 5000 }, fill, preview]);
  for (const reason of ['cancel', 'tab']) {
    await prepare();
    const expected = String(Number(await out.getAttribute('data-request')) + 1);
    await push('runStart');
    await page.waitForFunction(n => document.querySelector('#demoSearchResult').dataset.request === n, expected);
    if (reason === 'cancel') {
      await push('runCancel');
      await done('停止しました。照合済み');
    } else {
      const switched = await page.context().newPage();
      try {
        await switched.bringToFront();
        await done('画面で結果を確認');
      } finally { await switched.close(); }
      await page.bringToFront();
    }
    assert.match(await status(), /画面で結果を確認/);
    assert.equal(await out.getAttribute('data-request'), expected);
    assert.equal(await item.inputValue(), '別の部品');
    assert.equal(await page.locator('#result').getAttribute('data-count'), beforePreview);
    await push('runAcknowledge');
  }
  console.log('RUN_INTERRUPT_PASS: in-flight wait stopped by explicit cancel and tab disconnect without later actions');
}
