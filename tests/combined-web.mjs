import assert from 'node:assert/strict';
export const comboSites = ['http://combo-a.csvbroin.invalid', 'https://combo-b.csvbroin.invalid'];
export const comboFixture = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' +
  '<form id="fictional"><label>品名 <input id="item"></label><label>メモ <textarea id="note"></textarea></label>' +
  '<label>地区 <select id="region"><option value="">空欄</option><option value="N">北</option><option value="S">南</option></select></label>' +
  '<input id="pass" type="password" autocomplete="current-password"><button type="submit">送信禁止</button>' +
  '<script>window.comboEvents=[];const f=document.getElementById("fictional");' +
  'for(const t of ["input","change","submit","click","dblclick"]) f.addEventListener(t,e=>{' +
  'window.comboEvents.push([t,e.target.id]);if(t==="submit") e.preventDefault();});</script>';

export async function verifyComboWeb({ context, ungranted, grantedOrigin, csv, until }) {
  const a = await context.newPage(), b = await context.newPage();
  await a.goto(comboSites[0] + '/practice');
  await b.goto(comboSites[1] + '/practice');
  const original = await a.evaluate(() => window.comboEvents);
  assert.deepEqual(original, []);
  await a.bringToFront();
  await ungranted('click', 'webTab');
  await ungranted('click', 'webPick');
  await until(async () => (await ungranted()).webStatus.includes('サイト許可'), 'original ZIP did not reject missing site permission');
  assert.deepEqual(await a.evaluate(() => window.comboEvents), []);
  console.log('COMBO_WEB_PERMISSION_PASS: original unpacked ZIP is ungranted; no site effects');

  const view = await context.newPage();
  await view.goto(grantedOrigin + 'panel.html');
  await view.bringToFront();
  await view.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
  const act = (op = 'state', value) => view.evaluate(({ op, value }) => {
    const list = chrome.extension.getViews().filter(v => v !== window && v.location.href === location.href);
    if (list.length !== 1 || list[0].document.readyState !== 'complete') return null;
    const panel = list[0], el = id => panel.document.getElementById(id);
    const click = id => {
      if (!el(id) || el(id).disabled || !el(id).getClientRects().length) throw Error('unavailable Web control: ' + id);
      el(id).click();
    };
    if (op === 'click') click(value);
    else if (op === 'range') el('webRange').value = value;
    else if (op === 'csv') {
      click('dataTab');
      el('importBox').open = true;
      const dt = new panel.DataTransfer();
      dt.items.add(new panel.File([value], 'combo-fixture.csv', { type: 'text/csv' }));
      el('sourceFile').files = dt.files;
      el('sourceFile').dispatchEvent(new panel.Event('change', { bubbles: true }));
    }
    return { data: el('dataStatus').textContent, status: el('webStatus').textContent,
      count: el('webMappings').children.length, start: !el('webStart').disabled,
      next: !el('webNext').disabled, pick: !el('webPick').disabled };
  }, { op, value });
  await until(async () => Boolean(await act()), 'native Web panel unavailable');
  await act('csv', csv);
  await until(async () => (await act()).data.includes('表を作成'), 'bundled table not loaded in Web mode');
  await act('click', 'webTab');

  const waitStatus = text => until(async () => (await act()).status.includes(text), 'Web state: ' + text);
  async function choose(page, selector, count, double = false) {
    await page.bringToFront();
    await act('click', 'webPick');
    await until(() => page.evaluate(() => Array.from(document.documentElement.children)
      .some(node => node.style?.cursor === 'crosshair')), 'Web picker overlay missing');
    const box = await page.locator(selector).boundingBox();
    assert(box);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    if (double) await page.mouse.dblclick(x, y);
    else await page.mouse.click(x, y);
    await until(async () => (await act()).count === count, 'incorrect mapping count');
  }
  async function mapThree(page) {
    await choose(page, '#item', 1, true);
    assert.deepEqual(await effects(page), [], 'mapping must swallow the double-click gesture');
    await choose(page, '#note', 2);
    await choose(page, '#region', 3);
    await act('range', 'all');
    await act('click', 'webPrepare');
    await until(async () => (await act()).start, 'all-field preflight did not pass');
  }
  const values = page => page.evaluate(() => ['item', 'note', 'region'].map(id => document.getElementById(id).value));
  const effects = page => page.evaluate(() => window.comboEvents);
  const clearFields = page => page.evaluate(() => {
    for (const id of ['item', 'note', 'region']) document.getElementById(id).value = '';
  });
  await a.bringToFront();
  await act('click', 'webPick');
  await until(() => a.evaluate(() => Array.from(document.documentElement.children)
    .some(node => node.style?.cursor === 'crosshair')), 'overlay for unsupported control absent');
  const button = await a.getByRole('button', { name: '送信禁止' }).boundingBox();
  assert(button);
  await a.mouse.dblclick(button.x + button.width / 2, button.y + button.height / 2);
  await waitStatus('対象外または重複');
  assert.deepEqual(await effects(a), [], 'rejected submit control must not receive click, dblclick or submit');
  assert((await act()).pick, 'the user can explicitly select again');
  console.log('COMBO_WEB_GESTURE_PASS: rejected submit control gets no click, dblclick or submit; explicit re-selection available');
  await mapThree(a);
  assert.deepEqual(await effects(a), []);
  await act('click', 'webStart');
  await until(async () => (await act()).next, 'first Web row did not complete');
  assert.deepEqual(await values(a), ['架空品A', '確認用', 'N']);
  assert.deepEqual(await effects(a), [['input', 'item'], ['change', 'item'], ['input', 'note'], ['change', 'note'],
    ['input', 'region'], ['change', 'region']]);
  await clearFields(a);
  assert.deepEqual(await values(a), ['', '', '']);
  await act('click', 'webNext');
  await waitStatus('指定した各行を転記');
  assert.deepEqual(await values(a), ['000123', '', 'S']);
  assert.equal((await effects(a)).length, 12);
  assert((await effects(a)).every(([event]) => event !== 'submit' && event !== 'click'));
  console.log('COMBO_WEB_MULTI_PASS: HTTP, three fields, two confirmed rows, old data cleared, no automatic next or submit');

  await mapThree(b);
  assert.deepEqual(await effects(b), []);
  await act('click', 'webStart');
  await until(async () => (await act()).next, 'HTTPS first row did not complete');
  await act('click', 'webNext');
  await waitStatus('欄が空でない');
  assert.deepEqual(await values(b), ['架空品A', '確認用', 'N']);
  assert.equal((await effects(b)).length, 6);
  console.log('COMBO_WEB_BLANK_PASS: HTTPS refuses to overwrite the preceding row, no further effects');

  await b.reload();
  await mapThree(b);
  await a.bringToFront();
  await waitStatus('対象タブ・文書');
  assert.deepEqual(await effects(b), []);
  assert.equal((await act()).start, false);

  await mapThree(b);
  await b.goto(comboSites[1] + '/another-document');
  await waitStatus('対象タブ・文書');
  assert.deepEqual(await effects(b), []);
  assert.equal((await act()).start, false);

  await mapThree(b);
  await b.evaluate(() => { const note = document.getElementById('note'); note.replaceWith(note.cloneNode()); });
  await act('click', 'webStart');
  await waitStatus('対象欄が重複・置換');
  assert.deepEqual(await values(b), ['', '', '']);
  assert.deepEqual(await effects(b), []);
  console.log('COMBO_WEB_SCOPE_PASS: switched tab or document, or replaced one mapped field, writes nothing');

  await mapThree(b);
  await b.evaluate(() => document.getElementById('item').addEventListener('input', () => { location.hash = 'changed'; }, { once: true }));
  await act('click', 'webStart');
  await waitStatus('入力結果を確認できない');
  assert.deepEqual(await effects(b), [['input', 'item']]);
  assert.deepEqual(await values(b), ['架空品A', '', '']);
  assert.equal((await act()).next, false);
  assert.equal((await act()).pick, false);
  console.log('COMBO_WEB_UNKNOWN_PASS: navigation during the first field stops later fields and rows, no retry');
}
