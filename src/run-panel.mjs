import { runSnapshot } from './plan.mjs';
import { clearPreparationIssues, showPreparationIssues } from './preflight-panel.mjs';
import { bindRunDiagnostics, noteRun } from './diagnostics-panel.mjs';

const $ = id => document.getElementById(id);
bindRunDiagnostics($);
const diagnostic = (...event) => noteRun('single_run', ...event);
const nav = ['dataTab', 'opsTab', 'planTab', 'runTab'].map($);
const names = Object.freeze({
  item: '品名', note: 'メモ', region: '地区', enabled: '有効', priority: '優先度',
  bottom: 'スクロール確認用', search: '架空検索', preview: '確認（登録なし）',
  'item-visible': '品名欄が表示中', 'demo-search-result': '今回の架空検索が完了', 'demo-preview-result': '今回の確認結果',
});
const errors = Object.freeze({
  ROW_INVALID: 'データタブで見出し以外の行を1件選んでください。',
  COLUMN_INVALID: '操作設定で列の対応を確認してください。',
  PLAN_SIZE: '操作設定で手順を1件以上作成してください。',
  STEP_INVALID: 'この種類の手順または対象は実行できません。',
  EDITING: '操作設定の編集中の手順を反映するか、取消してください。',
  CLICK_DENIED: '登録の手順は実行できません。手順から外してください。',
  SEARCH_CHECK: '架空検索の後に、今回の検索完了を「待つ」または「確認」を追加してください。',
  CONDITION_INVALID: '待機・確認の条件を先行手順に合わせてください。',
  OPTION_INVALID: '地区は N/S、有効は 0/1、優先度は normal/urgent を指定してください。',
  VALUE_INVALID: '入力する文字列の長さ・改行・文字種を確認してください。',
  WAIT_INVALID: '待機時間は100〜5,000msです。',
  INVALID: '手順が有効でないため停止しました。', BUSY: '別の操作を終了してから準備してください。',
  IDENTITY: '対象が見つからない、複数ある、または変更されています。',
  CONTEXT: '対象タブ・画面のデモとの照合に失敗しました。',
  VALUE: '値が対象の入力欄と一致しません。', CONDITION: '操作結果を照合できません。',
  CONNECTION: '接続が終了しました。', PROTOCOL: '操作の順序を照合できません。',
  TIME: '待機時間を超えました。', CANCEL: '停止しました。',
});
let session = null, needsReview = false;

