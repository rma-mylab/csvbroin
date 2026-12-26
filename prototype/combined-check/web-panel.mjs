import { focusWebDataCell, scenarioTableView, setWebNote, webMarkRun, setWebReplace, webMoveRow, webRetry, webRowIds, webRowInfo, webRunRows, webShowRow } from './data.mjs';
import { mountSource } from './web-table.mjs';
import { compareTables } from './web-reload.mjs';
import { locateWebPreflightIssue, webCellReturnPosition } from './web-preflight.mjs';
import { bareText, waitProblem, waitsTooSoon } from './web-workflow.mjs';
import { createRowResults, resultsFile } from './web-results.mjs';
import { briefOf, fixOf, formerRow, homeProblems, reasonTexts, reasonWith, reasons } from './web-reasons.mjs';
import { fitValue, foldText, switchValue } from './web-values.mjs';
import { clueValid, freePlanName, makePlan, matchColumns } from './web-plans.mjs';
import { createPlanStore } from './web-store.mjs';
import { mountSavedPlans, newPlanId } from './web-saved.mjs';
import { workflowColumns } from './workflow-adapter.mjs';
import { mountTutorial } from './web-tutorial.mjs';
import { choicesFor, screenOf, screens } from './web-screen.mjs';
import { acceptTargetName, acceptTargetShape, targetNameAllowed } from './web-target-name.mjs';

const $ = id => document.getElementById(id);
const scheme = { origins: ['http://*/*', 'https://*/*'] };
const tabs = ['dataTab', 'planTab', 'runTab'].map($);
// The connection ended: the targets are gone.
const notices = Object.freeze({
  permission: '対象のHTTP(S)の画面とChromeのサイト許可を確認してください。操作は停止しました。',
  context: '対象のタブ・パネル・接続が変わったため停止しました。この行には入力していません。',
  timeout: 'ページからの応答がないため停止しました。この行には入力していません。ページの状態を確認し、対象を選び直してください。',
  unknown: '入力結果を確認できないため停止しました。ページで結果を確認してください。同じ行は自動でやり直しません。',
  cancel: '選んだ対象をすべて外しました。手順は残っています。',
});
// Why the targets were given up while nothing was running.
const idleNotices = Object.freeze({
  context: '対象のタブ・パネル・接続が変わったため、選んだ対象を外しました。対象を選び直してください。',
  timeout: 'ページからの応答がないため、選んだ対象を外しました。ページの状態を確認し、対象を選び直してください。',
});
const waits = Object.freeze({
  missing: '対象が見つかるのを待っています。',
  many: '対象が1つに決まるのを待っています。',
  changed: 'ボタンの文字などが、選んだときと同じになるのを待っています。',
  shifted: '欄の名前が、選んだときと同じになるのを待っています。',
  blocked: '対象が操作できるようになるのを待っています。',
  value: '選択肢が出るのを待っています。',
  'former-click': '画面が変わるのを待っています。',
  'former-input': '画面が変わるのを待っています。',
  'former-last-click': '画面が変わるのを待っています。',
  'former-last-input': '画面が変わるのを待っています。',
  'former-back': '画面が変わるのを待っています。',
  gone: '待っていた列の値が、もう一度出るのを待っています。',
  mark: '目印の文字が出るのを待っています。',
  stale: '目印の文字が新しく出るのを待っています。',
  reload: 'ページが読み込み直されたため、入力した値が残っているか確認しています。',
  load: 'ページの読み込みを待っています。',
  confirm: 'Chrome の確認への応答を待っています。対象ページで OK またはキャンセルを選んでください。中止するときは、確認画面でもキャンセルしてください。',
  page: 'ページの応答を待っています。確認画面が出ていれば、答えてください。',
});
// Found by the check before the run. Nothing was written and every target is still set.
const problems = Object.freeze({
  target: '対象が見つからないか、複数あります。この手順の「選び直す」を押すか、対象のあるページを開いてください。',
  value: '文字数・改行・選択肢・日付や数値の形などが対象の欄に合いません。値を修正するか、対象を選び直してください。',
});
const emptyWait = '待つ列の値が空です。値を入れるか、待つ列を選び直してください。';
const labels = { text: '入力欄', textarea: '複数行入力欄', select: '選択肢', email: 'メール欄', tel: '電話番号欄', number: '数値欄', date: '日付欄',
  search: '検索欄', url: 'URL欄', checkbox: 'チェックボックス', radio: 'ラジオボタン', click:'クリック', scroll:'スクロール' };
// The checks of panel-scope.js. What to do is the same for all; the number tells which of them failed.
const unsure = number => 'パネルを確認できませんでした。Chromeのツールバーのcsvbroinアイコンから開き直してください。（確認番号 '+number+'）';
const pickNotices = Object.freeze({
  checking: '対象のタブ・ページを確認しています。',
  selecting: 'このパネルを開いたタブのページで、青い枠が出る欄やボタンをクリックしてください。',
  selected: '対象を選びました。',
  rejected: 'ここは選べないか、もう選んであります。青い枠が出る別の場所をクリックしてください。',
  'rejected-many': '同じ名前・見出し・文字のものがほかにもあり、1つに決められないため選べません。青い枠が出る別の場所をクリックしてください。',
  // The way back and a click step never say the same (#98): the first when a step is chosen, the other for the way back.
  'rejected-words': '次の行への戻り方と同じ文字のボタン・リンクは、手順に選べません（同じ行が2回登録されるのを防ぐためです）。別の場所をクリックするか、取り消してから「戻り方を選び直す」（出ていなければ「最初のページを開き直す」）を押してください。',
  'rejected-words-way': '「クリック」の手順と同じ文字のボタン・リンクは、戻り方に選べません（同じ行が2回登録されるのを防ぐためです）。別の場所をクリックするか、取り消してから「最初のページを開き直す」を選んでください（開き直すと最初の画面に戻るサイトに限ります）。',
  cancel: '対象の選択を取り消しました。選んだ対象は残っています。',
  'rejected-kept': 'ここは選べないか、もう選んであります。以前に選んだ対象のままです。変えるときは、青い枠が出る別の場所をクリックしてください。',
  'cancel-kept': '対象の選び直しを取り消しました。以前に選んだ対象のままです。',
  permission: '対象はHTTP(S)のWebページです。Chromeのサイト許可を確認してください。',
  panel: 'サイドパネルの情報をChromeから取得できませんでした。',
  'panel-record': unsure(1),
  'panel-sender': unsure(2),
  'panel-document': unsure(3),
  'panel-owner': unsure(4),
  'panel-options': unsure(5),
  'panel-tab': 'パネルを開いたタブが、閉じられたか別のウィンドウへ移りました。Chromeのツールバーのcsvbroinアイコンから開き直してください。',
  tab: '対象のタブ・ページを確認できません。対象ページの読み込みが終わってから選び直してください。',
  connection: 'Webページへ接続できませんでした。対象ページを確認して選び直してください。',
  context: 'タブ・ページ・接続が変わったため中止しました。対象ページを確認して選び直してください。',
  moved: 'ページが移動したため、対象の選択を取り消しました。選んだ対象は残っています。',
  elsewhere: '別のサイトが開いているため、対象を選べません。選んだ対象は残っています。',
  loading: 'ページの読み込みが終わらないため、対象を選べません。選んだ対象は残っています。',
  timeout: 'ページからの応答がないため中止しました。ページの状態を確認し、対象を選び直してください。',
  column: '先に、表の列を選んでください。',
  limit: '対象をこれ以上設定できません。「許可と注意」の「すべて外す」を押して設定し直してください。',
  busy: '別の操作中は対象を選べません。現在の処理を終了してから選び直してください。',
});
// How a chosen element is named on screen: its kind, and a short name
// only for controls. The name came from the page and is shown as text only.
const shapeWords = { button:'ボタン', heading:'見出し', section:'区画', link:'リンク', input:'入力欄', textarea:'複数行入力欄', select:'選択肢', other:'選んだ場所' };
const kindWords = { input:'入力', click:'クリック', scroll:'スクロール', wait:'待機' };
// text is what the user typed into the step, value what the row has in the column of the step. Both are shown as text only.
const waitText = ({ mode, text, seconds }, value='', verb='') => mode==='seconds' ? seconds+'秒待つ' :
  mode==='value' && !value ? '表の値が出るまで'+verb+'（最大'+seconds+'秒）' :
  '「'+(mode==='value' ? value : text)+'」が'+(mode==='vanish' ? '消える' : '出る')+'まで'+verb+'（最大'+seconds+'秒）';
// Input steps write a column, and a wait may look for one (#121).
const usesColumn = step => step.kind==='fill' || (step.kind==='wait' && step.mode==='value');
const cellOf = (op, row) => row?.cells.find(([column])=>column===op?.column)?.[1] ?? '';
const targetKind = (field, shape) => field==='click' ? shape==='link' ? 'リンク' : 'ボタン' : field==='scroll' ? shapeWords[shape] ?? shapeWords.other : labels[field];
const targetText = ({ field, shape, name }) => targetKind(field, shape)+(name ? '「'+name+'」' : '');
// A mark tells the target of one step apart for the panel, the worker and the page. It stays the same however the
// steps are moved, and is not given to another target during a connection, except after every step was deleted: the
// worker forgets the former targets before the next choice. The user sees another number: numbersNow.
const marks = new Map();
let nextMark = 1;
const maxTargets = 30; // Same limit as the page script.
// The button or link that leads back to the first page is chosen like a target of a step.
const returnId='web-return';
// Whether two saved clues may be one button, as the page decides it for the way back (#98): by the words,
// and where neither has words, only the same element.
const samePress=(one,other)=>Boolean(one && other) && (one.label || other.label ? one.label===other.label :
  one.id===other.id && one.type===other.type && one.dialog===other.dialog);
