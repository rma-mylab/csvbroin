import assert from 'node:assert/strict';

// Called by the final ZIP's existing Windows browser session. It drives
// the real native side-panel document, never the viewer tab itself.
async function ui(viewer, panelUrl, command, value) {
  return viewer.evaluate(({ panelUrl, command, value }) => {
    const side = chrome.extension.getViews().filter(entry => entry !== window && entry.location.href === panelUrl);
    if (side.length !== 1 || side[0].document.readyState !== 'complete') return null;
    const root = side[0].document.querySelector('[data-workflow-root]');
    if (!root || root.hidden || !root.getClientRects().length) return null;
    function onlyButton(selector, exact) {
      const matches = [...root.querySelectorAll(selector)].filter(
        button => button.getClientRects().length && (exact === undefined || button.textContent.trim() === exact));
      if (matches.length !== 1 || matches[0].disabled) throw Error('Not one enabled workflow control: ' + selector);
      return matches[0];
    }
    switch (command) {
      case 'button': onlyButton('button', value).click(); break;
      case 'kind': onlyButton('[data-workflow-kind="' + value + '"]').click(); break;
      case 'select': root.querySelectorAll('button[data-workflow-selected]')[value].click(); break;
      case 'pick': onlyButton('[data-workflow-pick]').click(); break;
      case 'column': {
        const select = root.querySelector('section[aria-label="選択中の手順の設定"] select');
        const options = [...(select?.options ?? [])].filter(option => option.textContent.startsWith(value + '列'));
        if (options.length !== 1 || select.disabled) throw Error('Native workflow column is unavailable');
        select.value = options[0].value;
        select.dispatchEvent(new side[0].Event('change'));
        break;
      }
    }
    const details = root.querySelectorAll('section[aria-label="選択中の手順の設定"]');
    return {
      active: root.querySelector('[aria-current="step"]')?.textContent.trim(),
      dataAbsent: side[0].document.getElementById('workspace')?.hidden === true,
      details: details.length,
      columnSelectors: [...details].flatMap(detail => [...detail.querySelectorAll('select')]).filter(
        select => select.getClientRects().length).length,
      list: [...root.querySelectorAll('button[data-workflow-selected]')].map(button => button.textContent),
      detail: (details[0]?.textContent ?? ''),
      text: root.textContent,
      problem: root.querySelector('.workflow-problem')?.textContent ?? '',
      nextStatus: root.querySelector('[data-workflow-next-status]')?.textContent ?? '',
      canReview: [...root.querySelectorAll('button')].some(button => button.textContent === '実行前確認へ' && !button.disabled),
      pickStatus: root.querySelector('[data-workflow-pick-status]')?.textContent ?? '',
      canPick: [...root.querySelectorAll('[data-workflow-pick]')].some(button => !button.disabled && button.getClientRects().length),
    };
  }, { panelUrl, command, value });
}

// The marks the page shows for the chosen elements (an open shadow layer owned by csvbroin).
export const readPageMarks = page => page.evaluate(() => [...document.documentElement.children]
  .filter(node => node.hasAttribute?.('data-csvbroin-marks'))
  .flatMap(host => [...host.shadowRoot.querySelectorAll('[data-mark]')].map(box => {
    const r = box.getBoundingClientRect();
    return { mark: box.dataset.mark, text: box.textContent, shown: getComputedStyle(box).display !== 'none',
      rect: [r.left, r.top, r.width, r.height].map(Math.round) };
  })));
// expected: { selector: 'mark number' }. An element on screen must carry exactly that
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
        return mark && mark.text === '印' + number && (real[index].visible ? mark.shown && near(mark.rect, real[index].rect) : !mark.shown);
      });
    }, message);
  } catch (error) {
    throw Error(error.message + ': ' + JSON.stringify(await sample()));
  }
}

