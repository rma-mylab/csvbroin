import { searchCsv, verifyCombinedSearch } from './combined-web-search.mjs';
import { verifyCombinedToolbarEntry } from './combined-entry.mjs';
import { openCombinedToolbar } from './combined-toolbar-scope.mjs';
import { verifyCombinedPages } from './combined-web-pages.mjs';
import { verifyCombinedCompletionDialog } from './combined-web-dialog.mjs';
import { verifyCombinedNewTab, verifyCombinedRows, verifyCombinedReopen, verifyCombinedManyRows, verifyCombinedMark, verifyCombinedMarkMoves,
  verifyCombinedSelfReload, verifyCombinedLook, verifyCombinedLongTable, verifyCombinedBlankCells,
  verifyCombinedFields, fieldsCsv, keepCombinedShots,
  verifyCombinedOldForm, oldCsv, verifyCombinedShiftingIds, shiftCsv, verifyCombinedSaved, verifyCombinedSharedColumns,
  verifyCombinedRepeatedClicks, verifyCombinedSameWords, verifyCombinedSameButtons, verifyCombinedSameFields, verifyCombinedSlowScreens, verifyCombinedValueWait,
  verifyCombinedForgottenWayBack, verifyCombinedUnansweredStop } from './combined-web-rows.mjs';
import assert from 'node:assert/strict';
import { verifyCombinedWorkflowUi, verifyCombinedReselection, verifyCombinedEscape, verifyCombinedStay, verifyCombinedLongForm, prepareCombinedInvalidCell, verifyCombinedStaleCellReturn,
  verifyCombinedWorkflowCellReturn, readPageMarks, expectPageMarks } from './combined-final-ui.mjs';
export const comboSites = ['http://combo-a.csvbroin.invalid', 'https://combo-b.csvbroin.invalid'];
export const comboFixture = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' +
  '<form id="fictional" method="post" action="/never-submit"><label>品名 <input id="item"></label><label>メモ <textarea id="note"></textarea></label>' +
  '<label>地区 <select id="region"><option value="">空欄</option><option value="N">北</option><option value="S">南</option></select></label>' +
  '<input id="pass" type="password" autocomplete="current-password"><button id="manual-submit" type="submit">送信</button>' +
  '<script>window.comboEvents=[];const f=document.getElementById("fictional");' +
  'for(const t of ["input","change","submit","click","dblclick"]) f.addEventListener(t,e=>{' +
  'window.comboEvents.push([t,e.target.id]);if(t==="submit") e.preventDefault();});</script>';

// The scenarios are in parts that share no state, so that they can run side by side, each in its own
// browser (#95). tests/offline-registration-zip.mjs runs every part listed here.
const parts = { start: verifyStart, rows: verifyRows, screens: verifyScreens, stops: verifyStops };
export const comboParts = Object.keys(parts);

