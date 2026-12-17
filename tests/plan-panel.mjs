import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyPlan({ panel, page, push }) {
  const at = id => panel.locator('#' + id);
  const list = at('planSteps').locator('li');
  const file = (name, mimeType, text) => ({ name, mimeType, buffer: Buffer.from(text) });
  const record = '架空の秘密マーカー';
  async function loadTable(csv) {
    await panel.bringToFront();
    await push('dataTab');
    await at('importBox').evaluate(el => { el.open = true; });
    await at('hasHeader').check();
    await at('sourceFile').setInputFiles(file('demo.csv', 'text/csv', csv));
    await panel.waitForFunction(() => !document.getElementById('dataControls').disabled);
    if (await at('confirm').isVisible()) await push('accept');
    assert.match(await at('dataStatus').textContent(), /表を作成/);
    await push('planTab');
    await page.bringToFront();
  }
  async function choose(selector, double = false) {
    await page.bringToFront();
    await page.locator(selector).scrollIntoViewIfNeeded();
    const box = await page.locator(selector).boundingBox();
    assert(box);
    await push('planPick');
    await page.locator('#csvbroin-picker').waitFor({ state: 'visible' });
    assert(await at('opsTab').isDisabled(), 'cannot switch to manual operations during plan pick');
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.locator('#csvbroin-picker > div').waitFor({ state: 'visible' });
    if (double) await page.mouse.dblclick(x, y, { delay: 30 });
    else await page.mouse.click(x, y);
    await panel.waitForFunction(() => !document.getElementById('planUseTarget').disabled);
    assert(await at('apply').isDisabled());
    await push('planUseTarget');
    await page.locator('#csvbroin-picker').waitFor({ state: 'detached' });
  }
  await loadTable('メモ,品名,架空専用見出し\n' + record + ',001,999\n');
  await page.locator('#planDemo summary').click();
  await page.evaluate(() => {
    window.planActions = [];
    for (const type of ['input', 'change', 'submit']) document.addEventListener(type, () => window.planActions.push(type));
  });
  await choose('#demoSearch');
  await push('planAdd');
  await at('planType').selectOption('wait');
  await at('planCondition').selectOption('demo-search-result');
  await push('planAdd');
  await choose('#item');
  await at('planColumn').selectOption({ label: '2列目：品名' });
  await push('planAdd');
  await choose('textarea');
  await at('planColumn').selectOption({ label: '3列目：架空専用見出し' });
  await push('planAdd');
  await at('planType').selectOption('scroll');
  await choose('#bottom');
  await push('planAdd');
  await choose('#demoRegister', true);
  await push('planAdd');
  assert.equal(await list.count(), 6);
  assert.match(await list.last().textContent(), /登録（実行しない）/);
  await list.nth(1).getByRole('button', { name: '編集', exact: true }).evaluate(el => el.click());
  await at('planTimeout').fill('3000');
  await push('planAdd');
  assert.match(await list.nth(1).textContent(), /3000 ms/);
  await list.nth(3).getByRole('button', { name: '上へ', exact: true }).evaluate(el => el.click());
  assert.match(await list.nth(2).textContent(), /メモ/);
  await list.nth(3).getByRole('button', { name: '上へ', exact: true }).evaluate(el => el.click());
  assert.match(await list.nth(2).textContent(), /品名/);
  await at('planType').selectOption('assert');
  await at('planCondition').selectOption('demo-registration-marker');
  await push('planAdd');
  await list.last().getByRole('button', { name: '削除', exact: true }).evaluate(el => el.click());
  assert.equal(await list.count(), 6);

  const download = panel.waitForEvent('download');
  await push('planSave');
  const artifact = await download;
  assert.equal(await artifact.suggestedFilename(), 'csvbroin-scenario.json');
  assert.equal(await artifact.failure(), null);
  const payload = await readFile(await artifact.path(), 'utf8');
  assert(!payload.includes(record) && !payload.includes('架空専用見出し') && !/(?:https?:|tabId|documentId|001|999)/.test(payload));
  const body = JSON.parse(payload);
  assert.deepEqual(body.steps.map(step => step.type), ['click', 'wait', 'fill', 'fill', 'scroll', 'click']);
  assert.deepEqual(body.columns.map(c => c.headingKey), ['item', null]);
  assert.equal(body.steps.at(-1).purpose, 'register');
  console.log('PLAN_EDIT_PASS: configure, edit, reorder, delete; allowed descriptor and JSON bytes only');

  // Replace the input table: portable headings resolve again; a nonportable
  // reference stays unmapped. The saved bytes never contain internal IDs.
  await loadTable('品名,地区,メモ\n002,N,架空\n');
  await at('planFile').setInputFiles(file('demo.json', 'application/json', payload));
  await at('planLoad').waitFor({ state: 'visible' });
  await push('planLoadCommit');
  assert.match(await at('planLinks').locator('li').first().textContent(), /照合済み.*1列目：品名/);
  const remap = at('planLinks').locator('li').last();
  assert.match(await remap.textContent(), /再割当が必要/);
  await remap.locator('select').selectOption({ label: '3列目：メモ' });
  await remap.getByRole('button', { name: 'この列に対応' }).evaluate(el => el.click());
  assert.match(await remap.textContent(), /照合済み.*3列目：メモ/);

  await loadTable('品名,品名,地区\n001,002,N\n');
  await at('planFile').setInputFiles(file('demo.json', 'application/json', payload));
  await at('planLoad').waitFor({ state: 'visible' });
  await push('planLoadCommit');
  assert.match(await at('planLinks').locator('li').first().textContent(), /重複/);
  const before = await at('planSteps').textContent();
  await at('planFile').setInputFiles(file('unknown.json', 'application/json',
    JSON.stringify({ ...body, scope: 'not-demo' })));
  await panel.waitForFunction(() => document.getElementById('planStatus').classList.contains('error'));
  assert.match(await at('planStatus').textContent(), /SCOPE/);
  assert.equal(await at('planSteps').textContent(), before);
  assert.equal(await page.locator('#planDemoClicks').textContent(), '操作 0 回');
  assert.deepEqual(await page.evaluate(() => window.planActions), []);
  assert.equal(await page.locator('#item').inputValue(), '');
  assert.equal(await page.locator('textarea').inputValue(), '');
  assert.equal(await page.locator('#result').textContent(), '未確認');

  // The newly selectable design target is still not an executable #3 target.
  await push('opsTab');
  await page.locator('#demoRegister').scrollIntoViewIfNeeded();
  const box = await page.locator('#demoRegister').boundingBox();
  await push('pick');
  await page.locator('#csvbroin-picker').waitFor({ state: 'visible' });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await panel.waitForFunction(() => !document.getElementById('pick').disabled);
  assert.match(await at('state').textContent(), /対象外/);
  assert(await at('apply').isDisabled());
  assert.equal(await page.locator('#planDemoClicks').textContent(), '操作 0 回');
  await page.locator('#planDemo summary').click();
  console.log('PLAN_SCOPE_PASS: rebind, remap, reject ambiguous/unknown, zero form actions; register design-only');
}
