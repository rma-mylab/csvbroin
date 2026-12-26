// How the browser tests operate and read the real panel (#127). How a step's row is built and how its buttons
// are found is written here only. What the user must see is asserted in the tests, never here.
//
// Three rules for what is added:
// - A control that is hidden, disabled, missing or there twice is an error, never passed over or replaced.
// - One name stands for one button with one exact text. No name accepts two texts.
// - Reading operates nothing, and gives texts as they are in the panel.
//
// The table row, the steps and their buttons are on the edit screen. After a run the panel shows the result (#94): what
// is used of the edit screen is reached as the user reaches it, by the one button that leads there. The buttons of the
// result itself are pressed with 'answer' only. Before there is a table the panel shows how to begin: from there, too, one
// button leads to the steps, and the buttons to load a table are pressed where they are.
//
// The functions given to evaluate() run in the browser and can use nothing from outside, so each is complete in
// itself and gets the texts and selectors as arguments. Nothing here is part of the package.

// The buttons of the steps, by the text the user sees.
export const buttons = Object.freeze({
  add: '＋追加',
  up: '↑上', down: '↓下', insert: '後に追加', drop: '削除',
  cancelPick: '対象選択を取り消す', toCell: '該当セルへ戻る',
  run: '実行', one: '1行だけ試す', all: '最後まで実行', next: '次の行から続ける', again: 'この行をやり直す',
  leave: '戻って修正する',
  // On the result. The number of a row in 「○行目から続ける」 and 「最後まで実行（○行目から）」 is given by the test.
  registered: '登録されていた', unregistered: '登録されていない', pass: '登録しないまま、次の行へ進む',
  goOn: '○行目から続ける', rest: '最後まで実行（○行目から）', another: '次の1行を試す', correct: '手順を修正する', back: '手順の画面に戻る',
  // Below the steps, in 「手順セット」.
  savedExport: 'JSONに書き出す', savedUse: '切り替える', savedDrop: '削除',
});
export const parts = Object.freeze({
  bar: '[data-workflow-bar]', root: '[data-workflow-root]',
  row: '.workflow-step', name: '[data-workflow-selected]', number: '.workflow-number', body: '.workflow-step-body',
  pick: '[data-workflow-pick]', kind: '[data-workflow-kind]', column: '[data-workflow-column]',
  pickStatus: '[data-workflow-pick-status]', problem: '.workflow-problem', reason: '[data-workflow-next-status]',
  plan: '#webPreview .web-plan li', running: '#webRunSteps li', // A step on the confirmation screen, and on that of the run.
  leads: '[data-action="edit"]', // From the result to the steps.
  skip: 'webSkip', // The same before there is a table.
});
export const kindButton = kind => '[data-workflow-kind="' + kind + '"]';

