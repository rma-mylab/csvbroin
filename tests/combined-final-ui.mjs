import assert from 'node:assert/strict';
import { panelAct } from './combined-panel-driver.mjs';

// These scenes drive the real native side-panel document, never the viewer tab itself.
// A new input step takes the next column and waits for its click. To give it another
// column, that selection is cancelled first.
async function addInput({ viewer, panelUrl, until }, column) {
  await panelAct(viewer, panelUrl, 'add', 'fill');
  if ((await panelAct(viewer, panelUrl)).shown.at(-1).startsWith(column + '列 ')) return;
  await panelAct(viewer, panelUrl, 'press', 'cancelPick');
  await until(async () => !(await panelAct(viewer, panelUrl))?.waiting, 'the selection of the new step did not end');
  await panelAct(viewer, panelUrl, 'column', { column });
}

// The marks the page shows for the chosen elements (an open shadow layer owned by csvbroin).
export const readPageMarks = page => page.evaluate(() => [...document.documentElement.children]
  .filter(node => node.hasAttribute?.('data-csvbroin-marks'))
  .flatMap(host => [...host.shadowRoot.querySelectorAll('[data-mark]')].map(box => {
    const r = box.getBoundingClientRect();
    return { mark: box.dataset.mark, text: box.textContent, shown: getComputedStyle(box).display !== 'none',
      rect: [r.left, r.top, r.width, r.height].map(Math.round) };
  })));
// expected: { selector: the numbers of its steps, as '1' or '1,3' }. An element on screen must carry exactly that
// mark on top of its own box; an element off screen shows none; nothing else is marked.
export async function expectPageMarks(page, until, expected, message) {
  const sample = async () => ({ found: await readPageMarks(page), real: await page.evaluate(selectors => selectors.map(selector => {
    const r = document.querySelector(selector).getBoundingClientRect();
    return { rect: [r.left, r.top, r.width, r.height].map(Math.round),
      visible: r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight };
  }), Object.keys(expected)) });
  const near = (a, b) => a.every((value, index) => Math.abs(value - b[index]) <= 1);
  try {
    await until(async () => {
      const { found, real } = await sample();
      return found.length === Object.keys(expected).length && Object.values(expected).every((number, index) => {
        const mark = found.find(item => item.mark === number);
        return mark && mark.text === '印' + number.replaceAll(',', '・') && (real[index].visible ? mark.shown && near(mark.rect, real[index].rect) : !mark.shown);
      });
    }, message);
  } catch (error) {
    throw Error(error.message + ': ' + JSON.stringify(await sample()));
  }
}

