import assert from 'node:assert/strict';

const guide = '品名を入力してください';
const word = '鉛筆';
export const searchCsv = '品名\n' + word + '\n';

export const searchForm = `
<label>品名検索 <input id="query" type="text" value="${guide}"></label>
<label>備考 <input id="memo" value="元の備考"></label>
<button id="find" type="button">検索</button>
<output id="results"></output>
<script>
  const query = document.getElementById('query');
  const results = document.getElementById('results');
  const catalog = ['鉛筆', '消しゴム'];
  let ready = false;
  let condition = '';
  window.searches = [];
  query.addEventListener('focus', () => {
    if (!ready) query.value = '';
    ready = true;
  });
  query.addEventListener('input', () => {
    if (ready) condition = query.value;
  });
  document.getElementById('find').addEventListener('click', () => {
    window.searches.push(condition);
    results.textContent = catalog.filter(item => item.includes(condition)).join('、');
  });
</script>`;

export async function verifyCombinedSearch({ page, act, choose, until, reopen }) {
  const checks = page => ({
    query: page.locator('#query'),
    find: page.locator('#find'),
    results: () => page.locator('#results').textContent(),
    searches: () => page.evaluate(() => window.searches),
  });
  const manual = checks(page);
  assert.equal(await manual.query.inputValue(), guide);
  await manual.find.click();
  assert.deepEqual(await manual.searches(), ['']);
  assert.equal(await manual.results(), '鉛筆、消しゴム');
  await manual.query.click();
  assert.equal(await manual.query.inputValue(), '');
  await manual.query.pressSequentially(word);
  await manual.find.click();
  assert.deepEqual(await manual.searches(), ['', word]);
  const manualResult = await manual.results();
  assert.equal(manualResult, word);
  console.log('COMBO_WEB_SEARCH_MANUAL_PASS: keyboard search and empty search give different results');

  const run = async page => {
    const transfer = checks(page);
    assert.equal(await transfer.query.inputValue(), guide);
    assert.deepEqual(await transfer.searches(), []);
    await act('workflow', '1行だけ試す');
    await until(async () => (await act()).start, 'search preflight not ready');
    assert.equal(await transfer.query.inputValue(), guide, 'confirmation must leave the guide intact');
    await act('click', 'webStart');
    await until(async () => (await act()).status.includes('最後の行まで終わりました'), 'search row did not complete');
    assert.equal(await transfer.query.inputValue(), word);
    assert.equal(await page.locator('#memo').inputValue(), '元の備考');
    assert.deepEqual(await transfer.searches(), [word], 'the displayed value must become the search condition exactly once');
    assert.equal(await transfer.results(), manualResult);
  };

  await page.reload();
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#query', 1);
  await choose(page, { index: 1, kind: 'click' }, '#find', 2);
  await run(page);
  page = await reopen();
  await until(async () => (await act()).count === 2, 'saved search steps were not restored');
  await run(page);
  for (const [ambiguous, reason] of [[false, '対象が見つかりません'], [true, '対象が複数']]) {
    await page.reload();
    await page.evaluate(ambiguous => {
      const query = document.getElementById('query');
      if (ambiguous) query.after(query.cloneNode());
      else query.parentElement.remove();
    }, ambiguous);
    await act('workflow', '1行だけ試す');
    await until(async () => (await act()).problem.includes(reason), 'search preflight did not report: ' + reason);
    assert.equal((await act()).start, false);
    assert.equal(await page.locator('#memo').inputValue(), '元の備考');
    assert.deepEqual(await checks(page).searches(), []);
  }
  console.log('COMBO_WEB_SEARCH_PASS: CSV and restored steps use the same search condition as keyboard input; unresolved targets stop');

  for (const [change, source, memoValue] of [['format', '1234.5', '1,234.50'], ['decimal-format', '"−１，２３４．５０"', '-1234.50'], ['replace', '12-34', '1234'],
    ['limit', '1234', '1234'], ['redirect', '1234', '1234'], ['queued-replacement', '1234', '1234'],
    ['pre-focused-replacement', '1234', '1234'], ['synchronous-replacement', '1234', '1234'],
    ['comma-replacement', '1234', '1234'], ['mode-replacement', '1234', '1234']]) {
    const csvWord = ['comma-replacement', 'mode-replacement'].includes(change) ? '"1,234"' : word;
    page = await reopen('備考,品名\n' + source + ',' + csvWord + '\n', false);
    await page.evaluate(change => {
      const memo = document.getElementById('memo');
      const query = document.getElementById('query');
      window.queryChanges = 0;
      query.addEventListener('change', () => { window.queryChanges++; });
      if (change === 'decimal-format') {
        memo.inputMode = 'decimal';
        memo.addEventListener('input', () => { memo.value = '-1234.50'; });
      }
      if (change === 'limit') query.addEventListener('focus', () => { setTimeout(() => { query.maxLength = 1; }, 0); });
      if (change === 'redirect') query.addEventListener('focus', () => document.getElementById('find').focus());
      if (change === 'mode-replacement') {
        query.inputMode = 'decimal';
        query.addEventListener('focus', () => { query.inputMode = 'text'; });
      }
      if (change.endsWith('-replacement')) query.addEventListener('input', () => {
        const stripsComma = ['comma-replacement', 'mode-replacement'].includes(change);
        const replace = () => { query.value = stripsComma ? '1234' : '別の語'; };
        if (change === 'synchronous-replacement' || stripsComma) replace();
        else queueMicrotask(replace);
      });
      if (change === 'pre-focused-replacement') memo.addEventListener('change', () => query.focus());
      if (change === 'format' || change === 'replace') {
        if (change === 'format') memo.value = '1,234.50';
        memo.addEventListener('blur', () => { memo.value = change === 'format' ? '1,234.50' : '1234'; });
      }
    }, change);
    await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#memo', 1);
    await choose(page, { index: 1, kind: 'fill', column: 'B' }, '#query', 2);
    await choose(page, { index: 2, kind: 'click' }, '#find', 3);
    await act('workflow', '1行だけ試す');
    await until(async () => (await act()).start, 'focus effects preflight not ready');
    await act('click', 'webStart');
    const formatted = change === 'format' || change === 'decimal-format';
    await until(async () => {
      const state = await act();
      return formatted ? state.status.includes('最後の行まで終わりました') : state.result.includes('この行：要確認');
    }, 'focus effects row did not report the expected result: ' + change);
    const transfer = checks(page);
    assert.equal(await page.locator('#memo').inputValue(), memoValue);
    const shown = csvWord !== word ? '1234' : change.endsWith('-replacement') ? '別の語' : '';
    assert.equal(await transfer.query.inputValue(), formatted ? word : shown);
    assert.equal(await page.evaluate(() => window.queryChanges), formatted ? 1 : 0);
    assert.deepEqual(await transfer.searches(), formatted ? [word] : []);
  }
  console.log('COMBO_WEB_SEARCH_FOCUS_PASS: blur formatting continues; changed data, focus and input limits stop before searching');
}