// Does one thing in the panel at this address and returns what the panel shows then. null: the panel is not there
// yet. op 'state' only reads. The operations on one step use the step of the last 'select', 'step' or 'add'.
export const panelAct = (viewer, url, op = 'state', value) => viewer.evaluate(({ url, op, value, buttons, parts }) => {
  const list = chrome.extension.getViews().filter(v => v !== window && v.location.href === url);
  if (list.length !== 1 || list[0].document.readyState !== 'complete') return null;
  const panel = list[0], el = id => panel.document.getElementById(id);
  const pane = el('webPane'), root = pane.querySelector(parts.root), bar = pane.querySelector(parts.bar);
  const visible = node => Boolean(node?.getClientRects().length);
  const words = area => [...area?.querySelectorAll('button') ?? []].filter(visible).map(node => node.textContent);
  const usable = (node, what) => {
    if (!node || node.disabled || !visible(node)) throw Error('workflow control unavailable: ' + what);
    return node;
  };
  const only = (nodes, what) => {
    const shown = nodes.filter(visible);
    if (shown.length > 1) throw Error('more than one workflow control: ' + what);
    return usable(shown[0], what);
  };
  // From the result to the steps. Under way there is no such button, and what is asked for then fails as it should.
  const toSteps = () => {
    if (panel.document.body.dataset.screen === 'start') return usable(el(parts.skip), 'the way to the steps').click();
    const lead = bar.querySelector(parts.leads);
    if (panel.document.body.dataset.screen === 'result' && visible(lead)) usable(lead, 'the way to the steps').click();
  };
  const onEdit = node => node?.closest('#webTop, #webPane > details, ' + parts.root);
  const click = id => { if (onEdit(el(id)) && !visible(el(id))) toSteps(); usable(el(id), id).click(); };
  const find = (name, areas) => {
    if (!Object.hasOwn(buttons, name)) throw Error('no such button name: ' + name);
    return only(areas.flatMap(area => [...area.querySelectorAll('button')]).filter(node => node.textContent === buttons[name]), buttons[name]);
  };
  const press = (name, areas = [root, bar]) => { toSteps(); find(name, areas).click(); };
  // A button of the result by its own words: what it does may stand below them.
  const answer = ({ name, row }) => {
    if (panel.document.body.dataset.screen !== 'result') throw Error('the result is not shown');
    const text = buttons[name].replace('○', () => row);
    only([...bar.querySelectorAll('button')].filter(node => (node.querySelector('b') ?? node).textContent === text), text).click();
  };

  // ---- The rows of the steps ----
  const rows = () => [...root.querySelectorAll(parts.row)];
  // A step shows its controls only while it is open. Opening builds the list anew, so it is looked up again.
  const open = index => {
    toSteps();
    if (!rows()[index]) throw Error('no step at ' + index);
    if (!rows()[index].querySelector(parts.body)) usable(rows()[index].querySelector(parts.name), 'the name of step ' + index).click();
    if (!rows()[index].querySelector(parts.body)) throw Error('the step did not open: ' + index);
    return rows()[index];
  };
  const current = () => open(panel.csvbroinRow);
  const has = (area, name) => [...area.querySelectorAll('button')].some(node => visible(node) && node.textContent === buttons[name]);
  const kind = value => only([...root.querySelectorAll(parts.kind)].filter(node => node.dataset.workflowKind === value), 'kind ' + value).click();
  const add = value => {
    panel.csvbroinRow = rows().length;
    press('add');
    kind(value);
  };
  const setColumn = (select, letter) => {
    const options = [...usable(select, 'column').options].filter(option => option.textContent.startsWith(letter + '列'));
    if (options.length !== 1) throw Error('not one column: ' + letter);
    select.value = options[0].value;
    select.dispatchEvent(new panel.Event('change'));
  };

  const operations = {
    state() {},
    click: () => click(value),
    press: () => press(value),
    answer: () => answer(value),
    steps() { toSteps(); if (panel.document.body.dataset.screen !== 'edit') throw Error('the steps are not shown'); },
    select() { panel.csvbroinRow = value; },
    open: () => { current(); },
    add: () => add(value),
    // Takes the step at this place in the list, or adds it there.
    step() {
      if (rows()[value.index]) { panel.csvbroinRow = value.index; return; }
      if (value.index !== rows().length) throw Error('a step can only be added at the end');
      add(value.kind);
      // Columns are assigned from the left, in the order these tests add them.
      if (value.column && !current().querySelector(parts.column).selectedOptions[0]?.textContent.startsWith(value.column + '列'))
        throw Error('unexpected column');
    },
    insert() { press('insert', [open(value.after - 1)]); kind(value.kind); },
    up: () => press('up', [open(value)]),
    down: () => press('down', [open(value)]),
    delete: () => press('drop', [current()]),
    // A row that was just added is already waiting for its click.
    pick() {
      const row = current();
      if (!has(row, 'cancelPick')) only([...row.querySelectorAll(parts.pick)], 'pick').click();
    },
    column: () => setColumn((value.index === undefined ? current() : open(value.index)).querySelector(parts.column), value.column),
    // after: put in after this step, not at the end.
    wait() {
      if (value.after === undefined) add('wait');
      else {
        press('insert', [open(value.after - 1)]);
        kind('wait');
        panel.csvbroinRow = value.after;
      }
      const field = name => usable([...current().querySelectorAll('select, input')]
        .find(node => node.getAttribute('aria-label').endsWith('：' + name)), name);
      const select = field('待機の種類');
      select.value = value.mode;
      select.dispatchEvent(new panel.Event('change'));
      if (value.column) setColumn(field('待つ列'), value.column);
      const secondsLabel = value.mode === 'seconds' ? '待つ秒数' : '最大（秒）';
      for (const [name, text] of [['待つ文字', value.text], [secondsLabel, value.seconds]]) if (text !== undefined) {
        const input = field(name);
        input.value = String(text);
        input.dispatchEvent(new panel.Event('input', { bubbles: true }));
      }
    },

    // ---- The rest of the screen ----
    // The settings besides the speed are behind 「ほかの設定」.
    configure() {
      if (Object.keys(value).some(id => onEdit(el(id)))) toSteps();
      if (Object.keys(value).some(id => el(id).closest('#webMore')) && el('webMore').hidden) click('webMoreToggle');
      for (const [id, v] of Object.entries(value)) {
        const setting = usable(el(id), id);
        if (typeof v === 'boolean') setting.checked = v;
        else setting.value = v;
        setting.dispatchEvent(new panel.Event('change'));
      }
    },
    // Opens, or closes, the one part that is shown under 「修正方法を見る」.
    mend: () => only([...panel.document.querySelectorAll('.web-fix > summary')], 'how to mend it').click(),
    back() { if (pane.hidden) click('webBack'); },
    release() { if (panel.document.body.dataset.screen !== 'start') toSteps(); el('webRelease').closest('details').open = true; click('webRelease'); },
    escape() { panel.document.body.dispatchEvent(new panel.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); },
    // Returns null while the table cannot be opened.
    csv() {
      if (!pane.hidden) {
        if (!visible(el('webLoad'))) toSteps();
        if (el('webLoad').disabled || !visible(el('webLoad'))) return null;
      }
      const files = new panel.DataTransfer();
      files.items.add(new panel.File([value], 'combo-fixture.csv', { type: 'text/csv' }));
      el('sourceFile').files = files.files;
      el('sourceFile').dispatchEvent(new panel.Event('change', { bubbles: true }));
    },

    // What Excel gives is put in as Ctrl+V does: into the box that has the focus. From the table screen, by the way to another table.
    paste() {
      if (!pane.hidden && !visible(el('webPaste'))) { toSteps(); click('webTable'); }
      if (pane.hidden && !visible(el('webSwapPaste'))) click('webSwap');
      click(pane.hidden ? 'webSwapPaste' : 'webPaste');
      if (panel.document.activeElement !== el('pasteArea')) throw Error('the box to paste into has no focus');
      const clipboardData = new panel.DataTransfer();
      clipboardData.setData('text/plain', value);
      el('pasteArea').dispatchEvent(new panel.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    },
    // A cell of the table by its place on screen (row 0 is the heading, if there is one), and what is typed for it. enter: with the key.
    cell() {
      usable(el('grid').querySelectorAll('tr')[value.row + 1]?.querySelectorAll('td')[value.column]?.querySelector('button'), 'cell').click();
      if (value.text === undefined) return;
      const box = usable(el('webCell'), 'the box to rewrite a cell');
      if (panel.document.activeElement !== box) throw Error('the box to rewrite a cell has no focus');
      box.value = value.text;
      box.dispatchEvent(new panel.Event('input', { bubbles: true }));
      if (value.enter) box.dispatchEvent(new panel.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    },
    // Deletes the row in view on the table screen. value: what the button has to say.
    'delete-row'() {
      el('webTableMore').open = true;
      if (el('delRow').textContent !== value) throw Error('another row would be deleted: ' + el('delRow').textContent);
      click('delRow');
      click('accept');
    },
    // The answer to the question before a table goes: a button of either dialog by its name in the page.
    ask: () => click(value),
    'read-again': () => click(pane.hidden ? 'webRetryTable' : 'webRetry'),

    // ---- Faults, in the test panel only ----
    // A button that is there now is pressed later, when the panel has replaced it.
    'keep-button'() { const node = find(value, [root, bar]); panel.csvbroinKept = () => node.click(); },
    'press-kept'() { panel.csvbroinKept(); },
    'forget-kept'() { delete panel.csvbroinKept; },
    // Deliver halt to the real worker and suppress its reply on the original port, not on the recovery port.
    'drop-halt-reply'() {
      const runtime = panel.chrome.runtime, connect = runtime.connect.bind(runtime);
      runtime.connect = options => {
        const port = connect(options);
        if (options.name !== 'combo-web-panel') return port;
        runtime.connect = connect;
        let halting = false;
        return {
          onDisconnect: port.onDisconnect,
          disconnect: () => port.disconnect(),
          onMessage: { addListener: listener => port.onMessage.addListener(message => {
            if (!halting || message.kind !== 'stopped') listener(message);
          }) },
          postMessage: message => {
            if (message.action === 'halt') halting = true;
            port.postMessage(message);
          },
        };
      };
    },
  };
  if (!Object.hasOwn(operations, op)) throw Error('no such operation: ' + op);
  if (operations[op]() === null) return null;

  const text = selector => pane.querySelector(selector)?.textContent ?? '';
  const names = rows().map(row => row.querySelector(parts.name)), spoken = names.map(node => node.getAttribute('aria-label'));
  const run = [...bar.querySelectorAll('button')].find(node => [buttons.run, buttons.one, buttons.again].includes(node.textContent));
  const chosen = rows()[panel.csvbroinRow], cell = panel.document.querySelector('#grid td.current');
  return { data: el('dataStatus').textContent, status: el('webStatus').textContent,
    // The row in view, and the question asked when another kind of table is loaded.
    values: el('webRowValues').textContent, ask: el('webReplace')?.open ? el('webReplaceText').textContent : '', asked: el('confirm')?.open ? el('question').textContent : '',
    // Each step as the user reads it, and as a screen reader says it (with the kind and the target besides).
    shown: names.map(node => node.textContent), spoken,
    // Steps that have a target.
    count: spoken.filter(said => !/（待機｜|選び直しが必要）|対象は未選択/.test(said)).length,
    // The step in hand, with its buttons only while it is open; the buttons at the bottom; all text of the steps.
    detail: chosen?.textContent ?? '', tools: words(chosen?.querySelector(parts.body)),
    bar: words(bar),
    // Which screen is shown; the result with its answers (what a button does after 「／」); the line of each step of the run.
    screen: panel.document.body.dataset.screen, told: el('webStatus').dataset.told === 'true',
    outcome: el('webOutcome').hidden ? null : { title: el('webOutcomeTitle').textContent, text: el('webOutcomeText').innerText, ask: text('.workflow-ask'), more: el('webOutcomeMore').innerText,
      answers: [...bar.querySelectorAll('button')].filter(visible).map(node => node.children.length ? [...node.children].map(part => part.textContent).join('／') : node.textContent) },
    // Before there is a table: what is shown, and the buttons to begin with, as they are named there.
    begin: el('webBegin').hidden ? null : { text: el('webBegin').innerText, buttons: ['#webSource', '#webSourceMore'].flatMap(at => words(pane.querySelector(at))), filled: [...pane.querySelectorAll('button.primary')].filter(visible).map(node => node.textContent) },
    // How to mend what stopped a row: each part that is there, whether it is open, and its lines.
    mend: [...panel.document.querySelectorAll('.web-fix')].filter(visible).map(box => ({ open: box.open, lines: [...box.querySelectorAll('li')].map(line => line.textContent) })),
    run: el('webRun').hidden ? null : { title: el('webRunTitle').textContent, count: el('webRunCount').textContent,
      steps: [...el('webRunSteps').children].map(line => line.dataset.run + (line.querySelector('small').textContent && '：' + line.querySelector('small').textContent)) },
    text: root.textContent + bar.textContent,
    waiting: has(root, 'cancelPick'),
    pickStatus: text(parts.pickStatus), problem: text(parts.problem), workflowReason: text(parts.reason),
    columnSelectors: root.querySelectorAll(parts.column).length,
    // The steps are being set up, and they can be run.
    setup: visible(run), canReview: visible(run) && !run.disabled,
    // Steps can be chosen: a visible pick button, or the way to add a step while nothing is under way.
    pick: [...root.querySelectorAll(parts.pick), ...[...bar.querySelectorAll('button')].filter(node => node.textContent === buttons.add)]
      .some(node => !node.disabled && visible(node)),
    // The question how to come back to the first page, with the buttons that are shown.
    back: words(el('webReturn')), returnText: el('webReturn').hidden ? '' : el('webReturnText').textContent,
    result: (el('webRowResult').hidden ? '' : el('webRowResult').innerText + '\n') + el('webTotal').textContent,
    preview: el('webPreview').hidden ? '' : el('webPreview').innerText.replace(/\n+/g, '\n'),
    // The settings that are offered, whether 「ほかの設定」 is open or not.
    boxes: ['webPause', 'webBlank', 'webOnward', 'webAgain'].filter(id => !el(id + 'Row').hidden),
    focus: panel.document.activeElement?.id ?? '',
    // Which parts are on screen, above the bar.
    seen: ['webRowResult', 'webOutcome', 'webReturn'].filter(id => { const r = el(id).getBoundingClientRect();
      return r.height > 0 && r.top >= 0 && r.bottom <= el('webBar').getBoundingClientRect().top + 1; }),
    size: panel.innerWidth + 'x' + panel.innerHeight,
    wait: el('webWait').hidden ? '' : el('webWaitText').textContent + el('webWaitLeft').textContent,
    start: !el('webStart').disabled, next: !el('webNext').disabled,
    // The table screen.
    heading: { on: el('hasHeader').checked, locked: el('hasHeader').disabled, why: el('webHeaderNote').textContent },
    editing: el('webCellBox').hidden ? null : { at: el('webCellAt').textContent, text: el('webCell').value, error: el('webCellError').textContent },
    dataAbsent: el('workspace')?.hidden === true, table: !el('dataPane').hidden, grid: el('grid').textContent,
    cell: cell && { row: cell.dataset.row, column: cell.dataset.column, name: cell.querySelector('button')?.getAttribute('aria-label') ?? '',
      focused: cell.querySelector('button') === panel.document.activeElement } };
}, { url, op, value, buttons, parts });

// 「手順セット」, the saved steps. work: state, press (a name of buttons), export, import (the text of a file).
export const savedAct = ({ view, panelUrl }, work, value) => view.evaluate(async ({ url, work, value, buttons }) => {
  const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url), $ = id => side.document.getElementById(id);
  if (work !== 'state' && side.document.body.dataset.screen === 'result') { // They are on the edit screen, as the steps are.
    const lead = side.document.querySelector('[data-action="edit"]');
    if (!lead || lead.disabled || !lead.getClientRects().length) throw Error('unavailable: the way to the steps');
    lead.click();
  }
  $('webSaved').open = $('webSavedMore').open = true;
  const press = name => {
    const button = [...$('webSaved').querySelectorAll('button')].find(x => x.textContent === buttons[name]);
    if (!button || button.disabled || !button.getClientRects().length) throw Error('unavailable: ' + name);
    button.click();
  };
  let text = '';
  if (work === 'press') press(value);
  if (work === 'export') {
    const { createObjectURL } = side.URL;
    let blob;
    side.URL.createObjectURL = made => { blob = made; return createObjectURL.call(side.URL, made); };
    try { press('savedExport'); } finally { side.URL.createObjectURL = createObjectURL; }
    text = await blob.text();
  }
  if (work === 'import') {
    const files = new side.DataTransfer();
    files.items.add(new side.File([value], 'steps.json', { type: 'application/json' }));
    $('webSavedFile').files = files.files;
    $('webSavedFile').dispatchEvent(new side.Event('change'));
  }
  return { text, title: $('webSavedTitle').textContent, rows: $('webSavedList').children.length, used: !$('webSavedNow').hidden, note: $('webSavedNote').textContent,
    buttons: [...$('webSaved').querySelectorAll('button')].filter(node => node.getClientRects().length).map(node => node.textContent) };
}, { url: panelUrl(), work, value, buttons });

// The table screen with the results in it: edits of rows, the file of the results, and paging.
export const tableAct = ({ view, panelUrl }, work, value) => view.evaluate(async ({ url, work, value }) => {
  const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url);
  const $ = id => side.document.getElementById(id);
  const press = node => {
    if (!node || node.disabled || !node.getClientRects().length) throw Error('unavailable on the table screen: ' + (node?.id ?? work));
    node.click();
  };
  if (work === 'save') {
    const { createObjectURL } = side.URL;
    let blob;
    side.URL.createObjectURL = made => { blob = made; return createObjectURL.call(side.URL, made); };
    try { press($('webSave')); } finally { side.URL.createObjectURL = createObjectURL; }
    return { bytes: Array.from(new Uint8Array(await blob.arrayBuffer())), note: $('webSaveNote').textContent };
  }
  const cell = row => press($('grid').querySelectorAll('tr')[row].querySelector('td button'));
  const first = () => { while (!$('previous').disabled) press($('previous')); };
  if (['delete'].includes(work)) $('webTableMore').open = true;
  if (work === 'delete') { first(); cell(2); press($('delRow')); press($('accept')); }
  // Pressing a cell opens the box below the table with the focus in it.
  const type = text => {
    if (side.document.activeElement !== $('webCell')) throw Error('the box to rewrite a cell has no focus');
    $('webCell').value = text;
    $('webCell').dispatchEvent(new side.Event('input', { bubbles: true }));
  };
  if (work === 'edit') { cell(2); type('EDITED'); press($('webCellSettle')); }
  if (work === 'add') {
    press($('addRow')); press($('webCell')); $('webCell').focus(); type('STAY-26'); press($('webCellSettle'));
    first(); cell(2);
  }
  if (['delete', 'edit', 'add'].includes(work)) return $('summary').textContent;
  const states = () => [...$('grid').querySelectorAll('th[data-row]')].map(cell => cell.querySelector('.web-state')?.textContent ?? '');
  if (work === 'states') return { states: states(), sum: $('webTableResult').textContent, unsaved: $('webSaveNote').textContent,
    question: $('confirm').open ? $('question').textContent : '' };
  if (work === 'pages') {
    const from = side.performance.now();
    for (let i = 0; i < value; i++) { press($('previous')); $('grid').getBoundingClientRect(); }
    return { ms: side.performance.now() - from, states: states() };
  }
}, { url: panelUrl(), work, value });