export async function verifyCombinedWorkflowUi({ viewer, panelUrl, page, until, buttonSelector, rejectedSelector, scrollSelector, readEffects }) {
  const get = () => panelAct(viewer, panelUrl);
  const click = name => panelAct(viewer, panelUrl, 'press', name);
  const select = index => panelAct(viewer, panelUrl, 'select', index);
  let added;
  const add = async kind => {
    added = await panelAct(viewer, panelUrl, 'add', kind);
    assert.equal(added.columnSelectors, 0);
  };
  let state;
  const startPicker = async (first = false) => {
    if (first) assert.match(added.pickStatus, /タブ・ページを確認しています/);
    else await panelAct(viewer, panelUrl, 'pick');
    await until(() => page.evaluate(() => [...document.documentElement.children].some(
      node => node.style?.cursor === 'crosshair')), 'native workflow selection did not enter picker');
    await until(async () => (await get())?.pickStatus.includes('青い枠'), 'native workflow selection did not show the next action');
  };
  const choose = async selector => {
    await page.locator(selector).scrollIntoViewIfNeeded();
    await startPicker();
    const target = await page.locator(selector).boundingBox();
    assert(target, 'the synthetic workflow target is not visible');
    await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
    await until(async () => (await get())?.pickStatus.includes('対象を選びました'), 'workflow did not display the chosen target');
  };
  // Allowed, and no table yet: the file is what comes first, and one button leads to the steps.
  const begin = (await until(async () => { const now = await get(); return now?.begin?.filled.join() === 'CSVを読み込む' && now; }, 'final ZIP did not show how to begin'));
  assert.deepEqual([begin.screen, begin.begin.buttons, begin.bar], ['start', ['CSVを読み込む', 'Excelから貼り付ける', '新しい表を作る', 'CSVを使わずに手順を作る'], []]);
  assert.match(begin.begin.text, /表を入れる[\s\S]*入れる欄を選ぶ[\s\S]*1行だけ試す/);
  await panelAct(viewer, panelUrl, 'steps');
  await until(async () => (await get())?.setup, 'final ZIP did not mount native workflow setup');
  assert.deepEqual((await get()).shown, []);
  assert.deepEqual((await get()).bar, ['＋追加', '1行だけ試す', '最後まで実行']);
  assert((await get()).dataAbsent, 'the click-only/scroll-only smoke must start without CSV');
  await add('click');
  await startPicker(true);
  const rejected = await page.locator(rejectedSelector).boundingBox();
  assert(rejected, 'the synthetic submit button must be visible');
  await page.mouse.dblclick(rejected.x + rejected.width / 2, rejected.y + rejected.height / 2);
  await until(async () => { const state = await get(); return state?.waiting && state.pickStatus.includes('もう選んであります'); },
    'native workflow rejected target did not explain and go on choosing');
  assert.deepEqual(await readEffects(), [], 'a rejected selection must not activate the submit button');
  const targetBefore = await page.locator(buttonSelector).evaluate(el => el.outerHTML);
  await choose(buttonSelector);
  assert.match((await get()).pickStatus, /対象を選びました/);
  console.log('COMBO_WEB_PICK_UI_PASS: inline progress, rejected submit without effects, choosing goes on for the same step');
  assert.equal((await get()).shown[0], '「詳細を表示」を押す');
  const first = (await get()).spoken[0];
  // Number, kind and the button's own caption, in the list and on the page.
  assert.equal(first, '1：「詳細を表示」を押す（クリック｜ボタン「詳細を表示」）');
  await expectPageMarks(page, until, { [buttonSelector]: '1' }, 'the chosen button does not carry mark 1 on the page');
  assert.equal(await page.locator(buttonSelector).evaluate(el => el.outerHTML), targetBefore, 'marking changed the target element itself');

  await add('scroll');
  await startPicker();
  await click('cancelPick');
  await until(async () => (await get())?.pickStatus.includes('取り消しました') &&
    !await page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')),
  'workflow picker did not cancel');
  assert.equal((await get()).spoken[0], first, 'cancellation changed an unrelated configured step');
  await expectPageMarks(page, until, { [buttonSelector]: '1' }, 'cancelling a selection must keep the earlier mark');

  // The marks only look: hit-testing, typing and scrolling work as without them.
  // (The selection cover is gone after the cancel above.)
  const buttonId = await page.locator(buttonSelector).evaluate(el => el.id);
  assert.equal(await page.evaluate(selector => {
    const r = document.querySelector(selector).getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id;
  }, buttonSelector), buttonId, 'a mark must not be hit instead of the page element');
  const field = await page.locator('#case').boundingBox();
  assert(field);
  await page.mouse.click(field.x + field.width / 2, field.y + field.height / 2);
  await page.keyboard.type('xyz');
  assert.equal(await page.locator('#case').inputValue(), 'xyz', 'typing next to a mark must reach the field');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'case');
  await page.locator('#case').fill('');
  await page.mouse.wheel(0, 300);
  await until(async () => (await page.evaluate(() => scrollY)) > 0, 'the page did not scroll with a mark showing');
  await expectPageMarks(page, until, { [buttonSelector]: '1' }, 'the mark did not follow the page when it scrolled');
  await page.evaluate(() => scrollTo(0, 0));
  await expectPageMarks(page, until, { [buttonSelector]: '1' }, 'the mark did not follow the page back to the top');
  assert.deepEqual(await readEffects(), [], 'typing and scrolling beside a mark must not operate the page');

  await choose(scrollSelector);
  assert.deepEqual(await readEffects(), [], 'choosing click and scroll targets must have no page effects');
  // Choosing the element is the whole scroll setting, and no page text is shown for it.
  state = await panelAct(viewer, panelUrl, 'open');
  assert.equal(state.shown[1], '区画へ移動');
  assert.equal(state.spoken[1], '2：区画へ移動（スクロール｜区画）');
  // The buttons of an open step and those at the bottom, as the user reads them.
  assert.deepEqual(state.tools, ['選び直す', '↑上', '↓下', '後に追加', '削除']);
  assert.deepEqual(state.bar, ['＋追加', '実行']);
  assert.match(state.detail, /移動先：選んだ場所が画面の中央に来るまで移動します。/);
  assert.doesNotMatch(state.text, /スクロール対象/);
  await expectPageMarks(page, until, { [buttonSelector]: '1', [scrollSelector]: '2' }, 'both marks must show their own numbers');

  // Selecting again moves the same number; what is typed in a field never reaches the panel.
  const scope = { viewer, panelUrl, page, until };
  await page.locator('#case').fill('LEAK-VALUE-1');
  await select(1);
  await selectTarget(scope, '#case');
  state = await panelAct(viewer, panelUrl, 'open');
  assert.equal(state.spoken[1], '2：「依頼番号」へ移動（スクロール｜入力欄「依頼番号」）');
  assert(!state.text.includes('LEAK-VALUE-1'), 'a typed value reached the panel');
  await expectPageMarks(page, until, { [buttonSelector]: '1', '#case': '2' }, 'selecting again did not move mark 2');
  await page.locator('#case').fill('');
  await select(1);
  await selectTarget(scope, scrollSelector);
  assert.equal((await get()).spoken[1], '2：区画へ移動（スクロール｜区画）');
  await expectPageMarks(page, until, { [buttonSelector]: '1', [scrollSelector]: '2' }, 'selecting again did not move mark 2 back');

  // A refused selection keeps the former target, its mark and its name.
  await page.locator(rejectedSelector).scrollIntoViewIfNeeded();
  await select(0);
  await startPicker();
  const refused = await page.locator(rejectedSelector).boundingBox();
  assert(refused);
  await page.mouse.dblclick(refused.x + refused.width / 2, refused.y + refused.height / 2);
  await until(async () => (await get())?.pickStatus.includes('以前に選んだ対象のまま'), 'a refused re-selection was not explained');
  assert.equal((await get()).spoken[0], first);
  await expectPageMarks(page, until, { [buttonSelector]: '1', [scrollSelector]: '2' }, 'a refused selection changed the marks');
  assert.deepEqual(await readEffects(), [], 'a refused re-selection must not activate the submit button');
  await click('cancelPick');
  await until(async () => !(await get())?.waiting, 'choosing did not end');
  assert.equal((await get()).spoken[0], first);
  await click('run');
  await until(async () => (await get())?.bar.join() === '戻って修正する', 'configured steps did not reach explicit review');
  assert.deepEqual(await readEffects(), [], 'review without an explicit start must not operate the page');
  console.log('COMBO_FINAL_WORKFLOW_PASS: native ZIP panel, click and scroll require no CSV column, cancel keeps another step, review applies no effects');
}

