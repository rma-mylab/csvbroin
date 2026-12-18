import { batchDataRows, focusWebDataCell, scenarioTableView } from './data.mjs';
import { locateWebPreflightIssue, webCellReturnPosition } from './web-preflight.mjs';
import { createBatch } from './batch-state.mjs';

const $ = id => document.getElementById(id);
const scheme = { origins: ['http://*/*', 'https://*/*'] };
const tabs = ['dataTab', 'planTab', 'runTab'].map($);
const notices = Object.freeze({
  permission: '対象のHTTP(S)練習画面とChromeのサイト許可を確認してください。操作は停止しました。',
  context: '対象タブ・文書・接続が変わったため停止しました。この行には入力していません。',
  target: '対象欄が重複・置換・対象外または内容が変化したため、この行には入力していません。',
  value: '入力の文字数・改行・選択肢などを確認してください。この行には入力していません。',
  blank: '欄が空でないため、この行には入力していません。前の行を利用者が処理し、空欄を確認してください。',
  partial: '一部入力の後に停止しました。後続の欄や行には進みません。画面を確認し、この行は再入力しないでください。',
  unknown: '入力結果を確認できないため停止しました。後続の欄や行には進みません。同じ行は再入力しないでください。',
  cancel: '対応付けを中止しました。',
  receipt: '現在行のキーまたは今回分を識別できる確定表示がありません。登録せず停止しました。',
});
const labels = { text: '入力欄', textarea: '複数行入力欄', select: '選択肢', click:'クリック', scroll:'スクロール', register:'登録', key:'受付の行キー', receipt:'受付番号', state:'確定状態',nonce:'試行キー入力欄',echo:'確定応答の試行キー' };
const pickNotices = Object.freeze({
  checking: '対象のタブ・ページを確認しています。',
  selecting: '同じChromeウィンドウのWebページで、青い枠が出る要素をクリックしてください。',
  selected: '対象を選びました。',
  rejected: 'この要素は対象外または選択済みです。別の要素を選び直してください。',
  cancel: '対象の選択を取り消しました。',
  permission: '対象はHTTP(S)のWebページです。Chromeのサイト許可を確認してください。',
  panel: 'サイドパネルの情報をChromeから取得できませんでした。',
  'panel-record': 'このパネルを開いた記録を確認できません。対象ページのツールバーから開き直してください。',
  'panel-sender': 'パネルの通信元が、開いた対象タブと一致しません。',
  'panel-document': 'Chromeが報告するサイドパネル文書を一意に照合できません。',
  'panel-owner': 'パネルが報告するタブ・ウィンドウが開いた対象と一致しません。',
  'panel-options': 'Chromeのタブ別パネル設定が一致しません。',
  'panel-tab': 'パネルを開いたタブが移動したか、現在の表示タブではありません。',
  tab: '対象のタブ・ページを確認できません。対象ページを前面にして、読み込み後に選び直してください。',
  connection: 'Webページへ接続できませんでした。対象ページを確認して選び直してください。',
  context: 'タブ・ページ・接続が変わったため中止しました。対象ページを前面にして選び直してください。',
  assigned: 'このCSV列はすでに対応付けられています。他の列を選ぶか、「中止」して対応付けをやり直してください。',
  column: '先にCSVの転記元の列を選んでください。',
  limit: '対象をこれ以上設定できません。「中止」して設定し直してください。',
  busy: '別の操作中は対象を選べません。現在の処理を終了してから選び直してください。',
});
let live=null, needsReview=false, nextSlot=1, nextStep=1, preflightProblem=null, pickFeedback=null;
function pickNotice(id, code) {
  const text = Object.hasOwn(pickNotices, code) ? pickNotices[code] : pickNotices.context;
  pickFeedback = { id, text };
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
  const problem = webCellReturnPosition(preflightProblem, table?.generation, table?.columns) ?
    { ...preflightProblem, message: notices[preflightProblem.code] } : null;
  const snapshot={steps:s?.entries?.map(x=>({id:x.id,kind:x.kind==='input'?'fill':x.kind,
    columnId:x.kind==='input'?x.map:undefined,targetLabel:labels[x.field]}))??[],
    stage:s?.stage??null,pickingStepId:s?.pickingId??null,target:s?.lastTarget??null,allowRegister:true,problem,pickFeedback};
  for (const fn of listeners) { try { fn(snapshot); } catch {} }
};
const role = () => $('webKind').value;
const bindingControls = ['webKind','webKeyColumn','webFinalText','webRegisterMode'];
const inFlight = s => ['applying','pending-receipt'].includes(s?.stage);
const selected = () => Number($('webColumn').value);
const say = message => { $('webStatus').textContent = message; };
function lock(on) {
  for (const tab of tabs) tab.disabled = on;
}
function refreshColumns() {
  const cols = scenarioTableView()?.columns ?? [];
  const old = selected();
  $('webColumn').replaceChildren(...cols.map((id, i) => {
    const opt = new Option((i + 1) + '列目', String(id));
    opt.disabled = Boolean(live?.mapped.has(id));
    return opt;
  }));
  const keyColumn=$('webKeyColumn'), oldKey=keyColumn.value;
  keyColumn.replaceChildren(...cols.map((id,i)=>new Option((i+1)+'列目',String(id))));
  if (cols.includes(Number(oldKey))) keyColumn.value=oldKey;
  else if (cols.length) keyColumn.value=String(cols[0]);
  const available = cols.filter(id => !live?.mapped.has(id));
  if (available.includes(old)) $('webColumn').value = String(old);
  else if (available.length) $('webColumn').value = String(available[0]);
}
function state() {
  refreshColumns();
  const s = live, stage = s?.stage;
  $('webPick').disabled = needsReview || (s !== null && stage !== 'mapping') ||
    (role()==='input' && (!Number.isSafeInteger(selected()) || selected()<=0 || Boolean(s?.mapped.has(selected()))));
  $('webColumn').hidden=role()!=='input';
  $('webPrepare').disabled=needsReview || stage!=='mapping' || !s?.entries.length;
  for (const id of bindingControls) $(id).disabled=Boolean(s && stage!=='mapping');
  $('webVerifyReceipt').disabled=stage!=='pending-receipt';
  $('webRegisterConsent').disabled=stage!=='ready';
  $('webRange').disabled = Boolean(s && stage !== 'mapping');
  $('webCancel').disabled = !s || stage === 'applying';
  $('webStart').disabled = needsReview || stage !== 'ready';
  $('webNext').disabled = needsReview || stage !== 'next';
  $('webMappings').replaceChildren();
  const cols = scenarioTableView()?.columns ?? [];
  for (const { map:id, field, kind } of s?.entries ?? []) {
    const item = document.createElement('li');
    item.textContent = kind==='input' ? (cols.indexOf(id)+1)+'列目 → '+labels[field] : labels[field];
    $('webMappings').append(item);
  }
  for (const [kind] of s?.evidence??[]) {
    const item=document.createElement('li'); item.textContent=labels[kind]+'：指定済み'; $('webMappings').append(item);
  }
  const plan = s?.rows?.[s?.position - 1];
  $('webPreview').hidden = !plan || (stage !== 'ready' && stage !== 'next');
  $('webPreview').textContent = $('webPreview').hidden ? '' : '対象: '+s.origin+'／'+s.rows.length+'件'+
    (s.registration ? '／登録: '+(s.registration.mode==='auto'?'自動':'手動') : '')+'\n'+
    s.entries.map(x=>labels[x.field]).join(' → ')+'\n'+
    plan.cells.map(([col,value])=>(cols.indexOf(col)+1)+'列目: '+(value||'（空欄）')).join('\n');
  emitted();
}
function finish(code, message) {
  const s = live;
  live = null; nextSlot = 1;
  $('webRegisterConsent').checked=false;
  $('webRegisterMode').value='manual';
  if (s?.active && code === 'partial') s.machine.workerPartial(s.active.token, 'invalid-result');
  else if (s?.active && ['target', 'blank', 'value', 'permission', 'context'].includes(code))
    s.machine.workerNotRun(s.active.token, 'scope');
  s?.machine?.stop(code === 'cancel' ? 'stopped' : 'scope');
  if (code === 'unknown' || code === 'partial') needsReview = true;
  s?.port?.disconnect();
  lock(false);
  const selecting = s?.pickingId != null;
  if (!selecting) pickFeedback = null;
  const pickText = selecting ? pickNotice(s.pickingId, code) : null;
  state();
  if (s) say(message ?? pickText ?? (Object.hasOwn(notices, code) ? notices[code] : notices.unknown));
}
function post(s, command) {
  try { s.port.postMessage(command); }
  catch { finish(inFlight(s) ? 'unknown' : 'context'); }
}
function read(s, message) {
  if (s !== live) return;
  if (message?.kind === 'end') {
    if (s.stage === 'preflight') preflightProblem = locateWebPreflightIssue(
      { ...message.issue, code: message.code }, s.rows.map(row => ({ number: row.number,
        columns: row.cells.map(([id]) => id) })), s.generation);
    return finish(message.code);
  }
  if (message?.kind === 'bound' && s.stage === 'binding' && typeof message.origin === 'string') {
    s.stage = 'selecting';
    s.origin = message.origin;
    say(pickNotice(s.pickingId, 'selecting'));
  } else if (message?.kind==='pick-cancelled' && s.stage==='selecting') {
    say(pickNotice(s.pickingId, 'cancel'));
    s.stage='mapping'; s.pickingId=null; s.lastTarget=null;
  } else if (message?.kind === 'rejected' && s.stage === 'selecting' && message.column === s.column) {
    pickNotice(s.pickingId, 'rejected');
    s.stage = 'mapping';
    s.pickingId=null;
    s.lastTarget=null;
    say('この欄は対象外または重複です。選び直すか中止してください。');
  } else if (message?.kind === 'mapped' && s.stage === 'selecting' && message.column === s.column &&
      Object.hasOwn(labels, message.field)) {
    if (s.pickRole==='input') s.mapped.set(message.column,message.field);
    if (['key','receipt','state','nonce','echo'].includes(s.pickRole)) s.evidence.set(s.pickRole,message.column);
    else s.entries.push({id:s.pickingId,kind:s.pickRole,map:message.column,field:message.field});
    s.lastTarget={id:s.pickingId,label:labels[message.field]};
    pickNotice(s.pickingId, 'selected');
    s.pickingId=null;
    s.stage = 'mapping';
    say('欄を指定しました。ほかの列も割り当てるか、転記前の確認へ進めます。');
  } else if (message?.kind === 'checked' && s.stage === 'preflight') {
    s.stage = 'ready';
    say('全欄・全行を事前に照合しました。対象・操作・件数を確認して開始してください。');
  } else if (message?.kind==='pending-receipt' && s.stage==='applying' && message.position===s.position) {
    s.stage='pending-receipt';
    say('ページで指定の登録ボタンを1回押し、その後「受付を確認」を押してください。');
  } else if (['filled','registered'].includes(message?.kind) && s.stage === 'applying' && s.active?.position === message.position &&
      s.machine.checkedInput(s.active.token)) {
    s.active = null;
    if (message.position===s.rows.length) return finish('done',s.handoff?'入力・操作を終えました。登録は画面でご自身で行ってください。受付は未確認です。次行へは進みません。':message.kind==='registered'?'今回の確定受付を確認しました。':
      s.advanced?'指定した操作が終了しました。':'指定した各行を転記しました。送信や登録はしていません。');
    s.position += 1;
    s.stage = 'next';
    say('この行は入力済みです。利用者が処理し、同じ欄が空になったことを確認してから、明示的に次の行を転記してください。');
  } else return finish(inFlight(s) ? 'unknown' : 'context');
  state();
}
async function pick(pickRole=role(),id='web-'+nextStep++,columnId=selected()) {
  if ($('webPane').hidden || !Object.hasOwn(labels,pickRole)&&pickRole!=='input') return false;
  if (needsReview || (live && live.stage !== 'mapping')) return refusePick(id, 'busy');
  if (pickRole==='input' && (!Number.isSafeInteger(columnId)||columnId<1)) return refusePick(id, 'column');
  if (pickRole==='input' && live?.mapped.has(columnId)) return refusePick(id, 'assigned');
  if (pickRole!=='input' && nextSlot>99) return refusePick(id, 'limit');
  const column=pickRole==='input'?columnId:String(nextSlot++);
  if (live) {
    live.stage = 'selecting';
    live.column = column; live.pickRole=pickRole; live.pickingId=id; live.lastTarget=null;
    say(pickNotice(id, 'selecting'));
    state();
    return post(live, { action: 'select', column, role:pickRole });
  }
  const s={stage:'binding',column,pickRole,pickingId:id,position:1,mapped:new Map(),entries:[],evidence:new Map(),port:null};
  live = s;
  lock(true);
  say(pickNotice(id, 'checking'));
  state();
  try {
    s.port = chrome.runtime.connect({ name: 'combo-web-panel' });
    s.port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (live === s) finish(inFlight(s) ? 'unknown' : s.pickingId != null ? 'connection' : 'context');
    });
    s.port.onMessage.addListener(message => read(s, message));
    post(s, { action: 'bind', column, role:pickRole });
  } catch { if (live === s) finish('connection'); }
}
$('webPick').onclick=()=>void pick();
$('webKind').onchange=state;
function review(steps){
  const s=live;
  if (s?.stage!=='mapping'||!Array.isArray(steps)||steps.length>24||new Set(steps.map(x=>x?.id)).size!==steps.length) return false;
  const updated=steps.map(x=>s.entries.find(y=>y.id===x.id && y.kind===(x.kind==='fill'?'input':x.kind) &&
      (y.kind!=='input'||y.map===x.columnId)));
  if (updated.some(x=>!x)) { say('すべての手順で対象を指定してください。'); return false; }
  s.entries=updated; say('手順を確認しました。実行前に照合してください。'); state(); return true;
}
window.csvbroinComboWorkflow=Object.freeze({
  pick,review,returnToCell(rowNumber,columnId) {
    const table = scenarioTableView(), issue = preflightProblem;
    if (live || issue?.rowNumber !== rowNumber || issue?.columnId !== columnId) return false;
    const pos = webCellReturnPosition(issue, table?.generation, table?.columns);
    if (!pos || !focusWebDataCell(issue.generation, pos.rowNumber, pos.columnNumber)) return false;
    preflightProblem = null; state();
    return true;
  },dismissProblem() {
    if (!live && preflightProblem) { preflightProblem = null; state(); }
  },cancelPick(){
    if (live?.stage==='binding') finish('cancel');
    else if (live?.stage==='selecting') post(live,{action:'cancel-pick'});
  },subscribe(fn) { listeners.add(fn); emitted(); return ()=>listeners.delete(fn); }
});
function stopEarly() { if (live?.stage === 'binding') finish('context'); }
chrome.tabs.onActivated.addListener(stopEarly);
chrome.tabs.onUpdated.addListener((_tab, info) => {
  if (info.url || info.status === 'loading' || info.discarded) stopEarly();
});
$('webPrepare').onclick = () => {
  const s = live;
  if (s?.stage!=='mapping'||!s.entries.length) return;
  try {
    const inputs=s.entries.filter(x=>x.kind==='input');
    s.advanced=s.entries.some(x=>x.kind!=='input')||s.mapped.size!==inputs.length;
    const registers=s.entries.filter(x=>x.kind==='register');
    s.handoff=$('webRegisterMode').value==='handoff';
    if (s.handoff && (!inputs.length || inputs.length!==s.entries.length || $('webRange').value==='all')) {
      say('手動への引渡しは選択行の入力だけに使えます。クリック、スクロール、登録の手順を外してください。'); return;
    }
    const registration=registers.length?{
      mode:$('webRegisterMode').value,keyColumn:Number($('webKeyColumn').value),
      keyTarget:s.evidence.get('key'),receiptTarget:s.evidence.get('receipt'),stateTarget:s.evidence.get('state'),nonceTarget:s.evidence.get('nonce'),echoTarget:s.evidence.get('echo'),
      finalText:$('webFinalText').value
    }:null;
    if (registers.length && (registers.length!==1||s.entries.at(-1)!==registers[0]||
        !registration.keyTarget||!registration.receiptTarget||!registration.stateTarget||!registration.nonceTarget||!registration.echoTarget||
        !registration.finalText.trim()||!inputs.some(x=>x.map===registration.keyColumn))) {
      say('登録は最後に1件。行キー列と、受付の行キー・受付番号・確定状態・正式な試行キーの入力/応答欄・確定表示文字を指定してください。'); return;
    }
    $('webRegisterConsent').checked=false;
    s.registration=registration;
    const rows=inputs.length?batchDataRows($('webRange').value==='all'):[{number:1,id:1,values:[],columns:[]}];
    preflightProblem = null;
    s.generation = scenarioTableView()?.generation;
    s.rows=rows.map(r=>({number:r.number,cells:inputs.map(x=>[x.map,r.values[r.columns.indexOf(x.map)]])}));
    s.machine = createBatch(rows.map(r => r.id));
    s.machine.start();
    s.stage = 'preflight';
    state();
    const cells=s.rows.map(row=>row.cells);
    post(s,s.advanced?{action:'workflow',rows:cells,registration,steps:s.entries.map(x=>
      x.kind==='input'?{kind:'input',column:x.map}:{kind:x.kind,target:x.map})}:{action:'preflight',rows:cells});
  } catch { say('データ行と列を確認してください。全行は20行までです。'); }
};
const applyRow = expected => {
  const s = live;
  if (!s || s.stage !== expected || needsReview) return;
  if (expected==='ready' && s.registration && !$('webRegisterConsent').checked) {
    say('表示している対象・方式・件数を確認し、「登録を含む実行を承認」にチェックしてください。'); return;
  }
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
$('webVerifyReceipt').onclick=()=>{
  const s=live; if (s?.stage!=='pending-receipt') return;
  s.stage='applying';state();post(s,{action:'receipt',position:s.position});
};
$('webCancel').onclick=()=>{if(live?.stage!=='applying')finish(inFlight(live)?'unknown':'cancel');};
async function permissionText() {
  try {
    $('webPermission').textContent = await chrome.permissions.contains(scheme)
      ? 'ChromeのHTTP(S)許可が有効です。' : '初回のみChromeのHTTP(S)許可が必要です。';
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