export async function verifyComboWeb({ part, context, ungrantedViewer, grantedOrigin, csv, until, sendFixture, shots = [] }) {
  assert(Object.hasOwn(parts, part), 'unknown part: ' + part);
  assert(sendFixture, 'the fictional receiver is missing');
  const view = await context.newPage();
  await view.goto(grantedOrigin + 'panel.html');
  let panelUrl;
  const panelAct = (viewer, url, op='state', value) => viewer.evaluate(({ url, op, value }) => {
    const list = chrome.extension.getViews().filter(v => v !== window && v.location.href === url);
    if (list.length !== 1 || list[0].document.readyState !== 'complete') return null;
    const panel = list[0], el = id => panel.document.getElementById(id);
    const click = id => {
      if (!el(id) || el(id).disabled || !el(id).getClientRects().length) throw Error('unavailable Web control: ' + id);
      el(id).click();
    };
    // A step shows its controls only while it is open; open it first, then look it up again.
    const openRow = index => {
      const rows = () => el('webPane').querySelectorAll('.workflow-step');
      if (rows()[index] && !rows()[index].querySelector('.workflow-step-body')) rows()[index].querySelector('[data-workflow-selected]').click();
      return rows()[index];
    };
    // Before the start the way out is the bar's 「戻って直す」; 「中止」 belongs to a run and is pressed as it is.
    if (op === 'leave') {
      const leave = [...el('webPane').querySelectorAll('[data-workflow-bar] button')].find(node => node.textContent === '戻って直す');
      if (!leave || leave.disabled) throw Error('unavailable Web control: 戻って直す');
      leave.click();
    } else if (op === 'click') click(value);
    else if (op === 'drop-halt-reply') {
      // Fault injection in the test panel only. Deliver halt to the real worker
      // and suppress its reply on the original port, not on the recovery port.
      const runtime=panel.chrome.runtime, connect=runtime.connect.bind(runtime);
      runtime.connect=(options)=>{
        const port=connect(options);
        if (options.name!=='combo-web-panel') return port;
        runtime.connect=connect;
        let halting=false;
        return {
          onDisconnect:port.onDisconnect,
          disconnect:()=>port.disconnect(),
          onMessage:{ addListener:listener=>port.onMessage.addListener(message=>{
            if (!halting || message.kind!=='stopped') listener(message);
          }) },
          postMessage:message=>{
            if (message.action==='halt') halting=true;
            port.postMessage(message);
          },
        };
      };
    }
    else if (op === 'configure') {
      // The settings besides the speed are behind 「ほかの設定」.
      if (Object.keys(value).some(id => el(id).closest('#webMore')) && el('webMore').hidden) click('webMoreToggle');
      for (const [id,v] of Object.entries(value)) {
        if (!el(id).getClientRects().length || el(id).disabled) throw Error('unavailable Web setting: ' + id);
        if (typeof v==='boolean') el(id).checked=v;
        else el(id).value=v;
        el(id).dispatchEvent(new panel.Event('change'));
      }
    } else if (op==='workflow-pick') {
      // Adding a step starts its selection at once.
      const add=[...el('webPane').querySelectorAll('[data-workflow-bar] button')].find(button=>button.textContent==='＋追加');
      for (const button of [() => add, () => el('webPane').querySelector('[data-workflow-kind="scroll"]')]) {
        const control=button();
        if (!control || control.disabled || !control.getClientRects().length) throw Error('Scoped workflow picker unavailable');
        control.click();
      }
    } else if (op==='step') {
      // Takes the step at this place in the list, or adds it there.
      const root=el('webPane'), rows=()=>root.querySelectorAll('.workflow-step');
      const press=button=>{ if (!button || button.disabled) throw Error('workflow step control unavailable'); button.click(); };
      panel.csvbroinRow=value.index;
      if (!rows()[value.index]) {
        press([...root.querySelectorAll('[data-workflow-bar] button')].find(button=>button.textContent==='＋追加'));
        press(root.querySelector('[data-workflow-kind="'+value.kind+'"]'));
        if (value.column) {
          // Columns are assigned from the left, in the order these tests add them.
          const select=openRow(value.index).querySelector('select');
          if (!select.selectedOptions[0]?.textContent.startsWith(value.column+'列')) throw Error('unexpected column');
        }
      }
    } else if (op==='pick') {
      const row=openRow(panel.csvbroinRow);
      const button=row?.querySelector('[data-workflow-pick]');
      // A row that was just added is already waiting for its click.
      const waiting=row && [...row.querySelectorAll('button')].some(x=>x.textContent==='対象選択を取り消す');
      if (!waiting) {
        if (!button || button.disabled || !button.getClientRects().length) throw Error('target picker unavailable');
        button.click();
      }
    } else if (op==='insert') {
      const root=el('webPane');
      [...openRow(value.after-1).querySelectorAll('button')]
        .find(button=>button.textContent==='後に追加').click();
      root.querySelector('[data-workflow-kind="'+value.kind+'"]').click();
    } else if (op==='down') {
      // Moves the step at this place one place down.
      const button=()=>[...openRow(value).querySelectorAll('button')].find(x=>x.textContent==='↓下');
      if (button().disabled) throw Error('the step cannot be moved');
      button().click();
    } else if (op==='workflow') {
      const row=openRow(panel.csvbroinRow);
      const button=value==='この手順を削除' ? row?.querySelector('[data-workflow-delete]') :
        [...el('webPane').querySelectorAll('.workflow-ui button')].find(node=>node.textContent===value);
      if (!button || button.disabled) throw Error('workflow control unavailable: ' + value);
      button.click();
    } else if (op==='wait') {
      const root=el('webPane');
      [...root.querySelectorAll('[data-workflow-bar] button')].find(button=>button.textContent==='＋追加').click();
      root.querySelector('[data-workflow-kind="wait"]').click();
      const field=name=>[...openRow(root.querySelectorAll('.workflow-step').length-1).querySelectorAll('select, input')]
        .find(x=>x.getAttribute('aria-label').endsWith('：'+name));
      field('待機の種類').value=value.mode;
      field('待機の種類').dispatchEvent(new panel.Event('change'));
      if (value.column) {
        const select=field('待つ列');
        select.value=[...select.options].find(x=>x.textContent.startsWith(value.column+'列')).value;
        select.dispatchEvent(new panel.Event('change'));
      }
      const secondsLabel=value.mode==='seconds' ? '待つ秒数' : '最大（秒）';
      for (const [name,text] of [['待つ文字',value.text],[secondsLabel,value.seconds]]) if (text!==undefined) {
        field(name).value=String(text);
        field(name).dispatchEvent(new panel.Event('input',{bubbles:true}));
      }
    } else if (op==='column') {
      const select=openRow(value.index)?.querySelector('select');
      const option=[...(select?.options ?? [])].find(x=>x.textContent.startsWith(value.column+'列'));
      if (!option || select.disabled) throw Error('workflow column unavailable');
      select.value=option.value;
      select.dispatchEvent(new panel.Event('change'));
    } else if (op==='back') {
      if (el('webPane').hidden) click('webBack');
    } else if (op==='release') {
      el('webRelease').closest('details').open=true;
      click('webRelease');
    } else if (op === 'csv') {
      if (!el('webPane').hidden) {
        const table = el('webTable');
        if (table.disabled || !table.getClientRects().length) return null;
        click('webTable');
      }
      el('importBox').open = true;
      const dt = new panel.DataTransfer();
      dt.items.add(new panel.File([value], 'combo-fixture.csv', { type: 'text/csv' }));
      el('sourceFile').files = dt.files;
      el('sourceFile').dispatchEvent(new panel.Event('change', { bubbles: true }));
    }
    return { data: el('dataStatus').textContent, status: el('webStatus').textContent,
      // The row in view, and the question asked when another kind of table is loaded.
      values: el('webRowValues').textContent, ask: el('webReplace')?.open ? el('webReplaceText').textContent : '',
      pickStatus: el('webPane').querySelector('[data-workflow-pick-status]')?.textContent ?? '',
      problem: el('webPane').querySelector('.workflow-problem')?.textContent ?? '',
      workflowReason: el('webPane').querySelector('[data-workflow-next-status]')?.textContent ?? '',
      count: [...el('webPane').querySelectorAll('button[data-workflow-selected]')].filter(node => /印[0-9]/.test(node.getAttribute('aria-label'))).length,
      list: [...el('webPane').querySelectorAll('[data-workflow-selected]')].map(node => {
        // Each step as the list said it before the redesign: kind｜target.
        const [, , kind, target] = /^\d+：(.*?)（(入力|クリック|スクロール|待機)｜(.*)）$/.exec(node.getAttribute('aria-label'));
        return kind + '｜' + target;
      }),
      // The words of each step as the user reads them in the list.
      shown: [...el('webPane').querySelectorAll('[data-workflow-selected]')].map(node => node.textContent),
      // Settings that are really on screen.
      settings: el('webPane').querySelector('[data-workflow-column]') ? ['column'] : [],
      // The question how to come back to the first page, with the buttons that are shown.
      back: [...el('webReturn').querySelectorAll('button')].filter(node => node.getClientRects().length).map(node => node.textContent),
      result: (el('webRowResult').hidden ? '' : el('webRowResult').innerText + '\n') + el('webTotal').textContent,
      preview: el('webPreview').hidden ? '' : el('webPreview').innerText.replace(/\n+/g, '\n'),
      // The settings that are offered, whether 「ほかの設定」 is open or not.
      boxes: ['webPause', 'webBlank', 'webOnward', 'webAgain'].filter(id => !el(id + 'Row').hidden),
      focus: panel.document.activeElement?.id ?? '',
      // Which parts are on screen, above the bar.
      seen: ['webRowResult', 'webReturn'].filter(id => { const r = el(id).getBoundingClientRect();
        return r.height > 0 && r.top >= 0 && r.bottom <= el('webBar').getBoundingClientRect().top + 1; }),
      size: panel.innerWidth + 'x' + panel.innerHeight, returnText: el('webReturn').hidden ? '' : el('webReturnText').textContent,
      wait: el('webWait').hidden ? '' : el('webWaitText').textContent + el('webWaitLeft').textContent,
      start: !el('webStart').disabled, next: !el('webNext').disabled,
      // Steps can be chosen: a visible pick button, or the way to add a step while nothing is under way.
      pick: [...el('webPane').querySelectorAll('[data-workflow-pick], [data-workflow-bar] button')].some(
        button => !button.disabled && button.getClientRects().length && (button.hasAttribute('data-workflow-pick') || button.textContent === '＋追加')) };
  }, { url, op, value });
  const act = (op, value) => panelAct(view, panelUrl, op, value);
  const overlay = page => page.evaluate(() => [...document.documentElement.children].some(
    el => el.style?.cursor === 'crosshair'));
  // Each new scenario receives a native panel only through Chrome's actual
  // toolbar event on its own synthetic tab, never the global panel or a fake
  // navigation into an extension document. It cannot reuse a different tab's data.
  async function scope(page, seed=null, keep=false) {
    // Each scenario begins without saved steps; those of another one would open with the panel.
    if (!keep) await view.evaluate(() => localStorage.clear());
    ({url:panelUrl}=await openCombinedToolbar({context,viewer:view,page,until}));
    await until(async()=>Boolean(await act()), 'exact tab-scoped native panel unavailable');
    if (seed!==null) {
      await until(async()=>Boolean(await act('csv',seed)), 'tab-scoped table control unavailable');
      await until(async()=>(await act())?.data.includes('表を作成'),'tab-scoped table did not load');
    }
    await act('back');
    return page;
  }
  async function newScope(previous,url,seed=csv,keep=false) {
    if(previous && !previous.isClosed()) await previous.close();
    const page=await context.newPage();
    await page.goto(url);
    return scope(page,seed,keep);
  }
  const waitStatus = text => until(async () => (await act())?.status.includes(text), 'Web state: ' + text);
  // A step is { index, kind, column }.
  async function choose(page, setting, selector, count, double = false) {
    await page.bringToFront();
    await act('step', setting);
    await act('pick');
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
    await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#item', 1, true);
    assert.deepEqual(await effects(page), [], 'mapping must swallow the double-click gesture');
    await choose(page, { index: 1, kind: 'fill', column: 'B' }, '#note', 2);
    await choose(page, { index: 2, kind: 'fill', column: 'C' }, '#region', 3);
    await act('workflow', '最後まで実行');
    await until(async () => (await act()).start, 'all-field preflight did not pass');
    await act('configure', { webPause: true });
  }
  const values = page => page.evaluate(() => ['item', 'note', 'region'].map(id => document.getElementById(id).value));
  const effects = page => page.evaluate(() => window.comboEvents);
  // A button that sends the form is an ordinary click target: pressed once per started row.
  const runRow = async () => {
    await act('workflow','1行だけ試す');
    await until(async()=>(await act()).start,'the row did not pass the check');
    await act('click','webStart');
  };
  const rowTools={act,choose,until,sendFixture,site:comboSites[0]};
  const panelTools={...rowTools,view,panelUrl:()=>panelUrl};
  await parts[part]({ context, ungrantedViewer, grantedOrigin, csv, until, sendFixture, shots, view, panelAct, act, overlay,
    scope, newScope, waitStatus, choose, mapThree, values, effects, runRow, rowTools, panelTools,
    get panelUrl() { return panelUrl; } });
}