async function startSelection({ viewer, panelUrl, page, until }) {
  await panelAct(viewer, panelUrl, 'pick');
  await until(async () => (await panelAct(viewer, panelUrl))?.pickStatus.includes('青い枠') &&
    await page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')),
  'selection did not start');
}
async function selectTarget(scope, selector) {
  const { viewer, panelUrl, page, until } = scope;
  await page.locator(selector).scrollIntoViewIfNeeded();
  await startSelection(scope);
  const box = await page.locator(selector).boundingBox();
  assert(box, 'the synthetic target is not visible: ' + selector);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until(async () => (await panelAct(viewer, panelUrl))?.pickStatus.includes('対象を選びました'), 'target was not accepted: ' + selector);
}

// Stop, select again, replace targets and delete a step; only what is listed may run.
export async function verifyCombinedReselection({ act, ...scope }) {
  const { viewer, panelUrl, page, until } = scope;
  const get = () => panelAct(viewer, panelUrl);
  const click = name => panelAct(viewer, panelUrl, 'press', name);
  const select = index => panelAct(viewer, panelUrl, 'select', index);
  const add = async (kind, column) => {
    if (column) return addInput(scope, column);
    await panelAct(viewer, panelUrl, 'add', kind);
  };
  await page.evaluate(() => {
    for (const id of ['other', 'removed']) {
      const button = document.createElement('button');
      Object.assign(button, { id, type: 'button', textContent: id });
      document.getElementById('practice').append(button);
    }
    window.reselectClicks = [];
    document.addEventListener('click', event => window.reselectClicks.push(event.target.id), true);
  });
  const effects = async () => ({ clicks: await page.evaluate(() => window.reselectClicks),
    case: await page.locator('#case').inputValue(), attempt: await page.locator('#attempt').inputValue() });
  const untouched = { clicks: [], case: '', attempt: '' };

  await add('fill', 'A');
  await selectTarget(scope, '#case');
  assert.equal((await get()).spoken[0], '1：A列 依頼番号 → 依頼番号（入力｜入力欄「依頼番号」）');
  assert.equal((await get()).shown[0], 'A列 依頼番号 → 依頼番号');
  await expectPageMarks(page, until, { '#case': '1' }, 'the first target did not get mark 1');
  await add('click');
  await selectTarget(scope, '#next');
  assert.equal((await get()).spoken[1], '2：「詳細を表示」を押す（クリック｜ボタン「詳細を表示」）');
  assert.equal((await get()).shown[1], '「詳細を表示」を押す');
  await expectPageMarks(page, until, { '#case': '1', '#next': '2' }, 'the second target did not get mark 2');
  assert((await get()).canReview);
  await act('release');
  await until(async () => (await get())?.shown.length === 2 && (await get()).shown.every(step => step.includes('選び直しが必要')),
    'stopped steps still look configured');
  await until(async () => (await readPageMarks(page)).length === 0, 'a stopped selection left marks on the page');
  let state = await get();
  assert.deepEqual(state.spoken, ['1：A列 依頼番号 → 選び直しが必要（入力｜選び直しが必要）', '2：クリック：選び直しが必要（クリック｜選び直しが必要）']);
  assert.equal(state.canReview, false);
  assert.match(state.workflowReason, /選び直しが必要な手順：1、2/);

  await select(0);
  await page.locator('#attempt').fill('LEAK-ATTEMPT'); // A typed value must never reach the panel.
  await selectTarget(scope, '#attempt');
  state = await panelAct(viewer, panelUrl, 'open');
  assert.equal(state.spoken[0], '1：A列 依頼番号 → 試行キー（入力｜入力欄「試行キー」）');
  assert(!state.text.includes('LEAK-ATTEMPT'), 'a typed value reached the panel');
  await expectPageMarks(page, until, { '#attempt': '1' }, 'mark 1 did not show on the re-selected field');
  await page.locator('#attempt').fill('');
  await selectTarget(scope, '#case'); // Same step and column, new field.
  assert.equal((await get()).spoken[0], '1：A列 依頼番号 → 依頼番号（入力｜入力欄「依頼番号」）', 'the same step keeps its number');
  await expectPageMarks(page, until, { '#case': '1' }, 'mark 1 did not move to the new field');
  assert.match((await get()).workflowReason, /選び直しが必要な手順：2。/);
  await select(1);
  await selectTarget(scope, '#next');
  await expectPageMarks(page, until, { '#case': '1', '#next': '2' }, 'the second target did not get its own mark again');
  await startSelection(scope);
  await click('cancelPick');
  await until(async () => (await get())?.pickStatus.includes('以前に選んだ対象のまま'), 'cancelled re-selection was not explained');
  assert((await get()).canReview, 'a cancelled re-selection must keep the former target');
  await expectPageMarks(page, until, { '#case': '1', '#next': '2' }, 'a cancelled re-selection changed the marks');
  await selectTarget(scope, '#other');
  await add('click');
  await selectTarget(scope, '#removed');
  await expectPageMarks(page, until, { '#case': '1', '#other': '2', '#removed': '3' }, 'marks after the third target');
  await click('one');
  await until(async () => (await get())?.bar.join() === '戻って修正する' && (await act()).start, 'selected again but could not review');
  await click('leave');
  assert.equal((await act()).start, false);
  assert((await get()).canReview, 'going back to the settings lost a target');
  await expectPageMarks(page, until, { '#case': '1', '#other': '2', '#removed': '3' }, 'going back to the settings changed the marks');
  await select(2);
  await panelAct(viewer, panelUrl, 'delete');
  // The page must have released the deleted step's element.
  await add('click');
  await selectTarget(scope, '#removed');
  assert.equal((await get()).spoken[2], '3：「removed」を押す（クリック｜ボタン「removed」）');
  await expectPageMarks(page, until, { '#case': '1', '#other': '2', '#removed': '3' }, 'the new target has the number of its step');
  await panelAct(viewer, panelUrl, 'delete');
  assert.equal((await get()).shown.length, 2);
  await expectPageMarks(page, until, { '#case': '1', '#other': '2' }, 'the mark of the deleted step did not go at once');
  await click('one');
  await until(async () => (await act())?.start, 'reviewed steps were not ready');
  assert.deepEqual(await effects(), untouched, 'nothing may run before the explicit start');
  // Marks are gone before the first operation. Note what is on screen at each operation.
  await page.evaluate(() => {
    window.marksAtOperation = [];
    const count = () => [...document.documentElement.children].filter(node => node.hasAttribute('data-csvbroin-marks')).length;
    document.addEventListener('click', () => window.marksAtOperation.push(['click', count()]), true);
    document.addEventListener('input', () => window.marksAtOperation.push(['input', count()]), true);
  });
  await act('click', 'webStart');
  await until(async () => (await act())?.status.includes('クリックまで実行しました'), 'reselected workflow did not finish');
  const atOperation = await page.evaluate(() => window.marksAtOperation);
  assert(atOperation.length >= 2 && atOperation.every(([, marks]) => marks === 0), 'a mark was still on the page during an operation: ' + JSON.stringify(atOperation));
  assert.deepEqual(await effects(), { clicks: ['other'], case: 'SAMPLE-003', attempt: '' },
    'only the last selected targets of the listed steps may be operated');
  // The targets stay on the same page: the same steps run again without choosing anything.
  await expectPageMarks(page, until, { '#case': '1', '#other': '2' }, 'the targets are not marked again after the run');
  await until(async () => (await get())?.outcome?.answers.length, 'the result did not follow the run');
  await act('steps');
  await until(async () => (await get())?.canReview, 'the steps did not stay ready after the run');
  state = await get();
  assert(state.shown.every(step => !step.includes('選び直し')), 'a target was lost by running: ' + state.shown);
  await page.locator('#case').fill('');
  await click('one');
  await until(async () => (await act())?.start, 'the kept targets did not pass the next check');
  await act('click', 'webStart');
  await until(async () => (await get())?.outcome?.answers.length && (await page.locator('#case').inputValue()) === 'SAMPLE-003', 'the second run did not finish');
  assert.deepEqual(await effects(), { clicks: ['other', 'other'], case: 'SAMPLE-003', attempt: '' });
  console.log('COMBO_RESELECT_PASS: give up, select again, replaced field and button, deleted step, run twice with the kept targets');
}

