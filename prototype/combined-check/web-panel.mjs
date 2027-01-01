import { radioOptions, mappedEntry, foldText, initialCheckbox, checkboxGroups, checkboxAction, numberOf, hintChecker, hintRule, valueForm } from './web-values.mjs';
import { webCheckSource, openWebTable, setWebTableLocked, focusWebDataCell, scenarioTableView, setWebNote, webMarkRun, setWebReplace, webMoveRow, webRetry, webRowIds, webRowInfo, webRunRows, webShowRow } from './data.mjs';
import { mountSource } from './web-table.mjs';
import { compareTables } from './web-reload.mjs';
import { locateWebPreflightIssue, webCellReturnPosition } from './web-preflight.mjs';
import { bareText, waitProblem, waitsTooSoon } from './web-workflow.mjs';
import { createRowResults, resultsFile } from './web-results.mjs';
import { briefOf, fixOf, formerRow, homeProblems, reasonTexts, reasonWith, reasons } from './web-reasons.mjs';
import { createOutcomeView, names } from './web-outcome-view.mjs';
import { createStepView, cellOf, kindWords, shorten, waitText } from './web-step-view.mjs';
import { createPreview } from './web-preview.mjs';
import { createRunView } from './web-run-view.mjs';
import { clueValid, freePlanName, makePlan } from './web-plans.mjs';
import { columnMatches, pendingFrom, savedSteps, usesColumn } from './web-plan-columns.mjs';
import { createPlanStore } from './web-store.mjs';
import { mountSavedPlans, newPlanId } from './web-saved.mjs';
import { workflowColumns } from './workflow-adapter.mjs';
import { mountTutorial } from './web-tutorial.mjs';
import { choicesFor, screenOf, screens } from './web-screen.mjs';
import { acceptTargetName, acceptTargetShape, targetNameAllowed } from './web-target-name.mjs';