function status(text) { $('runStatus').textContent = text; }
function clearPreview() {
  $('runQuote').textContent = '';
  $('runSteps').replaceChildren();
  $('runPreview').hidden = true;
  $('runStart').disabled = true;
}
function setLocked(locked) {
  for (const tab of nav) tab.disabled = locked;
  $('runPrepare').disabled = locked || needsReview;
  $('runCancel').disabled = !locked;
  $('runAcknowledge').hidden = !needsReview;
}
function finish(message) {
  const s = session;
  if (!s) return;
  session = null;
  s.port?.disconnect();
  clearPreview();
  needsReview = message.outcome === 'unknown' || message.outcome === 'partial';
  const outcome = message.outcome === 'done' ? 'verified' : needsReview ? message.outcome : 'not_executed';
  diagnostic(s.phase === 'running' ? 'verify_result' : 'prepare', message.code, outcome, s.plan.number);
  setLocked(false);
  if (message.outcome === 'done') {
    status(message.count + '件を照合しました。登録は行っていません。');
    return;
  }
  const reason = Object.hasOwn(errors, message.code) ? errors[message.code] : errors.PROTOCOL;
  const suffix = needsReview ? '照合済み ' + message.count + '件。' +
    (message.outcome === 'unknown' ? '進行中の操作結果が不明です。' : '確認済みの分は取り消されません。') +
    '再操作する前に対象画面で結果を確認してください。' : '入力・クリックは未実行です。';
  status(reason + suffix);
}
function lost(s) {
  if (s !== session) return;
  finish({ code: 'CONNECTION', count: s.checked,
    outcome: s.phase === 'running' ? 'unknown' : 'not-run' });
}
function show(s) {
  $('runQuote').textContent = '架空デモ・選択した' + s.plan.number + '行目だけ。最大30秒。登録しません。';
  $('runSteps').replaceChildren(...s.plan.steps.map(step => {
    const li = document.createElement('li');
    const name = names[step.targetKey ?? step.conditionKey];
    const action = { fill: '入力', select: '選択', click: 'クリック', scroll: '移動', wait: '待機', assert: '照合' }[step.type];
    li.textContent = action + '：' + name + (Object.hasOwn(step, 'value')
      ? ' ← ' + (step.value === '' ? '（空欄）' : step.value) : '');
    return li;
  }));
  $('runPreview').hidden = false;
  $('runStart').disabled = false;
  status('対象と手順を確認しました。内容を見てから開始してください。');
}
$('runPrepare').onclick = async () => {
  if (session || needsReview || $('runPane').hidden || nav.some(tab => tab.disabled)) return;
  clearPreparationIssues();
  let snapshot;
  try { snapshot = runSnapshot(); } catch (error) {
    const code = Object.hasOwn(errors, error.message) ? error.message : 'INVALID';
    diagnostic('prepare', code, 'not_executed');
    status(errors[code]);
    showPreparationIssues($('runStatus'), code);
    return;
  }
  const s = { plan: snapshot, port: null, checked: 0, phase: 'binding' };
  session = s;
  setLocked(true);
  status('架空デモの対象と手順を照合中…');
  diagnostic('prepare', 'PREPARE_REQUESTED', 'progress', s.plan.number);
  try {
    const { id: windowId } = await chrome.windows.getCurrent();
    if (s !== session) return;
    const current = chrome.runtime.connect({ name: 'run-panel' });
    s.port = current;
    current.onDisconnect.addListener(() => { void chrome.runtime.lastError; lost(s); });
    current.onMessage.addListener(message => {
      if (s !== session) return;
      if (message?.phase === 'ready' && s.phase === 'binding') {
        s.phase = 'ready';
        diagnostic('prepare', 'READY', 'progress', s.plan.number);
        return show(s);
      }
      if (message?.phase === 'end' && ['done', 'unknown', 'partial', 'not-run'].includes(message.outcome) &&
        Number.isInteger(message.count) && message.count >= 0 && message.count <= s.plan.steps.length &&
        (message.outcome !== 'done' || (s.phase === 'running' && message.count === s.plan.steps.length))) {
        return finish(message);
      }
      if (message?.phase === 'running' && s.phase === 'running' && s.checked === 0) {
        return status('試験実行中…');
      }
      if (message?.phase === 'progress' && s.phase === 'running' &&
        message.count === s.checked + 1 && message.count <= s.plan.steps.length) {
        s.checked = message.count;
        return status('照合済み ' + s.checked + ' / ' + s.plan.steps.length + '件');
      }
      lost(s);
    });
    current.postMessage({ action: 'prepare', windowId, steps: s.plan.steps });
  } catch { lost(s); }
};
$('runStart').onclick = () => {
  if (session?.phase !== 'ready') return;
  const s = session;
  s.phase = 'running';
  clearPreview();
  status('試験実行を開始しています…');
  diagnostic('dispatch', 'START_REQUESTED', 'progress', s.plan.number);
  try { s.port.postMessage({ action: 'start' }); } catch { lost(s); }
};
$('runCancel').onclick = () => {
  if (!session) return;
  try {
    if (session.port) {
      $('runCancel').disabled = $('runStart').disabled = true;
      session.port.postMessage({ action: 'cancel' });
    } else finish({ code: 'CANCEL', count: 0, outcome: 'not-run' });
  } catch { lost(session); }
};
$('runAcknowledge').onclick = () => {
  if (session || !needsReview) return;
  needsReview = false;
  setLocked(false);
  status('必要ならデータと手順を見直し、改めて実行前に確認してください。');
};
window.addEventListener('pagehide', () => {
  session?.port?.disconnect();
  session = null;
  needsReview = false;
  clearPreview();
  setLocked(false);
});