export async function verifyCombinedWorkflowUi({ viewer, panelUrl, page, until, buttonSelector, rejectedSelector, scrollSelector, readEffects }) {
  const get = () => ui(viewer, panelUrl);
  const click = name => ui(viewer, panelUrl, 'button', name);
  const select = index => ui(viewer, panelUrl, 'select', index);
  const add = async kind => {
    await click('＋手順を追加');
    await ui(viewer, panelUrl, 'kind', kind);
    const state = await get();
    assert.equal(state.details, 1);
    assert.equal(state.columnSelectors, 0);
  };
  let state;
  const startPicker = async (first = false) => {
    const starting = await ui(viewer, panelUrl, 'pick');
    if (first) assert.match(starting.pickStatus, /タブ・ページを確認しています/);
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
    await until(async () => (await get())?.detail.includes('Webの対象：') &&
      !(await get()).detail.includes('Webの対象：未選択'), 'workflow did not display the chosen target');
  };
  await until(async () => (await get())?.active === '操作設定', 'final ZIP did not mount native workflow setup');
  assert.deepEqual((await get()).list, []);
  assert((await get()).dataAbsent, 'the click-only/scroll-only smoke must start without CSV');
  await add('click');
  await startPicker(true);
  const rejected = await page.locator(rejectedSelector).boundingBox();
  assert(rejected, 'the synthetic submit button must be visible');
  await page.mouse.dblclick(rejected.x + rejected.width / 2, rejected.y + rejected.height / 2);
  await until(async () => { const state = await get(); return state?.canPick && state.pickStatus.includes('対象外'); },
    'native workflow rejected target did not explain and re-enable selection');
  assert.deepEqual(await readEffects(), [], 'a rejected selection must not activate the submit button');
  const targetBefore = await page.locator(buttonSelector).evaluate(el => el.outerHTML);
  await choose(buttonSelector);
  assert.match((await get()).pickStatus, /対象を選びました/);
  console.log('COMBO_WEB_PICK_UI_PASS: inline progress, rejected submit without effects, reselect on the same step');
  const first = (await get()).list[0];
  assert.match(first, /クリック/);
  assert.doesNotMatch(first, /対象の欄を選択/);
  // Number, kind and the button's own caption, in the list and on the page.
  assert.equal(first, 'クリック｜印1：ボタン「詳細を表示」');
  await expectPageMarks(page, until, { [buttonSelector]: '1' }, 'the chosen button does not carry mark 1 on the page');
  assert.equal(await page.locator(buttonSelector).evaluate(el => el.outerHTML), targetBefore, 'marking changed the target element itself');

  await add('scroll');
  await startPicker();
  await click('対象選択を取り消す');
  await until(async () => (await get())?.pickStatus.includes('取り消しました') &&
    !await page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')),
  'workflow picker did not cancel');
  assert.equal((await get()).list[0], first, 'cancellation changed an unrelated configured step');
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
  state = await get();
  assert.equal(state.list[1], 'スクロール｜印2：区画');
  assert.match(state.detail, /移動先：選んだ要素が画面の中央に来るまで移動します。/);
  assert.doesNotMatch(state.text, /スクロール対象/);
  await expectPageMarks(page, until, { [buttonSelector]: '1', [scrollSelector]: '2' }, 'both marks must show their own numbers');

  // Selecting again moves the same number; what is typed in a field never reaches the panel.
  const scope = { viewer, panelUrl, page, until };
  await page.locator('#case').fill('LEAK-VALUE-1');
  await select(1);
  await selectTarget(scope, '#case');
  state = await get();
  assert.equal(state.list[1], 'スクロール｜印2：入力欄「依頼番号」');
  assert(!state.text.includes('LEAK-VALUE-1'), 'a typed value reached the panel');
  await expectPageMarks(page, until, { [buttonSelector]: '1', '#case': '2' }, 'selecting again did not move mark 2');
  await page.locator('#case').fill('');
  await select(1);
  await selectTarget(scope, scrollSelector);
  assert.equal((await get()).list[1], 'スクロール｜印2：区画');
  await expectPageMarks(page, until, { [buttonSelector]: '1', [scrollSelector]: '2' }, 'selecting again did not move mark 2 back');

  // A refused selection keeps the former target, its mark and its name.
  await page.locator(rejectedSelector).scrollIntoViewIfNeeded();
  await select(0);
  await startPicker();
  const refused = await page.locator(rejectedSelector).boundingBox();
  assert(refused);
  await page.mouse.dblclick(refused.x + refused.width / 2, refused.y + refused.height / 2);
  await until(async () => (await get())?.pickStatus.includes('以前に選んだ対象のまま'), 'a refused re-selection was not explained');
  assert.equal((await get()).list[0], first);
  await expectPageMarks(page, until, { [buttonSelector]: '1', [scrollSelector]: '2' }, 'a refused selection changed the marks');
  assert.deepEqual(await readEffects(), [], 'a refused re-selection must not activate the submit button');
  await click('実行前確認へ');
  await until(async () => (await get())?.active === '実行前確認', 'configured steps did not reach explicit review');
  assert.deepEqual(await readEffects(), [], 'review without an explicit start must not operate the page');
  console.log('COMBO_FINAL_WORKFLOW_PASS: native ZIP panel, click and scroll require no CSV column, cancel keeps another step, review applies no effects');
}