const $ = id => document.getElementById(id);
const scheme = { origins: ['http://*/*', 'https://*/*'] };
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
const blankPlan = () => ({ shape:null, at:null, id:null, name:'', origin:null, path:null, home:null, maps:new Map(), clues:new Map(), columns:new Map(), guessed:new Map(), last:null, failed:false });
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
let nextPending=pendingFrom, replacing=false;
const tableShape=table=>table && ({ columns:table.columns, width:table.columns.length, names:table.header ? table.rows[0].values : null });
// #122. Keep the words in the table view only. Saved steps contain numbers and actions.
let groupCache, focusWord, nextTicket=0;
const optionRequests=new Map();
const canMap=e=>['checkbox','radio'].includes(e.field);
// Labels travel only to an attached, expanded editor. Never put them in a step.
function requestOptions(entry,host,done) {
  const s=live;
  if (!s || !['mapping','ready'].includes(s.stage) || !s.entries.includes(entry)) return;
  const ticket=++nextTicket;
  optionRequests.set(entry.mark,{ticket,stage:s.stage,entry,host,done});
  post(s,{action:'radio-options',ticket,target:entry.target,mark:entry.mark});
}
function receiveOptions(s,{ticket,mark,labels}) {
  const req=optionRequests.get(mark);
  if (req?.ticket!==ticket || !req || s.stage!==req.stage || !s.entries.includes(req.entry)) return;
  optionRequests.delete(mark);
  if (!req.host.isConnected) return;
  req.done(labels===null?null:radioOptions(labels.map(text=>({text}))));
}
const resultSteps=new WeakMap();
function groupsFor(columnId) {
  const source=webCheckSource(), col=source?.columns.indexOf(columnId);
  if (!(col>=0)) return [];
  const key=JSON.stringify([source.generation,source.contentVersion,source.length,source.columns]);
  if (groupCache?.key!==key) groupCache={key,columns:new Map()};
  if (!groupCache.columns.has(col)) {
    function* values() {
      for (let i=0;i<source.length;i++) yield source.read(i).values[col];
    }
    groupCache.columns.set(col,checkboxGroups(values()));
  }
  return groupCache.columns.get(col);
}
function mappingFor(id,words) {
  const choices=own.maps.get(id);
  if (!choices) return;
  const ambiguous=new Set(words.filter(w=>w.ambiguous).map(w=>w.source));
  return {kind:choices.kind??'checkbox',entries:[...choices].filter(([key])=>!ambiguous.has(key))
    .map(([source,{action,option}])=>({source,action,...(action==='choose'?{option}:{})}))};
}
function wordOptions(entries) {
  const options=new Map();
  if ($('webPane').hidden || screenNow()!=='edit') return options;
  if (!entries.some(canMap)) groupCache=null;
  if (live && live.stage!=='mapping') return options;
  const hasBox=entries.some(canMap);
  if (!hasBox) return options;
  for (const step of listedSteps) {
    const {id,columnId}=step, entry=entries.find(e=>e.id===id);
    if (entry?.kind!=='input' || !columnId) continue;
    const radio=entry.field==='radio', box=canMap(entry), words=groupsFor(columnId), choices=own.maps.get(id);
    if (!words.length || (!box && !words.some(w=>w.text===''))) continue;
    const plan=own, keep=$('webBlank').checked;
    const change=(key,action)=>{
      if (plan!==own || live?.stage!=='mapping' || !live.entries.includes(entry) ||
          !listedSteps.some(x=>x.id===id && x.columnId===columnId) || groupsFor(columnId)!==words ||
          choices!==own.maps.get(id)) return;
      if (key==='blank') $('webBlank').checked=action;
      else if (key==='enable') {
        const map=new Map();
        map.kind=entry.field;
        const keys=action;
        for (const w of words) {
          if (map.size===100) break;
          if (radio) {
            const option=numberOf(foldText(w.text));
            if (!w.ambiguous && keys?.has(option)) map.set(w.source,{action:'choose',option,origin:'自動'});
            continue;
          }
          const action=initialCheckbox(w.text);
          if (action && !w.ambiguous) map.set(w.source,{action,origin:'自動'});
        }
        own.maps.set(id,map);
      } else if (key==='disable') own.maps.delete(id);
      else if (key==='clean') {
        const used=new Set(words.map(w=>w.source));
        for (const k of choices.keys()) if (!used.has(k)) choices.delete(k);
      } else if (!action) choices.delete(key);
      else if (choices.size<100 || choices.has(key)) choices.set(key,{...(radio && action!=='skip'?{action:'choose',option:Number(action)}:{action}),origin:'手動'});
      focusWord={id,key};
      scan=null;
      state();
    };
    options.set(id,{words,choices,box,keep,change,radio,request:(host,done)=>requestOptions(entry,host,done)});
  }
  return options;
}
function revisit(id,key) {
  showResult=false;
  focusWord={id,key};
  state();
}
function planNow() {
  const table=tableShape(scenarioTableView());
  const target=id=>own.clues.get(id) ?? null;
  const { steps, columns }=savedSteps(listedSteps,table,{ columns:own.columns, guessed:own.guessed, target });
  steps.forEach((step,i)=>{
    const mapping=mappingFor(listedSteps[i].id,[]);
    if (mapping) step.mapping=mapping;
  });
  own.columns=columns;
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
  $('webBlank').checked=false;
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
    if (step.mapping) {
      const choices=new Map(step.mapping.entries.map(e=>[e.source,{...e,origin:'保存済み'}]));
      choices.kind=step.mapping.kind;
      own.maps.set(stepId,choices);
    }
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
  const match=columnMatches(listedSteps,tableShape(scenarioTableView()),own.columns);
  if (!match) return [];
  const { moved, guesses }=match, to=new Map(moved);
  for (const [id,columnId] of guesses) own.guessed.set(id,columnId);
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
// A live mark follows its target when steps move. Preview numbers belong to a separate check.
function targetNotice(s, beforeTable=false) {
  const gone=[], many=[];
  listedSteps.forEach((step,i)=>{
    const entry=s.entries.find(x=>x.id===step.id);
    if (!entry) return;
    if (s.ambiguous.includes(entry.mark)) many.push(i+1);
    else if (s.missing.includes(entry.mark)) gone.push(i+1);
  });
  const missing=gone.length ? '手順'+gone.join('、')+'の対象は、このページにありません。' : '';
  if (many.length) {
    const needsColumn=[...gone,...many].some(n=>listedSteps[n-1].kind==='fill');
    return missing+'手順'+many.join('、')+'の対象をこのページでは1つに決められません。このページの対象なら、'+
      (beforeTable ? '「手順を確認・修正する」を押してください。' : '')+
      (needsColumn ? '入力欄の場合は、表をまだ読み込んでいなければ読み込み、列が未選択なら選びます。' : '')+
      '該当する手順を開いて「選び直す」を押してください。';
  }
  if (!missing) return '';
  return missing+'ほかのページの対象なら、そのままで使えます。'+(beforeTable ?
    '表を読み込むと、実行できます。そうでなければ、「手順を確認・修正する」を押し、その手順だけ選び直してください。' :
    'そうでなければ、その手順だけ「選び直す」を押してください。');
}
// The message about opening the steps. The screen before a table tells the same in its own words, as it is now.
let openSaid=$('webStatus').textContent; // At first: how to begin.
// Refresh only the opening notice, never a newer message about an operation.
function opened(s) {
  if (!s.looked || s.stage!=='mapping' || s.elsewhere) return;
  if (!s.opened && !(s.opened===false && $('webStatus').textContent===openSaid)) return;
  s.opened=false;
  const notice=targetNotice(s);
  sayOnce(openSaid='保存した手順セット「'+own.name+'」を開きました。'+(notice ||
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
  else if (untouched && !s.entries.some(here)) say(s.ambiguous.length ? targetNotice(s) : '手順セット「'+own.name+'」の対象は、このページにありません。ほかのページの対象なら、そのままで使えます。このページの手順を作るときは、手順セットの見出しを開き、「新しい手順セットを作る」を押してください。');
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
// Advisory only. Nothing here is used by review(), badStep(), or the runner.
let scan = null;
const lastHints = new WeakMap();
let returnStep=null;
function openCorrection({generation,id,columnId,stepId}) {
  if (live && live.stage!=='mapping') return false;
  const table=scenarioTableView(), rowNumber=webRowIds().indexOf(id)+1;
  const pos=webCellReturnPosition({generation,rowNumber,columnId},table?.generation,table?.columns);
  if (!pos) return false;
  showResult=false;
  state();
  const opened=focusWebDataCell(generation,pos.rowNumber,pos.columnNumber,true);
  if (opened) returnStep=stepId;
  return opened;
}
function markHints(hints) {
  if (!$('grid')?.querySelectorAll) return;
  let current='';
  for (const td of $('grid').querySelectorAll('td[data-row][data-column]')) {
    const reason=hints?.cells.get(td.dataset.row+':'+td.dataset.column) ?? '';
    td.classList.toggle('web-mismatch',!!reason);
    const button=td.querySelector('button');
    if (!button) continue;
    if (reason) button.setAttribute('aria-description','合わない値。'+reason);
    else button.removeAttribute('aria-description');
    if (td.classList.contains('current')) current=reason;
  }
  if ($('webCellReason')) $('webCellReason').textContent=current ? '！ '+current : '';
  if ($('webLegend')) $('webLegend').textContent=hints?.cells.size ? '！ 合わない値。セルを押して修正できます。' : '';
}
function tableHints(s,entries) {
  if (s && !['mapping','selecting','binding'].includes(s.stage)) {
    scan=null;
    return;
  }
  const source=webCheckSource();
  if (!source?.length) { scan=null; markHints(null); return; }
  const { generation,contentVersion,length,columns }=source;
  const tasks=[];
  for (const [index,step] of listedSteps.entries()) {
    const column=columns.indexOf(step.columnId);
    if (column<0 || !usesColumn(step)) continue;
    const wait=step.kind==='wait', entry=entries.find(x=>x.id===step.id);
    if (!wait && !entry || own.maps.has(step.id)) continue;
    const rule=!s?.elsewhere && !s?.missing.includes(entry?.mark) && !s?.ambiguous.includes(entry?.mark)
      ? s?.hints?.get(entry) : null;
    tasks.push({index,column,entry,rule,wait,id:step.id,columnId:step.columnId});
  }
  const key=JSON.stringify([generation,contentVersion,length,columns,tasks.map(t=>[t.index,t.id,t.columnId,t.wait])]);
  if (scan?.key===key && tasks.every((t,i)=>scan.tasks[i].entry===t.entry && scan.tasks[i].rule===t.rule)) {
    markHints(scan.hints.pending ? null : scan.hints);
    return scan.hints;
  }
  const hints={steps:new Map(),cells:new Map(),rows:new Set(),pending:true};
  const job=scan={key,tasks,hints};
  const sample=document.createElement('input');
  const taken=(type,text,multiple)=>{
    sample.type=type; sample.multiple=!!multiple; sample.value=text;
    return sample.value;
  };
  for (const t of tasks) {
    const {entry,rule,columnId,wait}=t;
    const check=wait ? {reason:v=>valueForm(v) ? '' : '待つ列の値が空です。'} : hintChecker(entry.field,rule,taken);
    const former=entry && lastHints.get(entry);
    t.prior=check.unknown && former?.generation===generation && former.columnId===columnId ? former.errors : null;
    t.check=check;
    t.errors=new Map();
    t.summary={ total:length, count:0, examples:[], wait, unknown:check.unknown, name:entry?.name,
      choices:['radio','select'].includes(entry?.field) };
    hints.steps.set(t.id,t.summary);
  }
  let at=0;
  function chunk(later=false) {
    if (scan!==job || !source.current()) return;
    const end=Math.min(at+Math.max(32,Math.floor(1000/Math.max(tasks.length,1))),length);
    for (;at<end && tasks.length;at++) {
      const {id,values}=source.read(at);
      for (const t of tasks) {
        const value=values[t.column], revision=source.revision(id,t.columnId);
        let reason=t.check.reason(value);
        const old=t.prior?.get(id);
        if (!reason && old && old.revision===revision) reason='前の画面で確認：'+old.reason;
        if (!reason) continue;
        if (t.rule) t.errors.set(id,{revision,reason});
        const cell=id+':'+t.columnId;
        hints.cells.set(cell,(hints.cells.get(cell) ?? '')+'手順'+(t.index+1)+'：'+reason+' ');
        hints.rows.add(at+1);
        ++t.summary.count;
        if (t.summary.examples.length<4) t.summary.examples.push({ number:at+1, value:shorten(value),reason,
          open:()=>scan===job && openCorrection({generation,id,columnId:t.columnId,stepId:t.id}) });
      }
    }
    if (tasks.length && at<length) { setTimeout(()=>chunk(true),0); return; }
    for (const t of tasks) if (t.rule) lastHints.set(t.entry,{generation,columnId:t.columnId,errors:t.errors});
    hints.pending=false;
    if (later) emitted();
  }
  chunk();
  markHints(hints.pending ? null : hints);
  return hints;
}

const listeners=new Set(), emitted=()=> {
  const s=live, table=scenarioTableView();
  const problem = preflightProblem && preflightProblem.generation === table?.generation ?
    { ...preflightProblem, message: (preflightProblem.why ? reasons[preflightProblem.why]+'。' : '')+
      (preflightProblem.code==='target' && ['many','missing'].includes(preflightProblem.why) ?
        '対象のあるページで、この手順を開いて「選び直す」を押してください。' :
        preflightProblem.code==='value' && listedSteps[preflightProblem.stepNumber-1]?.kind==='wait' ? emptyWait : problems[preflightProblem.code]) } : null;
  const entries=s?.entries ?? halted?.recovery?.entries ?? [];
  const snapshot={wordOptions:wordOptions(entries),focusWord,mappings:entries.map(x=>({id:x.id,kind:x.kind==='input'?'fill':x.kind,
    columnId:listedSteps.find(step=>step.id===x.id)?.columnId,label:targetText(x),name:x.name ?? '',seen:Boolean(s?.looked && !s.elsewhere && !s.missing.includes(x.mark) && !s.ambiguous.includes(x.mark)),
    ambiguous:Boolean(s?.ambiguous.includes(x.mark)),absent:Boolean(s?.elsewhere || s?.missing.includes(x.mark)),placed:Boolean(s?.placed.includes(x.mark))})),
    hints:tableHints(s,entries), settingProblem:markProblem(),
    halted:halted ? { next:halted.atNext || Boolean(nextAfter(halted.id)), again:!halted.atNext, fill:Boolean(halted.atNext && report?.kind!=='review' && !report?.check) } : null,reviewNotice,
    screen:screenNow(),outcome:showResult ? choices() : null,
    stage:s?.stage??null,pickingStepId:s?.pickingId??null,problem,pickFeedback,...listEdit};
  if (listeners.size) listEdit=null; // Kept until the list is there to hear it.
  focusWord=null;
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
  showStatusFix(told ? [] : statusFix, screen==='edit');
};
// The data can be opened and corrected while the targets are being set up, but not
// during a selection, a check or a run.
let locked = false;
function lock(on) {
  if (locked === on) return;
  locked = on;
  setWebTableLocked(on);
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
    if (halted && halted.id!==info?.id && !$('webPane').hidden) halted=null; // Another row was chosen.
    if (report && report.id!==null && !webRowIds().includes(report.id)) {
      report=null; // Its row is gone.
      if (!info) showResult=false; // And so is the table.
    }
  }
  if (!results.size()) unsaved=false;
  const ids=results.size() ? webRowIds() : [];
  showResults(info?.id, ids, Boolean(report), unsaved);
  paintRows(ids);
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
const rowList = rows => rows.length+'件（'+rows.slice(0,5).map(row=>row.number).join('、')+'行目'+(rows.length>5 ? 'ほか' : '')+'）';
// Empty cells write nothing, if the user chose so after the check.
// Only the confirmation reads the controls. A run keeps both choices, including false.
const keepBlank = s => s.keepBlank ?? $('webBlank').checked;
const includeAgain = s => s.again ?? $('webAgain').checked;
// The step whose value does not fit in this row, or 0.
function mappedStatus(s,op,text) {
  const action=checkboxAction(op.mapping,text,keepBlank(s));
  if (action!=='choose') return action;
  if (!op.available) return 'pending';
  return op.available.has(mappedEntry(op.mapping,text).option)?'choose':'reselect';
}
function mappingIssue(s,op,row) {
  if (!op.mapping) return;
  const action=mappedStatus(s,op,cellOf(op,row));
  if (['unset','skip','reselect'].includes(action)) return action;
}
const badStep = (s, at) => {
  const mapped=s.plan.findIndex(op=>mappingIssue(s,op,s.rows[at-1]));
  if (mapped>=0) return mapped+1;
  const bad=s.bad.get(at); return !bad ? 0 : keepBlank(s) ? bad.filled : bad.step; };
// Rows that were run already are passed over, unless the user takes them in.
const passed = (s,row) => s.mode==='all' && !includeAgain(s) && row.id!==s.force && results.settled(row.id);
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
  if (row.id===null || results.settled(row.id)) return;
  const op=s.plan[step-1], code=mappingIssue(s,op,row) || (op.mapping?.kind==='radio'?'reselect':null);
  noteResult(row.id,{state:'skipped',step,columnId:op.column,code:code || (op.kind==='wait' ? 'empty' : 'value'),at:Date.now(),revision:row.revision});
  if (code) resultSteps.set(results.get(row.id),{entry:s.entries.find(e=>e.target===op.target),key:numberOf(cellOf(op,row))});
}
// What is about to happen, for the user to look at before the start. Everything from the page
// or the table is set as text.
function node(tag, text, cls) {
  const made=document.createElement(tag);
  if (text!==undefined) made.textContent=text;
  if (cls) made.className=cls;
  return made;
}
const stepData = s => ({ plan:s.plan, entries:s.entries, worded:s.worded, keepBlank:keepBlank(s) });
const columnName = op => workflowColumns(scenarioTableView(),webRowInfo()).find(item=>item.id===op.column)?.label ?? '列';
const { planLine, stepWords, leftAlone } = createStepView({
  node, targetKind, columnName, clueFor:id=>own.clues.get(id),
});
// The rows of the table that a start would run. One whose value does not fit is not among them, until it is corrected.
const toRun = s => s.rows.filter((row,i)=>row.id!==null && !badStep(s,i+1) && !passed(s,row));
// Whether one of them may have been run with a table before this one. The panel cannot tell: it only says so.
const mayRepeat = s => ranBefore && toRun(s).some(row=>!noticed.has(row.id));
const renderPreview = createPreview({ node, planLine, rowList });
function mappingPreview(s) {
  const parts=[], details=node('details'), blank=node('section',undefined,'web-facts');
  details.append(node('summary','対応一覧'));
  let hasBlank=false, hasMapping=false;
  const pending=new Set();
  const back=(id,key,label)=>{
    const link=node('button',label,'web-correct');
    link.type='button';
    link.onclick=()=>{
      if (live!==s || s.stage!=='ready') return;
      s.correction={word:id,key};
      edit();
    };
    return link;
  };
  const labels={choose:'照合済み',pending:'未確認（入力先で確認）',reselect:'選び直し（行を飛ばす）',on:'オン',off:'オフ',skip:'行を飛ばす',unset:'未選択（行を飛ばす）',keep:'入力しない（転記先の値を残す）'};
  for (const [i,op] of s.plan.entries()) {
    if (op.kind!=='input' || !s.hasBox) continue;
    const entry=s.entries.find(e=>e.target===op.target);
    const title='手順'+(i+1)+' '+(entry.name || columnName(op));
    const rows=s.rows.filter(r=>!passed(s,r));
    const groups=new Map();
    for (const row of rows) {
      const text=cellOf(op,row);
      if (!groups.has(text)) groups.set(text,[]);
      groups.get(text).push(row);
    }
    const words=checkboxGroups(groups.keys());
    if (words.some(w=>w.text==='')) {
      if (!hasBlank) blank.append(node('h3','空欄の扱い'));
      const action=keepBlank(s)?'keep':op.mapping?mappedStatus(s,op,''):entry.field==='checkbox'?'off':null;
      blank.append(node('p',title+' → '+(labels[action]||'空欄を入力')),back(entry.id,'blank','手順に戻る'));
      hasBlank=true;
    }
    if (!op.mapping) continue;
    hasMapping=true;
    const radio=op.mapping.kind==='radio', section=radio?node('details'):details;
    section.append(node(radio?'summary':'h3',title));
    if (radio) details.append(section);
    const targets=[];
    for (const w of words) {
      const action=mappedStatus(s,op,w.text);
      const lines=groups.get(w.text);
      if (action==='pending') for (const row of lines) pending.add(row);
      const text=(w.text===''?'（空欄）':w.text.trim()?w.text:'（空白のみ）')+' '+lines.length+'件 → '+labels[action];
      const line=node('p',text);
      section.append(line);
      if (radio && ['choose','pending','reselect'].includes(action))
        targets.push({line,text,action,key:mappedEntry(op.mapping,w.text).option});
      if (['unset','skip','reselect'].includes(action)) {
        parts.push(node('p',title+'・'+text+'（'+rowList(lines)+'）','web-hint'),back(entry.id,w.source,'対応を見直す'));
      }
    }
    section.append(back(entry.id,words[0]?.source,'対応を見直す'));
    if (radio) {
      const close=()=>{
        optionRequests.delete(entry.mark);
        for (const t of targets) t.line.textContent=t.text;
      };
      details.addEventListener?.('toggle',()=>{
        if (!details.open) { section.open=false; close(); }
      });
      section.ontoggle=()=>{
        close();
        if (!details.open || !section.open || !section.isConnected || live!==s || s.stage!=='ready') return;
        requestOptions(entry,section,list=>{
          if (!details.open || !section.open) return;
          const options=list && new Map(list.map(x=>[x.key,x.text]));
          for (const t of targets) {
            const action=!options?'pending':options.has(t.key)?'choose':'reselect';
            if (action!==t.action) return backToSettings(s,'選択肢が変わりました。対応を見直してもう一度確認してください。');
            if (action==='choose') t.line.textContent=t.text+'（'+options.get(t.key)+'）';
          }
        });
      };
    }
  }
  if (hasMapping) {
    const skipped=s.rows.filter((row,i)=>!passed(s,row) && badStep(s,i+1));
    for (const row of skipped) pending.delete(row);
    if (pending.size) parts.unshift(node('p','実行予定のうち未確認 '+pending.size+'件。入力先が表示されたら再確認します。','web-unchecked'));
    parts.unshift(node('p','飛ばす行：'+(skipped.length?rowList(skipped):'0件'),'web-plan-rows'));
  }
  return [...(hasBlank?[blank]:[]),...parts,...(hasMapping?[details]:[])];
}
function preview(s) {
  const all=s.mode==='all', at=nextPlace(s,1), row=s.rows[at-1];
  const invalidStep=new Map(s.rows.map((row,i)=>[row,s.plan[badStep(s,i+1)-1]]));
  const emptyWait=x=>invalidStep.get(x)?.kind==='wait';
  const bad=s.rows.filter((x,i)=>badStep(s,i+1) && !passed(s,x)), left=s.rows.filter(x=>passed(s,x));
  const prior=row && (!all || row.id===s.force) ? results.get(row.id) : null;
  // Fields that hold something and that a row to run writes.
  const overwrite=!keepBlank(s) && !s.plan.some(op=>op.mapping) ? s.overwrite : s.holds.filter(step=>{
    const op=s.plan[step-1];
    // A checkbox in holds was checked. Only an executable off changes it.
    return op && s.rows.some(x=>!invalidStep.get(x) && !passed(s,x) &&
      (op.mapping?.kind==='checkbox' ? checkboxAction(op.mapping,cellOf(op,x),keepBlank(s))==='off' : !leftAlone(op,x,keepBlank(s))));
  }).length;
  const inState=state=>left.filter(x=>results.get(x.id).state===state);
  const { later, shifted, renamed, placedSteps, origin, shown, away, blocked, mark, markSeconds, home }=s;
  return renderPreview({
    mappings:mappingPreview(s), view:stepData(s), at, row, all, count:s.rows.length-bad.length-left.length,
    correction:row=>{
      const op=invalidStep.get(row);
      const issue={id:row.id,columnId:op.column,generation:s.generation};
      return ()=>{
        if (live!==s || s.stage!=='ready' || !s.rows.includes(row)) return;
        s.correction=issue;
        edit();
      };
    },
    invalid:bad.filter(x=>!emptyWait(x) && !invalidStep.get(x)?.mapping), emptyWait:bad.filter(emptyWait),
    success:inState('success'), done:inState('done'), review:inState('review'),
    repeat:mayRepeat(s), previous:prior && results.settled(row.id) ? names[prior.state] : null, overwrite,
    changed:s.rows.filter(x=>results.settled(x.id) && results.get(x.id).revision!==x.revision),
    later, ambiguous:s.checkedAmbiguous, shifted, renamed, placedSteps, guessed:guessedSteps(),
    clues:s.plan.map(op=>op.kind==='click' ? own.clues.get(s.entries.find(x=>x.target===op.target)?.id) : null),
    practice, origin, shown, away, blocked, mark, markSeconds, home,
    homeLabel:away || (home && all) ? homeText(s) : '',
  });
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
    (s.ambiguous.includes(first.mark) ? '次の行の最初の対象をこのページでは1つに決められません。' : '次の行の最初の対象が、このページにありません。')+'次の行への戻り方を選んでください。選ぶと、その場で試します。' :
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
    .filter(([id])=>(!$(id+'Row').hidden || id==='webBlank' && live?.hasBox) && $(id).checked).map(([,text])=>text);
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
  const load='表を読み込むと、実行できます。';
  $('webBeginName').textContent=own.name+'（'+listedSteps.length+'手順）';
  $('webBeginText').textContent=lost ? 'ページにつながっていません。'+(grant ? '先に、上のボタンで許可してください。' : 'ページの読み込みが終わってから、「開き直す」を押してください。') :
    !chosen ? '対象がまだありません。「手順を確認・修正する」を押して、選んでください。' :
    s.elsewhere ? reasons[s.elsewhere]+'。' : s.stage!=='mapping' || !s.looked ? '対象を探しています。' :
    targetNotice(s,true) ||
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
  const name=at=>stepWords(s.entries,s.plan[at-1],null).replace(/を押す$/,''), last=clicks.at(-1);
  const open=unsure && clicks.includes(step) ? step : 0, made=clicks.filter(at=>at<=done).at(-1) ?? 0;
  const same=made && made!==last && name(made)===name(last), call=at=>(same ? stepName(at)+'の' : '')+name(at)+'は、';
  return (open ? call(open)+'押した結果を確認できません。' : made ? call(made)+'押しました。' : '')+
    (sure && last>Math.max(open,made) ? call(last)+'まだ押していません。' : '');
}
// What came of the row in hand, kept until the next one: a stop between two rows tells of it.
function came(s, state, at={}, sure=true) {
  const row=s.rows[s.position-1], op=s.plan[at.step-1];
  s.last={ id:row.id, name:rowName(s,row), state, where:op ? stepName(at.step)+'：'+stepWords(s.entries,op,row) : '',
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
  if (name==='table') return openWebTable();
  if (action.resume) return resume(steps,action.resume);
  if (webShowRow(action.id) && !results.settled(action.id)) review(steps,action.mode);
}
const runView = createRunView({ $, node, planLine, leftAlone, waits, names });
function paintRun(s) {
  if (screenNow()!=='run') return runView.paintRun(null);
  const { position, stage, pauseState, mode, total, sum, step, waiting }=s;
  const row=s.rows[position-1];
  runView.paintRun({
    key:s.viewKey, position, stage, pauseState, mode, total, sum, step, waiting,
    view:stepData(s), row, rowName:row.id===null ? '' : rowName(s,row),
  });
}
let shownStage = null, shownScreen = null;
function state() {
  optionRequests.clear();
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
  $('webBlankRow').hidden = stage !== 'ready' || s.hasBox || !s.rows.some(row => s.plan.some(op => op.kind === 'input' && cellOf(op, row) === ''));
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
  if (screenNow()==='result') {
    const table=scenarioTableView();
    showOutcome(report,webRowIds(),table?.generation,table?.columns);
  }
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
  if (message?.kind==='radio-options') return receiveOptions(s,message);
  if (message?.kind==='radio-clear') {
    optionRequests.clear();
    if (s.stage==='ready') return edit();
    return state();
  }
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
    const issue=s.correction;
    delete s.correction;
    state();
    if (issue && live===s) {
      if (issue.word) revisit(issue.word,issue.key);
      else openCorrection(issue);
    }
    return;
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
    if (own.maps.has(entry.id)) {
      if (canMap(entry)) own.maps.set(entry.id,Object.assign(new Map(),{kind:entry.field}));
      else own.maps.delete(entry.id);
    }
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
    s.checkedAmbiguous = message.ambiguous ?? [];
    s.later = message.later ?? []; s.blocked = message.blocked ?? [];
    s.bad = new Map((message.bad ?? []).map(({ position, step, filled=step })=>[position,{ step, filled }]));
    s.holds = message.holds ?? [];
    for (const {step,keys} of message.radioSets??[]) {
      const op=s.plan[step-1];
      if (op?.mapping?.kind==='radio') op.available=new Set(keys);
    }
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
function place(s, { at, missing, ambiguous, placed, named, rules }) {
  s.hints = new Map();
  if (at==='page' && Array.isArray(rules)) {
    for (const {mark,rule} of rules) {
      const entry=s.entries.find(x=>x.mark===mark && x.kind==='input');
      const checked=entry && hintRule(entry.field,rule);
      if (checked) s.hints.set(entry,checked);
    }
  }
  if (s.stage==='ready' && s.plan.some(op=>op.mapping?.kind==='radio')) {
    for (const op of s.plan) {
      if (op.mapping?.kind!=='radio') continue;
      const entry=s.entries.find(x=>x.target===op.target);
      const items=s.hints.get(entry)?.items;
      const counts=new Map();
      for (const item of items??[]) counts.set(item.words,(counts.get(item.words)??0)+1);
      if (at!=='page' || (op.available && missing?.includes(entry?.mark)) ||
          (items && op.mapping.entries.some(e=>e.action==='choose' && (counts.get(e.option)===1)!==op.available?.has(e.option))))
        return backToSettings(s,'入力先が変わりました。対応を見直してもう一度確認してください。');
    }
  }
  const former=s.elsewhere;
  s.elsewhere=at==='page' ? null : at;
  s.ambiguous=at==='page' && Array.isArray(ambiguous) ? ambiguous : [];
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
const { showResults, paintRows, showOutcome, showStatusFix } = createOutcomeView({
  $, node, get:results.get, count:results.count, size:results.size, rowNumber, stepName, shorten, openWebTable,
  resultCell(id) {
    const result=results.get(id), source=webCheckSource();
    if (!source?.columns.includes(result?.columnId) || result.state!=='skipped') return;
    if (['unset','skip','reselect'].includes(result.code)) {
      const ref=resultSteps.get(result);
      if (!ref || !live?.entries.includes(ref.entry) || !listedSteps.some(x=>x.id===ref.entry.id && x.columnId===result.columnId)) return;
      return ()=>showResult && results.get(id)===result && live?.entries.includes(ref.entry) && revisit(ref.entry.id,ref.key);
    }
    return ()=>showResult && results.get(id)===result && openCorrection({id,generation:source.generation,columnId:result.columnId});
  },
});
// What is waited for and how long still, in a place of its own. The seconds come from where the
// time is counted. While a page loads or does not answer they stand still.
function showWait(s) {
  const box=inFlight(s) && s.stage!=='stopping' ? s.wait : null;
  runView.showWait(box);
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
const connection = rest => ({ viewKey:Symbol(), stage:'binding', position:1, entries:[], missing:[], ambiguous:[], placed:[], elsewhere:null, home:null, port:null, ...rest });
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
  s.hasBox=updated.some(canMap);
  if (!s.hasBox) $('webBlank').checked=false;
  $('webAgain').checked=$('webOnward').checked=false;
  $('webSpeed').value='fast';
  reviewNotice=''; pickFeedback=null; preflightProblem=null;
  Object.assign(s,{keepBlank:null,again:null,result:null,homeFailed:false,mode:columns.length?mode:'one',force,bad:new Map(),away:false,sum:{success:0,done:0,skipped:0,review:0,reshaped:0},mark:bareText($('webMark').value) ? $('webMark').value.trim() : '',markSeconds:markSeconds(),worded:new Map(),shown:false,onward:false,streak:0,reviews:[],entries:back?[...updated,back]:updated,advanced:steps.some(x=>x.kind!=='fill'),generation:scenarioTableView()?.generation,
    plan:steps.map(step=>{
      if (step.kind==='wait') return { kind:'wait', mode:step.mode, ...(usesColumn(step) ? { column:step.columnId } : { text:step.text }), seconds:step.seconds };
      const x=updated.find(y=>y.id===step.id);
      const mapping=own.maps.has(step.id) && mappingFor(step.id,groupsFor(step.columnId));
      return {kind:x.kind,target:x.target,...(mapping?{mapping}:{}),...(x.kind==='input'?{column:step.columnId}:{})};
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
  for (const id of own.maps.keys()) {
    const step=steps.find(x=>x.id===id);
    if (!step) own.maps.delete(id);
    else if (step.columnId!==former.get(id)) own.maps.get(id).clear();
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
  own.maps.clear(); $('webBlank').checked=false;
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
  const install=()=>{ groupCache=null; $('webBlank').checked=false; showResult=false; otherTable(); put(); };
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
  post(s,{action:'fill',position,...(s.speed==='normal'||s.speed==='slow'?{speed:s.speed}:{}),...(onward?{onward}:{}),...(keepBlank(s)?{keepBlank:true}:{}),...(resumed?{resumed:true}:{})});
}
// The second press of a double click may land here from the button that led to this screen (#94). Enter, space and
// click() count no presses.
$('webStart').onclick = event => {
  if (event?.detail>1 || live?.stage!=='ready') return;
  if (!nextPlace(live,1)) return;
  Object.assign(live,{
    keepBlank:$('webBlank').checked, again:$('webAgain').checked,
    pause:$('webPause').checked, onward:live.mode==='all' && $('webOnward').checked, speed:$('webSpeed').value,
  });
  $('webBlank').checked=false;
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
$('webTable').onclick=openWebTable;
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
document.addEventListener('web-table-show',()=>{
  if (live?.entries.some(entry=>entry.field==='radio')) {
    optionRequests.clear();
    emitted();
  }
});
document.addEventListener('combo-web-show', ()=>{
  state();
  const step=returnStep;
  returnStep=null;
  if (step) queueMicrotask(()=>{
    const i=listedSteps.findIndex(x=>x.id===step);
    if (i>=0 && !$('webPane').hidden) document.querySelectorAll('[data-workflow-selected]')[i]?.focus();
  });
});
window.addEventListener('pagehide', () => { if (live) finish('cancel'); });
state();
void permissionText();
void lookAtSite();
