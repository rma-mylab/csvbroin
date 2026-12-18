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
      problem: root.querySelector('.workflow-problem')?.textContent ?? '',
      nextStatus: root.querySelector('[data-workflow-next-status]')?.textContent ?? '',
      canReview: [...root.querySelectorAll('button')].some(button => button.textContent === '実行前確認へ' && !button.disabled),
      pickStatus: root.querySelector('[data-workflow-pick-status]')?.textContent ?? '',
      canPick: [...root.querySelectorAll('[data-workflow-pick]')].some(button => !button.disabled && button.getClientRects().length),
    };
  }, { panelUrl, command, value });
}

export async function verifyCombinedWorkflowUi({ viewer, panelUrl, page, until, buttonSelector, rejectedSelector, scrollSelector, readEffects }) {
  const get = () => ui(viewer, panelUrl);
  const click = name => ui(viewer, panelUrl, 'button', name);
  const add = async kind => {
    await click('＋手順を追加');
    await ui(viewer, panelUrl, 'kind', kind);
    const state = await get();
    assert.equal(state.details, 1);
    assert.equal(state.columnSelectors, 0);
  };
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
  await choose(buttonSelector);
  assert.match((await get()).pickStatus, /対象を選びました/);
  console.log('COMBO_WEB_PICK_UI_PASS: inline progress, rejected submit without effects, reselect on the same step');
  const first = (await get()).list[0];
  assert.match(first, /クリック/);
  assert.doesNotMatch(first, /対象の欄を選択/);

  await add('scroll');
  await startPicker();
  await click('対象選択を取り消す');
  await until(async () => (await get())?.pickStatus.includes('取り消しました') &&
    !await page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')),
  'workflow picker did not cancel');
  assert.equal((await get()).list[0], first, 'cancellation changed an unrelated configured step');

  await choose(scrollSelector);
  assert.deepEqual(await readEffects(), [], 'choosing click and scroll targets must have no page effects');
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
  await add('click');
  await selectTarget(scope, '#next');
  assert((await get()).canReview);
  await act('click', 'webCancel');
  await until(async () => (await get())?.list.length === 2 && (await get()).list.every(step => step.includes('選び直しが必要')),
    'stopped steps still look configured');
  let state = await get();
  assert.match(state.list[0], /^入力.*A列/);
  assert.match(state.list[1], /^クリック/);
  assert.equal(state.canReview, false);
  assert.match(state.nextStatus, /選び直しが必要な手順：1、2/);

  await select(0);
  await selectTarget(scope, '#attempt');
  await selectTarget(scope, '#case'); // Same step and column, new field.
  assert.match((await get()).nextStatus, /選び直しが必要な手順：2。/);
  await select(1);
  await selectTarget(scope, '#next');
  await startSelection(scope);
  await click('対象選択を取り消す');
  await until(async () => (await get())?.pickStatus.includes('以前に選んだ対象のまま'), 'cancelled re-selection was not explained');
  assert((await get()).canReview, 'a cancelled re-selection must keep the former target');
  await selectTarget(scope, '#other');
  await add('click');
  await selectTarget(scope, '#removed');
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
  await click('この手順を削除');
  assert.equal((await get()).list.length, 2);
  await click('実行前確認へ');
  await act('click', 'webPrepare');
  await until(async () => (await act())?.start, 'reviewed steps were not ready');
  assert.deepEqual(await effects(), untouched, 'nothing may run before the explicit start');
  await act('click', 'webStart');
  await until(async () => (await act())?.status.includes('指定した操作が終了'), 'reselected workflow did not finish');
  assert.deepEqual(await effects(), { clicks: ['other'], case: 'SAMPLE-003', attempt: '' },
    'only the last selected targets of the listed steps may be operated');
  state = await get();
  assert.equal(state.active, '操作設定');
  assert(state.list.every(step => step.includes('選び直しが必要')) && !state.canReview);
  console.log('COMBO_RESELECT_PASS: stop, select again, replaced field and button, deleted step; only listed final targets ran');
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