// What came of each row, and the row that ended on the way: { id, mode }. In memory only.
const results=createRowResults();
let halted=null;
// The result screen (#94): whether it is shown, and what happened in the run that ended last. The report is only for
// the eye. It may hold values, so it stays in memory: not saved, not in a log, not in the file of the results.
let showResult=false, report=null;
// Whether the steps were asked for before there was a table: until then the panel shows how to begin (#94).
let begun=false;
const nextAfter = id => {
  const ids=webRowIds(), at=ids.indexOf(id);
  return at<0 ? null : ids.slice(at+1).find(next=>!results.settled(next)) ?? null;
};
// After a halt before writing, offer this row or the first unsettled row after it.
function offerResumeAt(s, id) {
  const next = results.settled(id) ? nextAfter(id) : id;
  if (next===null) return '';
  halted={id:next,mode:s.mode,atNext:true};
  webShowRow(next);
  return (webRowIds().indexOf(next)+1)+'行目から続けられます。';
}
// Whether there are results that were not saved as a file yet.
let unsaved=false;
const noteResult=(id,result)=>{ webMarkRun(); results.record(id,result); unsaved=true; ranHere||=results.settled(id); };
// The results go with their table, but its rows may be in the next one too (#138). In memory only, and never a value.
// ranHere: whether a row of this table was run. ranBefore: the same of any table before it. noticed: the rows of this
// table that were to run when a run was started with the notice in view. A row that is passed over leaves it again.
let ranHere=false, ranBefore=false;
const noticed=new Set();
const otherTable=()=>{ ranBefore||=ranHere; ranHere=false; noticed.clear(); };
const maxReviews=3; // In a row.
const again='もう一度実行すると、二重に入力・送信されることがあります。';
let live=null, nextSlot=1, preflightProblem=null, pickFeedback=null;
// Steps shown in the workflow list. Their targets live in live.entries, their clues in own.
let listedSteps=[], reviewNotice='';
// What the list has to change because another table was loaded. Reported once.
let listEdit=null;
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
// ---- The steps as they are kept (#51 C-2) ----
// own: what is saved of the steps on screen. clues: by step, as the worker sent them; they stay
// when the connection ends, so that the saved steps lose nothing. columns: the number and header
// of the column a step had last. guessed: columns that only their number told. last: as saved.
// shape: the steps as they were opened, without their columns. at: the page that was last decided about.
const blankPlan = () => ({ shape:null, at:null, id:null, name:'', origin:null, path:null, home:null, clues:new Map(), columns:new Map(), guessed:new Map(), last:null, failed:false });
let own=blankPlan();
const planStore=createPlanStore((() => { try { return globalThis.localStorage; } catch { return null; } })());
// The tab this panel was opened for, and the site it shows: { origin, path, ready }.
const ownTab=/^\?webTab=(\d+)&/.exec(globalThis.location?.search ?? '')?.[1];
let site=null, declined=false;
// Whether that tab shows the practice page that comes with the extension (#72).
let practice=false;
async function showsPractice() {
  try {
    const url=chrome.runtime.getURL('tutorial.html');
    return (await chrome.runtime.getContexts({ contextTypes:['TAB'], tabIds:[Number(ownTab)], documentUrls:[url], frameIds:[0] })).length===1;
  } catch { return false; }
}
const source=mountSource(document,{ table:scenarioTableView, retry:webRetry, changed:()=>showBegin() });
// How far the user has come, for the guide of the tutorial.
function tutorialFacts() {
  const s=live, table=scenarioTableView(), names=table?.header ? table.rows[0].values.map(text=>text.trim()) : [];
  const about=step=>step && { kind:step.kind, header:names[table?.columns.indexOf(step.columnId)] ?? null };
  const sum=results.size() ? results.count(webRowIds()) : null;
  return { table:table && names, away:$('webPane').hidden, screen:screenNow(), stage:s?.stage ?? null, mode:s?.mode ?? null,
    steps:listedSteps.map(step=>({ ...about(step), target:s?.entries.some(x=>x.id===step.id) ? own.clues.get(step.id)?.id ?? '' : null })),
    picking:about(listedSteps.find(step=>step.id===s?.pickingId)) ?? null,
    results:sum && { pending:sum.pending, done:sum.success+sum.done, unsaved },
    offered:showResult ? choices().actions.map(x=>x.name) : [],
    halted:halted && { next:halted.atNext || Boolean(nextAfter(halted.id)), code:results.get(halted.id)?.code ?? null } };
}
const tutorial=mountTutorial(document,Number(ownTab),{ facts:tutorialFacts, restart:()=>globalThis.location.reload() });
// Steps opened before a table is there hold a column of their own until one is loaded.
const pendingFrom=1e12;
let nextPending=pendingFrom, replacing=false;
const tableShape=table=>({ width:table.columns.length, names:table.header ? table.rows[0].values : null });
function planNow() {
  const table=scenarioTableView(), names=table?.header ? table.rows[0].values : null;
  const target=id=>own.clues.get(id) ?? null;
  const assigned=new Set(), unassigned=[];
  const steps=listedSteps.map(step=>{
    if (step.kind==='wait' && !usesColumn(step)) return { kind:'wait', mode:step.mode, text:step.text, seconds:step.seconds };
    if (!usesColumn(step)) return { kind:step.kind, target:target(step.id) };
    const at=table ? table.columns.indexOf(step.columnId) : -1;
    const former=own.columns.get(step.id);
    if (at>=0) {
      // The position can move while the original heading is still awaiting confirmation.
      const header=(own.guessed.get(step.id)===step.columnId ? former?.header : names?.[at]) ?? null;
      own.columns.set(step.id,{ column:at+1, header });
      assigned.add(at+1);
    } else if (step.columnId===undefined) own.columns.delete(step.id);
    const saved={ column:null, header:null, ...own.columns.get(step.id),
      ...(step.kind==='fill' ? { kind:'fill', target:target(step.id) } : { kind:'wait', mode:step.mode, seconds:step.seconds }) };
    if (table && at<0 && step.columnId!==undefined && former) unassigned.push({ id:step.id, pending:step.columnId>pendingFrom, saved });
    return saved;
  });
  // With a table loaded, an obsolete column ID is unassigned. A pending
  // saved step may keep its position only if no active step uses it.
  for (const {id,pending,saved} of unassigned) if (!pending || assigned.has(saved.column)) {
    saved.column=null;
    if (names?.includes(saved.header)) saved.header=null;
    own.columns.set(id,{ column:null, header:saved.header });
  }
  return makePlan({ name:own.name, origin:own.origin, path:own.path, steps, success:{ text:$('webMark').value, seconds:markSeconds() },
  home:own.home==='button' ? target(returnId) && { how:'button', target:target(returnId) } : own.home && { how:own.home } });
}
// Saved with every change, once a target was chosen: before that the site is not known.
function keepPlan() {
  if (replacing) return; // The old steps have yet to be matched to the new table.
  if (!listedSteps.length) {
    // Nothing is left on screen. What was saved last stays, and is not opened again by itself.
    if (own.id) { own=blankPlan(); declined=true; }
    return;
  }
  if (!/^https?:/.test(own.origin ?? '')) return; // Nothing yet, or the practice page: its steps are not kept.
  if (!own.id) {
    if (!listedSteps.some(step=>own.clues.has(step.id))) return;
    own.id=newPlanId();
    own.name=freePlanName('',planStore.list().filter(item=>item.plan.origin===own.origin).map(item=>item.plan.name));
  }
  const plan=planNow(), text=JSON.stringify(plan);
  if (!plan || text===own.last) return;
  own.failed=!planStore.save(own.id,plan);
  if (!own.failed) own.last=text;
}
const saved=mountSavedPlans(document,planStore,{
  state:()=>({ id:own.id, name:own.name, origin:site?.origin ?? (ownTab ? null : own.origin), busy:Boolean(live && live.stage!=='mapping'), live:Boolean(live), failed:own.failed }),
  open:item=>openPlan(item),
  clear:text=>dropAll(()=>{},text),
  rename:name=>{ own.name=name; state(); },
});
// Puts saved steps on screen and looks for their targets. Nothing is run.
function openPlan({ id, plan }) {
  if (live && live.stage!=='mapping') return;
  const former=live;
  live=null;
  try { former?.port?.disconnect(); } catch {}
  marks.clear(); nextMark=1; nextSlot=1;
  halted=null; showResult=false; preflightProblem=null; reviewNotice=''; pickFeedback=null;
  own={ ...blankPlan(), id, name:plan.name, origin:plan.origin, path:plan.path, home:plan.home?.how ?? null };
  $('webMark').value=plan.success?.text ?? '';
  $('webMarkSeconds').value=String(plan.success?.seconds ?? 30);
  const entries=[], targets=[];
  const take=(stepId,kind,clue)=>{
    const mark=nextMark++, shape=kind==='scroll' ? 'other' : kind==='click' ? clue.type==='A' ? 'link' : 'button' : ['textarea','select'].includes(clue.type) ? clue.type : 'input';
    const target=kind==='input' ? mark : String(nextSlot++);
    marks.set(stepId,mark);
    own.clues.set(stepId,clue);
    entries.push({ id:stepId, kind, target, mark, field:kind==='input' ? clue.type : kind, shape, name:'' });
    targets.push({ role:kind, target, mark, clue });
  };
  listedSteps=plan.steps.map((step,i)=>{
    const stepId='saved-'+(i+1);
    const columnId=usesColumn(step) ? ++nextPending : undefined;
    if (columnId) own.columns.set(stepId,{ column:step.column, header:step.header });
    if (step.kind==='wait') return { id:stepId, kind:'wait', mode:step.mode, ...(columnId ? { columnId } : step.mode==='seconds' ? {} : { text:step.text }), seconds:step.seconds };
    if (step.target) take(stepId,step.kind==='fill' ? 'input' : step.kind,step.target);
    return { id:stepId, kind:step.kind, ...(columnId ? { columnId } : {}) };
  });
  if (plan.home?.how==='button') take(returnId,'click',plan.home.target);
  fitColumns();
  const now=planNow();
  own.last=JSON.stringify(now);
  own.shape=shapeOf(now);
  own.at=site?.path ?? null;
  planStore.save(id,plan); // Now the one that was used last.
  listEdit={ replaceSteps:true, steps:listedSteps.map(step=>step.kind!=='wait' ? step :
    { text:'', ...step, limit:step.mode==='seconds' ? 30 : step.seconds, seconds:step.mode==='seconds' ? step.seconds : 3 }) };
  if (!targets.length) {
    say(openSaid='保存した手順セット「'+own.name+'」を開きました。対象を選んでください。');
    return state();
  }
  const s=live=connection({ entries, home:own.home, reopenPath:plan.path, opened:true });
  say(openSaid='保存した手順セット「'+own.name+'」を開きました。対象を探しています。');
  state();
  connect(s,{ action:'restore', origin:own.origin, path:own.path, targets });
}
// Gives the steps that wait for a table the columns of the one that is there now. Returns
// the pairs of the former and the new column.
function fitColumns() {
  const table=scenarioTableView(), pending=kind=>table ? listedSteps.filter(step=>step.kind===kind && usesColumn(step) && step.columnId>pendingFrom) : [];
  const fills=pending('fill'), reads=pending('wait'), waiting=[...fills,...reads];
  if (!waiting.length) return [];
  const taken=listedSteps.filter(step=>step.kind==='fill').map(step=>table.columns.indexOf(step.columnId)).filter(at=>at>=0);
  const match=(steps,used)=>matchColumns(steps.map(step=>own.columns.get(step.id) ?? { column:null, header:null }),tableShape(table),used);
  // A wait only reads, so that no column is taken from a field by it. Its number alone tells too little: to wait for
  // the value of another column would let the wrong row pass (#121). Then the user chooses the column.
  const found=[...match(fills,taken),...match(reads,[]).map(x=>x?.sure ? x : null)];
  const moved=waiting.flatMap((step,i)=>found[i] ? [[step.columnId,table.columns[found[i].at]]] : []), to=new Map(moved);
  waiting.forEach((step,i)=>{ if (found[i] && !found[i].sure) own.guessed.set(step.id,to.get(step.columnId)); });
  listedSteps=listedSteps.map(step=>to.has(step.columnId) ? { ...step, columnId:to.get(step.columnId) } : step);
  return moved;
}
function settleColumns() {
  if (replacing || (live && live.stage!=='mapping')) return;
  const moved=fitColumns();
  if (!moved.length) return;
  listEdit={ ...listEdit, remap:[...(listEdit?.remap ?? []),...moved] };
}
// Steps whose column only its number told, and that still have it.
const guessedSteps=()=>listedSteps.flatMap((step,i)=>own.guessed.has(step.id) && own.guessed.get(step.id)===step.columnId ? [i+1] : []);
// Steps whose target is not on the page now, by their numbers.
const goneSteps=s=>listedSteps.flatMap((step,i)=>s.entries.some(x=>x.id===step.id && s.missing.includes(x.mark)) ? [i+1] : []);
// The message about opening the steps. The screen before a table tells the same in its own words, as it is now.
let openSaid=$('webStatus').textContent; // At first: how to begin.
// What became of the targets that were looked for, said once.
function opened(s) {
  if (!s.opened || !s.looked || s.stage!=='mapping' || s.elsewhere) return;
  s.opened=false;
  const gone=goneSteps(s);
  say(openSaid='保存した手順セット「'+own.name+'」を開きました。'+(gone.length ? '手順'+gone.join('、')+'の対象は、このページにありません。ほかのページの対象なら、そのままで使えます。そうでなければ、その手順だけ「選び直す」を押してください。' :
    '対象はすべて見つかりました。')+(!scenarioTableView() && listedSteps.some(usesColumn) ? '表を読み込むと、実行できます。' : ''));
}
const shapeOf = plan => plan && JSON.stringify([plan.steps.map(({ column, header, ...step })=>step), plan.success, plan.home]);
// Another page of the site, with none of the fields (a button such as "register" is often on
// every page, so it only counts where there is no field): the steps saved for that page take over, if
// nothing was changed or run since these were opened. Otherwise it is only said, as steps may go
// over several pages. Once for each page, so that going back to the former steps by hand stays.
function followPage() {
  const s=live;
  if (!site?.ready || !s?.fresh || s.stage!=='mapping' || s.elsewhere || halted || !own.id || !s.entries.length || site.origin!==own.origin) return;
  const here=x=>!s.missing.includes(x.mark), fields=s.entries.filter(x=>x.kind==='input');
  if ((fields.length ? fields : s.entries).some(here)) { own.at=null; return; }
  if (site.path===own.at || site.path===own.path) return;
  own.at=site.path;
  const item=planStore.list().find(({ id, plan })=>id!==own.id && plan.origin===site.origin && plan.path===site.path);
  const untouched=!s.ran && own.shape!==null && own.shape===shapeOf(planNow());
  if (item && untouched) return openPlan(item);
  if (item) say((s.result ? s.result+' ' : '')+'このページには、保存した手順セット「'+item.plan.name+'」があります。使うときは、手順セットの見出しを開き、「切り替える」を押してください。');
  else if (untouched && !s.entries.some(here)) say('手順セット「'+own.name+'」の対象は、このページにありません。ほかのページの対象なら、そのままで使えます。このページの手順を作るときは、手順セットの見出しを開き、「新しい手順セットを作る」を押してください。');
}
// The site in the tab; its address can only be read where the user allowed it. If the list is empty,
// the steps used last on this page are opened, or else those used last on the site.
async function lookAtSite() {
  if (!ownTab) return;
  let found=null;
  try {
    const tab=await chrome.tabs.get(Number(ownTab)), url=new URL(tab.url);
    if (['http:','https:'].includes(url.protocol)) found={ origin:url.origin, path:url.pathname, ready:tab.status==='complete' && !tab.pendingUrl };
  } catch {}
  practice=!found && await showsPractice();
  $('webSaved').hidden=$('tutorialEntry').hidden=practice;
  $('webGuideNote').hidden=!practice;
  if (practice) $('webGrant').hidden=true; // The practice page needs no permission.
  tutorial.show(practice);
  if (found && site && found.origin!==site.origin) declined=false;
  site=found;
  showBegin();
  if (live && !site?.ready) live.fresh=false; // What is missing was told of the former page.
  if (site?.ready && !live && !listedSteps.length && !declined && !$('webPane').hidden) {
    const here=planStore.list().filter(({ plan })=>plan.origin===found.origin);
    const item=here.find(({ plan })=>plan.path===found.path) ?? here[0];
    if (item) return openPlan(item);
  }
  saved.draw();
  followPage();
}
const listeners=new Set(), emitted=()=> {
  const s=live, table=scenarioTableView();
  const problem = preflightProblem && preflightProblem.generation === table?.generation ?
    { ...preflightProblem, message: (preflightProblem.why ? reasons[preflightProblem.why]+'。' : '')+
      (preflightProblem.code==='value' && listedSteps[preflightProblem.stepNumber-1]?.kind==='wait' ? emptyWait : problems[preflightProblem.code]) } : null;
  const entries=s?.entries ?? halted?.recovery?.entries ?? [];
  const snapshot={mappings:entries.map(x=>({id:x.id,kind:x.kind==='input'?'fill':x.kind,
    columnId:listedSteps.find(step=>step.id===x.id)?.columnId,label:targetText(x),name:x.name ?? '',seen:Boolean(s?.looked && !s.elsewhere && !s.missing.includes(x.mark)),
    absent:Boolean(s?.elsewhere || s?.missing.includes(x.mark)),placed:Boolean(s?.placed.includes(x.mark))})),
    settingProblem:markProblem(),
    halted:halted ? { next:halted.atNext || Boolean(nextAfter(halted.id)), again:!halted.atNext, fill:Boolean(halted.atNext && report?.kind!=='review' && !report?.check) } : null,reviewNotice,
    screen:screenNow(),outcome:showResult ? choices() : null,
    stage:s?.stage??null,pickingStepId:s?.pickingId??null,problem,pickFeedback,...listEdit};
  if (listeners.size) listEdit=null; // Kept until the list is there to hear it.
  for (const fn of listeners) { try { fn(snapshot); } catch {} }
};
// The seconds count only together with a text.
const markSeconds = () => $('webMarkSeconds').value.trim()==='' ? NaN : Number($('webMarkSeconds').value);
const markProblem = () => bareText($('webMark').value) && waitProblem({mode:'seconds',seconds:markSeconds()}) ?
  '成功の目印を待つ秒数を、1〜300にしてください。' : '';
