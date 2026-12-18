import { verifyCombinedToolbarEntry } from './combined-entry.mjs';
import { openCombinedToolbar } from './combined-toolbar-scope.mjs';
import assert from 'node:assert/strict';
import { verifyCombinedWorkflowUi, verifyCombinedReselection, verifyCombinedEscape, verifyCombinedStay, verifyCombinedLongForm, prepareCombinedInvalidCell, verifyCombinedStaleCellReturn,
  verifyCombinedWorkflowCellReturn, verifyCombinedManualHandoff, readPageMarks, expectPageMarks } from './combined-final-ui.mjs';
export const comboSites = ['http://combo-a.csvbroin.invalid', 'https://combo-b.csvbroin.invalid'];
export const comboFixture = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' +
  '<form id="fictional" method="post" action="/never-submit"><label>品名 <input id="item"></label><label>メモ <textarea id="note"></textarea></label>' +
  '<label>地区 <select id="region"><option value="">空欄</option><option value="N">北</option><option value="S">南</option></select></label>' +
  '<input id="pass" type="password" autocomplete="current-password"><button id="manual-submit" type="submit">送信禁止</button>' +
  '<script>window.comboEvents=[];const f=document.getElementById("fictional");' +
  'for(const t of ["input","change","submit","click","dblclick"]) f.addEventListener(t,e=>{' +
  'window.comboEvents.push([t,e.target.id]);if(t==="submit") e.preventDefault();});</script>';