async function verifyStart(kit) {
  const { context, ungrantedViewer, csv, until, sendFixture, view, panelAct, act, overlay,
    scope, newScope, waitStatus, choose, mapThree, values, effects, runRow } = kit;
  const a = await context.newPage();
  let b = await context.newPage();
  await a.goto(comboSites[0] + '/practice');
  await b.goto(comboSites[1] + '/practice');
  const original = await a.evaluate(() => window.comboEvents);
  assert.deepEqual(original, []);
  const locked = await openCombinedToolbar({ context, viewer: ungrantedViewer, locator: view, page: a, until });
  const ungranted = (op,value) => panelAct(ungrantedViewer,locked.url,op,value);
  await a.bringToFront();
  await until(async () => Boolean(await ungranted()), 'ungranted tab panel unavailable');
  await verifyCombinedToolbarEntry({ viewer: ungrantedViewer, panelUrl: locked.url });
  await ungranted('workflow-pick');
  await until(async () => (await ungranted())?.pickStatus.includes('サイト許可'),
    'original ZIP did not explain missing site permission in its tab-scoped picker');
  assert.deepEqual(await a.evaluate(() => window.comboEvents), []);
  assert.equal(await overlay(a),false);
  console.log('COMBO_WEB_PERMISSION_PASS: unpacked ZIP toolbar panel is ungranted; no site effects');

  if (sendFixture) {
    const first=await newScope(null,comboSites[0]+'/fictional-demo',null);
    await verifyCombinedWorkflowUi({ viewer:view, panelUrl:kit.panelUrl, page:first, until, buttonSelector:'#next',
      rejectedSelector:'#plain', scrollSelector:'#deep', readEffects:async() => [
        ...((await first.locator('#details').textContent()) ? ['click'] : []),
        ...(sendFixture.counts().attempts || sendFixture.counts().blocked ? ['send'] : []),
      ] });
    assert.equal(await first.locator('#details').textContent(),'');
    await first.evaluate(()=>scrollTo(0,0));
    assert.deepEqual((await act()).settings,[],'click and scroll alone must show no column, range or registration setting');
    await until(async()=>(await act()).start,'CSV-free workflow not ready');
    // No mark may be on the page when it is first operated (the click and the scroll).
    await first.evaluate(()=>{
      window.marksAtOperation=[];
      const count=()=>[...document.documentElement.children].filter(node=>node.hasAttribute('data-csvbroin-marks')).length;
      document.addEventListener('click',()=>window.marksAtOperation.push(['click',count()]),true);
      window.addEventListener('scroll',()=>window.marksAtOperation.push(['scroll',count()]),true);
    });
    await act('click','webStart');
    await until(async()=>(await act())?.status.includes('クリックまで実行しました'),'CSV-free workflow did not finish');
    assert.equal(await first.locator('#details').textContent(),'詳細');
    assert(await first.evaluate(()=>scrollY>0));
    // A scroll event can arrive after the marks are back, so only the click is judged here.
    const operated=(await first.evaluate(()=>window.marksAtOperation)).filter(([type])=>type==='click');
    assert(operated.length && operated.every(([,marks])=>marks===0),'a mark was on the page during an operation: '+JSON.stringify(operated));
    await expectPageMarks(first,until,{'#next':'1','#deep':'2'},'the chosen targets are not marked again after the run');
    assert.deepEqual(sendFixture.counts(),{attempts:0,sends:0,blocked:0});
    assert.deepEqual((await act()).settings,[]);
    await first.close();
    console.log('COMBO_WEB_ACTIONS_PASS: choose, click and scroll once with no CSV; nothing is sent');
    const again=await newScope(null,comboSites[0]+'/fictional-demo','依頼番号,メモ\nSAMPLE-003,架空\n');
    await verifyCombinedReselection({viewer:view,panelUrl:kit.panelUrl,page:again,until,act});
    assert.deepEqual(sendFixture.counts(),{attempts:0,sends:0,blocked:0});
    await again.close();
    const paused=await newScope(null,comboSites[0]+'/fictional-demo',null);
    await verifyCombinedEscape({viewer:view,panelUrl:kit.panelUrl,page:paused,until});
    assert.deepEqual(sendFixture.counts(),{attempts:0,sends:0,blocked:0});
    await paused.close();
  }
  await scope(a,csv);

  await a.bringToFront();
  await act('step', { index: 0, kind: 'fill', column: 'A' });
  await act('pick');
  await until(() => a.evaluate(() => Array.from(document.documentElement.children)
    .some(node => node.style?.cursor === 'crosshair')), 'overlay for unsupported control absent');
  const button = await a.locator('#pass').boundingBox();
  assert(button);
  await a.mouse.dblclick(button.x + button.width / 2, button.y + button.height / 2);
  await waitStatus('対象外または重複');
  assert.deepEqual(await effects(a), [], 'a rejected password field must not receive click or dblclick');
  // Choosing goes on by itself, so that the next click does not operate the page either.
  await until(() => overlay(a), 'choosing did not go on after a refusal');
  await a.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await a.waitForTimeout(1000);
  assert.deepEqual(await effects(a), [], 'a second refused click reached the page');
  assert(await overlay(a));
  console.log('COMBO_WEB_GESTURE_PASS: a rejected password field gets no click or dblclick; choosing goes on without another press');
  await mapThree(a);
  assert.deepEqual(await effects(a), []);
  await act('click', 'webStart');
  await until(async () => (await act()).next, 'first Web row did not complete');
  assert.deepEqual(await values(a), ['架空品A', '確認用', 'N']);
  assert.deepEqual(await effects(a), [['input', 'item'], ['change', 'item'], ['input', 'note'], ['change', 'note'],
    ['input', 'region'], ['change', 'region']]);
  await act('click', 'webNext');
  await waitStatus('指定した各行を転記');
  assert.deepEqual(await values(a), ['000123', '', 'S']);
  assert.equal((await effects(a)).length, 12);
  assert((await effects(a)).every(([event]) => event !== 'submit' && event !== 'click'));
  console.log('COMBO_WEB_MULTI_PASS: HTTP, three fields, two rows, the second replaces the first, no automatic next or submit');

  await scope(b,csv);
  await mapThree(b);
  assert.deepEqual(await effects(b), []);
  await act('click', 'webStart');
  await until(async () => (await act()).next, 'HTTPS first row did not complete');
  await act('click', 'webCancel');
  await waitStatus('中止しました');
  assert.equal((await act()).count, 3, 'stopping between rows must keep the targets');
  assert.deepEqual(await values(b), ['架空品A', '確認用', 'N']);
  assert.equal((await effects(b)).length, 6);
  console.log('COMBO_WEB_CANCEL_PASS: HTTPS, stopped between two rows, no further effects');

  b=await newScope(b,comboSites[1]+'/practice');
  await mapThree(b);
  await act('leave');
  await waitStatus('操作設定に戻りました');
  const threeMarks={'#item':'1','#note':'2','#region':'3'};
  for (const move of [() => b.goto(comboSites[1] + '/another-document'), () => b.reload()]) {
    await move();
    await expectPageMarks(b,until,threeMarks,'the targets were not found again on the page that followed');
  }
  assert.equal((await act()).count,3);
  assert.deepEqual(await effects(b), []);
  assert.deepEqual(await values(b), ['', '', '']);
  const prepare = async () => { await act('workflow','最後まで実行'); await until(async()=>(await act()).start,'the kept targets did not pass the check'); };
  // A same-origin document can have the exact same control IDs and still be a
  // different destination from the one displayed in the confirmation.
  await prepare();
  await b.goto(comboSites[1] + '/different-form-after-preview');
  await expectPageMarks(b,until,threeMarks,'the replacement form must have the same matching controls');
  await act('click', 'webStart');
  await waitStatus('確認したページが変わりました');
  assert.deepEqual(await values(b), ['', '', '']);
  assert.deepEqual(await effects(b), []);
  await act('click', 'webRowNext');
  await act('click', 'webRowPrev');
  // The same value inside means something else than what was confirmed.
  await prepare();
  await b.evaluate(() => { document.querySelector('#region option[value="N"]').textContent = '北東'; });
  await act('click', 'webStart');
  await waitStatus('プルダウンの選択肢が確認したときと変わりました');
  assert.deepEqual(await values(b), ['', '', '']);
  assert.deepEqual(await effects(b), []);
  await act('click', 'webRowNext');
  await act('click', 'webRowPrev');
  // Built again after the check, and the address changes inside the page while it runs.
  await prepare();
  await b.evaluate(() => {
    const note = document.getElementById('note');
    note.replaceWith(note.cloneNode());
    document.getElementById('item').addEventListener('input', () => { location.hash = 'changed'; history.pushState(null, '', '#again'); }, { once: true });
    // The list is emptied by the first field and filled a moment later, as towns follow a prefecture.
    const region = document.getElementById('region');
    document.getElementById('item').addEventListener('change', () => {
      region.replaceChildren();
      setTimeout(() => region.append(new Option('空欄', ''), new Option('北部', 'N')), 700);
    }, { once: true });
  });
  await act('click', 'webStart');
  await until(async () => (await act()).next, 'a replaced field or a changed address stopped the row');
  assert.deepEqual(await values(b), ['架空品A', '確認用', 'N']);
  await act('click', 'webCancel');
  await waitStatus('中止しました');
  // Two fields with the same id: never a guess.
  await b.evaluate(() => { const note = document.getElementById('note'); note.after(note.cloneNode()); });
  await act('workflow', '最後まで実行');
  await waitStatus('不備が見つかりました');
  await b.evaluate(() => document.querySelectorAll('#note')[1].remove());
  console.log('COMBO_WEB_REFIND_PASS: reload, another page, a rebuilt field and a changed address keep the targets; a double stops');

  await b.reload();
  await expectPageMarks(b,until,threeMarks,'the targets were not found again');
  await prepare();
  await b.evaluate(() => document.getElementById('item').addEventListener('input', () => { location.href = '/moved-on'; }, { once: true }));
  await act('click', 'webStart');
  await waitStatus('ページが読み込み直され、入力した値が残っていません');
  await b.waitForURL('**/moved-on');
  await b.waitForTimeout(1000);
  assert.deepEqual(await values(b), ['', '', ''], 'nothing more may be written on the next page');
  assert.equal((await act()).next, false);
  await act('workflow', 'この行をやり直す');
  await until(async () => (await act()).start, 'the row could not be prepared again');
  assert.match((await act()).preview, /この行は要確認です。もう一度実行すると、二重に/);
  assert.deepEqual(await values(b), ['', '', ''], 'nothing runs before the start');
  await act('leave');
  await waitStatus('操作設定に戻りました');
  assert.equal((await act()).pick, true);
  assert.equal((await act()).count, 3, 'the targets must stay');
  console.log('COMBO_WEB_UNKNOWN_PASS: navigation during the first field stops later fields and rows, no retry; the user goes on after a look');
  const sent = count => until(()=>sendFixture.counts().attempts===count,'the send button was not pressed: '+count);
  let c=await newScope(null,comboSites[0]+'/fictional-demo','依頼番号\nSAMPLE-001\nSAMPLE-002\n');
  await choose(c,{index:0,kind:'fill',column:'A'},'#case',1);
  await choose(c,{index:1,kind:'click'},'#submit',2);
  await c.evaluate(() => {
    window.fastRun = { events: [], marks: [] };
    const record = event => window.fastRun.events.push([event.type, performance.now()]);
    document.getElementById('case').addEventListener('input', record, { once: true });
    document.getElementById('submit').addEventListener('click', record, { once: true });
    new MutationObserver(changes => {
      for (const change of changes) for (const node of change.addedNodes) {
        const role = node.getAttribute?.('data-csvbroin-active');
        if (role) window.fastRun.marks.push(role);
      }
    }).observe(document.documentElement, { childList: true });
  });
  await runRow();
  await waitStatus('ページで結果を確認してください');
  await sent(1);
  const fast = await c.evaluate(() => window.fastRun);
  assert.deepEqual(fast.events.map(([kind]) => kind), ['input', 'click']);
  assert.deepEqual(fast.marks, [], 'fast adds no paced mark or interval');
  console.log(`COMBO_WEB_SPEED_PASS: fast, gap ${Math.round(fast.events[1][1] - fast.events[0][1])}ms, 1 clicked row`);
  assert.equal((await act()).count,2,'the targets must stay after a send');
  await waitStatus('次の行へ進みました');
  await act('workflow','1行だけ試す');
  await until(async()=>(await act()).start,'the next row did not pass the check');
  await act('leave');
  await waitStatus('操作設定に戻りました');
  assert.equal((await act()).count,2,'the targets must stay after a stop');
  assert.equal(sendFixture.counts().attempts,1);
  await runRow();
  await sent(2);
  await waitStatus('最後の行まで終わりました');
  assert.equal(await c.locator('#case').inputValue(),'SAMPLE-002');
  await c.waitForTimeout(1000);
  assert.deepEqual(sendFixture.counts(),{attempts:2,sends:0,blocked:0});
  console.log('COMBO_WEB_SEND_PASS: the send button is pressed once per started row; targets stay for the next row');

  c=await newScope(c,comboSites[1]+'/fictional-send','依頼番号\nSAMPLE-003\nSAMPLE-004\n');
  await choose(c,{index:0,kind:'fill',column:'A'},'#case',1);
  await choose(c,{index:1,kind:'click'},'#submit',2);
  await runRow();
  await until(()=>c.url().endsWith('/mock-send'),'the form did not move the page on');
  await waitStatus('ページで結果を確認してください');
  await waitStatus('次の行へ進みました');
  await c.waitForTimeout(1000);
  assert.deepEqual(sendFixture.counts(),{attempts:2,sends:1,blocked:0});
  assert.equal((await act()).count,2,'the targets must stay when the page moves on');
  await c.goto(comboSites[1]+'/fictional-send');
  await expectPageMarks(c,until,{'#case':'1','#submit':'2'},'the targets were not found again on the form');
  await runRow();
  await until(()=>sendFixture.counts().sends===2,'the next row was not sent');
  await waitStatus('最後の行まで終わりました');
  await c.waitForTimeout(1000);
  assert.deepEqual(sendFixture.counts(),{attempts:2,sends:2,blocked:0});
  console.log('COMBO_WEB_SEND_MOVE_PASS: the page moved on after the send; the row is not sent again, the next one runs on the form');

  c=await newScope(c,comboSites[0]+'/wizard-1','氏名,メモ,番号\nSAMPLE-101,memo-1,code-1\nSAMPLE-102,memo-2,code-2\nSAMPLE-103,memo-3,code-3\n');
  await verifyCombinedPages({page:c,act,choose,until,sendFixture,sites:comboSites});

  for (const [kind, scenario] of [['native', 'delayed'], ['aria', 'delayed'], ['aria', 'missing'], ['aria', 'ambiguous']]) {
    c = await newScope(c, comboSites[0] + '/completion-dialog', null);
    await verifyCombinedCompletionDialog({ page: c, act, choose, until, kind, scenario });
  }

  const searchUrl = comboSites[0] + '/search-form';
  c = await newScope(c, searchUrl, searchCsv);
  await verifyCombinedSearch({
    page: c, act, choose, until,
    reopen: async (seed = searchCsv, keep = true) => (c = await newScope(c, searchUrl, seed, keep)),
  });
}