// Escape on the real page.
export async function verifyCombinedEscape(scope) {
  const { viewer, panelUrl, page, until } = scope;
  const get = () => panelAct(viewer, panelUrl);
  const click = name => panelAct(viewer, panelUrl, 'press', name);
  const covered = () => page.evaluate(() => [...document.documentElement.children].some(
    node => ['crosshair', 'default'].includes(node.style?.cursor)));
  const centre = async selector => {
    const box = await page.locator(selector).boundingBox();
    assert(box);
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  await page.evaluate(() => {
    window.escapeClicks = [];
    document.addEventListener('click', event => window.escapeClicks.push(event.target.id), true);
  });
  const clicks = () => page.evaluate(() => window.escapeClicks);

  await panelAct(viewer, panelUrl, 'add', 'click');
  await startSelection(scope);
  await page.keyboard.press('Escape');
  await until(async () => (await get())?.pickStatus.includes('対象の選択を取り消しました') && !await covered(), 'Escape did not cancel the selection');
  // A slow double click on a button of the page. Nothing of it arrives, and nobody presses Escape.
  await startSelection(scope);
  await page.mouse.move(...await centre('#next'));
  await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(350);
  await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 });
  await until(async () => (await get())?.pickStatus.includes('対象を選びました'), 'the double click did not choose');
  await until(async () => !await covered(), 'the cover did not go away by itself', 3000);
  assert.deepEqual(await clicks(), [], 'the click that chose, or the rest of it, reached the page');
  assert.equal(await page.locator('#details').textContent(), '');
  const chosen = (await get()).spoken[0];
  assert.equal(chosen, '1：「詳細を表示」を押す（クリック｜ボタン「詳細を表示」）');
  assert.match((await panelAct(viewer, panelUrl, 'open')).text, /ページは、そのまま操作できます/);
  await page.mouse.click(...await centre('#next'));
  await page.mouse.click(...await centre('#case'));
  assert.deepEqual(await clicks(), ['next', 'case'], 'the page must be usable without Escape');
  assert.equal(await page.locator('#details').textContent(), '詳細');
  assert.deepEqual((await get()).spoken, [chosen]);
  assert((await get()).canReview);
  await expectPageMarks(page, until, { '#next': '1' }, 'Escape must keep the chosen target and its mark');
  await startSelection(scope); // Choosing again, then Escape: the former target stays.
  await page.keyboard.press('Escape');
  await until(async () => (await get())?.pickStatus.includes('以前に選んだ対象のまま'), 'Escape did not keep the former target');
  assert.deepEqual((await get()).spoken, [chosen]);
  // The same from the panel, where the button was pressed.
  await startSelection(scope);
  await panelAct(viewer, panelUrl, 'escape');
  await until(async () => !(await get())?.waiting && !await covered(), 'Escape in the panel did not cancel the selection');
  assert.deepEqual((await get()).spoken, [chosen]);
  console.log('COMBO_ESCAPE_PASS: after a choice the page works without Escape, nothing of a double click arrives; Escape cancels one selection');
}