export async function verifyComboWeb({ context, ungrantedViewer, grantedOrigin, csv, until, receiptFixture }) {
  const a = await context.newPage();
  let b = await context.newPage();
  await a.goto(comboSites[0] + '/practice');
  await b.goto(comboSites[1] + '/practice');
  const original = await a.evaluate(() => window.comboEvents);
  assert.deepEqual(original, []);
  const view = await context.newPage();
  await view.goto(grantedOrigin + 'panel.html');
  const locked = await openCombinedToolbar({ context, viewer: ungrantedViewer, locator: view, page: a, until });
  let panelUrl;
  const panelAct = (viewer, url, op='state', value) => viewer.evaluate(({ url, op, value }) => {
    const list = chrome.extension.getViews().filter(v => v !== window && v.location.href === url);
    if (list.length !== 1 || list[0].document.readyState !== 'complete') return null;
    const panel = list[0], el = id => panel.document.getElementById(id);
    const click = id => {
      if (!el(id) || el(id).disabled || !el(id).getClientRects().length) throw Error('unavailable Web control: ' + id);
      el(id).click();
    };
    if (op === 'click') click(value);
    else if (op === 'configure') {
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
          const select=rows()[value.index].querySelector('select');
          if (!select.selectedOptions[0]?.textContent.startsWith(value.column+'列')) throw Error('unexpected column');
        }
      }
    } else if (op==='pick') {
      const row=el('webPane').querySelectorAll('.workflow-step')[panel.csvbroinRow];
      const button=value ? el('webReceiptTargets').querySelector('[data-receipt-target="'+value+'"] button') :
        row?.querySelector('[data-workflow-pick]');
      // A row that was just added is already waiting for its click.
      const waiting=!value && row && [...row.querySelectorAll('button')].some(x=>x.textContent==='対象選択を取り消す');
      if (!waiting) {
        if (!button || button.disabled || !button.getClientRects().length) throw Error('target picker unavailable: ' + value);
        button.click();
      }
    } else if (op==='workflow') {
      const row=el('webPane').querySelectorAll('.workflow-step')[panel.csvbroinRow];
      const button=value==='この手順を削除' ? row?.querySelector('[data-workflow-delete]') :
        [...el('webPane').querySelectorAll('.workflow-ui button')].find(node=>node.textContent===value);
      if (!button || button.disabled) throw Error('workflow control unavailable: ' + value);
      button.click();
    } else if (op==='column') {
      const select=el('webPane').querySelectorAll('.workflow-step')[value.index]?.querySelector('select');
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
      if (!el('webPane').hidden) click('webTable');
      el('importBox').open = true;
      const dt = new panel.DataTransfer();
      dt.items.add(new panel.File([value], 'combo-fixture.csv', { type: 'text/csv' }));
      el('sourceFile').files = dt.files;
      el('sourceFile').dispatchEvent(new panel.Event('change', { bubbles: true }));
    }
    return { data: el('dataStatus').textContent, status: el('webStatus').textContent,
      pickStatus: el('webPane').querySelector('[data-workflow-pick-status]')?.textContent ?? '',
      count: [...el('webPane').querySelectorAll('button[data-workflow-selected]'), ...el('webReceiptTargets').children]
        .filter(node => /印[0-9]/.test(node.textContent)).length,
      receipt: [...el('webReceiptTargets').children].map(node => node.firstChild.textContent),
      mode: el('webRegisterMode').value, modes: [...el('webRegisterMode').options].map(option => option.value),
      // Settings that are really on screen.
      settings: ['webKeyColumn','webFinalText','webRegisterMode','webReceiptTargets','webRegisterConsent','webVerifyReceipt','webRange']
        .filter(id => el(id).getClientRects().length)
        .concat(el('webPane').querySelector('[data-workflow-column]') ? ['column'] : []),
      preview: el('webPreview').hidden ? '' : el('webPreview').textContent,
      start: !el('webStart').disabled, next: !el('webNext').disabled,
      pick: [...el('webPane').querySelectorAll('[data-workflow-pick],[data-receipt-target] button')].some(
        button => !button.disabled && button.getClientRects().length) };
  }, { url, op, value });
  const act = (op, value) => panelAct(view, panelUrl, op, value);
  const overlay = page => page.evaluate(() => [...document.documentElement.children].some(
    el => el.style?.cursor === 'crosshair'));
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

  // Each new scenario receives a native panel only through Chrome's actual
  // toolbar event on its own synthetic tab, never the global panel or a fake
  // navigation into an extension document. It cannot reuse a different tab's data.
  async function scope(page, seed=null) {
    ({url:panelUrl}=await openCombinedToolbar({context,viewer:view,page,until}));
    await until(async()=>Boolean(await act()), 'exact tab-scoped native panel unavailable');
    if (seed!==null) {
      await act('csv',seed);
      await until(async()=>(await act())?.data.includes('表を作成'),'tab-scoped table did not load');
    }
    await act('back');
    return page;
  }
  async function newScope(previous,url,seed=csv) {
    if(previous && !previous.isClosed()) await previous.close();
    const page=await context.newPage();
    await page.goto(url);
    return scope(page,seed);
  }
  async function contextStopped(page,reason) {
    // Chrome may close a tab-specific panel after the target changes. If it
    // leaves that exact native document alive, its existing start must stop.
    await until(async()=>{
      const state=await act();
      return !await overlay(page) &&
        (state ? !state.start && state.status.includes(reason) : true);
    },'old tab-scoped preparation remained live after context changed');
  }
  if (receiptFixture) {
    const first=await newScope(null,comboSites[0]+'/fictional-demo',null);
    await verifyCombinedWorkflowUi({ viewer:view, panelUrl, page:first, until, buttonSelector:'#next',
      rejectedSelector:'#submit', scrollSelector:'#deep', readEffects:async() => [
        ...((await first.locator('#details').textContent()) ? ['click'] : []),
        ...(receiptFixture.counts().attempts || receiptFixture.counts().blocked ? ['register'] : []),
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
    await until(async()=>(await act())?.status.includes('指定した操作が終了'),'CSV-free workflow did not finish');
    assert.equal(await first.locator('#details').textContent(),'詳細');
    assert(await first.evaluate(()=>scrollY>0));
    // A scroll event can arrive after the marks are back, so only the click is judged here.
    const operated=(await first.evaluate(()=>window.marksAtOperation)).filter(([type])=>type==='click');
    assert(operated.length && operated.every(([,marks])=>marks===0),'a mark was on the page during an operation: '+JSON.stringify(operated));
    await expectPageMarks(first,until,{'#next':'1','#deep':'2'},'the chosen targets are not marked again after the run');
    assert.deepEqual(receiptFixture.counts(),{attempts:0,accepted:0,duplicates:0,blocked:0});
    assert.deepEqual((await act()).settings,[]);
    await first.close();
    console.log('COMBO_WEB_ACTIONS_PASS: choose, click and scroll once with no CSV; no registration');
    const again=await newScope(null,comboSites[0]+'/fictional-demo','依頼番号,メモ\nSAMPLE-003,架空\n');
    await verifyCombinedReselection({viewer:view,panelUrl,page:again,until,act});
    assert.deepEqual(receiptFixture.counts(),{attempts:0,accepted:0,duplicates:0,blocked:0});
    await again.close();
    const paused=await newScope(null,comboSites[0]+'/fictional-demo',null);
    await verifyCombinedEscape({viewer:view,panelUrl,page:paused,until});
    assert.deepEqual(receiptFixture.counts(),{attempts:0,accepted:0,duplicates:0,blocked:0});
    await paused.close();
  }
  await scope(a,csv);

  const waitStatus = text => until(async () => (await act())?.status.includes(text), 'Web state: ' + text);
  // A step is { index, kind, column }; a receipt target is only its name.
  async function choose(page, setting, selector, count, double = false) {
    await page.bringToFront();
    if (typeof setting === 'string') await act('pick', setting);
    else {
      await act('step', setting);
      await act('pick');
    }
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
    await act('configure', { webRange: 'all' });
    await act('workflow', '実行');
    await until(async () => (await act()).start, 'all-field preflight did not pass');
  }
  const values = page => page.evaluate(() => ['item', 'note', 'region'].map(id => document.getElementById(id).value));
  const effects = page => page.evaluate(() => window.comboEvents);
  await a.bringToFront();
  await act('step', { index: 0, kind: 'fill', column: 'A' });
  await act('pick');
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
  await b.goto(comboSites[1] + '/another-document');
  await contextStopped(b,'ページが移動したか、読み込み直された');
  assert.deepEqual(await effects(b), []);
  assert.deepEqual(await values(b), ['', '', '']);

  b=await newScope(b,comboSites[1]+'/another-document');
  await mapThree(b);
  await b.evaluate(() => { const note = document.getElementById('note'); note.replaceWith(note.cloneNode()); });
  await act('click', 'webStart');
  await waitStatus('対象欄が重複・置換');
  assert.deepEqual(await values(b), ['', '', '']);
  assert.deepEqual(await effects(b), []);
  console.log('COMBO_WEB_SCOPE_PASS: another document, or a replaced mapped field, writes nothing');

  await mapThree(b);
  await b.evaluate(() => document.getElementById('item').addEventListener('input', () => { location.hash = 'changed'; }, { once: true }));
  await act('click', 'webStart');
  await waitStatus('入力結果を確認できない');
  assert.deepEqual(await effects(b), [['input', 'item']]);
  assert.deepEqual(await values(b), ['架空品A', '', '']);
  assert.equal((await act()).next, false);
  assert.equal((await act()).pick, false);
  console.log('COMBO_WEB_UNKNOWN_PASS: navigation during the first field stops later fields and rows, no retry');
  if (!receiptFixture) return;
  let c;
  async function setupReceipt(host,key,mode) {
    c=await newScope(c,host+'/fictional-demo','依頼番号\n'+key+'\n');
    await choose(c,{index:0,kind:'fill',column:'A'},'#case',1);
    await choose(c,{index:1,kind:'register'},'#submit',2);
    assert((await act()).receipt.every(text=>text.endsWith('未指定')));
    for (const [i,role,selector] of [[3,'key','#key'],[4,'receipt','#receipt'],[5,'state','#final'],[6,'nonce','#attempt'],[7,'echo','#echo']])
      await choose(c,role,selector,i);
    const shown=await act();
    assert.deepEqual([shown.mode,shown.modes],['manual',['manual','auto']]);
    assert.deepEqual(shown.receipt.map(text=>text.split('：')[1]),[3,4,5,6,7].map(mark=>'指定済み（印'+mark+'）'));
    assert.deepEqual(shown.settings,['webKeyColumn','webFinalText','webRegisterMode','webReceiptTargets','webRange']);
    await act('configure',{webRegisterMode:mode,webFinalText:'受付確定'});
    await act('workflow','実行');
    await until(async()=>(await act()).start,'receipt setup not ready');
    const before=receiptFixture.counts().attempts;
    await act('click','webStart'); // No consent: click/input must not run.
    await waitStatus('チェックしてください');
    assert.equal(await c.locator('#case').inputValue(),'');
    assert.equal(receiptFixture.counts().attempts,before);
    await act('configure',{webRegisterConsent:true});
    return before;
  }
  let before=await setupReceipt(comboSites[0],'SAMPLE-001','manual');
  await act('click','webStart');
  await waitStatus('登録ボタンを1回');
  assert.equal(receiptFixture.counts().attempts,before);
  await c.locator('#submit').click();
  await c.waitForFunction(()=>document.querySelector('#final').textContent==='受付確定');
  await act('click','webVerifyReceipt');
  await waitStatus('今回の確定受付を確認');
  assert.deepEqual(receiptFixture.counts(),{attempts:1,accepted:1,duplicates:0,blocked:0});
  before=await setupReceipt(comboSites[1],'SAMPLE-002','auto');
  await act('click','webStart');
  await waitStatus('今回の確定受付を確認');
  assert.equal(receiptFixture.counts().attempts,before+1);
  assert.equal(await c.locator('#key').textContent(),'SAMPLE-002');
  for (const fault of ['BASE_TARGET','DUPLICATE_ATTEMPT_NAME','DETACHED_INPUT']) {
    const n=await setupReceipt(comboSites[0],'SAMPLE-003','auto');
    await c.evaluate(fault=>{
      if (fault==='BASE_TARGET') {
        const base=document.createElement('base'); base.target='_blank'; document.head.append(base);
      } else if (fault==='DUPLICATE_ATTEMPT_NAME') {
        const extra=document.createElement('input'); extra.name='attempt'; document.querySelector('#practice').append(extra);
      } else {
        const form=document.createElement('form'); form.id='unrelated'; document.body.append(form);
        document.querySelector('#case').setAttribute('form','unrelated');
      }
    },fault);
    await act('click','webStart');
    await until(async()=>!((await act()).start)&&!((await act()).next)&&
      /停止|入力していません/.test((await act()).status),'unsafe form change was not blocked: '+fault);
    assert.equal(receiptFixture.counts().attempts,n,'unexpected registration after '+fault);
    assert.equal(await c.locator('#case').inputValue(),'','data must not be written after '+fault);
  }
  before=await setupReceipt(comboSites[1],'SAMPLE-002','auto');
  // Fixtures simulate a duplicate (409). Then fabricate the correct row key on
  // screen with a wrong attempt, mimicking a foreign response in the same document.
  await c.evaluate(()=>{
    document.querySelector('#practice').addEventListener('submit',()=>setTimeout(()=>{
      document.querySelector('#key').textContent='SAMPLE-002';
      document.querySelector('#receipt').textContent='OLD-1';
      document.querySelector('#echo').textContent='wrong-attempt';
      document.querySelector('#final').textContent='受付確定';
    },0),{once:true});
  });
  await act('click','webStart');
  await waitStatus('結果を確認できない');
  assert.deepEqual(receiptFixture.counts(),{attempts:before+1,accepted:2,duplicates:1,blocked:0});
  assert.equal((await act()).next,false); assert.equal((await act()).start,false);
  assert.equal(await c.locator('#receipt').textContent(),'OLD-1');
  console.log('COMBO_WEB_RECEIPTS_PASS: two hosts, manual/explicit auto, unsafe form changes and wrong receipt stop without resend');
  // A deleted registration step leaves nothing behind: no setting, no mark, no effect.
  const counts=receiptFixture.counts();
  c=await newScope(c,comboSites[0]+'/fictional-demo','依頼番号\nSAMPLE-003\n');
  await choose(c,{index:0,kind:'fill',column:'A'},'#case',1);
  await choose(c,{index:1,kind:'register'},'#submit',2);
  for (const [i,role,selector] of [[3,'key','#key'],[4,'nonce','#attempt'],[5,'echo','#echo']]) await choose(c,role,selector,i);
  await act('configure',{webRegisterMode:'auto'});
  await act('step',{index:1});
  await act('workflow','この手順を削除');
  await expectPageMarks(c,until,{'#case':'1'},'the deleted registration left marks on the page');
  const left=await act();
  assert.deepEqual(left.settings,['webRegisterMode','webRange'],'registration settings stayed on screen');
  assert.deepEqual([left.mode,left.modes],['none',['none','handoff']],'the former automatic mode must not survive');
  await act('workflow','実行');
  await until(async()=>(await act()).start,'input after deleting the registration was not ready');
  await act('click','webStart');
  await waitStatus('指定した各行を転記');
  assert.equal(await c.locator('#case').inputValue(),'SAMPLE-003');
  assert.equal(await c.locator('#attempt').inputValue(),'');
  assert.deepEqual(receiptFixture.counts(),counts);
  console.log('COMBO_WEB_REGISTER_REMOVED_PASS: deleting the step removes its receipt targets, marks and settings; input only, no registration');

  c=await newScope(c,comboSites[0]+'/fictional-demo','依頼番号\nSAMPLE-003\n');
  await choose(c,{index:0,kind:'fill',column:'A'},'#case',1);
  await choose(c,{index:1,kind:'click'},'#next',2);
  await act('configure',{webRegisterMode:'handoff'});
  await act('workflow','実行');
  await waitStatus('クリック、スクロール、登録の手順を外してください');
  assert.equal(await c.locator('#case').inputValue(),'');
  assert.equal(await c.locator('#details').textContent(),'');
  assert(!(await act()).start);
  console.log('COMBO_WEB_HANDOFF_GUARD_PASS: no implicit click with registration handoff');

  // Reuse the same isolated Windows browser and take the no-receipt path
  // through a real (mocked) site's button as the human, not the extension.
  let generic;
  const demoInput = '品名\nSAMPLE-003\n';
  async function freshCsv(text) {
    generic=await newScope(generic,comboSites[0]+'/without-receipt',text);
  }
  await freshCsv(demoInput);
  await choose(generic,{index:0,kind:'fill',column:'A'},'#item',1);
  await act('configure',{webRegisterMode:'handoff'});
  await act('workflow','実行');
  await until(async()=>(await act())?.start, 'handoff without evidence not ready');
  await verifyCombinedManualHandoff({ viewer:view, panelUrl, page:generic, until,
    registrationSelector:'#manual-submit',inputSelector:'#item',preparedValue:'SAMPLE-003',
    readRegistrationCount:async()=>(await effects(generic)).filter(([type])=>type==='submit').length });
  assert.equal((await effects(generic)).filter(([type])=>type==='submit').length,1);

  // No correlated acknowledgment configured: automatic mode refuses
  // before writing or submitting on the same ordinary form.
  await freshCsv(demoInput);
  await choose(generic,{index:0,kind:'fill',column:'A'},'#item',1);
  await choose(generic,{index:1,kind:'register'},'#manual-submit',2);
  await act('configure',{webRegisterMode:'auto'});
  await act('workflow','実行');
  await until(async()=>(await act())?.status.includes('正式な試行キーの入力/応答欄') && !(await act())?.start,
    'automatic registration without evidence was not refused');
  assert.deepEqual(await effects(generic), []);
  assert.equal(await generic.locator('#item').inputValue(),'');
  console.log('COMBO_FINAL_AUTO_REFUSAL_PASS: unconfigured receipt cannot auto-register the same ordinary form');

  const badCsv='品名,メモ,地区\nSAMPLE-001,,N\nSAMPLE-002,,OUTSIDE_OPTIONS\n';
  const startChecks=async()=>{ await act('configure',{webRange:'all'}); };
  await freshCsv(badCsv);
  await prepareCombinedInvalidCell({viewer:view,panelUrl,page:generic,until,startChecks});
  await verifyCombinedStaleCellReturn({viewer:view,panelUrl,until,readEffects:()=>effects(generic),
    replaceTable:async()=>{
      await act('csv','品名,メモ,地区\nREPLACEMENT,,N\nSAMPLE-002,,S\n');
      await until(()=>view.evaluate(panelUrl=>{
        const side=chrome.extension.getViews().find(w=>w!==window&&w.location.href===panelUrl);
        return Boolean(side?.document.getElementById('confirm')?.open &&
          side.document.getElementById('accept')?.textContent==='入れ替える');
      },panelUrl), 'replacement CSV confirmation was not shown');
      await act('click','accept');
      await until(()=>view.evaluate(panelUrl=>{
        const side=chrome.extension.getViews().find(w=>w!==window&&w.location.href===panelUrl);
        return Boolean(side?.document.getElementById('grid')?.textContent.includes('REPLACEMENT'));
      },panelUrl), 'replacement CSV generation did not appear');
    },
    reopenSetup:()=>act('back') });

  await freshCsv(badCsv);
  await prepareCombinedInvalidCell({viewer:view,panelUrl,page:generic,until,startChecks});
  await verifyCombinedWorkflowCellReturn({viewer:view,panelUrl,until,rowNumber:2,columnNumber:3,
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
    await verifyCombinedStay({...tools,panelUrl,page:generic,beside,place});
  }
  await beside.close();
  await Promise.all([generic.close(), c.close(), b.close(), a.close(), view.close()]);
}
