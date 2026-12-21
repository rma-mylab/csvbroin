import assert from 'node:assert/strict';

// Click a page dialog in the real ZIP, through the tab's toolbar panel and picker.
export async function verifyCombinedCompletionDialog({ page, act, choose, until, kind, scenario }) {
  const effects = () => page.evaluate(() => window.effects);
  const show = options => page.evaluate(({ kind, options }) => window.showCompletion(kind, options), { kind, options });
  const says = text => until(async () => (await act()).status.includes(text), 'dialog test did not say: ' + text, 25000);

  await choose(page, { index: 0, kind: 'click' }, '#begin', 1);
  await show();
  await choose(page, { index: 1, kind: 'click' }, '[role=dialog] button', 2, true);
  assert.deepEqual(await effects(), [], 'choosing a dialog button must swallow the gesture');
  await page.evaluate(() => document.querySelector('[role=dialog]').remove());
  await choose(page, { index: 2, kind: 'click' }, '#after', 3);

  await act('workflow', '1行だけ試す');
  await until(async () => (await act()).start, 'the delayed dialog did not pass preflight');
  assert.deepEqual(await effects(), [], 'confirmation must precede every click');
  await act('click', 'webStart');
  await says('対象が見つかるのを待っています');
  assert.deepEqual(await effects(), ['begin']);

  if (scenario === 'delayed') {
    await show();
    await says('ページで結果を確認してください');
    assert.deepEqual(await effects(), ['begin', 'ok', 'after']);
    assert.equal(await page.locator('[role=dialog]').count(), 0);
  } else if (scenario === 'ambiguous') {
    await show({ twin: true });
    await says('対象が複数あり、1つに決められません');
    assert.deepEqual(await effects(), ['begin']);
    assert.equal(await page.locator('[role=dialog] button').count(), 2);
  } else {
    await show({ other: true });
    await says('対象が見つかりません');
    assert.deepEqual(await effects(), ['begin']);
    assert.equal(await page.locator('[role=dialog] button').count(), 1);
  }
  console.log('COMBO_WEB_DIALOG_PASS:', kind, scenario);
}