// A form longer than the screen, with fields that already hold something.
export async function verifyCombinedLongForm({ until, act, choose, values, page, longNote }) {
  await page.evaluate(() => {
    for (const id of ['note', 'region']) Object.assign(document.getElementById(id).parentElement.style, { display: 'block', marginTop: '3000px' });
    for (const [id, value] of [['item', 'OLD-ITEM'], ['note', 'OLD-NOTE'], ['region', 'S']]) document.getElementById(id).value = value;
    window.seenAtInput = [];
    document.addEventListener('input', event => {
      const r = event.target.getBoundingClientRect();
      window.seenAtInput.push([event.target.id, r.top >= 0 && r.bottom <= innerHeight]);
    }, true);
  });
  for (const [index, column, selector] of [[0, 'A', '#item'], [1, 'B', '#note'], [2, 'C', '#region']]) {
    await page.locator(selector).scrollIntoViewIfNeeded();
    await choose(page, { index, kind: 'fill', column }, selector, index + 1);
  }
  await page.evaluate(() => scrollTo(0, 0));
  // Changing the column leaves all chosen targets in place.
  await act('column', { index: 0, column: 'B' });
  await act('column', { index: 0, column: 'A' });
  assert.equal((await act()).count, 3, 'changing the column lost a target');
  // Two presses for the row: the check, then the start.
  await act('press', 'one');
  await until(async () => (await act()).start, 'a form longer than the screen did not pass the check');
  const { preview } = await act();
  assert.match(preview, /SAMPLE-001/);
  assert.match(preview, /C列 地区 → 地区：（空欄：欄を空にします）/);
  assert.match(preview, /すでに値が入っている欄が3件あります。上書きします。/);
  assert.doesNotMatch(preview, /OLD-/, 'a value of the page reached the panel');
  assert.deepEqual(await values(page), ['OLD-ITEM', 'OLD-NOTE', 'S'], 'the check must not write');
  await act('click', 'webStart');
  await until(async () => (await act()).status.includes('指定した各行を転記'), 'the long form was not filled');
  assert.deepEqual(await values(page), ['SAMPLE-001', longNote, '']);
  assert.deepEqual(await page.evaluate(() => window.seenAtInput), [['item', true], ['note', true], ['region', true]]);
  console.log('COMBO_LONG_FORM_PASS: two presses fill fields off screen, replace old values, empty a field, 300 characters');
}