async function verifyRows(kit) {
  const { context, newScope, rowTools, panelTools } = kit;
  let c;
  const entry=comboSites[0]+'/entry';
  c=await newScope(c,entry,'name,kind\nROW-1,N\nROW-2,S\nROW-3,OUTSIDE\nROW-4,N\nROW-5,S\n');
  await verifyCombinedRows({...rowTools,page:c});
  c=await newScope(c,entry,'name,kind\nOPEN-1,N\nOPEN-2,S\nOPEN-3,N\n');
  await verifyCombinedReopen({...rowTools,page:c});
  c=await newScope(c,comboSites[0]+'/confirm','品名\nSAME-1\nSAME-2\nSAME-3\n');
  await verifyCombinedSameWords({...rowTools,page:c});
  await verifyCombinedSameButtons({...panelTools,open:async(path,keep)=>(c=await newScope(c,comboSites[0]+path,null,keep))});
  await verifyCombinedSameFields({...panelTools,open:async(path,seed,keep)=>(c=await newScope(c,comboSites[0]+path,seed,keep))});
  await verifyCombinedValueWait({...panelTools,open:async (seed,keep,path='/find-items')=>(c=await newScope(c,comboSites[0]+path,seed,keep))});
  await verifyCombinedSlowScreens({...panelTools,open:async seed=>(c=await newScope(c,comboSites[0]+'/slow-screens',seed))});
  c=await newScope(c,comboSites[0]+'/confirm','品名\nKEPT-1\nKEPT-2\n');
  await verifyCombinedForgottenWayBack({...rowTools,page:c,reopen:async()=>(c=await newScope(c,comboSites[0]+'/confirm',null,true))});
  c=await newScope(c,comboSites[0]+'/confirm','品名\nLOST-1\nLOST-2\nLOST-3\nLOST-4\n');
  await verifyCombinedUnansweredStop({...rowTools,page:c});
  c=await newScope(c,comboSites[0]+'/entry-done','name,kind\nTAB-1,N\n');
  await verifyCombinedNewTab({...rowTools,page:c,context});
  c=await newScope(c,comboSites[0]+'/fictional-demo','依頼番号\n'+Array.from({length:25},(_,i)=>'STAY-'+(i+1)+'\n').join(''));
  await verifyCombinedManyRows({...panelTools,page:c});
  c=await newScope(c,comboSites[0]+'/fictional-demo','依頼番号\nM-1\nM-2\nOLD-3\nNG-4\nM-5\nM-6\n');
  await verifyCombinedMark({...panelTools,page:c});
  for (const how of ['open','button']) {
    c=await newScope(c,comboSites[0]+'/slow-entry','name,kind\nSLOW-1,N\nSLOW-2,S\nSLOW-3,N\n');
    await verifyCombinedMarkMoves({...rowTools,page:c,how});
  }
}