// The guide of the tutorial. op: click what is marked, or load a table.
export const guideAct = (viewer, url, op, value) => viewer.evaluate(({ url, op, value }) => {
  const [side, more] = chrome.extension.getViews().filter(view => view !== window && view.location.href === url);
  if (!side || more || side.document.readyState !== 'complete') return null;
  const d = side.document, $ = id => d.getElementById(id), marked = [...d.querySelectorAll('.web-guide-here')].filter(el => el.getClientRects().length);
  if (!side.csvbroinErrors) {
    side.csvbroinErrors = [];
    side.addEventListener('error', event => side.csvbroinErrors.push(event.message));
  }
  const press = node => {
    if (!node || node.disabled || !node.getClientRects().length) throw Error('unavailable in the practice: ' + (value ?? 'what is marked'));
    node.click();
  };
  if (op === 'press') press(marked[0]);
  if (op === 'click') press($(value));
  if (op === 'speed') $('webSpeed').value = value;
  if (op === 'csv') {
    const files = new side.DataTransfer();
    files.items.add(new side.File([value], 'tutorial-data.csv', { type: 'text/csv' }));
    $('sourceFile').files = files.files;
    $('sourceFile').dispatchEvent(new side.Event('change', { bubbles: true }));
  }
  const box = marked[0]?.getBoundingClientRect(), bar = $('webBar').getBoundingClientRect().top, guide = $('webGuide').getBoundingClientRect();
  return { shown: !$('webGuide').hidden && !$('webGuideBody').hidden, at: $('webGuideAt').textContent, title: $('webGuideTitle').textContent, text: $('webGuideText').textContent,
    marked: marked.map(el => (el.querySelector('b') ?? el).textContent), badge: marked[0] ? side.getComputedStyle(marked[0], '::after').content : '',
    // On screen: in the guide or the bar, or between them.
    seen: !box || Boolean(marked[0].closest('#webGuide, #webBar')) || (box.top >= guide.bottom - 1 && box.bottom <= bar + 1),
    room: Math.round(bar - guide.bottom), // Between the guide and the bar.
    grant: $('webGrant').getClientRects().length, saved: $('webSaved').getClientRects().length, note: $('webGuideNote').getClientRects().length,
    height: side.innerHeight, status: $('webStatus').textContent, total: $('webTotal').textContent, speed: $('webSpeed').value,
    speeds: [...$('webSpeed').options].map(option => option.text), errors: side.csvbroinErrors,
    kept: Object.keys(side.localStorage).filter(key => key.startsWith('csvbroin.web-plan.')).length };
}, { url, op, value });