async function startSelection({ viewer, panelUrl, page, until }) {
  await ui(viewer, panelUrl, 'pick');
  await until(async () => (await ui(viewer, panelUrl))?.pickStatus.includes('青い枠') &&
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
  await until(async () => (await ui(viewer, panelUrl))?.pickStatus.includes('対象を選びました'), 'target was not accepted: ' + selector);
}

// Stop, select again, replace targets and delete a step; only what is listed may run.
export async function verifyCombinedReselection({ act, ...scope }) {
  const { viewer, panelUrl, page, until } = scope;
  const get = () => ui(viewer, panelUrl);
  const click = name => ui(viewer, panelUrl, 'button', name);
  const select = index => ui(viewer, panelUrl, 'select', index);
  const add = async (kind, column) => {
    await click('＋手順を追加');
    await ui(viewer, panelUrl, 'kind', kind);
    if (column) await ui(viewer, panelUrl, 'column', column);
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
  assert.match((await get()).list[0], /^入力｜印1：入力欄「依頼番号」 ← A列/);
  await expectPageMarks(page, until, { '#case': '1' }, 'the first target did not get mark 1');
  await add('click');
  await selectTarget(scope, '#next');
  assert.equal((await get()).list[1], 'クリック｜印2：ボタン「詳細を表示」');
  await expectPageMarks(page, until, { '#case': '1', '#next': '2' }, 'the second target did not get mark 2');
  assert((await get()).canReview);
  await act('click', 'webCancel');
  await until(async () => (await get())?.list.length === 2 && (await get()).list.every(step => step.includes('選び直しが必要')),
    'stopped steps still look configured');
  await until(async () => (await readPageMarks(page)).length === 0, 'a stopped selection left marks on the page');
  let state = await get();
  assert.match(state.list[0], /^入力.*A列/);
  assert.match(state.list[1], /^クリック/);
  assert.equal(state.canReview, false);
  assert.match(state.nextStatus, /選び直しが必要な手順：1、2/);

  await select(0);
  await page.locator('#attempt').fill('LEAK-ATTEMPT'); // A typed value must never reach the panel.
  await selectTarget(scope, '#attempt');
  state = await get();
  assert.match(state.list[0], /^入力｜印1：入力欄「試行キー」 ← A列/);
  assert(!state.text.includes('LEAK-ATTEMPT'), 'a typed value reached the panel');
  await expectPageMarks(page, until, { '#attempt': '1' }, 'mark 1 did not show on the re-selected field');
  await page.locator('#attempt').fill('');
  await selectTarget(scope, '#case'); // Same step and column, new field.
  assert.match((await get()).list[0], /^入力｜印1：入力欄「依頼番号」 ← A列/, 'the same step keeps its number');
  await expectPageMarks(page, until, { '#case': '1' }, 'mark 1 did not move to the new field');
  assert.match((await get()).nextStatus, /選び直しが必要な手順：2。/);
  await select(1);
  await selectTarget(scope, '#next');
  await expectPageMarks(page, until, { '#case': '1', '#next': '2' }, 'the second target did not get its own mark again');
  await startSelection(scope);
  await click('対象選択を取り消す');
  await until(async () => (await get())?.pickStatus.includes('以前に選んだ対象のまま'), 'cancelled re-selection was not explained');
  assert((await get()).canReview, 'a cancelled re-selection must keep the former target');
  await expectPageMarks(page, until, { '#case': '1', '#next': '2' }, 'a cancelled re-selection changed the marks');
  await selectTarget(scope, '#other');
  await add('click');
  await selectTarget(scope, '#removed');
  await expectPageMarks(page, until, { '#case': '1', '#other': '2', '#removed': '3' }, 'marks after the third target');
  await click('実行前確認へ');
  await until(async () => (await get())?.active === '実行前確認', 'selected again but could not review');
  await click('操作設定に戻る');
  await select(2);
  await click('この手順を削除');
  await act('click', 'webPrepare');
  state = await act();
  assert(!state.start);
  assert.match(state.status, /実行前確認へ/);
  // The page must have released the deleted step's element.
  await add('click');
  await selectTarget(scope, '#removed');
  // The deleted step's number 3 is not given to the new target.
  assert.equal((await get()).list[2], 'クリック｜印4：ボタン「removed」');
  await expectPageMarks(page, until, { '#case': '1', '#other': '2', '#removed': '4' }, 'a new target must not take a deleted target\'s number');
  await click('この手順を削除');
  assert.equal((await get()).list.length, 2);
  // The page still shows the deleted step's mark until the review reports the list.
  await click('実行前確認へ');
  await expectPageMarks(page, until, { '#case': '1', '#other': '2' }, 'the review did not remove the deleted step\'s mark');
  await act('click', 'webPrepare');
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
  await until(async () => (await act())?.status.includes('指定した操作が終了'), 'reselected workflow did not finish');
  const atOperation = await page.evaluate(() => window.marksAtOperation);
  assert(atOperation.length >= 2 && atOperation.every(([, marks]) => marks === 0), 'a mark was still on the page during an operation: ' + JSON.stringify(atOperation));
  assert.deepEqual(await readPageMarks(page), [], 'marks remain after the run');
  assert.deepEqual(await effects(), { clicks: ['other'], case: 'SAMPLE-003', attempt: '' },
    'only the last selected targets of the listed steps may be operated');
  state = await get();
  assert.equal(state.active, '操作設定');
  assert(state.list.every(step => step.includes('選び直しが必要')) && !state.canReview);
  console.log('COMBO_RESELECT_PASS: stop, select again, replaced field and button, deleted step; only listed final targets ran');
}

// Escape on the real page, leaving for another window and coming back.
export async function verifyCombinedPauseAndEscape(scope) {
  const { viewer, panelUrl, page, until } = scope;
  const get = () => ui(viewer, panelUrl);
  const click = name => ui(viewer, panelUrl, 'button', name);
  const covered = () => page.evaluate(() => [...document.documentElement.children].some(
    node => ['crosshair', 'default'].includes(node.style?.cursor)));
  const centre = async selector => {
    const box = await page.locator(selector).boundingBox();
    assert(box);
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  await page.evaluate(() => {
    window.pauseClicks = [];
    window.diagEvents = []; // DIAG: registered before the cover's own listeners
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'click', 'blur', 'focus']) window.addEventListener(type, e =>
      window.diagEvents.push([type, Math.round(e.timeStamp), Math.round(performance.now()), e.detail, e.isTrusted, e.clientX, e.clientY, e.target?.style?.cursor]), true);
    document.addEventListener('click', event => window.pauseClicks.push(event.target.id), true);
  });
  const clicks = () => page.evaluate(() => window.pauseClicks);

  await click('＋手順を追加');
  await ui(viewer, panelUrl, 'kind', 'click');
  await startSelection(scope);
  await page.keyboard.press('Escape');
  await until(async () => (await get())?.pickStatus.includes('対象の選択を取り消しました') && !await covered(), 'Escape did not cancel the selection');
  await selectTarget(scope, '#next');
  const chosen = (await get()).list[0];
  assert.equal(chosen, 'クリック｜印1：ボタン「詳細を表示」');
  assert.match((await get()).detail, /透明な覆い.*Esc/);
  assert(await covered());
  await page.mouse.click(...await centre('#case'));
  assert.deepEqual(await clicks(), [], 'the cover must take the click');
  await page.keyboard.press('Escape');
  await until(async () => !await covered(), 'Escape did not remove the cover');
  await page.mouse.click(...await centre('#case'));
  assert.deepEqual(await clicks(), ['case'], 'the page must be usable after Escape');
  assert.deepEqual((await get()).list, [chosen]);
  assert((await get()).canReview);
  await expectPageMarks(page, until, { '#next': '1' }, 'Escape must keep the chosen target and its mark');
  await startSelection(scope); // Choosing again, then Escape: the former target stays.
  await page.keyboard.press('Escape');
  await until(async () => (await get())?.pickStatus.includes('以前に選んだ対象のまま'), 'Escape did not keep the former target');
  assert.deepEqual((await get()).list, [chosen]);
  console.log('COMBO_ESCAPE_PASS: Escape cancels one selection or only the cover; chosen targets stay');

  // Chrome's own window focus events, never simulated ones. Playwright keeps every page
  // "visible", so the hidden-page path is covered by the unit tests only. The headless
  // browser reports leaving when a window is created; coming back it reports only on
  // Windows, and only when the window is minimized and restored.
  const canReturn = process.platform === 'win32';
  const home = await viewer.evaluate(async url => {
    window.focusLog = [];
    chrome.windows.onFocusChanged.addListener(id => window.focusLog.push(id));
    return (await chrome.tabs.query({ url }))[0].windowId;
  }, page.url());
  const paused = async () => (await get())?.text.includes('一時停止中：');
  const when = async (check, message) => {
    try { await until(check, message); } catch {
      throw Error(message + ': home ' + home + ', focus events ' + JSON.stringify(await viewer.evaluate(() => window.focusLog)) +
        ', panel ' + JSON.stringify(await get()));
    }
  };
  const others = [];
  const leave = async () => others.push(await viewer.evaluate(async () =>
    (await chrome.windows.create({ url: 'about:blank', focused: true })).id));
  const comeBack = () => viewer.evaluate(async id => {
    await chrome.windows.update(id, { state: 'minimized' });
    await chrome.windows.update(id, { state: 'normal', focused: true });
  }, home);
  const crosshair = () => page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair'));
  const status = press => viewer.evaluate(({ panelUrl, press }) => {
    const panel = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === panelUrl).document;
    if (press) panel.getElementById(press).click();
    return { text: panel.getElementById('webStatus').textContent, start: !panel.getElementById('webStart').disabled };
  }, { panelUrl, press });
  try {
    if (canReturn) {
      await leave();
      await when(paused, 'leaving while setting up did not pause');
      assert.deepEqual((await get()).list, [chosen]);
      assert(!(await get()).canReview && !(await get()).canPick);
      await comeBack();
      await when(async () => !await paused(), 'coming back did not go on');
      assert((await get()).canReview && (await get()).canPick);
      await until(async () => !await covered(), 'the cover of the pause remained');
    }
    await click('＋手順を追加');
    await ui(viewer, panelUrl, 'kind', 'scroll');
    await page.locator('#deep').scrollIntoViewIfNeeded();
    await startSelection(scope);
    await leave();
    await when(paused, 'leaving while choosing did not pause');
    await until(async () => await covered() && !await crosshair(), 'the page did not pause');
    await page.mouse.click(...await centre('#deep'));
    assert.deepEqual(await clicks(), ['case'], 'a click during the pause reached the page');
    assert.equal((await get()).list[1], 'スクロール｜移動先の要素を選択', 'a click during the pause chose a target');
    assert.equal((await get()).list[0], chosen);
    if (canReturn) {
      await comeBack();
      await when(async () => !await paused() && await crosshair(), 'coming back to the selection did not go on');
      // DIAG
      const state = () => page.evaluate(() => { const r = document.querySelector('#deep').getBoundingClientRect();
        return { rect: [r.left, r.top, r.width, r.height], inner: [innerWidth, innerHeight], scrollY, now: performance.now(), seen: window.diag, events: window.diagEvents.slice(-14) }; });
      await page.evaluate(() => { window.diag = [];
        const shield = [...document.documentElement.children].find(node => node.style?.cursor === 'crosshair');
        window.diag.push(['shield', shield?.getBoundingClientRect().width]);
        for (const type of ['pointerdown', 'mousedown', 'click']) document.documentElement.addEventListener(type, e => window.diag.push(['leaked', type])); });
      console.log('DIAG before ' + JSON.stringify(await state()) + ' paused ' + await paused());
      await page.mouse.click(...await centre('#deep'));
      await new Promise(done => setTimeout(done, 500));
      console.log('DIAG after ' + JSON.stringify(await state()) + ' crosshair ' + await crosshair() + ' paused ' + await paused() +
        ' log ' + JSON.stringify(await viewer.evaluate(() => window.focusLog)) + ' pick ' + (await get()).pickStatus + ' list ' + (await get()).list);
    } else {
      await status('webCancel'); // A new session in the same page; it has not been left yet.
      await until(async () => !await paused() && !await covered(), 'a paused selection could not be stopped');
      await ui(viewer, panelUrl, 'select', 0);
      await selectTarget(scope, '#next');
      await ui(viewer, panelUrl, 'select', 1);
      await selectTarget(scope, '#deep');
    }
    await until(async () => (await get())?.list[1] === 'スクロール｜印2：区画', 'the second target was not chosen');
    assert.equal((await get()).list[0], chosen);
    assert.deepEqual(await clicks(), ['case']);
    // From the check onwards leaving stops, with its own reason.
    await click('実行前確認へ');
    await status('webPrepare');
    await until(async () => (await status()).start, 'the steps were not ready');
    await leave();
    await when(async () => /別のウィンドウやアプリに移った/.test((await status()).text), 'leaving after the check did not stop with its reason');
    assert.equal((await status()).start, false);
    assert((await get()).list.every(step => step.includes('選び直しが必要')));
    assert.deepEqual(await clicks(), ['case']);
  } finally {
    await viewer.evaluate(ids => Promise.all(ids.map(id => chrome.windows.remove(id))), others);
  }
  console.log('COMBO_PAUSE_PASS: another window pauses choosing without any click taking effect; after the check it stops with its reason');
  console.log(canReturn ? 'COMBO_RESUME_PASS: back in the window, the same page and targets go on' :
    'COMBO_RESUME_NOT_TESTED: this headless browser reports no return to a window');
}