async function verifyScreens(kit) {
  const { context, grantedOrigin, shots, newScope, rowTools, panelTools } = kit;
  let c;
  const entry=comboSites[0]+'/entry';
  c=await newScope(c,entry,'name,kind\nLOOK-1,N\nLOOK-2,S\n,N\nLOOK-4,OUTSIDE\n');
  const pictures={...panelTools,context,origin:grantedOrigin,shots};
  await verifyCombinedLook({...pictures,page:c});
  c=await newScope(c,comboSites[0]+'/fields',fieldsCsv);
  await verifyCombinedFields({...pictures,page:c});
  c=await newScope(c,comboSites[0]+'/old',oldCsv);
  await verifyCombinedOldForm({...pictures,page:c});
  c=await newScope(c,comboSites[0]+'/shift',shiftCsv);
  await verifyCombinedShiftingIds({...rowTools,page:c});
  c=await newScope(c,comboSites[0]+'/old',oldCsv);
  await verifyCombinedSaved({...pictures,page:c,reopen:async(path,seed)=>(c=await newScope(c,comboSites[0]+path,seed,true))});
  await verifyCombinedSharedColumns({...panelTools,reopen:async(seed,keep)=>
    (c=await newScope(c,comboSites[0]+'/shared-fields',seed,keep))});
  c=await newScope(c,comboSites[0]+'/repeat','品名\nREPEAT-1\nREPEAT-2\n');
  await verifyCombinedRepeatedClicks({...pictures,page:c,reopen:async()=>(c=await newScope(c,comboSites[0]+'/repeat',null,true))});
  if (process.env.CSVBROIN_SHOTS) await keepCombinedShots(pictures,process.env.CSVBROIN_SHOTS);
  c=await newScope(c,comboSites[0]+'/depend','name,kind\nLOAD-1,N\nLOAD-2,S\n');
  await verifyCombinedSelfReload({...rowTools,page:c});
  c=await newScope(c,comboSites[0]+'/edit','name,kind\nEDIT-1,\n,N\n');
  await verifyCombinedBlankCells({...rowTools,page:c});
  c=await newScope(c,entry,'kind\nN\n'+'OUTSIDE\n'.repeat(1997)+'S\n');
  await verifyCombinedLongTable({...panelTools,page:c});
}