// stopping: the stop was sent; the row may still have ended by itself.
const inFlight = s => ['applying', 'stopping'].includes(s?.stage);
// why: the reason the message tells, whose ways to mend it are folded in under it.
const say = (message, why='') => { $('webStatus').textContent = message; statusFix = fixOf(why); tellOnce(); };
let statusFix=[];
// The result screen tells what the message of the end tells, so that one is only read aloud there. Any other is seen.
// The same for opening the steps, on the screen before a table.
const tellOnce = () => {
  const text=$('webStatus').textContent, screen=document.body.dataset.screen;
  const told = screen==='result' ? Boolean(report?.said) && report.said===text : screen==='start' ? openSaid===text :
    // On the edit screen the row in view tells why it stopped, above.
    screen==='edit' && report?.kind==='review' && report.said===text && !$('webRowResult').hidden && webRowInfo()?.id===report.id;
  $('webStatus').dataset.told = String(told);
  // Not twice on one screen: the row in view may tell the same above.
  showFix('webStatusFix',told || (screen==='edit' && fixes.get('webRowFix')===statusFix.join('\n')) ? [] : statusFix);
};
// The data can be opened and corrected while the targets are being set up, but not
// during a selection, a check or a run.
let locked = false;
function lock(on) {
  if (locked === on) return;
  locked = on;
  for (const tab of tabs) tab.disabled = on;
}
const names = Object.freeze({ success:'成功', done:'実行済み（未確認）', skipped:'飛ばした', review:'要確認', pending:'未実行' });
// What the two that are easily taken for each other mean, under their numbers.
const meanings = Object.freeze({ done:'最後まで終わりました。登録できたかは確認していません。', review:'途中で止まったか、目印の文字が出ませんでした。' });
const clock = at => new Date(at).toLocaleTimeString('ja-JP', { hour:'2-digit', minute:'2-digit' });
// How to mend what stopped a row, folded in. Built anew only when it says something else: opened, it stays open.
const fixTitle='修正方法を見る', fixes=new Map();
const fixList = fix => { const list=node('ul'); list.append(...fix.map(text=>node('li',text+'。'))); return list; };
function fixBox(fix) {
  const box=node('details',undefined,'web-fix');
  box.append(node('summary',fixTitle),fixList(fix));
  return box;
}
function showFix(id, fix) {
  const box=$(id), text=fix.join('\n');
  box.hidden=!fix.length;
  if ((fixes.get(id) ?? '')===text) return;
  fixes.set(id,text);
  box.open=false;
  box.replaceChildren(node('summary',fixTitle),fixList(fix));
}
// The rows that are gone take their results with them. The row in view, then all of them.
function showResults(info) {
  const own=results.size() && info ? results.get(info.id) : null, sum=results.size() ? results.count(webRowIds()) : null;
  const total=sum ? '全体：'+Object.entries(names).filter(([key])=>sum[key]).map(([key,text])=>text+sum[key]).join('・') : '';
  $('webRowResult').hidden=!own;
  $('webRowResult').dataset.state=own?.state ?? '';
  $('webRowState').textContent=own ? 'この行：'+names[own.state] : '';
  $('webRowTime').textContent=own ? clock(own.at) : '';
  $('webRowReason').textContent=own && (own.step || own.code) ? [own.step ? stepName(own.step) : '', briefOf(reasons[own.code] ?? '')].filter(Boolean).join('：')+'。' : '';
  showFix('webRowFix',own ? fixOf(reasons[own.code]) : []);
  $('webTotal').textContent=total;
  $('webTotalRow').hidden=!total && !report;
  $('webTotalNote').textContent=total && unsaved ? 'まだ保存していません' : '';
  if ($('webTableResult')) $('webTableResult').textContent=total; // Not in the panel of the demo.
}
// The rows of the table that are on screen, each with its result in words. No more than one
// page of them exists at a time, whatever the length of the table.
function paintRows(ids) {
  const shown=results.size() ? new Set(ids) : null;
  for (const cell of $('grid').querySelectorAll('th[data-row]')) {
    const id=Number(cell.dataset.row), state=shown?.has(id) ? results.get(id)?.state ?? 'pending' : null;
    let badge=cell.querySelector('.web-state');
    if (!state) { badge?.remove(); continue; }
    if (!badge) {
      badge=document.createElement('span');
      badge.className='web-state';
      cell.append(badge);
    }
    badge.dataset.state=state;
    badge.textContent=names[state];
  }
}
// Whether the results would be lost. It cannot be asked when the panel is closed.
const lossNote = () => unsaved && results.size() ? '保存していない実行結果は消えます。\n' : '';
function showSave(busy) {
  $('webSaveRow').hidden=busy || !results.size();
  // Once the last row is reached, saving is what comes next: then it is in the bar.
  const last=report?.kind==='finished', host=$(last ? 'webBarSave' : 'webOutcomeSave');
  if ($('webSaveRow').parentNode!==host) host.append($('webSaveRow'));
  $('webSave').className=last && unsaved ? 'primary' : '';
  $('webSave').disabled=busy;
  $('webSaveNote').textContent=unsaved ? '結果はまだ保存していません。パネルを閉じるか、別の表に切り替えると消えます。' :
    'ダウンロードを始めました。終わったか確認してください。';
}
function saveResults() {
  if (!results.size() || (live && live.stage!=='mapping')) return;
  let url;
  try {
    const link=document.createElement('a');
    url=URL.createObjectURL(new Blob([resultsFile(webRowIds(),results.get,names,reasonTexts)],{type:'text/csv;charset=utf-8'}));
    link.href=url;
    link.download='csvbroin-results.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    unsaved=false;
    state();
  } catch {
    if (url) URL.revokeObjectURL(url);
    say('結果の保存を始められませんでした。Chromeのダウンロードの設定を確認してください。');
  }
}
// The top of the screen: which data row is used.
function showRow(busy) {
  const info = webRowInfo();
  if (!info) otherTable(); // The table was removed: the next one is put in without replaceTable().
  $('webRowNav').hidden = !info;
  if (!busy) {
    if (results.size()) results.keep(webRowIds());
    if (halted && halted.id!==info?.id) halted=null; // Another row was chosen.
    if (report && report.id!==null && !webRowIds().includes(report.id)) {
      report=null; // Its row is gone.
      if (!info) showResult=false; // And so is the table.
    }
  }
  if (!results.size()) unsaved=false;
  showResults(info);
  paintRows(results.size() ? webRowIds() : []);
  showSave(busy);
  $('webRowValues').textContent = info ? info.values.join('／') : '';
  $('webRowLabel').textContent = !info ? '' : info.row < 1 ? '見出し行' : info.row + '行目／' + info.rows + '行';
  $('webRowPrev').disabled = busy || !info || info.row <= 1;
  $('webRowNext').disabled = busy || !info || info.row >= info.rows;
  $('webLoad').disabled = $('webTable').disabled = busy;
  // The note on a table that was just made is for that moment only (#94).
  const data=$('dataStatus').textContent;
  if (data!==lastData) { lastData=data; freshTable=/^表を作成しました/.test(data); } // What was pasted or made new is told on the table screen.
  // Before a table the buttons tell how to begin. A file that could not be read is always told.
  $('webCsvStatus').textContent = (/^表を作成しました|^新しい表を作りました|を貼り付けました。/.test(data) && !freshTable) || (screenNow()==='start' && data===firstData) ? '' : data;
  $('webCsvStatus').dataset.error = String(Boolean($('dataStatus').classList.contains?.('error')));
}
let lastData='', freshTable=false;
const firstData=$('dataStatus').textContent; // How to begin.
const places = (text, steps) => steps?.length ? text+'手順'+steps.join('、') : '';
const rowList = rows => rows.length+'件（'+rows.slice(0,5).map(row=>row.number).join('、')+'行目'+(rows.length>5 ? 'ほか' : '')+'）';
// Empty cells write nothing, if the user chose so after the check.
const keepBlank = () => $('webBlank').checked;
// The step whose value does not fit in this row, or 0.
const badStep = (s, at) => { const bad=s.bad.get(at); return !bad ? 0 : keepBlank() ? bad.filled : bad.step; };
// Rows that were run already are passed over, unless the user takes them in.
const passed = (s,row) => s.mode==='all' && !$('webAgain').checked && row.id!==s.force && results.settled(row.id);
// The place of the next row to run, or 0. note: rows whose values do not fit are written down.
function nextPlace(s, from, note) {
  for (let at=from; at<=s.rows.length; at++) {
    const row=s.rows[at-1], step=badStep(s,at);
    if (passed(s,row)) continue;
    if (!step) return at;
    if (note) skip(s,row,step);
  }
  return 0;
}
function skip(s, row, step) {
  ++s.sum.skipped;
  noticed.delete(row.id); // Its value may have been corrected in the table before this one, too, and sent then.
  if (row.id!==null && !results.settled(row.id)) noteResult(row.id,{state:'skipped',step,code:s.plan[step-1]?.kind==='wait' ? 'empty' : 'value',at:Date.now(),revision:row.revision});
}
// What is about to happen, for the user to look at before the start. Everything from the page
// or the table is set as text.
function node(tag, text, cls) {
  const made=document.createElement(tag);
  if (text!==undefined) made.textContent=text;
  if (cls) made.className=cls;
  return made;
}
// What goes into a field of this kind, as { value, note }. worded: a choice of a list that the
// page found by its words.
function written(field, text, worded) {
  if (text==='') return { value:'', note:keepBlank() ? '（空欄：入力しません。元の値を残します）' : field==='checkbox' ? '（空欄：オフにします）' : '（空欄：欄を空にします）' };
  if (field==='checkbox' && switchValue(text)!==null) return { value:switchValue(text) ? 'オンにする' : 'オフにする', note:'' };
  if (text.trim()==='') return { value:'', note:'（空白だけの値）' };
  if (field==='radio' || (field==='select' && worded)) return { value:foldText(text), note:'（表示文字で選びます）' };
  const value=fitValue(field,text);
  return value===null || value===text ? { value:text, note:'' } : { value, note:'（「'+text+'」を欄の形式に変換します）' };
}
// The first earlier click step that looks for the same element, or 0. What the buttons around it
// say is left out: the page may show other ones by the time it is chosen again.
function sameClickStep(s, step) {
  const clueAt=i => {
    const op=s.plan[i], entry=op.kind==='click' ? s.entries.find(x=>x.target===op.target) : null;
    const clue=entry && own.clues.get(entry.id);
    return clue ? JSON.stringify([clue.type,clue.id,clue.name,clue.label,clue.dialog]) : null;
  };
  const clue=clueAt(step-1);
  return clue===null ? 0 : s.plan.findIndex((_,i)=>i<step-1 && clueAt(i)===clue)+1;
}
// Clicks with the same words, one right after the other, where nothing tells the page that the next screen is
// there (#108): the screens look the same, or an older version chose a step and kept no screen.
function sameScreenClicks(s) {
  const clues=s.plan.map(op=>op.kind==='click' ? own.clues.get(s.entries.find(x=>x.target===op.target)?.id) : null);
  const groups=[];
  let older=false;
  for (let i=1;i<clues.length;i++) {
    const [one,two]=[clues[i-1],clues[i]];
    if (!one || !two?.label || one.label!==two.label || two.dialog!==undefined) continue;
    const known=one.screen && two.screen;
    if (known && one.screen.join()!==two.screen.join()) continue;
    older||=!known;
    if (groups.at(-1)?.at(-1)===i) groups.at(-1).push(i+1); else groups.push([i,i+1]);
  }
  if (!groups.length) return [];
  return ['手順'+groups.map(steps=>steps.join('・')).join('、')+'は同じ文字のボタンを続けて押します。'+(older ? '以前に選んだ手順のため、' : '画面の違いを見分けられないため、')+
    '切り替わりが遅いと前の画面のボタンをもう一度押し、二重に登録することがあります。別の画面のボタンなら、間に「待機」（次の画面だけに出る文字）を追加してください。'+
    (older ? '選び直すと見分けやすくなります。' : '')+'同じ画面で続けて押すだけなら、このままで大丈夫です。'];
}
// One step on one line, as in the list: "A列 氏名 → 氏名：値". at: the place of the row.
const columnName = op => workflowColumns(scenarioTableView(),webRowInfo()).find(item=>item.id===op.column)?.label ?? '列';
// What a step does, in the words of its line. row: the one whose value a wait looks for, or null.
function stepWords(s, op, row) {
  const entry=s.entries.find(x=>x.target===op.target), what=entry?.name ? '「'+entry.name+'」' : targetKind(entry?.field,entry?.shape);
  if (op.kind==='wait') return op.mode==='value' && !cellOf(op,row) ? columnName(op)+' の値が出るまで待つ' : waitText(op,shorten(cellOf(op,row)),'待つ');
  return op.kind==='click' ? what+'を押す' : op.kind==='scroll' ? what+'へ移動' : columnName(op)+' → '+(entry?.name || targetKind(entry?.field,entry?.shape));
}
// An empty cell that is not entered, as the user chose.
const leftAlone = (op, row) => op.kind==='input' && keepBlank() && cellOf(op,row)==='';
// running: the line of the run screen, where an empty cell that is left alone is told by its state.
function planLine(s, op, row, step, at, running=false) {
  const line=node('li',undefined,'web-plan-step'), entry=s.entries.find(x=>x.target===op.target);
  line.dataset.kind=op.kind==='input' ? 'fill' : op.kind;
  const badge=node('span',String(step),'workflow-number');
  badge.setAttribute('aria-hidden','true');
  const text=node('span',undefined,'web-plan-text');
  text.append(node('span',step+'：'+kindWords[op.kind]+'｜','workflow-sr')); // The badge is not read aloud.
  const column=columnName(op);
  const named=entry?.name ? '「'+entry.name+'」' : '';
  if (op.kind==='wait') {
    const value=cellOf(op,row);
    text.append(node('span',op.mode==='value' && !value ? column+' の値が出るまで待つ（最大'+op.seconds+'秒）' : waitText(op,value,'待つ')));
    line.append(badge,text);
    return line;
  }
  const what=named || targetKind(entry?.field,entry?.shape);
  if (op.kind==='click') text.append(node('span',what+'を押す'));
  else if (op.kind==='scroll') text.append(node('span',what+'へ移動'));
  else text.append(node('span',column+' → '+(entry?.name || targetKind(entry?.field,entry?.shape))));
  // Two buttons may be called the same, so a step that clicks an earlier one again says so.
  const same=op.kind==='click' ? sameClickStep(s,step) : 0;
  if (same) text.append(node('span','（手順'+same+'と同じ対象）','web-plan-note'));
  if (op.kind==='input' && row) {
    const { value, note }=written(entry.field,row.cells.find(([col])=>col===op.column)[1],s.worded.get(step)?.has(at));
    text.append(node('span','：'));
    if (value) text.append(node('span',value,'web-plan-value'));
    if (note && !(running && leftAlone(op,row))) text.append(node('span',note,'web-plan-note'));
  }
  line.append(badge,text);
  return line;
}
function factList(title, facts, cls) {
  if (!facts.length) return [];
  const box=node('div',undefined,cls), list=node('ul');
  list.append(...facts.map(text=>node('li',text)));
  box.append(node('h3',title),list);
  return [box];
}
// The rows of the table that a start would run. One whose value does not fit is not among them, until it is corrected.
const toRun = s => s.rows.filter((row,i)=>row.id!==null && !badStep(s,i+1) && !passed(s,row));
// Whether one of them may have been run with a table before this one. The panel cannot tell: it only says so.
const mayRepeat = s => ranBefore && toRun(s).some(row=>!noticed.has(row.id));
function preview(s) {
  const all=s.mode==='all', at=nextPlace(s,1), row=s.rows[at-1];
  const empty=(x,i)=>s.plan[badStep(s,i+1)-1]?.kind==='wait';
  const bad=s.rows.filter((x,i)=>badStep(s,i+1) && !passed(s,x)), left=s.rows.filter(x=>passed(s,x));
  const own=row && (!all || row.id===s.force) ? results.get(row.id) : null;
  // Fields that hold something and that a row to run writes.
  const overwrite=!keepBlank() ? s.overwrite : s.holds.filter(step=>s.rows.some((x,i)=>!badStep(s,i+1) && !passed(s,x) &&
    x.cells.find(([col])=>col===s.plan[step-1]?.column)?.[1]!=='')).length;
  const group=(text,rows,why='')=>rows.length ? [text+'：'+rowList(rows)+(why ? '。'+why+'。' : '')] : [];
  const inState=state=>left.filter(x=>results.get(x.id).state===state);
  const which=!row ? '' : row.id===null ? '1回（表は使いません）' :
    all ? s.rows.length-bad.length-left.length+'件（'+row.number+'行目から）' : row.number+'行目だけ';
  const plan=node('ol',undefined,'web-plan');
  plan.setAttribute('aria-label','実行する手順');
  plan.append(...s.plan.map((op,i)=>planLine(s,op,row,i+1,at)));
  const details=[
    ...factList('注意',[
      ...(mayRepeat(s) ? ['前の表で実行した行が、この表にもないか確認してください。'+again] : []),
      ...(own && results.settled(row.id) ? ['この行は'+names[own.state]+'です。'+again] : []),
      ...(overwrite ? ['すでに値が入っている欄が'+overwrite+'件あります。上書きします。'] : []),
      ...(s.later?.length ? [places('あとのページの欄：',s.later)+'。開始前には、すでに値が入っているか調べられません。入っていても上書きします。'] : []),
      ...group('実行した後に値を変えた行',s.rows.filter(x=>results.settled(x.id) && results.get(x.id).revision!==x.revision)),
      ...(s.shifted?.length ? [places('このページでは欄がずれている手順：',s.shifted)+'。このページの欄なら、その手順で止まるので、選び直してください。あとのページの欄なら、そのままで使えます。'] : []),
      ...(s.renamed?.length ? [places('欄の名前が、選んだ時と違う手順：',s.renamed)+'。ページの印の場所が正しいか確認し、このページの違う欄なら、選び直してください。あとのページの欄なら、そのままで使えます。'] : []),
      ...(s.placedSteps?.length ? [places('位置だけで探す対象：',s.placedSteps)+'。ID・名前・見出しでは決められない欄です。ページの印の場所が正しいか確認してください。欄の数や並びが変わると止まります。'] : []),
      ...(guessedSteps().length ? [places('表の見出し名が合わず、列の番号で合わせました：',guessedSteps())+'。入る値が正しいか確認してください。'] : []),
      ...sameScreenClicks(s),
      ...(s.shown ? ['目印の文字は、今のページにも出ています。最後の手順の後に新しく出たときだけ「成功」にします。'] : []),
    ],'web-facts web-facts-warn'),
    ...factList('飛ばす行',[...group('値が欄に合わない行',bad.filter(x=>!empty(x,s.rows.indexOf(x))),'文字数・改行・選択肢・日付や数値の形などが、欄に合いません'),
      ...group('待つ列が空の行',bad.filter(x=>empty(x,s.rows.indexOf(x))),'待つ列の値が空です'),...group('成功の行',inState('success')),
      ...group('実行済み（未確認）の行',inState('done')),...group('要確認の行',inState('review'))],'web-facts'),
  ];
  return [node('p','対象のサイト：'+(practice ? '練習ページ（どこにも送信しません）' : s.origin)),
    which ? node('p','実行する行：'+which,'web-plan-rows') : node('p','実行する行がありません。','web-plan-rows'),
    ...details,
    ...(row && row.id!==null && all ? [node('p',row.number+'行目の手順と、入力する値','web-plan-caption')] : []),plan,
    ...factList('実行の流れ',[
      ...(s.away ? ['開始すると、先に最初のページへ戻ります（'+homeText(s)+'）。'] : []),
      ...(s.blocked?.length ? [places('まだ操作できない対象（使えるまで待ちます）：',s.blocked)] : []),
      ...(s.mark ? ['成功の目印：「'+s.mark+'」（最後の手順の後、最大'+s.markSeconds+'秒待ちます）'] : []),
      ...(s.home && all ? ['次の行への戻り方：'+homeText(s)] : []),
    ],'web-facts')];
}
// ---- The way back to the first page, for the next row ----
const returnEntry = s => s.entries.find(x=>x.id===returnId);
const homeText = s => s.home==='button' ? targetText(returnEntry(s))+'を押す' : '最初のページを開き直す';
const firstEntry = s => s.entries.find(x=>x.id===listedSteps.find(step=>step.kind!=='wait')?.id);
// Asked only after a row, when its first target is not on the page that is shown now.
function showReturn(s) {
  const first=s?.stage==='mapping' && firstEntry(s), info=webRowInfo();
  const needed=Boolean(first && s.ran && listedSteps.some(usesColumn) && info && !s.elsewhere && s.missing.includes(first.mark) && (halted || !results.settled(info.id)));
  // A button that is used as the way back stays in view while the first step has no target, as click
  // steps are still checked against it and it can only be taken back here (#103).
  const choose=needed && (!s.home || s.homeFailed);
  const shown=Boolean(first ? choose || s.home : s?.stage==='mapping' && s.home==='button' && returnEntry(s));
  // Until the button or link is clicked on the page, the same place says so.
  const picking=s?.stage==='selecting' && s.pickingId===returnId;
  const appears=$('webReturn').hidden && choose;
  $('webReturn').hidden=!shown && !picking;
  $('webReturn').dataset.picking=String(picking);
  $('webReturnCancel').hidden=!picking;
  $('webReturnPress').hidden=$('webReturnOpen').hidden=!choose;
  $('webReturnChange').hidden=!shown || choose;
  const refused=pickFeedback?.code==='rejected-words-way' ? 'ここは、「クリック」の手順と同じ文字のため使えません。' :
    pickFeedback?.code.startsWith('rejected') ? 'ここは使えません。' : '';
  const text=picking ? refused+
    'Webページの中の「続けて登録」「一覧へ戻る」などを、クリックしてください。このパネルの中ではありません。' : !shown ? '' : choose ?
    '次の行の最初の対象が、このページにありません。次の行への戻り方を選んでください。選ぶと、その場で試します。' :
    '次の行への戻り方：'+homeText(s);
  if ($('webReturnText').textContent!==text) $('webReturnText').textContent=text; // Read aloud once.
  if (appears) $('webReturn').scrollIntoView?.({ block: 'nearest' });
}
function chooseReturn(how) {
  const s=live;
  if (s?.stage!=='mapping') return;
  if (how==='button') {
    void pick('click',returnId);
    // The pressed button is gone. The keyboard goes on from what can be done now.
    if (live?.pickingId===returnId) {
      $('webReturnCancel').focus?.();
      $('webReturn').scrollIntoView?.({ block: 'nearest' });
    }
    return;
  }
  tryReturn(s,'open');
}
function tryReturn(s, how) {
  const first=firstEntry(s);
  if (!first) return;
  // No way back until this one has been seen to work. What is saved says the same: if the trial is
  // cancelled, a button that is not used must not come back with the steps.
  own.home=s.home=null;
  s.trying=how;
  s.stage='returning';
  say('戻り方を試しています。');
  state();
  post(s,{action:'home',home:homeOf(s,how),first:{role:first.kind,target:first.target}});
}
const homeOf = (s, how) => how==='button' ? { how, back:returnEntry(s).target } : { how };
function tried(s, code) {
  const how=s.trying, why=homeProblems[code] ?? reasons[code] ?? reasons.unknown;
  s.stage='mapping';
  s.homeFailed=Boolean(code);
  own.home=s.home=code ? null : how;
  say(!code ? '最初の対象が見つかりました。次の行から、この戻り方を使います。' :
    briefOf(why)+'。この戻り方は使えませんでした。もう一度選ぶか、もう一方を選んでください。',code ? why : '');
  state();
}
// The settings in force, small, under the row where they are chosen.
function settingsNow() {
  const speed={ fast:'速い', normal:'普通', slow:'遅い' }[$('webSpeed').value] ?? '';
  const more=[['webPause','行ごとに止める'],['webBlank','空のセルは入力しない'],['webOnward','要確認でも次の行へ進む'],['webAgain','実行済みの行も実行する']]
    .filter(([id])=>!$(id+'Row').hidden && $(id).checked).map(([,text])=>text);
  $('webSettingsNow').textContent='選んでいる設定：実行速度「'+speed+'」'+(more.length ? '、'+more.join('、') : '、ほかは標準');
}
for (const id of ['webSpeed','webPause','webOnward']) $(id).onchange=settingsNow;
$('webMoreToggle').onclick=()=>{
  const open=$('webMore').hidden;
  $('webMore').hidden=!open;
  $('webMoreToggle').setAttribute('aria-expanded',String(open));
};
// ---- Editing, confirming, running, the result (#94) ----
// Steps that take nothing from a table can be run at once: they are shown.
const screenNow = () => screenOf(live?.stage ?? null, showResult, !begun && !scenarioTableView() && (!listedSteps.length || listedSteps.some(usesColumn)));
// Before a table: the three parts of the work, or the steps that were opened, with what became of their targets.
function showBegin() {
  const on=screenNow()==='start', set=on && Boolean(listedSteps.length), s=live;
  $('webBegin').hidden=!on;
  $('webBeginFlow').hidden=set;
  $('webBeginSet').hidden=!set;
  $('webSkip').hidden=!on;
  $('webSkip').disabled=Boolean(s && s.stage!=='mapping');
  $('webSkip').textContent=set ? '手順を確認・修正する' : 'CSVを使わずに手順を作る';
  source.update({ busy:Boolean(s && s.stage!=='mapping') });
  // One button is filled. Without the permission of Chrome nothing of a page can be chosen: that comes first.
  // Allowed for this site alone, the page can be used: then it does not.
  const grant=on && !$('webGrant').hidden && !site;
  $('webGrant').classList.toggle('primary',grant);
  $('webGrantNote').hidden=!grant;
  $('webLoad').classList.toggle('primary',!scenarioTableView() && !grant && !source.pasting());
  const chosen=listedSteps.some(step=>own.clues.has(step.id)), lost=set && !s && chosen;
  $('webBeginAgain').hidden=!lost || !planStore.get(own.id);
  if (!set) return;
  const gone=s ? goneSteps(s) : [], load='表を読み込むと、実行できます。';
  $('webBeginName').textContent=own.name+'（'+listedSteps.length+'手順）';
  $('webBeginText').textContent=lost ? 'ページにつながっていません。'+(grant ? '先に、上のボタンで許可してください。' : 'ページの読み込みが終わってから、「開き直す」を押してください。') :
    !chosen ? '対象がまだありません。「手順を確認・修正する」を押して、選んでください。' :
    s.elsewhere ? reasons[s.elsewhere]+'。' : s.stage!=='mapping' || !s.looked ? '対象を探しています。' :
    gone.length ? '手順'+gone.join('、')+'の対象は、このページにありません。ほかのページの対象なら、そのままで使えます。'+load+'そうでなければ、「手順を確認・修正する」を押し、その手順だけ選び直してください。' :
    '対象はすべて見つかりました。'+load;
}
const headings = { start:'webBeginTitle', edit:'webEditTitle', confirm:'webSheet', run:'webRunTitle', result:'webOutcomeTitle' };
const rowNumber = id => webRowIds().indexOf(id)+1;
// How a row is called: by the first value it enters.
function rowName(s, row) {
  const op=s.plan.find(op=>op.kind==='input' && cellOf(op,row).trim()), text=Array.from(op ? cellOf(op,row).replace(/\s+/g,' ').trim() : '');
  return text.length ? '「'+(text.length>20 ? text.slice(0,19).join('')+'…' : text.join(''))+'」' : '';
}
// Which clicks of the row were made. done, step, unsure: as the worker told. sure: it did tell, so that what is not
// among them was not made. Not knowing how a step ended says nothing about a click, unless that step is one.
function pressed(s, { done=0, step=0, unsure=false }, sure) {
  const clicks=s.plan.flatMap((op,i)=>op.kind==='click' ? [i+1] : []);
  if (!clicks.length) return '';
  const name=at=>stepWords(s,s.plan[at-1],null).replace(/を押す$/,''), last=clicks.at(-1);
  const open=unsure && clicks.includes(step) ? step : 0, made=clicks.filter(at=>at<=done).at(-1) ?? 0;
  const same=made && made!==last && name(made)===name(last), call=at=>(same ? stepName(at)+'の' : '')+name(at)+'は、';
  return (open ? call(open)+'押した結果を確認できません。' : made ? call(made)+'押しました。' : '')+
    (sure && last>Math.max(open,made) ? call(last)+'まだ押していません。' : '');
}
// What came of the row in hand, kept until the next one: a stop between two rows tells of it.
function came(s, state, at={}, sure=true) {
  const row=s.rows[s.position-1], op=s.plan[at.step-1];
  s.last={ id:row.id, name:rowName(s,row), state, where:op ? stepName(at.step)+'：'+stepWords(s,op,row) : '',
    reason:at.code ? reasonOf(s,at) : '', pressed:state==='review' ? pressed(s,at,sure) : '' };
  if (state!=='skipped') s.moved=s.last;
}
// Notes what happened, before anything is sent: a port that fails then ends the connection at once.
function conclude(s, facts) {
  report=null;
  try {
    const row=s.rows[s.position-1], { reshaped }=s.sum;
    report={ id:row.id, mode:s.mode, name:rowName(s,row), words:s.plan.some(x=>x.kind==='click') ? '登録' : '入力', halts:Boolean(halted), nextId:null, said:'',
      notes:[...(reshaped ? [reshaped+'件の欄は、ページ側で値の表示が変わりました。内容を確認してください。'] : []),
        ...(s.streak>=maxReviews ? ['要確認が'+maxReviews+'行続いたため、止まりました。'] : [])], ...facts };
  } catch { report=null; }
}
// The message that goes with the report.
const said = text => { if (report) report.said=text; return text; };
// The report of a stop between two rows: of the row that ran last. One that needs a look is told as such.
const between = (s, facts) => conclude(s,{ ...s.last, kind:s.last.state==='review' ? 'review' : 'between', ...facts });
// What the row in hand was before this run, if it counts as run.
const settledAs = s => { const id=s.rows[s.position-1].id; return id!==null && results.settled(id) ? results.get(id).state : null; };
const choices = () => choicesFor(report,halted,{ connected:Boolean(live || halted?.recovery), settled:results.settled, nextAfter, number:rowNumber });
// Does what the result offers. Decided anew: another row may have been chosen or run since.
function answer(steps, name) {
  const action=showResult && (!live || live.stage==='mapping') ? choices().actions.find(x=>x.name===name) : null;
  if (!action) return;
  if (name==='edit' || name==='end') { showResult=false; return state(); }
  if (name==='table') return $('dataTab').onclick?.();
  if (action.resume) return resume(steps,action.resume);
  if (webShowRow(action.id) && !results.settled(action.id)) review(steps,action.mode);
}
const ranges = numbers => numbers.reduce((all,n)=>{ if (all.at(-1)?.[1]===n-1) all.at(-1)[1]=n; else all.push([n,n]); return all; },[])
  .map(([from,to])=>from===to ? from : from+'〜'+to).join('、')+'行目';