// Set up and run while another tab or window is in front. Only the first tab is written to.
export async function verifyCombinedStay({ view, until, act, choose, values, effects, panelUrl, page, beside, place }) {
  const panel = () => view.evaluate(async url => {
    const [found] = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'], documentUrls: [url] });
    const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url);
    return { document: found?.documentId ?? null, visibility: side?.document.visibilityState ?? null };
  }, panelUrl);
  const front = id => view.evaluate(async id => {
    const tab = await chrome.tabs.get(id);
    return { active: tab.active, focused: (await chrome.windows.get(tab.windowId)).focused };
  }, id);
  const id = await view.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, page.url());
  const covered = target => target.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair'));
  let other = null;
  const leave = async () => {
    if (place === 'tab') { await beside.bringToFront(); await until(async () => !(await front(id)).active, 'the other tab did not come to the front'); }
    else other ??= await view.evaluate(async () => (await chrome.windows.create({ url: 'about:blank', focused: true })).id);
  };
  const start = await panel();
  assert(start.document);
  const before = [await values(beside), await effects(beside)];
  try {
    await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#item', 1);
    await act('step', { index: 1, kind: 'fill', column: 'B' });
    await act('pick');
    await until(() => covered(page), 'the second selection did not start');
    await leave(); // While choosing.
    const away = await panel();
    console.log('COMBO_PANEL_AWAY_INFO: ' + place + ', tab ' + JSON.stringify(await front(id)) + ', panel document ' +
      (away.document === start.document ? 'kept' : away.document ? 'replaced' : 'closed') + ', visibility ' + away.visibility);
    assert.equal(away.document, start.document, 'Chrome closed the panel of the tab that was left');
    assert.equal(await covered(beside), false);
    if (place === 'tab') {
      const box = await beside.locator('#note').boundingBox();
      await beside.mouse.click(box.x + 5, box.y + 5);
    }
    assert.equal((await act()).count, 1, 'a click in another tab chose a target');
    assert(await covered(page), 'the selection must go on');
    const box = await page.locator('#note').boundingBox();
    await page.bringToFront();
    await page.mouse.click(box.x + 5, box.y + 5);
    await until(async () => (await act()).count === 2, 'the selection did not go on after coming back');
    await leave(); // While setting up, then through the check and the run.
    await act('press', 'one');
    await until(async () => (await act()).start, 'the check did not pass with another ' + place + ' in front: ' + (await act()).status);
    await act('click', 'webStart');
    await until(async () => (await act()).status.includes('指定した各行を転記'), 'the run did not finish with another ' + place + ' in front');
    if (place === 'tab') assert.equal((await front(id)).active, false, 'the run must not bring its tab to the front');
    assert.equal((await panel()).document, start.document);
    assert.deepEqual(await values(page), ['SAMPLE-001', '架空', '']);
    assert.deepEqual(await values(beside), before[0], 'another tab was written to');
    assert((await effects(beside)).every(([type]) => type === 'click' || type === 'dblclick'));
  } finally {
    if (other !== null) await view.evaluate(id => chrome.windows.remove(id), other);
  }
  console.log('COMBO_STAY_PASS: another ' + place + ' in front; choosing, setup, check and run go on, only in the first tab');
}