export async function verifyCombinedWorkflowCellReturn({ viewer, panelUrl, until, rowNumber, columnNumber, readEffects }) {
  await until(async () => (await ui(viewer, panelUrl))?.active === '実行前確認', 'workflow did not show a row/column issue');
  await ui(viewer, panelUrl, 'button', '該当セルへ戻る');
  await until(async () => {
    return await viewer.evaluate(({ panelUrl, rowNumber, columnNumber }) => {
      const side = chrome.extension.getViews().filter(entry => entry !== window && entry.location.href === panelUrl);
      if (side.length !== 1 || side[0].document.getElementById('dataPane')?.hidden) return false;
      const panel = side[0].document;
      const selected = panel.querySelector('#grid td.current button');
      return selected != null && selected === panel.activeElement &&
        selected.getAttribute('aria-label')?.startsWith(rowNumber + '行・' + columnNumber + '列 ');
    }, { panelUrl, rowNumber, columnNumber });
  }, 'workflow did not return to the exact input cell');
  assert.deepEqual(await readEffects(), [], 'returning to an input cell must not touch the website');
  console.log('COMBO_FINAL_CELL_RETURN_PASS: preflight report returns to exact data cell with no page effects');
}

// Confirm a human handoff without receipt support, distinct from verified
// manual/automatic receipt on the separate correlated fixture.
export async function verifyCombinedManualHandoff({ viewer, panelUrl, page, registrationSelector, until,
  preparedValue, inputSelector, readRegistrationCount }) {
  const act = (start = false) => viewer.evaluate(({ panelUrl, start }) => {
    const side = chrome.extension.getViews().filter(entry => entry !== window && entry.location.href === panelUrl);
    if (side.length !== 1) return null;
    const panel = side[0].document;
    const begin = panel.getElementById('webStart');
    if (start) {
      if (!begin || !begin.getClientRects().length || begin.disabled) throw Error('No eligible human-handoff start control');
      begin.click();
    }
    return {
      mode: panel.getElementById('webRegisterMode').value,
      status: panel.getElementById('webStatus').textContent,
      start: !begin.disabled,
      next: !panel.getElementById('webNext').disabled,
      canVerify: !panel.getElementById('webVerifyReceipt').disabled,
    };
  }, { panelUrl, start });
  const before = await act();
  assert.equal(before.mode, 'handoff');
  assert(before.start);
  assert.equal(await readRegistrationCount(), 0);
  assert.equal(await page.locator(inputSelector).inputValue(), '');
  await act(true);
  await until(async () => (await act())?.status.includes('受付は未確認です'), 'unverified registration did not hand off to the user');
  assert.equal(await page.locator(inputSelector).inputValue(), preparedValue);
  assert.equal(await readRegistrationCount(), 0, 'the extension registered despite human handoff');
  const verifyStop = async () => {
    const done = await act();
    assert.match(done.status, /受付は未確認です/);
    assert.doesNotMatch(done.status, /受付を照合|登録に成功/);
    assert(!done.next && !done.canVerify && !done.start);
  };
  await verifyStop();
  await page.locator(registrationSelector).click(); // The user, not the extension.
  await until(async () => (await readRegistrationCount()) === 1, 'synthetic manual button did not respond');
  await verifyStop();
  console.log('COMBO_FINAL_HANDOFF_PASS: only the user registers without receipt support, no success, next row or retry');
}