// The top of the result: what to look at, or what came of the run. reviews: the rows that need a look.
function outcome(reviews) {
  const r=report, calm=(title,...lines)=>({ look:'calm', title, lines }), check=(title,...lines)=>({ look:'check', title, lines });
  if (!r) return calm('実行が終わりました。記録を確認してください');
  const at=id=>{ const n=rowNumber(id); return n ? n+'行目' : '前の行'; }, of=(row=r)=>at(row.id)+row.name;
  const ask=(row=r)=>row.id===null ? 'ページで確認してください' : of(row)+'が'+r.words+'されたか、ページで確認してください';
  const told=r.reason && !(r.kind==='still' && r.byUser), asked=r.kind==='review' || (r.check && r.moved),
    // The title asks to look at the page: that is not told twice, unless the reason says more about it.
    why=told ? ['理由：'+(asked && r.reason!==homeProblems['former-back'] && r.reason.what || briefOf(r.reason))+'。'] : [], fix=told ? [fixOf(r.reason)] : [], where=r.where ? ['止まった所：'+r.where] : [];
  const ended=r.mark ? '目印の文字「'+shorten(r.mark)+'」が出ました。' : '手順は最後まで終わりました。'+(r.words==='登録' ? '登録の成功までは確認していません。' : '送信や登録はしていません。');
  const stopped=r.byUser ? '中止しました' : '止まりました', nothing='何も入力していません。';
  const prior=!r.prior ? [] : [r.before && r.byUser ? at(r.id)+'は、前の結果「'+names[r.prior]+'」のまま残ります。' :
    '今回は何も入力していません。前の結果は「'+names[r.prior]+'」のままです。'];
  if (r.kind==='review') return check(ask(),...where,...why,r.pressed,...fix);
  if (r.kind==='still') {
    if (r.id===null) return calm(stopped,nothing,...where,...why);
    const title=(r.before ? at(r.id)+'の前' : of())+'で'+stopped;
    return r.check && r.moved ? check(ask(r.moved),title+'。この行には、'+nothing,...why,...prior,...fix) :
      calm(title,(r.before ? 'この行には、' : '')+nothing,...where,...why,...prior,...fix);
  }
  if (r.kind==='tried' || r.id===null) return r.id===null ? calm('実行しました','ページで確認してください。',ended) :
    calm(of()+'を実行しました',r.words+'されたか、ページで確認してください。',ended);
  if (r.kind==='between') return calm(r.state==='skipped' ? of()+'は、値が欄に合わないため飛ばしました' : at(r.id)+'まで済みました','残りの行は入力していません。');
  if (r.kind==='skipped') return calm(of()+'は、値が欄に合わないため実行しませんでした',...where);
  if (reviews.length) return check(ranges(reviews)+'が'+r.words+'されたか、ページで確認してください','最後の行まで終わりました。');
  return { look:'good', title:'最後の行まで終わりました', lines:r.words==='入力' ? ['送信や登録はしていません。'] : [] };
}
let outcomeShown='';
function showOutcome() {
  if (screenNow()!=='result') return;
  const ids=webRowIds(), table=report?.id!==null && results.size()>0, stateOf=id=>results.get(id)?.state;
  const inState=state=>table ? ids.flatMap((id,i)=>stateOf(id)===state ? [i+1] : []) : [];
  const { look, title, lines }=outcome(inState('review')), sum=table ? results.count(ids) : null;
  // The rows to look at besides the one that is told at the top.
  const top=['review','skipped'].includes(report?.kind) ? report.id : report?.check ? report.moved?.id : null;
  const also=table ? ids.filter(id=>id!==top && ['review','skipped'].includes(stateOf(id))) : [];
  const line=id=>{
    const { state, step, code }=results.get(id), why=code==='value' ? 'の値が欄に合いません' : code ? '：'+briefOf(reasons[code] ?? reasons.unknown).split('。')[0] : '';
    return [rowNumber(id)+'行目',names[state]+(step ? '：'+stepName(step)+why : '')]; // The first sentence is enough here.
  };
  const done=['success','done'].map(state=>[state,inState(state)]).filter(([,rows])=>rows.length);
  const others=also.slice(0,5).map(line), more=also.length-others.length, skipped=also.every(id=>stateOf(id)==='skipped');
  const fix=report?.kind==='finished' && also.some(id=>stateOf(id)==='skipped');
  // Built anew only when it says something else: a part that was opened stays open.
  const text=JSON.stringify([look,title,lines,report?.notes,sum,others,more,fix,done]);
  if (text===outcomeShown) return;
  outcomeShown=text;
  $('webOutcome').dataset.look=look;
  $('webOutcomeTitle').textContent=(look==='good' ? '✓ ' : '')+title; // The sign of 'check' comes from the style.
  $('webOutcomeText').replaceChildren(...[...lines,...(report?.notes ?? [])].filter(line=>line?.length).map(line=>Array.isArray(line) ? fixBox(line) : node('p',line)));
  const parts=[];
  if (sum) {
    const tiles=node('ul',undefined,'web-counts');
    tiles.setAttribute('aria-label','全体の件数');
    for (const [key,name] of Object.entries(names)) if (sum[key]) {
      const tile=node('li');
      tile.dataset.state=key;
      tile.append(node('b',String(sum[key])),node('span',name));
      tiles.append(tile);
    }
    parts.push(tiles);
    for (const [key,text] of Object.entries(meanings)) if (sum[key]) parts.push(node('p',names[key]+'：'+text,'web-small'));
  }
  if (also.length) {
    const see=node('section',undefined,'web-also');
    see.dataset.strong=String(fix);
    see.append(node('h3',(fix ? '！ ' : '')+(skipped ? '飛ばした行' : 'ほかに見ておく行')+'（'+also.length+'件）'));
    for (const [row,what] of others) {
      const item=node('p');
      item.append(node('b',row),node('span','　'+what));
      see.append(item);
    }
    if (more) see.append(node('p','ほか'+more+'件は、表で見られます。','web-small'));
    if (fix) see.append(node('p','飛ばした行は、表で値を修正し、その行を選んで実行します。','web-small'));
    if (more || fix) {
      const open=node('button','表を開く');
      open.type='button';
      open.onclick=()=>$('dataTab').onclick?.();
      see.append(open);
    }
    parts.push(see);
  }
  for (const [state,rows] of done) {
    const box=node('details',undefined,'web-done');
    box.append(node('summary',(state==='success' ? '成功した行' : names[state]+'の行')+'（'+rows.length+'件）'),node('p',ranges(rows)));
    parts.push(box);
  }
  $('webOutcomeMore').replaceChildren(...parts);
}
// The row that runs. The list is built once for a row; then only the look of its lines changes.
let runLines=null;
const doing = { input:'入力しています', click:'クリックしています', scroll:'移動しています', wait:'待っています' };
function paintRun(s) {
  const on=screenNow()==='run';
  $('webRun').hidden=!on;
  if (!on) { runLines=null; return; }
  const put=(node,text)=>{ if (node.textContent!==text) node.textContent=text; };
  const row=s.rows[s.position-1], called=row.id===null ? '' : row.number+'行目'+rowName(s,row), paused=s.stage==='paused-next' || s.pauseState==='paused';
  put($('webRunTitle'),s.stage==='stopping' ? '中止しています' : s.stage==='next' ? '次は'+called :
    paused ? '一時停止中'+(called && '：'+(s.stage==='paused-next' ? '次は' : '')+called) : called ? called+'を実行中' : '実行中');
  const { success, done, skipped, review }=s.sum, over=success+done+skipped+review, all=s.mode==='all';
  $('webRunBar').hidden=!all;
  $('webRunBar').max=s.total;
  $('webRunBar').value=over;
  put($('webRunCount'),!all ? '' : s.total+'件中'+over+'件まで済み'+(over ? '（'+Object.entries(names).filter(([key])=>s.sum[key]).map(([key,text])=>text+s.sum[key]).join('・')+'）' : ''));
  if (runLines?.s!==s || runLines.position!==s.position) {
    runLines={ s, position:s.position, step:null, lines:s.plan.map((op,i)=>{
      const line=planLine(s,op,row,i+1,s.position,true), how=node('small');
      line.append(how);
      return { line, how, badge:line.children[0] };
    }) };
    $('webRunSteps').replaceChildren(...runLines.lines.map(x=>x.line));
  }
  // Every step before the one the worker told of is done.
  runLines.lines.forEach(({ line, how, badge },i)=>{
    const op=s.plan[i], now=i+1===s.step, over=i+1<s.step, blank=leftAlone(op,row);
    line.dataset.run=over ? 'done' : now ? 'now' : 'todo';
    line.setAttribute('aria-current',now ? 'step' : 'false');
    put(badge,!over ? String(i+1) : blank ? '－' : '✓');
    put(how,now && paused ? '一時停止中' : now && ['mark','stale'].includes(s.waiting) ? '登録の結果を待っています' : blank ? '入力なし' :
      now ? (waits[s.waiting] ?? doing[op.kind]).split('。')[0] : '');
  });
  if (runLines.step===s.step) return;
  runLines.step=s.step;
  if (s.step) runLines.lines[s.step-1]?.line.scrollIntoView?.({ block:'nearest' });
}
let shownStage = null, shownScreen = null;
function state() {
  const s = live, stage = s?.stage;
  lock(Boolean(s && stage !== 'mapping'));
  showRow(Boolean(s && stage !== 'mapping'));
  // Stop is offered while something is under way. Buttons that cannot be used are not shown.
  // Before the start, going back is the one way out ("戻って修正する" in the bar), so there is no second button.
  $('webCancel').disabled = !s || stage === 'mapping' || stage === 'resetting' || stage === 'stopping' || stage === 'ready';
  const screen = document.body.dataset.screen = screenNow();
  for (const name of Object.keys(screens)) $('webStage-'+name).setAttribute('aria-current', name === screen ? 'step' : 'false');
  $('webOutcome').hidden = $('webOutcomeMore').hidden = $('webOutcomeSave').hidden = $('webBarSave').hidden = screen !== 'result';
  $('webSeeResult').disabled = Boolean(s && stage !== 'mapping');
  tellOnce();
  $('webStart').disabled = stage !== 'ready' || !nextPlace(s,1);
  $('webNext').disabled = stage !== 'next';
  $('webPauseRun').disabled = stage !== 'applying' || Boolean(s.pauseState);
  $('webResumeRun').disabled = stage !== 'paused-next' && !(stage === 'applying' && s.pauseState === 'paused');
  for (const id of ['webCancel', 'webStart', 'webNext', 'webPauseRun', 'webResumeRun']) $(id).hidden = $(id).disabled;
  $('webRelease').disabled = !s || stage !== 'mapping';
  $('webPreview').hidden = stage !== 'ready';
  $('webSheet').hidden = $('webPreview').hidden;
  $('webPreview').replaceChildren(...($('webPreview').hidden ? [] : preview(s)));
  const settled = stage === 'ready' && s.mode === 'all' ? s.rows.filter(row => row.id !== s.force && results.settled(row.id)).length : 0;
  $('webPauseRow').hidden = stage !== 'ready' || s.mode !== 'all';
  $('webAgainRow').hidden = !settled;
  $('webOnwardRow').hidden = $('webPauseRow').hidden;
  $('webBlankRow').hidden = stage !== 'ready' || !s.rows.some(row => s.plan.some(op => op.kind === 'input' && cellOf(op, row) === ''));
  $('webMarkRow').hidden = !listedSteps.length;
  $('webMark').disabled = $('webMarkSeconds').disabled = Boolean(s && stage !== 'mapping');
  $('webMarkSummary').textContent = '成功の目印：'+(bareText($('webMark').value) ? '「'+shorten($('webMark').value.trim())+'」' : 'なし');
  showBegin();
  showWait(s);
  $('webAgainText').textContent = settled ? '成功・実行済み・要確認の行（'+settled+'件）も実行する' : '';
  $('webSpeedRow').hidden = stage !== 'ready';
  $('webOptions').hidden = stage !== 'ready';
  $('webMoreToggle').hidden = ['webPauseRow','webBlankRow','webOnwardRow','webAgainRow'].every(id => $(id).hidden);
  if ($('webMoreToggle').hidden) { $('webMore').hidden = true; $('webMoreToggle').setAttribute('aria-expanded','false'); }
  settingsNow();
  showOutcome();
  paintRun(s);
  // Another screen starts at its top, and the keyboard goes on from its heading. Not with every row.
  if (shownScreen !== null && shownScreen !== screen && screen !== 'confirm') {
    $(headings[screen]).focus?.({ preventScroll: true });
    $('webStages').scrollIntoView?.({ block: 'start' });
  }
  shownScreen = screen;
  showReturn(s);
  // What is to be confirmed, or what was found wrong, is brought into view.
  if (stage === 'ready' && shownStage !== 'ready') {
    $(headings.confirm).focus?.({ preventScroll: true });
    $('webStages').scrollIntoView?.({ block: 'start' });
  }
  shownStage = stage;
  keepPlan();
  saved.draw();
  emitted();
  tutorial.draw();
  if (live) showNumbers(live);
}
function finish(code, message) {
  const s = live;
  clearTimeout(s?.stopTimer);
  clearTimeout(s?.workerPortTimer);
  live = null; nextSlot = nextMark = 1; marks.clear(); reviewNotice = ''; preflightProblem = null;
  if (inFlight(s)) {
    const before = Object.hasOwn(notices, code) && code !== 'unknown';
    // The last step that was told of: those before it are done, and more may have been.
    const at = { step: s.step, code: before ? 'context' : 'unknown', done: Math.max(s.step - 1, 0), unsure: !before }, prior = settledAs(s);
    ended(s, { state: before ? 'pending' : 'review', code: at.code });
    came(s, before ? 'pending' : 'review', at, false);
    conclude(s, { ...s.last, kind: before ? 'still' : 'review', before: before && !s.step, prior: before ? prior : null });
  }
  try { s?.port?.disconnect(); } catch {}
  try { s?.workerPort?.disconnect(); } catch {}
  const selecting = s?.pickingId != null;
  if (!selecting) pickFeedback = null;
  const pickText = selecting ? pickNotice(s.pickingId, code) : null;
  state();
  const idle = s?.opened && code !== 'cancel' ? '保存した手順セット「' + own.name + '」は開きましたが、ページにつながりませんでした。ページの読み込みが終わってから、手順セットの見出しを開き、「開き直す」を押してください。' :
    s?.stage === 'mapping' && Object.hasOwn(idleNotices, code) ? idleNotices[code] : null;
  if (!s) return;
  const text = message ?? (s.resumeAfterBind && code!=='cancel' ?
    '対象のページに接続できませんでした。ページを確認し、もう一度「'+(showResult && halted ? rowNumber(halted.id)+'行目から続ける' : '次の行から続ける')+'」を押してください。' : null) ??
    pickText ?? idle ?? (Object.hasOwn(notices, code) ? notices[code] : notices.unknown);
  if (inFlight(s) || s.lost) said(text);
  if (text===idle && s.opened) openSaid=text;
  say(text);
}
function lostStop(s) {
  const unknown=s.stage==='stopping';
  if (unknown) {
    ended(s,{state:'review',code:'unknown'});
    came(s,'review',{ step:s.step, code:'unknown', done:Math.max(s.step-1,0), unsure:true },false);
    const id=nextAfter(s.rows[s.position-1].id);
    if (id!==null && webShowRow(id)) halted={id,mode:s.mode,atNext:true};
    conclude(s,{ ...s.last, kind:'review' });
  }
  s.lost=true; // What is told now goes with the report.
  const next=halted?.atNext ? webRowIds().indexOf(halted.id)+1 : 0;
  if (next) halted.recovery={entries:s.entries,home:s.home,origin:s.origin,path:s.reopenPath,nextSlot};
  // Keep the result already recorded above, and ignore any late messages from this port.
  toSettings(s);
  finish('context',(unknown ? '中止の応答がありません。実行中だった行は「要確認」です。' : '中止しました。')+
    (next ? next+'行目から続けられます。「'+next+'行目から続ける」を押してください。' : '接続を閉じました。'));
}
// What the page writes beside the targets (#94): [mark, place of its step in the list], 0 for the way back while it is
// chosen, tried or used. Only shown, never used to find or operate anything: a late one is a wrong label at most.
function numbersNow(s) {
  const markOf=id=>s.pickingId===id ? s.mark : s.entries.find(x=>x.id===id)?.mark;
  const back=s.pickingId===returnId || s.home==='button' || (s.stage==='returning' && s.trying==='button');
  return [...listedSteps.map((step,i)=>[markOf(step.id),i+1]),...(back ? [[markOf(returnId),0]] : [])].filter(([mark])=>mark!==undefined);
}
function showNumbers(s) {
  const numbers=numbersNow(s), text=JSON.stringify(numbers);
  if (!s.port || s.numbered===text) return;
  s.numbered=text;
  post(s,{action:'numbers',numbers});
}
function post(s, command) {
  try { s.port.postMessage(command); }
  catch { if (command.action==='halt' && s.stage==='stopping') lostStop(s); else finish(inFlight(s) ? 'unknown' : 'context'); }
}
function read(s, message) {
  if (s !== live) return;
  if (message?.kind === 'end') return s.stopTimer!==undefined ? lostStop(s) : finish(message.code);
  if (message?.kind === 'place') return place(s, message);
  if (message?.kind === 'progress') return progress(s, message);
  if (message?.kind === 'paused') {
    if (s.stage === 'applying' && s.pauseState === 'waiting' && message.position === s.position) {
      s.pauseState='paused';
      s.wait=null;
      say('一時停止中です。「再開」を押すと、続きの手順を実行します。');
      state();
    }
    return;
  }
  if (message?.kind === 'home' && s.stage === 'returning') return tried(s, message.code);
  if (message?.kind === 'stopped' && s.stage === 'returning') {
    s.stage='mapping';
    say('戻り方の確認を中止しました。');
    return state();
  }
  if (message?.kind === 'stopped' && inFlight(s) && message.position === s.position) return stopped(s, message);
  if (message?.kind === 'review' && inFlight(s) && message.position === s.position) {
    const { id, revision, number }=s.rows[s.position-1];
    noteResult(id,{state:'review',step:message.step,code:codeOf(message.code),at:Date.now(),revision});
    reviewed(s,number);
    came(s,'review',message);
    return goOn(s,number+'行目は「要確認」です（'+stepName(message.step)+'：'+briefOf(reasonOf(s,message))+'）。',reasonOf(s,message));
  }
  if (message?.kind === 'skipped' && inFlight(s) && message.position === s.position) {
    const row=s.rows[s.position-1];
    skip(s,row,message.step);
    came(s,'skipped',{ step:message.step });
    if (s.mode==='all' || s.stage==='stopping') return goOn(s);
    const text=(row.id===null ? '' : row.number+'行目の')+stepName(message.step)+'の値が欄に合わないため、実行しませんでした。選んだ対象は残っています。';
    conclude(s,{ ...s.last, kind:'skipped' });
    return backToSettings(s,said(text));
  }
  if (message?.kind === 'refused' && s.stage === 'preflight') {
    if (['elsewhere','loading'].includes(message.code)) {
      toSettings(s);
      say(reasons[message.code]+'。入力はしていません。選んだ対象は残っています。');
      return state();
    }
    preflightProblem = locateWebPreflightIssue(message,
      s.rows.map(row => ({ number: row.number, columns: row.cells.map(([id]) => id) })),
      s.plan.map(x => x.column ?? null), s.generation);
    if (!preflightProblem) return finish('context');
    showResult=false; // It is told at the step.
    toSettings(s);
    say('実行前の確認で不備が見つかりました。入力はしていません。設定した対象は残っています。');
    return state();
  }
  // Back to the settings on the same page, with every target still chosen.
  if (message?.kind === 'reset' && ['resetting', 'preflight', 'ready'].includes(s.stage)) {
    clearTimeout(s.stopTimer);
    s.stopTimer=undefined;
    const text = s.after ?? '中止しました。何も入力していません。選んだ対象は残っています。';
    s.after = null;
    s.result = text;
    toSettings(s);
    say(text);
    return state();
  }
  if (s.stage === 'resetting') return;
  // Cancelled, but the page had already answered: only the confirmed cancel counts.
  if (s.cancelling && s.stage === 'selecting' && message?.kind === 'mapped') return;
  if (message?.kind === 'bound' && s.stage === 'binding' && typeof message.origin === 'string') {
    if (s.resumeAfterBind) {
      if (message.origin!==halted?.recovery?.origin) return finish('context');
      delete halted.recovery; // Used: the connection has the targets now, and what changes from here on.
      const { steps, mode }=s.resumeAfterBind;
      s.resumeAfterBind=null;
      s.stage='mapping';
      s.origin=message.origin;
      return review(steps,mode);
    }
    // Steps for another site are other steps. Those that were saved stay as they are.
    if (own.origin !== message.origin) own = { ...blankPlan(), columns: own.columns, guessed: own.guessed, origin: message.origin, path: message.path ?? '/' };
    if (s.opened) {
      s.stage = 'mapping';
      s.origin = message.origin;
      settleColumns();
      opened(s);
      return state();
    }
    s.stage = 'selecting';
    s.origin = message.origin;
    say(pickNotice(s.pickingId, 'selecting'));
  } else if (message?.kind==='pick-cancelled' && s.stage==='selecting') {
    say(pickNotice(s.pickingId, ['moved','elsewhere','loading'].includes(message.why) ? message.why : s.repick ? 'cancel-kept' : 'cancel'));
    s.stage='mapping'; s.pickingId=null; s.cancelling=false;
  } else if (message?.kind === 'rejected' && s.stage === 'selecting' && message.target === s.target) {
    const words=message.why==='words';
    pickNotice(s.pickingId, message.why==='many' ? 'rejected-many' : words ? (s.pickingId===returnId ? 'rejected-words-way' : 'rejected-words') :
      s.repick ? 'rejected-kept' : 'rejected');
    s.stage = 'mapping';
    const { pickingId:id, pickRole, target, cancelling }=s, feedback=pickFeedback;
    s.pickingId=null; s.cancelling=false;
    say(words ? feedback.text : (message.why==='many' ? '同じ名前・見出し・文字のものがほかにもあり、1つに決められません。' : 'ここは選べないか、もう選んであります。')+'別の場所をクリックするか、取り消してください。');
    state(); // Choosing one after another goes on by itself here.
    if (live!==s || s.stage!=='mapping' || cancelling) return;
    // Choosing is not over: the next click on the page must not operate it.
    startPick(s,pickRole,id,target,s.repick,s.mark);
    pickFeedback=feedback;
    return state();
  } else if (message?.kind === 'mapped' && s.stage === 'selecting' && message.target === s.target &&
      Object.hasOwn(labels, message.field)) {
    // Page text is checked again here; a name that is not exactly a short clean one is dropped.
    const shape=acceptTargetShape(message.shape);
    const info={mark:s.mark,field:message.field,shape,name:targetNameAllowed(shape,s.pickRole)?acceptTargetName(message.name):''};
    marks.set(s.pickingId,s.mark);
    nextMark=Math.max(nextMark,s.mark+1);
    const entry={id:s.pickingId,kind:s.pickRole,target:message.target,...info};
    if (clueValid(message.clue,s.pickRole)) own.clues.set(entry.id,message.clue); else own.clues.delete(entry.id);
    const at=s.entries.findIndex(x=>x.id===entry.id);
    if (at<0) s.entries.push(entry); else s.entries[at]=entry;
    // The way back may be saved and yet unknown to the page, once the targets were removed. A click step that
    // it would have refused takes its place then, so that the steps never keep both (#98). Asked again when needed.
    const forgotten=entry.kind==='click' && entry.id!==returnId && s.home!=='button' && own.home==='button' &&
      samePress(own.clues.get(returnId),own.clues.get(entry.id));
    if (forgotten) own.home=null;
    // What an unanswered stop noted is of the targets before this choice: resuming must not bring it back (#103).
    if (halted) delete halted.recovery;
    pickNotice(s.pickingId, 'selected');
    s.pickingId=null;
    s.stage = 'mapping';
    if (entry.id===returnId) return tryReturn(s,'button');
    say(forgotten ? '対象を指定しました。次の行への戻り方のボタンと見分けられないため、保存していた戻り方を消しました。必要になったら、もう一度選びます。' :
      '対象を指定しました。ほかの対象も指定するか、「実行」を押してください。');
  } else if (message?.kind === 'checked' && s.stage === 'preflight') {
    s.stage = 'ready';
    if (typeof message.path === 'string') {
      own.path = message.path;
      // A path alone cannot recover the original address if it had a query or fragment.
      s.reopenPath=message.canReopen===false ? undefined : message.path;
    }
    s.overwrite = Number.isSafeInteger(message.overwrite) ? message.overwrite : 0;
    s.later = message.later ?? []; s.blocked = message.blocked ?? [];
    s.bad = new Map((message.bad ?? []).map(({ position, step, filled=step })=>[position,{ step, filled }]));
    s.holds = message.holds ?? [];
    s.placedSteps = message.placed ?? [];
    s.renamed = message.renamed ?? []; s.shifted = message.shifted ?? [];
    s.worded = new Map((message.worded ?? []).map(({ step, rows })=>[step,new Set(rows)]));
    s.away = message.away === true;
    s.shown = message.shown === true;
    say('対象・行・値を確認し、よければ「開始」を押してください。');
  } else if (message?.kind === 'filled' && inFlight(s) && s.position === message.position) {
    const row=s.rows[s.position-1];
    const success=Boolean(s.mark) && message.success===true;
    if (row.id!==null) noteResult(row.id,{state:success ? 'success' : 'done',at:Date.now(),revision:row.revision});
    came(s,success ? 'success' : 'done');
    s.ran=true;
    s.streak=0;
    ++s.sum[success ? 'success' : 'done'];
    if (Number.isSafeInteger(message.changed) && message.changed>0) s.sum.reshaped+=message.changed;
    return goOn(s);
  } else return finish(inFlight(s) ? 'unknown' : 'context');
  state();
}
const codeOf = code => Object.hasOwn(reasons,code) ? code : 'unknown';
// Why a row ended, in words. A wait step tells its text; in the results it is a fixed word.
function reasonOf(s, { code, step }) {
  const op=s.plan[step-1], value=op?.mode==='value' ? shorten(cellOf(op,s.rows[s.position-1])) : '';
  if (value && code==='text') return '「'+value+'」が、'+op.seconds+'秒以内に出ませんでした。次の手順はしていません。検索の結果を確認してください';
  if (value && code==='same') return reasonWith(reasons.same,'待つ列の値','「'+value+'」');
  return code==='text' && op?.kind==='wait' ?
    '「'+op.text+'」が、'+op.seconds+'秒以内に'+(op.mode==='appear' ? '出ません' : '消えません')+'でした' : reasons[codeOf(code)];
}
function reviewed(s, number) {
  ++s.sum.review;
  ++s.streak;
  s.ran=true;
  s.reviews.push({number});
}
const sumText = ({ sum }) => Object.entries(names).filter(([key])=>sum[key]).map(([key,text])=>text+sum[key]+'件').join('・')+'。';
const reviewText = s => s.reviews.length ? '要確認の行：'+rowList(s.reviews)+'。自動ではやり直しません。ページを確認してください。' : '';
// A row is over: the next one, a pause before it, or the end. text: if it needs a look.
function goOn(s, text='', why='') {
  const clicked=s.plan.some(x=>x.kind==='click'), stopping=s.stage==='stopping';
  const next=!stopping && s.mode==='all' ? nextPlace(s,s.position+1,true) : 0;
  const { done, success, reshaped }=s.sum;
  const changed=reshaped ? reshaped+'件の欄は、ページ側で値の表示が変わりました。内容を確認してください。' : '';
  const sum=sumText(s)+reviewText(s);
  if (stopping) {
    const id=nextAfter(s.rows[s.position-1].id);
    const where=id===null ? '' : (webRowIds().indexOf(id)+1)+'行目から続けられます。';
    if (id!==null) {
      webShowRow(id);
      halted={id,mode:s.mode,atNext:true};
    }
    // The worker has already sent the row result and will acknowledge halt next.
    s.stage='resetting';
    between(s,{ byUser:true });
    s.after=said('中止しました。残りの行は入力していません。'+sum+changed+where+'選んだ対象は残っています。');
    return state();
  }
  if (next && s.pauseState === 'waiting') {
    between(s,{ nextId:s.rows[next-1].id });
    s.position=next;
    s.step=0;
    s.stage='paused-next';
    s.wait=null;
    webShowRow(s.rows[next-1].id);
    say(text+'一時停止中です。「再開」を押すと、'+s.rows[next-1].number+'行目から続けます。',why);
    return state();
  }
  if (next && !s.pause) return startRow(s,next);
  if (next) {
    between(s,{ nextId:s.rows[next-1].id });
    s.position=next;
    s.step=0;
    s.stage='next';
    webShowRow(s.rows[next-1].id);
    say((text || 'この行を実行しました。')+changed+'続ける場合は「次の行へ」を押してください。',why);
    return state();
  }
  conclude(s,s.mode==='all' ? { kind:'finished' } : { ...s.last, kind:'tried', mark:success ? s.mark : '' });
  // The row in view is done: show the next one, so that it is not sent twice.
  let end=s.mode==='all' ? '最後の行まで終わりました。'+sum : '';
  if (s.mode==='one' && s.rows[0].id!==null) {
    const info=webRowInfo();
    if (info && info.row>=info.rows) end='最後の行まで終わりました。';
    else if (webMoveRow(1)) end='次の行へ進みました。';
  }
  backToSettings(s,said((!done ? success ? '目印の文字を確認しました。' : '' : clicked ? 'クリックまで実行しました。ページで結果を確認してください。同じ行は自動で再送しません。' :
    s.advanced ? '指定した操作が終了しました。' : '指定した各行を転記しました。送信や登録はしていません。')+changed+end+' 選んだ対象は残っています。'));
}
// The row that was under way ended before its last step.
function ended(s, result) {
  const row=s.rows[s.position-1];
  if (!row || row.id===null) return;
  // What was done before does not count as undone.
  if (result.state==='review' || !results.settled(row.id)) noteResult(row.id,{...result,at:Date.now(),revision:row.revision});
  halted={id:row.id,mode:s.mode};
}
// Whether the starting site is shown, and which targets are not on the page now.
function place(s, { at, missing, placed, named }) {
  const former=s.elsewhere;
  s.elsewhere=at==='page' ? null : at;
  s.missing=at==='page' && Array.isArray(missing) ? missing : [];
  if (at==='page') s.placed=Array.isArray(placed) ? placed : [];
  for (const { mark, shape, name } of Array.isArray(named) ? named : []) {
    const entry=s.entries.find(x=>x.mark===mark);
    if (entry) Object.assign(entry,{ shape:acceptTargetShape(shape), name:targetNameAllowed(shape,entry.kind) ? acceptTargetName(name) : '' });
  }
  if (at==='page') s.looked=s.fresh=true;
  opened(s);
  if (s.stage==='mapping') {
    // The result of the last row stays readable.
    if (s.elsewhere) say((s.result ? s.result+' ' : '')+reasons[s.elsewhere]+'。選んだ対象は残っています。');
    else if (former) say('対象のサイトのページに戻りました。選んだ対象は残っています。');
  }
  state();
  followPage();
}
const stepName = step => '手順'+step;
// Never the same words again: they would be read aloud once more.
const sayOnce = text => { if ($('webStatus').textContent!==text) say(text); };
const shorten = text => Array.from(text).length>40 ? Array.from(text).slice(0,39).join('')+'…' : text;
// What is waited for and how long still, in a place of its own. The seconds come from where the
// time is counted. While a page loads or does not answer they stand still.
function showWait(s) {
  const box=inFlight(s) && s.stage!=='stopping' ? s.wait : null;
  $('webWait').hidden=!box;
  for (const [id,text] of [['webWaitText',box?.text ?? ''],['webWaitLeft',box?.left ?? '']]) if ($(id).textContent!==text) $(id).textContent=text;
}
function waitFor(s, op, { step, waiting, left }) {
  if (['load','page'].includes(waiting) && s.wait?.step===step) {
    s.wait.left=(waiting==='load' ? 'ページの読み込み中です' : 'ページの応答を待っています')+(s.wait.seconds===undefined ? '' : '（残り'+s.wait.seconds+'秒。この間は数えません）');
    return showWait(s);
  }
  const marked=['mark','stale'].includes(waiting), next=s.mode==='all' && nextPlace(s,s.position+1);
  const value=op.mode==='value' ? cellOf(op,s.rows[s.position-1]) : op.text;
  const text=marked ? '登録の結果を待っています。「'+shorten(s.mark)+'」が'+(waiting==='stale' ? '新しく' : '')+'出れば'+(next ? '次へ進みます。' : '完了です。') :
    op.kind!=='wait' || !['text','seconds','same'].includes(waiting) ? null : op.mode==='seconds' ? op.seconds+'秒待っています。' :
      '「'+shorten(value)+'」が'+(waiting==='same' ? '新しく出る' : op.mode==='vanish' ? '消える' : '出る')+'のを待っています。';
  s.wait=text===null ? null : { step, text, seconds:left, left:left===undefined ? '' : (op.kind==='wait' && op.mode==='seconds' && !marked ? 'あと' : 'あと最大')+left+'秒' };
  showWait(s);
}
function progress(s, { step, waiting, left }) {
  if (s.stage==='preflight' && waiting) return say(waits[waiting] ?? waits.page);
  if (s.stage==='returning') return say('戻り方を試しています。'+(waits[waiting] ?? ''));
  if (s.stage!=='applying' || s.pauseState==='paused') return;
  s.step=step;
  if (waiting!=='load' && waiting!=='page') s.waiting=waiting;
  paintRun(s);
  const status = text => sayOnce((s.pauseState==='waiting' ? '一時停止待ちです。' : '')+text);
  const row=s.rows[s.position-1], at=row.id===null ? '' : row.number+'／'+webRowInfo()?.rows+'行目・';
  const op=s.plan[step-1];
  if (op) waitFor(s,op,{ step, waiting, left });
  if (step===0) return status(at+'最初の対象のあるページを確認しています。'+(waiting==='missing' ? '' : waits[waiting] ?? ''));
  if (!op) return;
  if (waiting==='pace-input' || waiting==='pace-click') return status(at+stepName(step)+'／'+s.plan.length+'：'+
    (waiting==='pace-input' ? '入力・選択を反映しました。' : 'まもなくクリックします。'));
  if (op.kind==='wait' && ['text','seconds','same'].includes(waiting))
    return status(at+stepName(step)+'／'+s.plan.length+'（待機）：'+waitText(op,shorten(cellOf(op,row)))+'、待っています。');
  status(at+stepName(step)+'／'+s.plan.length+'（'+kindWords[op.kind]+'）：'+(waits[waiting] ?? '実行しています。'));
}
// The row ended on the way. It is never started again by itself; the targets stay.
function stopped(s, { code, step, done, touched, unsure }) {
  clearTimeout(s.stopTimer);
  s.stopTimer=undefined;
  const { id, number:row }=s.rows[s.position-1], byUser=code==='cancel';
  if (step===0) { // Before the row: nothing of it was done.
    if (Object.hasOwn(homeProblems,code)) s.homeFailed=true;
    let next='';
    if (id!==null && byUser && (s.pauseState || !results.settled(id))) next=offerResumeAt(s,id);
    else if (id!==null && id===s.force) halted={id,mode:s.mode}; // Still the row to do again.
    // The former screen stayed: the row that was operated last has to be looked at.
    const why=homeProblems[code] ?? (code.startsWith('former-') ? formerRow : reasons[code]) ?? reasons.unknown;
    conclude(s,{ kind:'still', before:true, byUser, reason:why, prior:settledAs(s), nextId:id, check:code.startsWith('former-'), moved:s.moved });
    const text=(row+'行目の前で'+(byUser ? '中止しました。' : '止まりました：'+briefOf(why)+'。')+
      'この行には何も入力していません。'+reviewText(s)+'選んだ対象は残っています。'+(homeProblems[code] ? 'この行から続けられます。' : next));
    toSettings(s);
    say(said(text),byUser ? '' : why);
    return state();
  }
  const reason=reasonOf(s,{code,step}), review=touched || unsure;
  // With "go on to the next row" the rows before may need a look too.
  let others='';
  if (s.onward && id!==null) {
    if (review) reviewed(s,row);
    others=(s.streak>=maxReviews ? '要確認が'+maxReviews+'行続いたため、止まりました。' : '')+'ここまで：'+sumText(s)+(s.reviews.length>1 ? '要確認の行：'+rowList(s.reviews)+'。' : '');
  }
  const where=(id!==null ? row+'行目の' : '')+stepName(step), prior=settledAs(s);
  ended(s,{state:review ? 'review' : 'pending',step,code:codeOf(code)});
  const next=byUser && nextAfter(id);
  came(s,review ? 'review' : 'pending',{ code, step, done, unsure });
  conclude(s,{ ...s.last, kind:review ? 'review' : 'still', byUser, prior:review ? null : prior });
  toSettings(s);
  say(said((byUser ? where+'で中止しました。' : where+'で止まりました：'+briefOf(reason)+'。')+
    (unsure ? stepName(step)+'の結果は確認できません。' : '')+(done ? stepName(done)+'まで終わっています。' : '')+
    (touched ? '自動ではやり直しません。ページを確認してください。' :
      '何も入力していません。')+others+'選んだ対象は残っています。'+
    (next ? (webRowIds().indexOf(next)+1)+'行目から続けられます。' : '')),byUser ? '' : reason);
  state();
}
// After a stop: goes on with the next row, or does this one again. It is checked and shown
// before the start, like any other run.
function resume(steps, which) {
  const s=live, stop=halted;
  if (!stop || (s && s.stage!=='mapping')) return;
  const id=which==='next' && !stop.atNext ? nextAfter(stop.id) : stop.id;
  if (id===null || (which==='next' && results.settled(id)) || !webShowRow(id)) return;
  if (!s && which==='next' && stop.recovery) {
    const { entries, home, origin, path, nextSlot:slot }=stop.recovery;
    const targets=entries.flatMap(({ id, kind:role, target, mark })=>{
      const clue=own.clues.get(id);
      return clueValid(clue,role) ? [{role,target,mark,clue}] : [];
    });
    if (targets.length!==entries.length) {
      say('対象を確認できません。対象を選び直してください。');
      return;
    }
    nextSlot=slot;
    // The targets come back with the marks they had. A step that is added later must not get one of them.
    for (const { id, mark } of entries) { marks.set(id,mark); nextMark=Math.max(nextMark,mark+1); }
    const reconnecting=live=connection({entries:entries.map(entry=>({...entry})),home,reopenPath:path,ran:true,resumeAfterBind:{steps,mode:stop.mode}});
    say('対象のページに接続し、'+(webRowIds().indexOf(id)+1)+'行目からの実行内容を確認しています。');
    state();
    return connect(reconnecting,{action:'restore',origin,path,targets});
  }
  review(steps,stop.mode,which==='next' ? null : stop.id);
}
// What must be kept: the mappings that steps still use.
function keepSet(s) {
  const inputs=s.entries.filter(x=>x.kind==='input').map(x=>x.target);
  const actions=s.entries.filter(x=>x.kind!=='input').map(x=>x.target);
  return { inputs, actions };
}
function startPick(s, pickRole, id, target, repick, mark) {
  Object.assign(s,{stage:'selecting',target,pickRole,pickingId:id,repick,mark});
  state();
  // The page releases every mapping that is no longer used here.
  // Several click steps may have one element (#92), but never the one of the way back to the
  // first page, whichever of the two is chosen first. A button that was tried or taken back, and
  // is not used as the way back, is free: choosing it again as the way back checks it then.
  const back=id!==returnId && s.home==='button' ? returnEntry(s) : null;
  post(s,{action:'select',target,role:pickRole,repick,mark,keep:keepSet(s),...(id===returnId ? {alone:true} : back ? {back:back.mark} : {})});
}
async function pick(pickRole,id,columnId) {
  // Only for a step in the list.
  const known=id===returnId ? live?.stage==='mapping' : listedSteps.some(x=>x.id===id && x.kind===(pickRole==='input'?'fill':pickRole));
  if ($('webPane').hidden || !known) return false;
  if (live && live.stage !== 'mapping') return refusePick(id, 'busy');
  if (pickRole==='input' && (!Number.isSafeInteger(columnId)||columnId<1)) return refusePick(id, 'column');
  // Selecting again for the same step takes over its key, so
  // the page swaps the element only when the new selection succeeds.
  const former=live?.entries.find(x=>x.id===id && x.kind===pickRole)?.target;
  const repick=former!==undefined;
  if (!repick && ((pickRole!=='input' && nextSlot>99) ||
      (live && live.entries.length>=maxTargets))) return refusePick(id, 'limit');
  const mark=marks.get(id) ?? nextMark;
  if (mark>99) return refusePick(id, 'limit');
  const target=repick?former:pickRole==='input'?mark:String(nextSlot++);
  reviewNotice=''; preflightProblem=null;
  if (live) {
    live.result=null;
    const text=pickNotice(id,'selecting');
    say(id===returnId ? '最初のページへ戻るボタンかリンクを、ページの中から選んでいます。' : text);
    return startPick(live,pickRole,id,target,repick,mark);
  }
  const s=live=connection({ target, pickRole, pickingId:id, repick:false, mark });
  say(pickNotice(id, 'checking'));
  state();
  connect(s,{ action: 'bind', target, role:pickRole, mark });
}
const connection = rest => ({ stage:'binding', position:1, entries:[], missing:[], placed:[], elsewhere:null, home:null, port:null, ...rest });
function disconnected(s) {
  void chrome.runtime.lastError;
  if (live !== s) return;
  if (s.stopTimer!==undefined) return lostStop(s);
  finish(inFlight(s) ? 'unknown' : s.pickingId != null ? 'connection' : 'context');
}
// A practice tab can also receive the panel's port. Even then, a port opened by the
// worker closes when the worker goes away. It carries no commands or data.
function watchWorker(port) {
  const s=live;
  if (!s || port.name!==s.workerPortName || s.workerPort || port.sender?.id!==chrome.runtime.id ||
      port.sender.url!==chrome.runtime.getURL('worker.js') || port.sender.tab) return;
  s.workerPort=port;
  clearTimeout(s.workerPortTimer);
  s.workerPortTimer=undefined;
  port.onDisconnect.addListener(() => disconnected(s));
  try { port.postMessage('ready'); } catch { disconnected(s); }
}
function connect(s, command) {
  try {
    s.workerPortName='combo-web-worker:'+crypto.randomUUID();
    // The worker's initial deadline cannot run if it stops before opening its port.
    s.workerPortTimer=setTimeout(() => { if (live===s && !s.workerPort) finish('timeout'); },10000);
    s.port = chrome.runtime.connect({ name: 'combo-web-panel' });
    s.port.onDisconnect.addListener(() => disconnected(s));
    s.port.onMessage.addListener(message => read(s, message));
    const numbers=numbersNow(s);
    s.numbered=JSON.stringify(numbers);
    post(s,{...command,numbers,workerPort:s.workerPortName});
  } catch { if (live === s) finish('connection'); }
}
// The one check before a run: of the steps and settings here, then of every field and
// row on the page. If all is well the content is shown and can be started at once.
// mode: one row, or from the row in view to the last. force: a row to run even if it was run.
function review(steps, mode='one', force=null){
  const s=live;
  const refuse=text=>{ if (!s || s.stage==='mapping') showResult=false; reviewNotice=text; say(text); state(); };
  if (!s) return refuse(listedSteps.every(x=>x.kind==='wait') ? '待機だけの手順は実行できません。入力・クリック・スクロールの手順を追加してください。' :
    '対象がまだ選ばれていません。各手順の「選ぶ」を押してください。');
  if (s.stage!=='mapping') return refuse(['binding','selecting'].includes(s.stage) ?
    '対象の選択を終えてから、もう一度押してください。' : '確認または実行の途中です。やめる場合は「中止」を押してください。');
  if (!Array.isArray(steps)||!steps.length||steps.length>24||new Set(steps.map(x=>x?.id)).size!==steps.length)
    return refuse('手順を確認できません。手順を追加し直してください。');
  const waiting=steps.filter(x=>x.kind==='wait');
  if (waiting.some(x=>waitProblem({ ...x, column:x.columnId }))) return refuse('待機の手順の、文字・列・秒数を確認してください。');
  if (steps.some((_,i)=>waitsTooSoon(steps,i))) return refuse('「表の値が出るまで」の前に、検索などの入力かクリックの手順が必要です。');
  if (markProblem()) return refuse(markProblem());
  const updated=steps.filter(x=>x.kind!=='wait').map(x=>s.entries.find(y=>y.id===x.id && y.kind===(x.kind==='fill'?'input':x.kind)));
  if (updated.some(x=>!x)) return refuse('すべての手順で対象を指定してください。');
  const columns=[...new Set(steps.filter(usesColumn).map(x=>x.columnId))];
  let rows;
  try { rows=columns.length?webRunRows(mode==='all'):[{number:1,id:null,revision:0,values:[],columns:[]}]; }
  catch { return refuse('データ行と列を確認してください。'); }
  if (rows.some(row=>columns.some(id=>!row.columns.includes(id)))) return refuse('データ行と列を確認してください。');
  const back=s.home==='button' ? returnEntry(s) : null;
  $('webAgain').checked=$('webOnward').checked=$('webBlank').checked=false;
  $('webSpeed').value='fast';
  reviewNotice=''; pickFeedback=null; preflightProblem=null;
  Object.assign(s,{result:null,homeFailed:false,mode:columns.length?mode:'one',force,bad:new Map(),away:false,sum:{success:0,done:0,skipped:0,review:0,reshaped:0},mark:bareText($('webMark').value) ? $('webMark').value.trim() : '',markSeconds:markSeconds(),worded:new Map(),shown:false,onward:false,streak:0,reviews:[],entries:back?[...updated,back]:updated,advanced:steps.some(x=>x.kind!=='fill'),generation:scenarioTableView()?.generation,
    plan:steps.map(step=>{
      if (step.kind==='wait') return { kind:'wait', mode:step.mode, ...(usesColumn(step) ? { column:step.columnId } : { text:step.text }), seconds:step.seconds };
      const x=updated.find(y=>y.id===step.id);
      return {kind:x.kind,target:x.target,...(x.kind==='input'?{column:step.columnId}:{})};
    }),
    rows:rows.map(r=>({id:r.id,number:r.number,revision:r.revision,cells:columns.map(id=>[id,r.values[r.columns.indexOf(id)]])})),stage:'preflight'});
  say('対象と値を確認しています。');
  state();
  // Targets of deleted steps leave the page first, marks included.
  post(s,{action:'keep',keep:keepSet(s)});
  if (live!==s) return;
  post(s,{action:'workflow',rows:s.rows.map(row=>row.cells),steps:s.plan,...(s.home?{home:homeOf(s,s.home)}:{}),...(s.mark?{mark:s.mark,markSeconds:s.markSeconds}:{})});
}
// Drops what was checked, not what was chosen.
function toSettings(s) {
  Object.assign(s,{stage:'mapping',rows:null,plan:null,position:1,pauseState:null});
}
// The page drops what was checked too, and answers; until then nothing can be changed.
function backToSettings(s, text) {
  s.stage='resetting';
  s.after=text;
  say(text);
  state();
  post(s,{action:'reset'});
}
// Stop. The worker tells how far a row under way had come. The targets stay.
function stop() {
  const s=live;
  if (!s) return;
  if (s.stage==='applying' || s.stage==='returning') {
    if (s.stage==='applying') {
      s.stage='stopping';
      s.stopTimer=setTimeout(() => {
        if (live===s) lostStop(s);
      }, 5000);
    }
    say('中止しています。');
    state();
    return post(s,{action:'halt'});
  }
  if (s.stage==='binding') return finish('cancel');
  if (s.stage==='selecting') return cancelPick();
  if (s.stage==='preflight' || s.stage==='ready') return backToSettings(s,'中止しました。何も入力していません。選んだ対象は残っています。');
  if (s.stage==='paused-next') {
    const next=offerResumeAt(s,s.rows[s.position-1].id);
    if (report) report.halts=Boolean(halted);
    return backToSettings(s,said('中止しました。'+next+'選んだ対象は残っています。'));
  }
  if (s.stage==='next') return backToSettings(s,said('中止しました。残りの行は入力していません。選んだ対象は残っています。'));
}
function edit() {
  const s=live;
  preflightProblem=null;
  if (s?.stage==='ready') {
    showResult=false;
    return backToSettings(s,'手順の画面に戻りました。選んだ対象は残っています。');
  }
  state();
}
// The list reports every edit. A target stays with its step until it is deleted.
function syncSteps(steps) {
  const former=new Map(listedSteps.map(({id,columnId})=>[id,columnId]));
  const guesses=new Map();
  // Joining a column found by number also joins its saved source and warning.
  for (const {id,columnId} of steps) {
    if (columnId!==undefined && former.get(id)===columnId && own.guessed.get(id)===columnId)
      guesses.set(columnId,own.columns.get(id));
  }
  for (const {id,kind,columnId} of steps) {
    if (kind!=='fill' || former.get(id)===columnId) continue;
    const source=guesses.get(columnId);
    if (source) {
      own.columns.set(id,source);
      own.guessed.set(id,columnId);
    } else own.guessed.delete(id);
  }
  begun=true; // Nobody edits what is not shown.
  listedSteps=steps; preflightProblem=null; reviewNotice=''; pickFeedback=null; freshTable=false;
  if (live && ['binding','selecting','mapping'].includes(live.stage)) {
    const before=live.entries;
    live.entries=before.filter(x=>x.id===returnId ? steps.length : steps.some(y=>y.id===x.id));
    for (const x of before) if (!live.entries.includes(x)) own.clues.delete(x.id);
    if (live.home==='button' && !returnEntry(live)) own.home=live.home=null;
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
  replacing=true;
  try { install(); } finally { replacing=false; }
  const columns=scenarioTableView().columns;
  const moved=new Map(former.flatMap((id,i)=>map[i]===null?[]:[[id,columns[map[i]]]]));
  preflightProblem=null; reviewNotice=''; pickFeedback=null;
  let count=0;
  const unset=[];
  listedSteps=listedSteps.map((step,i)=>{
    if (!usesColumn(step)) return step;
    if (moved.has(step.columnId)) {
      const columnId=moved.get(step.columnId);
      if (own.guessed.get(step.id)===step.columnId) own.guessed.set(step.id,columnId);
      ++count;
      return {...step,columnId};
    }
    if (!columns.includes(step.columnId)) unset.push(i+1);
    return step;
  });
  listEdit={remap:[...moved]};
  settleColumns();
  state();
  return { count, unset };
}
// Every step, chosen target and mark goes.
function dropAll(install, text='手順と、選んだ対象をすべて消しました。') {
  replacing=true;
  try { install(); } finally { replacing=false; }
  listedSteps=[]; marks.clear(); nextMark=1;
  $('webMark').value='';
  $('webMarkSeconds').value='30';
  preflightProblem=null; reviewNotice=''; pickFeedback=null;
  listEdit={clearSteps:true};
  showResult=false;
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
function replaceTable({ values, header, edited, install:put, ask }) {
  const install=()=>{ showResult=false; otherTable(); put(); };
  if (live && live.stage!=='mapping') return say('対象の選択中や実行中は、表を入れ替えられません。');
  const lost=lossNote(), confirm=edited || lost;
  if (!listedSteps.length) return confirm ? ask(install) : install();
  const former=scenarioTableView();
  const { same, map }=compareTables(former,values,header);
  const carry=()=>carryOver(former.columns,map,install);
  if (same) {
    const keep=()=>{ carry(); say('同じ形式の表を読み込みました。手順と対象はそのまま使えます。'); };
    return confirm ? ask(keep) : keep();
  }
  askReplace(lost+(edited?'今の表の、保存していない変更は消えます。\n':'')+
    '列の見出しが前の表と違います。手順と対象を残しますか？', ()=>{
    const { count, unset }=carry();
    say('手順と対象を残しました。列を'+count+'件割り当て直しました。'+
      (unset.length?'列を選び直す手順：'+unset.join('、')+'。':''));
  }, ()=>dropAll(install));
}
setWebReplace(replaceTable);
setWebNote(lossNote);
window.csvbroinComboWorkflow=Object.freeze({
  pick,review,syncSteps,returnToCell(rowNumber,columnId) {
    const table = scenarioTableView(), issue = preflightProblem;
    if ((live && live.stage !== 'mapping') || issue?.rowNumber !== rowNumber || issue?.columnId !== columnId) return false;
    const pos = webCellReturnPosition(issue, table?.generation, table?.columns);
    if (!pos || !focusWebDataCell(issue.generation, pos.rowNumber, pos.columnNumber)) return false;
    preflightProblem = null; state();
    return true;
  },edit,cancelPick,resume,answer,subscribe(fn) { listeners.add(fn); emitted(); return ()=>listeners.delete(fn); }
});
function startRow(s, position, resumed=false) {
  const row=s.rows[position-1];
  if (!row) return;
  if (s.stage==='ready') Object.assign(s,{pause:$('webPause').checked,onward:s.mode==='all' && $('webOnward').checked,speed:$('webSpeed').value});
  s.position=position;
  s.step=0;
  s.wait=s.waiting=null;
  s.pauseState=null;
  s.stage='applying';
  halted=null;
  report=null; // Of the row before, or of another run: never told of this one.
  showResult=true;
  if (row.id!==null) { webMarkRun(); webShowRow(row.id); }
  say(row.id===null ? '実行しています。' : row.number+'／'+webRowInfo()?.rows+'行目を実行しています。');
  state();
  // The worker may pass over this row if it ends on the way, unless it is the last of three or of all.
  const onward=s.onward && s.streak<maxReviews-1 && nextPlace(s,position+1)>0;
  post(s,{action:'fill',position,...(s.speed==='normal'||s.speed==='slow'?{speed:s.speed}:{}),...(onward?{onward}:{}),...(keepBlank()?{keepBlank:true}:{}),...(resumed?{resumed:true}:{})});
}
// The second press of a double click may land here from the button that led to this screen (#94). Enter, space and
// click() count no presses.
$('webStart').onclick = event => {
  if (event?.detail>1 || live?.stage!=='ready') return;
  live.total=live.rows.filter(row=>!passed(live,row)).length;
  for (const { id } of toRun(live)) noticed.add(id);
  own.guessed.clear(); // The columns were shown with their values: from now on they are the right ones.
  startRow(live,nextPlace(live,1,true));
};
$('webNext').onclick = event => { if (!(event?.detail>1) && live?.stage==='next') startRow(live,live.position); };
$('webPauseRun').onclick = () => {
  const s=live;
  if (s?.stage!=='applying' || s.pauseState) return;
  s.pauseState='waiting';
  say('一時停止待ちです。'+$('webStatus').textContent);
  state();
  post(s,{action:'pause'});
};
$('webResumeRun').onclick = () => {
  const s=live;
  if (s?.stage==='paused-next') return startRow(s,s.position,true);
  if (s?.stage!=='applying' || s.pauseState!=='paused') return;
  s.pauseState=null;
  say('続きの手順を実行しています。');
  state();
  post(s,{action:'resume'});
};
$('webMark').oninput = $('webMarkSeconds').oninput = state;
$('webAgain').onchange = $('webBlank').onchange = state;
$('webSave').onclick = saveResults;
$('webReturnPress').onclick = () => chooseReturn('button');
$('webReturnOpen').onclick = () => chooseReturn('open');
$('webReturnCancel').onclick = cancelPick;
$('webReturnChange').onclick = () => {
  if (live?.stage!=='mapping') return;
  own.home=live.home=null;
  say('次の行への戻り方を取り消しました。次に必要になったときに選べます。');
  state();
};
$('webCancel').onclick=stop;
$('webSeeResult').onclick=()=>{ if (!live || live.stage==='mapping') { showResult=true; state(); } };
$('webRelease').onclick=()=>{ if (live?.stage==='mapping') finish('cancel'); };
$('webLoad').onclick=()=>$('sourceFile').click();
$('webTable').onclick=()=>$('dataTab').onclick?.();
$('webSkip').onclick=()=>{ if (!live || live.stage==='mapping') { begun=true; state(); } };
$('webBeginAgain').onclick=()=>$('webSavedAgain').onclick();
$('webRowPrev').onclick=()=>{ freshTable=false; if (!live || live.stage==='mapping') webMoveRow(-1); };
$('webRowNext').onclick=()=>{ freshTable=false; if (!live || live.stage==='mapping') webMoveRow(1); };
document.addEventListener('csv-changed', () => { settleColumns(); state(); });
// The page hears Escape only while it has the focus. After a press in the panel, the panel does.
document.addEventListener('keydown', event => {
  if (event.key!=='Escape' || event.isComposing || !['binding','selecting'].includes(live?.stage)) return;
  event.preventDefault();
  cancelPick();
});
// The bar never hides the end of the screen, however high it is, and the guide never what is scrolled
// to. In the next frame: a change of the layout while sizes are reported makes Chrome log an error
// ("ResizeObserver loop completed with undelivered notifications", #72).
if (globalThis.ResizeObserver) {
  let asked=false;
  const sizes=new ResizeObserver(()=>{
    if (asked) return;
    asked=true;
    requestAnimationFrame(()=>{
      asked=false;
      // At the bottom is the bar, or on the table screen the box to rewrite a cell.
      for (const [name,...ids] of [['--web-bar','webBar','webCellBar'],['--web-guide','webGuide']])
        document.documentElement.style.setProperty(name,Math.max(...ids.map(id=>$(id)?.offsetHeight ?? 0))+'px');
      // The cell that was pressed may be under the box that opened for it.
      if ($('webCellBox') && !$('webCellBox').hidden) $('grid').querySelector('td.current')?.scrollIntoView({ block:'nearest', inline:'nearest' });
    });
  });
  for (const id of ['webBar','webCellBar','webGuide']) if ($(id)) sizes.observe($(id));
}
async function permissionText() {
  try {
    const granted = await chrome.permissions.contains(scheme);
    $('webGrant').hidden = granted || practice;
    $('webPermission').textContent = granted ? '有効です。取り消すと、選んだ対象も外れます。次に使うときに、もう一度許可が要ります。' : 'まだ許可していません。初回だけ、Chromeの許可が要ります。';
  } catch { $('webPermission').textContent = 'Chromeのサイト設定を確認してください。'; }
  showBegin();
}
$('webGrant').onclick = async () => {
  if (live) return;
  try { await chrome.permissions.request(scheme); } catch {}
  await permissionText();
  await lookAtSite();
};
$('webRevoke').onclick = async () => {
  if (live) finish(inFlight(live) ? 'unknown' : 'permission');
  try { await chrome.permissions.remove(scheme); } catch {}
  await permissionText();
};
chrome.runtime.onConnect.addListener(watchWorker);
chrome.permissions.onRemoved.addListener(() => {
  if (live) finish(inFlight(live) ? 'unknown' : 'permission');
  void permissionText();
});
if (ownTab) chrome.tabs.onUpdated.addListener((id, change) => { if (id === Number(ownTab) && (change.status || change.url)) void lookAtSite(); });
document.addEventListener('combo-web-show', state);
window.addEventListener('pagehide', () => { if (live) finish('cancel'); });
state();
void permissionText();
void lookAtSite();