export async function verifyCombinedWorkflowCellReturn({ viewer, panelUrl, until, rowNumber, columnNumber, readEffects }) {
  await until(async () => (await panelAct(viewer, panelUrl))?.problem, 'workflow did not show a row/column issue');
  await panelAct(viewer, panelUrl, 'press', 'toCell');
  await until(async () => {
    const { table, cell } = await panelAct(viewer, panelUrl);
    return table && cell?.focused && cell.name.startsWith(rowNumber + '行目・' + 'ABCDEFG'[columnNumber - 1] + '列 ');
  }, 'workflow did not return to the exact input cell');
  assert.deepEqual(await readEffects(), [], 'returning to an input cell must not touch the website');
  console.log('COMBO_FINAL_CELL_RETURN_PASS: preflight report returns to exact data cell with no page effects');
}

// In a stale-generation case the previously rendered control must also fail
// closed even if its event handler is invoked after the table is replaced.
export async function verifyCombinedStaleCellReturn({ viewer, panelUrl, replaceTable, reopenSetup, until, readEffects }) {
  // An error here: the first table did not offer a live return control.
  await panelAct(viewer, panelUrl, 'keep-button', 'toCell');
  try {
    await replaceTable();
    await reopenSetup();
    await until(async () => (await panelAct(viewer, panelUrl))?.problem === '', 'old preflight issue survived replacing the table');
    const place = ({ table, cell }) => ({ table, row: cell?.row, column: cell?.column });
    const before = place(await panelAct(viewer, panelUrl));
    assert.equal(before.table, false);
    assert.deepEqual(place(await panelAct(viewer, panelUrl, 'press-kept')), before, 'stale preflight control routed to the replacement table');
    assert.deepEqual(await readEffects(), []);
    console.log('COMBO_FINAL_STALE_CELL_PASS: replacing the table invalidates both the old issue and its return handler');
  } finally {
    await panelAct(viewer, panelUrl, 'forget-kept');
  }
}