// In a stale-generation case the previously rendered control must also fail
// closed even if its event handler is invoked after the table is replaced.
export async function verifyCombinedStaleCellReturn({ viewer, panelUrl, replaceTable, reopenSetup, until, readEffects }) {
  const captured = await viewer.evaluate(panelUrl => {
    const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === panelUrl);
    const buttons = [...(side?.document.querySelectorAll('[data-workflow-root] button') ?? [])].filter(button =>
      button.textContent.trim() === '該当セルへ戻る' && button.getClientRects().length && !button.disabled);
    if (!side || buttons.length !== 1) return false;
    side.csvbroinTestOldReturn = () => buttons[0].click();
    return true;
  }, panelUrl);
  assert(captured, 'the first table did not offer a live return control');
  try {
    await replaceTable();
    await reopenSetup();
    await until(async () => (await ui(viewer, panelUrl))?.active === '操作設定', 'old preflight issue survived replacing the table');
    const result = await viewer.evaluate(panelUrl => {
      const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === panelUrl);
      if (!side?.csvbroinTestOldReturn) return null;
      const view = side.document;
      const current = () => {
        const cell = view.querySelector('#grid td.current');
        return { web: !view.getElementById('webPane').hidden, row: cell?.dataset.row, column: cell?.dataset.column };
      };
      const before = current();
      side.csvbroinTestOldReturn();
      return { before, after: current() };
    }, panelUrl);
    assert(result?.before.web);
    assert.deepEqual(result.after, result.before, 'stale preflight control routed to the replacement table');
    assert.deepEqual(await readEffects(), []);
    console.log('COMBO_FINAL_STALE_CELL_PASS: replacing the table invalidates both the old issue and its return handler');
  } finally {
    await viewer.evaluate(panelUrl => {
      const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === panelUrl);
      if (side) delete side.csvbroinTestOldReturn;
    }, panelUrl);
  }
}

