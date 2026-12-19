import { batchDataRows, focusWebDataCell, scenarioTableView, setWebReplace, webMoveRow, webRowInfo } from './data.mjs';
import { compareTables } from './web-reload.mjs';
import { locateWebPreflightIssue, webCellReturnPosition } from './web-preflight.mjs';
import { createBatch } from './batch-state.mjs';
import { acceptTargetName, acceptTargetShape, targetNameAllowed } from './web-target-name.mjs';

const $ = id => document.getElementById(id);
const scheme = { origins: ['http://*/*', 'https://*/*'] };
const tabs = ['dataTab', 'planTab', 'runTab'].map($);
const notices = Object.freeze({
  permission: '対象のHTTP(S)練習画面とChromeのサイト許可を確認してください。操作は停止しました。',
  context: '対象タブ・文書・接続が変わったため停止しました。この行には入力していません。',
  navigated: 'ページが移動したか、読み込み直されたため停止しました。この行には入力していません。正しいページを開き、対象を選び直してください。',
  timeout: 'ページからの応答がないため停止しました。この行には入力していません。ページの状態を確認し、対象を選び直してください。',
  target: '対象欄が重複・置換・対象外または内容が変化したため、この行には入力していません。',
  value: '入力の文字数・改行・選択肢などを確認してください。この行には入力していません。',
  partial: '一部入力の後に停止しました。後続の欄や行には進みません。画面を確認し、この行は再入力しないでください。',
  unknown: '入力結果を確認できないため停止しました。ページで結果を確認してください。後続の欄や行には進みません。同じ行は再入力しないでください。',
  cancel: '中止して、選んだ対象をすべて外しました。',
});
// Why the targets were given up while nothing was running.
const idleNotices = Object.freeze({
  context: '対象タブ・文書・接続が変わったため、選んだ対象を外しました。対象を選び直してください。',
  navigated: 'ページが移動したか、読み込み直されたため、選んだ対象を外しました。正しいページを開き、対象を選び直してください。',
  timeout: 'ページからの応答がないため、選んだ対象を外しました。ページの状態を確認し、対象を選び直してください。',
});
// Found by the check before the run. Nothing was written and every target is still set.
const problems = Object.freeze({
  target: '対象が見つからないか、置き換わったか、複数あります。この手順の「選び直す」を押してください。',
  value: '文字数・改行・選択肢が対象の欄に合いません。値を直すか、対象を選び直してください。',
});
const labels = { text: '入力欄', textarea: '複数行入力欄', select: '選択肢', click:'クリック', scroll:'スクロール' };
const pickNotices = Object.freeze({
  checking: '対象のタブ・ページを確認しています。',
  selecting: 'このパネルを開いたタブのページで、青い枠が出る要素をクリックしてください。',
  selected: '対象を選びました。',
  rejected: 'この要素は対象外または選択済みです。別の要素を選び直してください。',
  cancel: '対象の選択を取り消しました。選んだ対象は残っています。',
  'rejected-kept': 'この要素は対象外または選択済みです。以前に選んだ対象のままです。変える場合は別の要素を選び直してください。',
  'cancel-kept': '対象の選び直しを取り消しました。以前に選んだ対象のままです。',
  permission: '対象はHTTP(S)のWebページです。Chromeのサイト許可を確認してください。',
  panel: 'サイドパネルの情報をChromeから取得できませんでした。',
  'panel-record': 'このパネルを開いた記録を確認できません。対象ページのツールバーから開き直してください。',
  'panel-sender': 'パネルの通信元が、開いた対象タブと一致しません。',
  'panel-document': 'Chromeが報告するサイドパネル文書を一意に照合できません。',
  'panel-owner': 'パネルが報告するタブ・ウィンドウが開いた対象と一致しません。',
  'panel-options': 'Chromeのタブ別パネル設定が一致しません。',
  'panel-tab': 'パネルを開いたタブが、閉じられたか別のウィンドウへ移りました。対象ページのツールバーから開き直してください。',
  tab: '対象のタブ・ページを確認できません。対象ページの読み込みが終わってから選び直してください。',
  connection: 'Webページへ接続できませんでした。対象ページを確認して選び直してください。',
  context: 'タブ・ページ・接続が変わったため中止しました。対象ページを確認して選び直してください。',
  navigated: 'ページが移動したか、読み込み直されたため中止しました。正しいページを開き、選び直してください。',
  timeout: 'ページからの応答がないため中止しました。ページの状態を確認し、対象を選び直してください。',
  target: '設定した対象が、ページ上で置き換わったか変化したため中止しました。ページを確認して選び直してください。',
  assigned: 'このCSV列はすでに対応付けられています。他の列を選んでください。',
  column: '先にCSVの転記元の列を選んでください。',
  limit: '対象をこれ以上設定できません。「選んだ対象をすべて外す」を押して設定し直してください。',
  halted: '一部入力または結果不明で停止したため、対象を選べません。対象ページの状態を確認してください。',
  busy: '別の操作中は対象を選べません。現在の処理を終了してから選び直してください。',
});
// How a chosen element is named on screen: mark number, kind, and a short name
// only for controls. The name came from the page and is shown as text only.
const shapeWords = { button:'ボタン', heading:'見出し', section:'区画', link:'リンク', input:'入力欄', textarea:'複数行入力欄', select:'選択肢', other:'要素' };
const targetKind = (field, shape) => field==='click' ? 'ボタン' : field==='scroll' ? shapeWords[shape] ?? '要素' : labels[field];
const targetText = ({ mark, field, shape, name }) => '印'+mark+'：'+targetKind(field, shape)+(name ? '「'+name+'」' : '');
// A mark number belongs to one step's target for as long as
// the list keeps it, and is never given to another target meanwhile.
const marks = new Map();
let nextMark = 1;
const maxTargets = 30; // Same limit as the page script.
let live=null, needsReview=false, nextSlot=1, preflightProblem=null, pickFeedback=null;
// Steps shown in the workflow list. Their targets live only in live.entries.
let listedSteps=[], reviewNotice='';
// What the list has to change because another table was loaded. Reported once.
let listEdit=null;
const listed = kind => listedSteps.some(x => x.kind===kind);
function pickNotice(id, code) {
  const known = Object.hasOwn(pickNotices, code) ? code : 'context';
  const text = pickNotices[known];
  pickFeedback = { id, code: known, text };
  return text;
}
function refusePick(id, code) {
  const text = pickNotice(id, code);
  say(text);
  state();
  return false;
}
const listeners=new Set(), emitted=()=> {
  const s=live, table=scenarioTableView();
  const problem = preflightProblem && preflightProblem.generation === table?.generation ?
    { ...preflightProblem, message: problems[preflightProblem.code] } : null;
  const snapshot={mappings:s?.entries?.map(x=>({id:x.id,kind:x.kind==='input'?'fill':x.kind,
    columnId:x.kind==='input'?x.map:undefined,label:targetText(x)}))??[],
    halted:needsReview,reviewNotice,
    stage:s?.stage??null,pickingStepId:s?.pickingId??null,problem,pickFeedback,...listEdit};
  listEdit=null;
  for (const fn of listeners) { try { fn(snapshot); } catch {} }
};
const inFlight = s => s?.stage === 'applying';
const columnUsed = (id, stepId) => Boolean(live?.entries.some(x => x.kind==='input' && x.map===id && x.id!==stepId));
const say = message => { $('webStatus').textContent = message; };
// The data can be opened and corrected while the targets are being set up, but not
// during a selection, a check or a run.
let locked = false;
function lock(on) {
  if (locked === on) return;
  locked = on;
  for (const tab of tabs) tab.disabled = on;
}
// The top of the screen: which data row is used.
function showRow(busy) {
  const info = webRowInfo();
  $('webRowNav').hidden = !info;
  $('webRowValues').textContent = info ? info.values.join('／') : '';
  $('webRowLabel').textContent = !info ? '' : info.row < 1 ? '見出し行' : info.row + '行目／' + info.rows + '行';
  $('webRowPrev').disabled = busy || !info || info.row <= 1;
  $('webRowNext').disabled = busy || !info || info.row >= info.rows;
  $('webLoad').disabled = $('webTable').disabled = busy;
  $('webCsvStatus').textContent = $('dataStatus').textContent;
}
let shownStage = null;
function state() {
  const s = live, stage = s?.stage;
  lock(Boolean(s && stage !== 'mapping'));
  showRow(Boolean(s && stage !== 'mapping'));
  // Only what the listed steps need is shown. Hidden controls are never read.
  $('webRangeRow').hidden=!listed('fill');
  $('webRange').disabled=Boolean(s && stage!=='mapping');
  // Stop is offered while something is under way. Buttons that cannot be used are not shown.
  $('webCancel').disabled = !s || stage === 'mapping' || stage === 'resetting';
  $('webStart').disabled = needsReview || stage !== 'ready';
  $('webNext').disabled = needsReview || stage !== 'next';
  for (const id of ['webCancel', 'webStart', 'webNext']) $(id).hidden = $(id).disabled;
  $('webRelease').disabled = !s || stage !== 'mapping';
  const cols = scenarioTableView()?.columns ?? [];
  const plan = s?.rows?.[s?.position - 1];
  $('webPreview').hidden = !plan || (stage !== 'ready' && stage !== 'next');
  $('webSheet').hidden = $('webPreview').hidden;
  $('webPreview').textContent = $('webPreview').hidden ? '' : '対象: '+s.origin+'／'+s.rows.length+'件\n'+
    s.entries.map(targetText).join(' → ')+'\n'+
    plan.cells.map(([col,value])=>(cols.indexOf(col)+1)+'列目: '+(value||'（空欄）')).join('\n')+
    (stage === 'ready' && s.overwrite ? '\nすでに値が入っている欄が'+s.overwrite+'件あります。上書きします。' : '');
  // What is to be confirmed, or what was found wrong, is brought into view.
  if (stage === 'ready' && shownStage !== 'ready') $('webSheet').scrollIntoView?.({ block: 'nearest' });
  shownStage = stage;
  emitted();
}
function finish(code, message) {
  const s = live;
  live = null; nextSlot = 1; reviewNotice = ''; preflightProblem = null;
  if (s?.active && code === 'partial') s.machine.workerPartial(s.active.token, 'invalid-result');
  else if (s?.active && ['target', 'value', 'permission', 'context', 'navigated', 'timeout'].includes(code))
    s.machine.workerNotRun(s.active.token, 'scope');
  s?.machine?.stop(code === 'cancel' ? 'stopped' : 'scope');
  if (code === 'unknown' || code === 'partial') needsReview = true;
  s?.port?.disconnect();
  const selecting = s?.pickingId != null;
  if (!selecting) pickFeedback = null;
  const pickText = selecting ? pickNotice(s.pickingId, code) : null;
  state();
  const idle = s?.stage === 'mapping' && !needsReview && Object.hasOwn(idleNotices, code) ? idleNotices[code] : null;
  // After a click the page may have moved on because of it: say what to check.
  const afterClick = s?.clicked && !needsReview && Object.hasOwn(idleNotices, code) ?
    'クリックの後にページが変わったため、終了しました。ページで結果を確認してください。同じ行は自動で再送しません。選んだ対象は外しました。' : null;
  if (s) say(message ?? pickText ?? afterClick ?? idle ?? (Object.hasOwn(notices, code) ? notices[code] : notices.unknown));
}
function post(s, command) {
  try { s.port.postMessage(command); }
  catch { finish(inFlight(s) ? 'unknown' : 'context'); }
}
function read(s, message) {
  if (s !== live) return;
  if (message?.kind === 'end') return finish(message.code);
  if (message?.kind === 'refused' && s.stage === 'preflight') {
    preflightProblem = locateWebPreflightIssue(message,
      s.rows.map(row => ({ number: row.number, columns: row.cells.map(([id]) => id) })),
      s.entries.map(x => x.kind === 'input' ? x.map : null), s.generation);
    if (!preflightProblem) return finish('context');
    toSettings(s);
    say('実行前の確認で不備が見つかりました。入力はしていません。設定した対象は残っています。');
    return state();
  }
  // Back to the settings on the same page, with every target still chosen.
  if (message?.kind === 'reset' && ['resetting', 'preflight', 'ready'].includes(s.stage)) {
    const text = s.after ?? '中止しました。何も入力していません。選んだ対象は残っています。';
    s.after = null;
    toSettings(s);
    say(text);
    return state();
  }
  if (s.stage === 'resetting') return;
  // Cancelled, but the page had already answered: only the confirmed cancel counts.
  if (s.cancelling && s.stage === 'selecting' && message?.kind === 'mapped') return;
  if (message?.kind === 'bound' && s.stage === 'binding' && typeof message.origin === 'string') {
    s.stage = 'selecting';
    s.origin = message.origin;
    say(pickNotice(s.pickingId, 'selecting'));
  } else if (message?.kind==='pick-cancelled' && s.stage==='selecting') {
    say(pickNotice(s.pickingId, s.repick ? 'cancel-kept' : 'cancel'));
    s.stage='mapping'; s.pickingId=null; s.cancelling=false;
  } else if (message?.kind === 'rejected' && s.stage === 'selecting' && message.column === s.column) {
    pickNotice(s.pickingId, s.repick ? 'rejected-kept' : 'rejected');
    s.stage = 'mapping';
    s.pickingId=null; s.cancelling=false;
    say('この要素は対象外または重複です。選び直すか取り消してください。');
  } else if (message?.kind === 'mapped' && s.stage === 'selecting' && message.column === s.column &&
      Object.hasOwn(labels, message.field)) {
    // Page text is checked again here; a name that is not exactly a short clean one is dropped.
    const shape=acceptTargetShape(message.shape);
    const info={mark:s.mark,field:message.field,shape,name:targetNameAllowed(shape)?acceptTargetName(message.name):''};
    marks.set(s.pickingId,s.mark);
    nextMark=Math.max(nextMark,s.mark+1);
    const entry={id:s.pickingId,kind:s.pickRole,map:message.column,...info};
    const at=s.entries.findIndex(x=>x.id===entry.id);
    if (at<0) s.entries.push(entry); else s.entries[at]=entry;
    pickNotice(s.pickingId, 'selected');
    s.pickingId=null;
    s.stage = 'mapping';
    say('対象を指定しました。ほかの対象も指定するか、「実行」を押してください。');
  } else if (message?.kind === 'checked' && s.stage === 'preflight') {
    s.stage = 'ready';
    s.overwrite = Number.isSafeInteger(message.overwrite) ? message.overwrite : 0;
    say('対象・行・値を確認し、よければ「開始」を押してください。');
  } else if (message?.kind === 'filled' && s.stage === 'applying' && s.active?.position === message.position &&
      s.machine.checkedInput(s.active.token)) {
    s.active = null;
    const clicked = s.entries.some(x=>x.kind==='click');
    s.clicked ||= clicked;
    const reshaped = Number.isSafeInteger(message.changed) && message.changed > 0 ?
      message.changed+'件の欄は、ページ側で値の表示が変わりました。内容を確認してください。' : '';
    if (message.position===s.rows.length) {
      // The row in view is done: show the next one, so that it is not sent twice.
      let next='';
      if (s.oneRow) {
        const info=webRowInfo();
        if (info && info.row>=info.rows) next='最後の行まで終わりました。';
        else if (webMoveRow(1)) next='次の行へ進みました。';
      }
      return backToSettings(s,(clicked?'クリックまで実行しました。ページで結果を確認してください。同じ行は自動で再送しません。':
        s.advanced?'指定した操作が終了しました。':'指定した各行を転記しました。送信や登録はしていません。')+reshaped+next+' 選んだ対象は残っています。');
    }
    s.position += 1;
    s.stage = 'next';
    say('この行を入力しました。'+reshaped+'続ける場合は「次の行へ」を押してください。欄は次の行の値で上書きします。');
  } else return finish(inFlight(s) ? 'unknown' : 'context');
  state();
}
// What the page must keep: the mappings that steps still use. It drops the rest, marks included.
function keepSet(s) {
  const inputs=s.entries.filter(x=>x.kind==='input').map(x=>x.map);
  const actions=s.entries.filter(x=>x.kind!=='input').map(x=>x.map);
  return { inputs, actions };
}
async function pick(pickRole,id,columnId) {
  // Only for a step in the list.
  const known=listedSteps.some(x=>x.id===id && x.kind===(pickRole==='input'?'fill':pickRole));
  if ($('webPane').hidden || !known) return false;
  if (needsReview) return refusePick(id, 'halted');
  if (live && live.stage !== 'mapping') return refusePick(id, 'busy');
  if (pickRole==='input' && (!Number.isSafeInteger(columnId)||columnId<1)) return refusePick(id, 'column');
  if (pickRole==='input' && columnUsed(columnId, id)) return refusePick(id, 'assigned');
  // Selecting again for the same step takes over its key, so
  // the page swaps the element only when the new selection succeeds.
  const former=live?.entries.find(x=>x.id===id && x.kind===pickRole)?.map;
  const repick=former!==undefined;
  if (!repick && ((pickRole!=='input' && nextSlot>99) ||
      (live && live.entries.length>=maxTargets))) return refusePick(id, 'limit');
  const mark=marks.get(id) ?? nextMark;
  if (mark>99) return refusePick(id, 'limit');
  const column=repick?former:pickRole==='input'?columnId:String(nextSlot++);
  reviewNotice=''; preflightProblem=null;
  if (live) {
    live.stage = 'selecting';
    live.column = column; live.pickRole=pickRole; live.pickingId=id; live.repick=repick; live.mark=mark;
    say(pickNotice(id, 'selecting'));
    state();
    // The page releases every mapping that is no longer used here.
    return post(live, { action: 'select', column, role:pickRole, repick, mark, keep:keepSet(live) });
  }
  const s={stage:'binding',column,pickRole,pickingId:id,repick:false,mark,position:1,entries:[],port:null};
  live = s;
  say(pickNotice(id, 'checking'));
  state();
  try {
    s.port = chrome.runtime.connect({ name: 'combo-web-panel' });
    s.port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (live === s) finish(inFlight(s) ? 'unknown' : s.pickingId != null ? 'connection' : 'context');
    });
    s.port.onMessage.addListener(message => read(s, message));
    post(s, { action: 'bind', column, role:pickRole, mark });
  } catch { if (live === s) finish('connection'); }
}
// The one check before a run: of the steps and settings here, then of every field and
// row on the page. If all is well the content is shown and can be started at once.
function review(steps){
  const s=live;
  const refuse=text=>{ reviewNotice=text; say(text); state(); };
  if (needsReview) return refuse(pickNotices.halted);
  if (!s) return refuse('対象の対応付けがありません。各手順の「選ぶ」を押して選び直してください。');
  if (s.stage!=='mapping') return refuse(['binding','selecting'].includes(s.stage) ?
    '対象の選択を終えてから、もう一度押してください。' : '確認または実行の途中です。やめる場合は「中止」を押してください。');
  if (!Array.isArray(steps)||!steps.length||steps.length>24||new Set(steps.map(x=>x?.id)).size!==steps.length)
    return refuse('手順を確認できません。手順を追加し直してください。');
  const updated=steps.map(x=>s.entries.find(y=>y.id===x.id && y.kind===(x.kind==='fill'?'input':x.kind) &&
      (y.kind!=='input'||y.map===x.columnId)));
  if (updated.some(x=>!x)) return refuse('すべての手順で対象を指定してください。');
  const inputs=updated.filter(x=>x.kind==='input');
  let rows;
  try { rows=inputs.length?batchDataRows($('webRange').value==='all'):[{number:1,id:1,values:[],columns:[]}]; }
  catch { return refuse('データ行と列を確認してください。全行は20行までです。'); }
  reviewNotice=''; pickFeedback=null; preflightProblem=null;
  Object.assign(s,{clicked:false,oneRow:inputs.length>0 && $('webRange').value==='selected',entries:updated,advanced:inputs.length!==updated.length,generation:scenarioTableView()?.generation,
    rows:rows.map(r=>({number:r.number,cells:inputs.map(x=>[x.map,r.values[r.columns.indexOf(x.map)]])})),
    machine:createBatch(rows.map(r=>r.id)),stage:'preflight'});
  s.machine.start();
  say('対象と値を確認しています。');
  state();
  // Targets of deleted steps leave the page first, marks included.
  post(s,{action:'keep',keep:keepSet(s)});
  if (live!==s) return;
  const cells=s.rows.map(row=>row.cells);
  post(s,s.advanced?{action:'workflow',rows:cells,steps:updated.map(x=>
    x.kind==='input'?{kind:'input',column:x.map}:{kind:x.kind,target:x.map})}:{action:'preflight',rows:cells});
}
// Drops what was checked, not what was chosen.
function toSettings(s) {
  Object.assign(s,{stage:'mapping',rows:null,machine:null,active:null,position:1});
}
// The page drops what was checked too, and answers; until then nothing can be changed.
function backToSettings(s, text) {
  s.stage='resetting';
  s.after=text;
  s.machine?.stop('stopped');
  say(text);
  state();
  post(s,{action:'reset'});
}
// Which column goes into an already chosen field. No field is chosen again.
function moveColumn(id, from, to) {
  const s=live;
  if (!s || s.stage!=='mapping' || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from===to) return;
  const own=s.entries.find(x=>x.kind==='input' && x.id===id), other=s.entries.find(x=>x.kind==='input' && x.map===to);
  if (!own && !other) return;
  if (own) own.map=to;
  if (other && other!==own) other.map=from;
  preflightProblem=null;
  post(s,{action:'move',from,to});
}
// Stop: what was written last is unknown if a row was under way; otherwise the
// chosen targets stay.
function stop() {
  const s=live;
  if (!s) return;
  if (inFlight(s)) return finish('unknown');
  if (s.stage==='binding') return finish('cancel');
  if (s.stage==='selecting') return cancelPick();
  if (s.stage==='preflight' || s.stage==='ready') return backToSettings(s,'中止しました。何も入力していません。選んだ対象は残っています。');
  if (s.stage==='next') return backToSettings(s,'中止しました。残りの行は入力していません。選んだ対象は残っています。');
}
function edit() {
  const s=live;
  preflightProblem=null;
  if (s?.stage==='ready') {
    post(s,{action:'edit'});
    if (live!==s) return;
    toSettings(s);
    say('操作設定に戻りました。設定した対象は残っています。');
  }
  state();
}
// The list reports every edit. A target whose step was deleted or changed to
// another column is dropped.
function syncSteps(steps) {
  listedSteps=steps; reviewNotice=''; pickFeedback=null;
  if (live && ['binding','selecting','mapping'].includes(live.stage)) {
    live.entries=live.entries.filter(x=>steps.some(y=>y.id===x.id &&
      (x.kind!=='input' || y.columnId===x.map)));
  }
  // With nothing listed, the numbers start again from 1.
  if (!steps.length) { marks.clear(); nextMark=1; }
  state();
}
function cancelPick() {
  if (live?.stage==='binding') finish('cancel');
  else if (live?.stage==='selecting' && !live.cancelling) {
    live.cancelling=true; // First: the answer may come at once.
    post(live,{action:'cancel-pick'});
  }
}
// ---- Loading a table over another one ----
// Puts the new table in place and moves the steps and their fields to its columns.
// map: for each former column, the place of its column in the new table, or null.
// A step without one keeps its field and its former column, shown as "列を選択".
function carryOver(former, map, install) {
  install();
  const columns=scenarioTableView().columns;
  const moved=new Map(former.flatMap((id,i)=>map[i]===null?[]:[[id,columns[map[i]]]]));
  preflightProblem=null; reviewNotice=''; pickFeedback=null;
  let count=0;
  const unset=[];
  listedSteps=listedSteps.map((step,i)=>{
    if (step.kind!=='fill') return step;
    if (moved.has(step.columnId)) { ++count; return {...step,columnId:moved.get(step.columnId)}; }
    if (!columns.includes(step.columnId)) unset.push(i+1);
    return step;
  });
  const s=live;
  for (const entry of s?.entries ?? []) {
    if (entry.kind!=='input' || !moved.has(entry.map)) continue;
    const from=entry.map;
    entry.map=moved.get(from);
    post(s,{action:'move',from,to:entry.map});
  }
  listEdit={remap:[...moved]};
  state();
  return { count, unset };
}
// Every step, chosen target and mark goes.
function dropAll(install) {
  install();
  const text='手順と、選んだ対象をすべて消しました。';
  listedSteps=[]; marks.clear(); nextMark=1;
  preflightProblem=null; reviewNotice=''; pickFeedback=null;
  listEdit={clearSteps:true};
  if (live) return finish('cancel',text);
  say(text);
  state();
}
// One question with three answers. Escape is the same as not loading.
function askReplace(text, keep, clear) {
  const dialog=$('webReplace');
  const answer=work=>()=>{ dialog.close(); $('webReplaceText').textContent=''; work(); };
  $('webReplaceText').textContent=text;
  $('webReplaceKeep').onclick=answer(keep);
  $('webReplaceClear').onclick=answer(clear);
  $('webReplaceCancel').onclick=dialog.oncancel=answer(()=>say('読み込みをやめました。表、手順、対象は変えていません。'));
  dialog.showModal();
}
// The ordinary Web screen decides what happens to the steps. edited: the former
// table has changes that are not saved. ask: the data screen's own question.
function replaceTable({ values, header, edited, install, ask }) {
  if (live && live.stage!=='mapping') return say('対象の選択中や実行中は、表を入れ替えられません。');
  if (!listedSteps.length) return edited ? ask(install) : install();
  const former=scenarioTableView();
  const { same, map }=compareTables(former,values,header);
  const carry=()=>carryOver(former.columns,map,install);
  if (same) {
    const keep=()=>{ carry(); say('同じ形式の表を読み込みました。手順と対象はそのまま使えます。'); };
    return edited ? ask(keep) : keep();
  }
  askReplace((edited?'現在の表の未保存の変更は破棄されます。\n':'')+
    '列の見出しが前の表と違います。手順と対象を残しますか？', ()=>{
    const { count, unset }=carry();
    say('手順と対象を残しました。列を'+count+'件割り当て直しました。'+
      (unset.length?'列を選び直す手順：'+unset.join('、')+'。':''));
  }, ()=>dropAll(install));
}
setWebReplace(replaceTable);
window.csvbroinComboWorkflow=Object.freeze({
  pick,review,syncSteps,moveColumn,returnToCell(rowNumber,columnId) {
    const table = scenarioTableView(), issue = preflightProblem;
    if ((live && live.stage !== 'mapping') || issue?.rowNumber !== rowNumber || issue?.columnId !== columnId) return false;
    const pos = webCellReturnPosition(issue, table?.generation, table?.columns);
    if (!pos || !focusWebDataCell(issue.generation, pos.rowNumber, pos.columnNumber)) return false;
    preflightProblem = null; state();
    return true;
  },edit,cancelPick,subscribe(fn) { listeners.add(fn); emitted(); return ()=>listeners.delete(fn); }
});
const applyRow = expected => {
  const s = live;
  if (!s || s.stage !== expected || needsReview) return;
  const row = s.machine.next();
  if (!row || row.position !== s.position || !s.machine.beforeInput(row.token)) return finish('context');
  s.active = row;
  s.stage = 'applying';
  say('この1行の入力を実行しています。');
  state();
  post(s, { action: 'fill', position: s.position });
};
$('webStart').onclick = () => applyRow('ready');
$('webNext').onclick = () => applyRow('next');
$('webCancel').onclick=stop;
$('webRelease').onclick=()=>{ if (live?.stage==='mapping') finish('cancel'); };
$('webLoad').onclick=()=>$('sourceFile').click();
$('webTable').onclick=()=>$('dataTab').onclick?.();
$('webRowPrev').onclick=()=>{ if (!live || live.stage==='mapping') webMoveRow(-1); };
$('webRowNext').onclick=()=>{ if (!live || live.stage==='mapping') webMoveRow(1); };
document.addEventListener('csv-changed', state);
async function permissionText() {
  try {
    const granted = await chrome.permissions.contains(scheme);
    $('webGrant').hidden = granted;
    $('webPermission').textContent = granted ? 'ChromeのHTTP(S)許可が有効です。' : '初回のみChromeのHTTP(S)許可が必要です。';
  } catch { $('webPermission').textContent = 'Chromeのサイト設定を確認してください。'; }
}
$('webGrant').onclick = async () => {
  if (live) return;
  try { await chrome.permissions.request(scheme); } catch {}
  await permissionText();
};
$('webRevoke').onclick = async () => {
  if (live) finish(inFlight(live) ? 'unknown' : 'permission');
  try { await chrome.permissions.remove(scheme); } catch {}
  await permissionText();
};
chrome.permissions.onRemoved.addListener(() => {
  if (live) finish(inFlight(live) ? 'unknown' : 'permission');
  void permissionText();
});
document.addEventListener('combo-web-show', state);
window.addEventListener('pagehide', () => { if (live) finish('cancel'); });
state();
void permissionText();