async function verifyStops(kit) {
  const { context, until, sendFixture, view, act, overlay, newScope, waitStatus, choose, values, effects, runRow } = kit;
  // Another tab with a panel of its own, to be in front while a paused run goes on.
  const b = await newScope(null, comboSites[1] + '/practice', null);
  let c;
  let generic;
  async function freshCsv(text) {
    generic=await newScope(generic,comboSites[0]+'/without-receipt',text);
  }

  const badCsv='品名,メモ,地区\nSAMPLE-001,,N\nSAMPLE-002,,OUTSIDE_OPTIONS\n';
  const startChecks=async()=>{ await act('click','webRowNext'); };
  await freshCsv(badCsv);
  await prepareCombinedInvalidCell({viewer:view,panelUrl:kit.panelUrl,page:generic,until,startChecks});
  await verifyCombinedStaleCellReturn({viewer:view,panelUrl:kit.panelUrl,until,readEffects:()=>effects(generic),
    replaceTable:async()=>{
      await act('csv','品名,メモ,地区\nREPLACEMENT,,N\nSAMPLE-002,,S\n');
      // The same headers: the table is replaced without a question.
      await until(()=>view.evaluate(panelUrl=>{
        const side=chrome.extension.getViews().find(w=>w!==window&&w.location.href===panelUrl);
        return Boolean(side?.document.getElementById('grid')?.textContent.includes('REPLACEMENT'));
      },kit.panelUrl), 'replacement CSV generation did not appear');
    },
    reopenSetup:()=>act('back') });

  await freshCsv(badCsv);
  await prepareCombinedInvalidCell({viewer:view,panelUrl:kit.panelUrl,page:generic,until,startChecks});
  await verifyCombinedWorkflowCellReturn({viewer:view,panelUrl:kit.panelUrl,until,rowNumber:2,columnNumber:3,
    readEffects:()=>effects(generic)});
  await act('back');
  assert.equal((await act()).count,1,'correcting a cell must keep the chosen target');
  const tools={view,until,act,choose,values,effects};
  const longNote='あ'.repeat(300);
  await freshCsv('品名,メモ,地区\nSAMPLE-001,'+longNote+',\n');
  await verifyCombinedLongForm({...tools,page:generic,longNote});
  const beside=await context.newPage();
  await beside.goto(comboSites[0]+'/beside');
  for (const place of ['tab','window']) {
    await freshCsv('品名,メモ,地区\nSAMPLE-001,架空,N\n');
    await verifyCombinedStay({...tools,panelUrl:kit.panelUrl,page:generic,beside,place});
  }
  await beside.close();

  // Another table loaded over chosen targets (#62).
  await freshCsv('品名,メモ,地区\nSAMPLE-001,架空,N\n');
  await choose(generic,{index:0,kind:'fill',column:'A'},'#item',1);
  await choose(generic,{index:1,kind:'fill',column:'B'},'#note',2);
  await choose(generic,{index:2,kind:'fill',column:'C'},'#region',3);
  const marked={'#item':'1','#note':'2','#region':'3'};
  const load=async(text,shown)=>{
    await until(async()=>(await act())?.pick,'the steps are not open for another table');
    await act('csv',text);
    await until(async()=>shown(await act()),'the other table did not arrive');
  };
  const ran=async expected=>{
    await runRow();
    await waitStatus('最後の行まで終わりました');
    assert.deepEqual(await values(generic),expected);
  };
  await load('品名,メモ,地区\nSAMPLE-002,別の架空,S\n',state=>state.values.includes('SAMPLE-002'));
  assert.equal((await act()).ask,'','the same headers must not ask');
  await act('back');
  assert.equal((await act()).count,3);
  await ran(['SAMPLE-002','別の架空','S']);
  const moved='地区,備考,品名\nN,使わない,SAMPLE-003\n';
  await load(moved,state=>state.ask.includes('手順と対象を残しますか'));
  assert((await act()).values.includes('SAMPLE-002'),'nothing changes before the answer');
  assert.match((await act()).ask,/^保存していない実行結果は消えます。/,'the results of the run before are told in the same question');
  await act('click','webReplaceCancel');
  assert((await act()).values.includes('SAMPLE-002'));
  await act('back');
  assert.equal((await act()).count,3);
  await load(moved,state=>state.ask.includes('手順と対象を残しますか'));
  await act('click','webReplaceKeep');
  await act('back');
  await waitStatus('列を2件割り当て直しました。列を選び直す手順：2。');
  await expectPageMarks(generic,until,marked,'keeping the steps must keep the marks');
  await act('step',{index:1,kind:'fill'});
  await act('workflow','この手順を削除');
  // Each field gets the value of the column with its own header; the memo field is not written.
  await ran(['SAMPLE-003','別の架空','N']);
  const written=(await effects(generic)).length;
  await load('別の列,もう一つ\n1,2\n',state=>state.ask.includes('手順と対象を残しますか'));
  await act('click','webReplaceClear');
  await act('back');
  await waitStatus('すべて消しました');
  assert.equal((await act()).count,0);
  await expectPageMarks(generic,until,{},'removing everything must remove the marks');
  assert.equal(await overlay(generic),false);
  assert.equal((await effects(generic)).length,written);
  console.log('COMBO_WEB_RELOAD_PASS: same headers run at once; other headers keep by name or remove everything');

  // The new intervals must preserve the same cancellation and no-resend rules as the fast path.
  const acceptedBeforePacing = sendFixture.accepted().length;
  const paceCsv = '依頼番号,架空の照合番号\nPACE-1,CHECK-1\nPACE-2,CHECK-2\n';
  async function preparePacedForm() {
    c = await newScope(c, comboSites[0] + '/fictional-demo', paceCsv);
    await choose(c, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
    await choose(c, { index: 1, kind: 'fill', column: 'B' }, '#attempt', 2);
    await choose(c, { index: 2, kind: 'click' }, '#submit', 3);
  }
  async function startPacedRun(mode = '1行だけ試す', speed = 'slow', options = {}) {
    await act('workflow', mode);
    await until(async () => (await act()).start, 'the paced form did not pass the check');
    await act('configure', { webSpeed: speed, ...options });
    await act('click', 'webStart');
  }
  const pacedMark = (role, step) => c.locator(`[data-csvbroin-active="${role}"] [data-mark="${step}"]`);
  await preparePacedForm();
  await startPacedRun();
  await pacedMark('input', 1).waitFor();
  await act('click', 'webCancel');
  await waitStatus('中止しました');
  await pacedMark('input', 1).waitFor({ state: 'detached' });
  // The full pacing interval must pass without the queued next operation starting.
  await c.waitForTimeout(1600);
  assert.equal(await c.locator('#case').inputValue(), 'PACE-1');
  assert.equal(await c.locator('#attempt').inputValue(), '');

  for (const change of ['replace', 'submit-method']) {
    await preparePacedForm();
    await startPacedRun();
    await pacedMark('click', 3).waitFor();
    await c.evaluate(change => {
      const button = document.getElementById('submit');
      if (change === 'replace') button.replaceWith(button.cloneNode(true));
      else button.formMethod = 'get';
    }, change);
    await waitStatus('操作対象が変わりました');
  }

  await preparePacedForm();
  await startPacedRun();
  await pacedMark('click', 3).waitFor();
  await c.reload();
  await waitStatus('確認したページが変わりました');
  assert.equal(await c.locator('#case').inputValue(), '');
  assert.equal(await c.locator('#attempt').inputValue(), '');
  assert.deepEqual(sendFixture.accepted().slice(acceptedBeforePacing), []);

  await preparePacedForm();
  await act('configure', { webMark: '現れない受付番号', webMarkSeconds: '1' });
  await startPacedRun('最後まで実行', 'normal');
  await waitStatus('目印の文字が出ませんでした');
  assert.match((await act()).result, /要確認/);
  assert.deepEqual(sendFixture.accepted().slice(acceptedBeforePacing), ['PACE-1']);
  await act('configure', { webMark: '' });
  // Starting from row 1 again must still skip the row with an unconfirmed result.
  await act('click', 'webRowNext');
  await act('click', 'webRowPrev');
  await startPacedRun('最後まで実行', 'normal');
  await waitStatus('最後の行まで終わりました');
  assert.deepEqual(sendFixture.accepted().slice(acceptedBeforePacing), ['PACE-1', 'PACE-2']);
  console.log('COMBO_WEB_SPEED_STOP_PASS: cancelled input, replaced click target, changed document, and a row with an unconfirmed result was not sent again');

  for (const condition of ['steps', 'rows', 'speed-input', 'speed-click', 'confirm', 'cancel', 'ambiguous']) {
    const from = sendFixture.accepted().length;
    const first = 'PAUSE-' + condition + '-1', second = 'PAUSE-' + condition + '-2';
    const received = () => sendFixture.accepted().slice(from);
    c = await newScope(c, comboSites[0] + '/fictional-demo', '依頼番号,照合番号\n' + first + ',CHECK-1\n' + second + ',CHECK-2\n');
    await choose(c, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
    await choose(c, { index: 1, kind: 'click' }, '#submit', 2);
    const waitsBetweenSteps = ['steps', 'cancel', 'ambiguous'].includes(condition);
    if (waitsBetweenSteps) await act('wait', { mode: 'appear', text: '一時停止試験の合図', seconds: 15 });
    if (condition !== 'rows') await choose(c, { index: waitsBetweenSteps ? 3 : 2, kind: 'fill', column: 'B' }, '#attempt', 3);
    await c.evaluate(condition => {
      const field = document.getElementById('case');
      window.pauseWrites = [];
      document.querySelector('form').addEventListener('input', event => window.pauseWrites.push(event.target.value));
      if (condition === 'confirm') document.getElementById('submit').onclick = () => confirm('架空登録を送信しますか');
      if (condition === 'rows') document.querySelector('form').addEventListener('submit', () => { field.hidden = true; }, { once: true });
    }, condition);
    const allRows = ['rows', 'cancel', 'ambiguous'].includes(condition);
    const dialog = condition === 'confirm' ? c.waitForEvent('dialog') : null;
    await startPacedRun(allRows ? '最後まで実行' : '1行だけ試す', condition.startsWith('speed') ? 'slow' : 'fast',
      condition === 'ambiguous' ? { webOnward: true } : {});
    if (dialog) {
      const prompt = await dialog;
      try {
        assert.equal(prompt.type(), 'confirm');
        await waitStatus('Chrome の確認への応答を待っています');
        await act('click', 'webPauseRun');
        await waitStatus('一時停止待ち');
        assert.match((await act()).status, /Chrome の確認への応答/);
        assert.deepEqual(received(), []);
      } finally { await prompt.accept(); }
    } else {
      if (condition === 'rows') await waitStatus('2／2行目・最初の対象');
      else if (condition === 'speed-input') await pacedMark('input', 1).waitFor();
      else if (condition === 'speed-click') await pacedMark('click', 2).waitFor();
      else await waitStatus('（待機）：');
      await act('click', 'webPauseRun');
      await waitStatus('一時停止待ち');
      if (condition === 'rows') await c.evaluate(() => { document.getElementById('case').hidden = false; });
      if (waitsBetweenSteps) await c.evaluate(() => document.body.append('一時停止試験の合図'));
    }
    await waitStatus('一時停止中');
    const beforeSubmit = condition.startsWith('speed');
    if (!beforeSubmit) await until(() => received().length === 1, 'the current submit must finish before pausing');
    assert.deepEqual(received(), beforeSubmit ? [] : [first]);
    assert.deepEqual(await c.evaluate(() => window.pauseWrites), [first]);
    assert.equal(await c.locator('#attempt').inputValue(), '');

    if (condition === 'cancel') {
      await act('click', 'webCancel');
      await waitStatus('中止しました');
      assert.match((await act()).result, /要確認1/);
      assert.deepEqual(await c.evaluate(() => window.pauseWrites), [first]);
      assert.deepEqual(received(), [first]);
      await startPacedRun('次の行から続ける', 'fast');
    } else {
      if (condition === 'ambiguous') await c.evaluate(() => {
        const field = document.getElementById('attempt');
        field.after(field.cloneNode());
      });
      if (condition === 'rows') await b.bringToFront();
      await act('click', 'webResumeRun');
    }
    if (condition === 'ambiguous') {
      await waitStatus('複数');
      assert.match((await act()).result, /要確認1/);
      assert.deepEqual(await c.evaluate(() => window.pauseWrites), [first]);
      assert.deepEqual(received(), [first]);
      await c.evaluate(() => document.querySelectorAll('#attempt')[1].remove());
      await startPacedRun('次の行から続ける', 'fast');
    }
    await waitStatus(allRows ? '最後の行まで終わりました' : '次の行へ進みました');
    await until(() => received().length >= (allRows ? 2 : 1), 'the resumed row did not reach the fictional form');
    assert.deepEqual(received(), allRows ? [first, second] : [first]);
    assert.deepEqual(await c.evaluate(() => window.pauseWrites),
      allRows ? condition === 'rows' ? [first, second] : [first, second, 'CHECK-2'] : [first, 'CHECK-1']);
    console.log('COMBO_WEB_PAUSE_PASS: ' + condition + ', received ' + received().length);
  }

  for (const condition of ['wait', 'between', 'confirm', 'confirm-ok', 'confirm-dismiss']) {
    const from = sendFixture.accepted().length;
    const first = 'STOP-' + condition + '-1', second = 'STOP-' + condition + '-2';
    const received = () => sendFixture.accepted().slice(from);
    c = await newScope(c, comboSites[0] + '/fictional-demo', '依頼番号,照合番号\n' + first + ',CHECK-1\n' + second + ',CHECK-2\n');
    await choose(c, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
    if (condition === 'wait') await act('wait', { mode: 'appear', text: '実行を続ける合図', seconds: 15 });
    await choose(c, { index: condition === 'wait' ? 2 : 1, kind: 'click' }, '#submit', 2);
    if (condition.startsWith('confirm')) await choose(c, { index: 2, kind: 'fill', column: 'B' }, '#attempt', 3);
    await c.evaluate(condition => {
      const field = document.getElementById('case');
      if (condition.startsWith('confirm')) document.getElementById('submit').onclick = () =>
        !field.value.endsWith('-1') || confirm('架空登録を送信しますか');
      if (condition === 'between') document.querySelector('form').addEventListener('submit', () => { field.hidden = true; }, { once:true });
    }, condition);

    const dialog = condition.startsWith('confirm') ? c.waitForEvent('dialog') : null;
    if (condition === 'confirm-ok' || condition === 'confirm-dismiss') {
      await startPacedRun('1行だけ試す', 'fast');
      const prompt = await dialog;
      try {
        assert.equal(prompt.type(), 'confirm');
        assert.equal(prompt.message(), '架空登録を送信しますか');
        await waitStatus('Chrome の確認への応答を待っています');
        assert.deepEqual(received(), []);
      } finally {
        if (condition === 'confirm-ok') await prompt.accept();
        else await prompt.dismiss();
      }
      if (condition === 'confirm-ok') {
        await waitStatus('次の行へ進みました');
        assert.equal(await c.locator('#attempt').inputValue(), 'CHECK-1');
        assert.deepEqual(received(), [first]);
      } else {
        await waitStatus('Chrome の確認でキャンセルされました').catch(async error => {
          throw Error(error.message + ' / ' + (await act()).status);
        });
        assert.deepEqual(received(), []);
        assert.equal(await c.locator('#attempt').inputValue(), '', 'no later step after dismissing confirm');
        assert.match((await act()).result, /要確認1/);
        await startPacedRun('次の行から続ける', 'fast');
        await waitStatus('最後の行まで終わりました');
        assert.deepEqual(received(), [second]);
      }
      console.log('COMBO_WEB_CONFIRM_PASS: ' + condition + ', received ' + received().length);
      continue;
    }
    await startPacedRun('最後まで実行', 'fast');
    if (dialog) {
      const prompt = await dialog;
      try {
        assert.equal(prompt.type(), 'confirm');
        await waitStatus('Chrome の確認への応答を待っています');
        await act('click', 'webCancel');
        await waitStatus('中止しました');
        assert.match((await act()).result, /要確認/);
        assert.deepEqual(received(), []);
      } finally { await prompt.accept(); }
      await until(() => received().length === 1, 'the original click did not reach the fictional form');
      assert.equal(await c.locator('#attempt').inputValue(), '', 'no input after the interrupted click');
    } else {
      if (condition === 'wait') {
        await waitStatus('（待機）：');
      } else {
        await waitStatus('2／2行目・最初の対象');
      }
      await act('click', 'webCancel');
      await waitStatus('中止しました');
      assert.deepEqual(received(), condition === 'wait' ? [] : [first]);
      assert.equal(await c.locator('#case').inputValue(), first);
      if (condition === 'wait') assert.match((await act()).result, /要確認/);
    }
    assert.match((await act()).status, /(?:2行目|この行)から続けられます/);
    await c.evaluate(condition => {
      if (condition === 'wait') document.body.append('実行を続ける合図');
      if (condition === 'between') document.getElementById('case').hidden = false;
    }, condition);
    await startPacedRun('次の行から続ける', 'fast');
    await waitStatus('最後の行まで終わりました');
    assert.deepEqual(received(), condition === 'wait' ? [second] : [first, second]);
    console.log('COMBO_WEB_HALT_RESUME_PASS: ' + condition + ', resumed at row 2, received ' + received().length);
  }

  const beforeTimeout = sendFixture.accepted().length;
  const afterTimeout = () => sendFixture.accepted().slice(beforeTimeout);
  c = await newScope(c, comboSites[0] + '/fictional-demo', '依頼番号,照合番号\nTIMEOUT-1,CHECK-1\nTIMEOUT-2,CHECK-2\n');
  await act('drop-halt-reply');
  await choose(c, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(c, { index: 1, kind: 'click' }, '#submit', 2);
  await act('wait', { mode: 'appear', text: '中止試験の続行の合図', seconds: 30 });
  await choose(c, { index: 3, kind: 'fill', column: 'B' }, '#attempt', 3);
  await startPacedRun('最後まで実行', 'fast');
  await waitStatus('（待機）：');
  await until(() => afterTimeout().length===1, 'first timeout test row did not reach the fictional form');
  await act('click', 'webCancel');
  await waitStatus('中止の応答がありません');
  assert.match((await act()).status, /2行目から続けられます/);
  assert.match((await act()).result, /要確認1/);
  assert.equal(await c.locator('#attempt').inputValue(), '');
  assert.deepEqual(afterTimeout(), ['TIMEOUT-1']);
  await c.evaluate(() => document.body.append('中止試験の続行の合図'));
  await act('workflow', '次の行から続ける');
  await until(async () => (await act()).start, 'the next row did not pass preflight on the new port');
  assert.match((await act()).preview, /2行目/);
  assert.deepEqual(afterTimeout(), ['TIMEOUT-1']);
  await act('click', 'webStart');
  await waitStatus('最後の行まで終わりました');
  assert.deepEqual(afterTimeout(), ['TIMEOUT-1', 'TIMEOUT-2']);
  assert.match((await act()).result, /要確認1/);
  console.log('COMBO_WEB_HALT_TIMEOUT_PASS: row 1 kept for review; row 2 preflight on a new port; each row received once');
  await Promise.all([generic.close(), c.close(), b.close()]);
}