export async function prepareCombinedInvalidCell({ viewer, panelUrl, page, until, startChecks }) {
  const click = name => ui(viewer, panelUrl, 'button', name);
  await click('＋手順を追加');
  await ui(viewer, panelUrl, 'kind', 'fill');
  await ui(viewer, panelUrl, 'column', 'C');
  await ui(viewer, panelUrl, 'pick');
  await until(() => page.evaluate(() => [...document.documentElement.children].some(
    node => node.style?.cursor === 'crosshair')), 'column C mapping did not begin');
  const box = await page.locator('#region').boundingBox();
  assert(box);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until(async () => (await ui(viewer, panelUrl))?.list.some(step => /選択肢/.test(step)), 'column C did not map');
  const shown = await ui(viewer, panelUrl);
  assert(shown.list.some(step => /^入力｜印1：選択肢「地区」 ← C列/.test(step)), 'the select was not named by its label: ' + shown.list);
  assert.doesNotMatch(shown.text, /北|南|空欄/, 'a choice of the select reached the panel');
  await selectTarget({ viewer, panelUrl, page, until }, '#note');
  assert((await ui(viewer, panelUrl)).list.some(step => /複数行入力欄/.test(step)), 'the same step did not take a new field');
  await selectTarget({ viewer, panelUrl, page, until }, '#region');
  await click('＋手順を追加');
  await ui(viewer, panelUrl, 'kind', 'fill');
  await ui(viewer, panelUrl, 'column', 'C');
  const assigned = await ui(viewer, panelUrl, 'pick');
  assert.match(assigned.pickStatus, /このCSV列はすでに対応付けられています/);
  assert(assigned.list.some(step => /選択肢/.test(step)), 'retrying an assigned column lost the existing mapping');
  await click('この手順を削除');
  console.log('COMBO_WEB_PICK_ASSIGNED_PASS: one step can replace its field; a column assigned to another step explains why and keeps its mapping');
  await click('実行前確認へ');
  await startChecks();
  await until(async () => (await ui(viewer, panelUrl))?.problem.includes('2行目・3列目：'), 'Web preflight did not report row 2, column 3');
}