export async function prepareCombinedInvalidCell({ viewer, panelUrl, page, until, startChecks }) {
  const click = name => panelAct(viewer, panelUrl, 'press', name);
  await addInput({ viewer, panelUrl, until }, 'C');
  await panelAct(viewer, panelUrl, 'pick');
  await until(() => page.evaluate(() => [...document.documentElement.children].some(
    node => node.style?.cursor === 'crosshair')), 'column C mapping did not begin');
  const box = await page.locator('#region').boundingBox();
  assert(box);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until(async () => (await panelAct(viewer, panelUrl))?.spoken.some(step => /選択肢/.test(step)), 'column C did not map');
  const shown = await panelAct(viewer, panelUrl, 'open');
  assert(shown.spoken.includes('1：C列 地区 → 地区（入力｜選択肢「地区」）'), 'the select was not named by its label: ' + shown.spoken);
  // "（空欄）" alone also describes an empty CSV cell, so only the page's own captions are looked for.
  assert.doesNotMatch(shown.text, /北|南/, 'a choice of the select reached the panel');
  await selectTarget({ viewer, panelUrl, page, until }, '#note');
  assert((await panelAct(viewer, panelUrl)).spoken.some(step => /複数行入力欄/.test(step)), 'the same step did not take a new field');
  await selectTarget({ viewer, panelUrl, page, until }, '#region');
  await startChecks();
  await click('one');
  await until(async () => (await panelAct(viewer, panelUrl))?.problem.includes('2行目・C列：'), 'Web preflight did not report row 2, column 3');
  assert.match((await panelAct(viewer, panelUrl)).problem, /該当セルへ戻る$/, 'the way to the cell is not offered');
}
