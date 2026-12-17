import { batchSnapshot } from './plan.mjs';
import { clearPreparationIssues, showPreparationIssues } from './preflight-panel.mjs';
import { createBatch } from './batch-state.mjs';
import { batchResultLabels, serializeBatchResults } from './batch-results.mjs';
import { noteRun } from './diagnostics-panel.mjs';

const $ = id => document.getElementById(id);
const diagnostic = (...event) => noteRun('batch_run', ...event);
const tabs = ['dataTab', 'opsTab', 'planTab', 'runTab'].map($);
const labels = { ...batchResultLabels, preflight: '照合中', 'input-pending-result': '実行中' };
const recoverable = new Set(['IDENTITY', 'VALUE', 'CONDITION', 'TIME']);
let live = null, requireReview = false;
const say = text => { $('batchStatus').textContent = text; };
let resultCSV = null;
const resultURLs = new Set();

function clearResult() {
  resultCSV = null;
  $('batchResultSave').disabled = true;
  $('batchResultStatus').textContent = '';
}
function revokeResultURL(url) {
  if (resultURLs.delete(url)) URL.revokeObjectURL(url);
}
$('batchResultSave').onclick = () => {
  if (live || resultCSV === null || $('runPane').hidden) return;
  let url;
  try {
    const link = document.createElement('a');
    url = URL.createObjectURL(new Blob([resultCSV], { type: 'text/csv;charset=utf-8' }));
    resultURLs.add(url);
    link.href = url;
    link.download = 'csvbroin-batch-results.csv';
    link.click();
    setTimeout(() => revokeResultURL(url), 30000);
    $('batchResultStatus').textContent = 'CSVの保存を依頼しました。ダウンロードの完了を確認してください。';
  } catch {
    if (url) revokeResultURL(url);
    $('batchResultStatus').textContent = 'CSVの保存を開始できませんでした。ダウンロード設定を確認してください。';
  }
};

function paint(s) {
  const snap = s.machine.snapshot();
  $('batchRows').replaceChildren(...snap.rows.map((row, i) => {
    const li = document.createElement('li');
    li.textContent = s.rows[i].number + '行目：' + labels[row.state];
    return li;
  }));
  $('batchStart').disabled = s.active?.phase !== 'ready' || s.started;
  $('batchPause').disabled = !s.started || s.pausePending || snap.phase !== 'running';
  $('batchResume').disabled = snap.phase !== 'paused' || Boolean(s.active);
  $('batchRetry').disabled = !s.retry || snap.phase !== 'review';
}
function lock(on) {
  for (const item of tabs) item.disabled = on;
  $('runPrepare').disabled = on || requireReview || !$('runAcknowledge').hidden;
  $('batchPrepare').disabled = on || requireReview;
  $('batchRange').disabled = on || requireReview;
  $('batchStop').disabled = !on;
}
function finish(s, message) {
  if (s !== live) return;
  live = null;
  requireReview ||= s.machine.snapshot().rows.some(r => ['partial', 'unknown'].includes(r.state));
  paint(s);
  s.port?.disconnect();
  lock(false);
  for (const id of ['batchStart', 'batchPause', 'batchResume', 'batchRetry']) $(id).disabled = true;
  say(message);
  // finish is not reached while a row can resume or be retried. Never
  // retain records, worker messages, or transient states for this export.
  if (s.started) {
    resultCSV = serializeBatchResults(s.rows.map(row => row.number),
      s.machine.snapshot().rows.map(row => row.state));
    $('batchResultSave').disabled = resultCSV === null;
  }
}
function stop(s, reason, message, row = s.active, code = undefined) {
  if (s !== live) return;
  s.machine.stop(reason);
  const rows = s.machine.snapshot().rows;
  const state = row ? rows[row.position - 1]?.state : null;
  const outcome = state === 'unknown' ? 'unknown' : state === 'partial' ? 'partial'
    : state === 'input-verified' ? 'verified' : 'not_executed';
  diagnostic(row ? (row.phase === 'running' ? 'verify_result' : 'prepare') : 'control',
    code ?? (reason === 'scope' ? 'CONTEXT' : reason === 'stopped' ? 'CANCEL' : 'CONNECTION'), outcome, row?.record.number);
  const uncertain = rows.some(r => r.state === 'unknown');
  finish(s, uncertain ? message + ' 結果不明の行は再送しません。デモ画面で結果を確認してください。' : message);
}
function send(s, msg) {
  try { s.port.postMessage(msg); } catch { stop(s, 'connection', '接続が終了しました。'); }
}
function startRow(s) {
  if (s !== live || s.active?.phase !== 'ready' || !s.machine.beforeInput(s.active.token)) return;
  s.active.phase = 'running';
  paint(s);
  say(s.active.record.number + '行目を照合中（登録なし）。');
  diagnostic('dispatch', 'START_REQUESTED', 'progress', s.active.record.number);
  send(s, { action: 'start', ordinal: s.active.position });
}
function next(s) {
  if (s !== live || s.active) return;
  const row = s.machine.next();
  if (!row) return;
  s.active = { token: row.token, position: row.position, record: s.rows[row.position - 1],
    phase: 'preparing', count: 0 };
  paint(s);
  diagnostic('prepare', 'PREPARE_REQUESTED', 'progress', s.active.record.number);
  send(s, { action: 'prepare', ordinal: row.position, windowId: s.windowId, steps: s.active.record.steps });
}
function paused(s) {
  paint(s);
  diagnostic('control', 'PAUSED', 'progress');
  say('一時停止しました。再開の操作まで次の行を実行しません。');
}
function read(s, msg) {
  if (s !== live) return;
  if (msg?.phase === 'batch-stop') return stop(s, 'scope', '対象の画面が変わったため停止しました。');
  const row = s.active;
  if (!row || msg?.ordinal !== row.position) return stop(s, 'connection', '対象行を照合できないため停止しました。');
  if (msg.phase === 'ready' && row.phase === 'preparing') {
    row.phase = 'ready';
    if (s.pausePending) {
      s.pausePending = false;
      s.machine.pause();
      row.phase = 'pausing';
      return send(s, { action: 'cancel' });
    }
    if (s.started) return startRow(s);
    paint(s);
    return say('架空デモの ' + s.rows.map(r => r.number).join('、') +
      ' 行目、1行あたり ' + row.record.steps.length + ' 手順。対象と操作設定を確認して開始してください。');
  }
  if (msg.phase === 'running' && row.phase === 'running' && msg.count === 0) return;
  if (msg.phase === 'progress' && row.phase === 'running' &&
      msg.count === row.count + 1 && msg.count <= row.record.steps.length) {
    row.count = msg.count;
    return;
  }
  if (msg.phase !== 'end' || !Number.isInteger(msg.count) ||
      msg.count < row.count || msg.count > row.record.steps.length) {
    return stop(s, 'connection', '実行結果を照合できないため停止しました。');
  }
  s.active = null;
  if (row.phase === 'pausing' && msg.outcome === 'not-run' && msg.code === 'CANCEL' && msg.count === 0) return paused(s);
  if (msg.outcome === 'done' && row.phase === 'running' && msg.count === row.record.steps.length &&
      row.count === msg.count && s.machine.checkedInput(row.token)) {
    diagnostic('verify_result', 'COMPLETE', 'verified', row.record.number);
    paint(s);
    if (s.machine.snapshot().phase === 'complete') return finish(s, '全行を照合しました。登録は行っていません。');
    if (s.machine.snapshot().phase === 'paused') return paused(s);
    setTimeout(() => next(s), 0);
    return;
  }
  if (msg.outcome === 'not-run' && msg.count === 0 && s.machine.workerNotRun(row.token, 'preflight')) {
    diagnostic(row.phase === 'running' ? 'verify_result' : 'prepare', msg.code, 'not_executed', row.record.number);
    if (s.started && recoverable.has(msg.code)) {
      s.retry = row.position;
      paint(s);
      return say('操作前に停止しました。対象を確認し、この1行だけ明示的に再試行できます。');
    }
    return finish(s, '対象または操作条件を確認できなかったため、未実行で停止しました。');
  }
  if (msg.outcome === 'partial' && row.phase === 'running' && msg.count > 0 &&
      s.machine.workerPartial(row.token, 'invalid-result')) {
    diagnostic('verify_result', msg.code, 'partial', row.record.number);
    return finish(s, '一部だけ照合して停止しました。次の行には進まず、確認済みの内容も取り消しません。');
  }
  stop(s, 'connection', '実行が中断しました。', row, msg.outcome === 'unknown' ? msg.code : 'PROTOCOL');
}
$('batchPrepare').onclick = async () => {
  if (live || requireReview || $('runPane').hidden || tabs.some(tab => tab.disabled) ||
      !$('runAcknowledge').hidden) return;
  clearPreparationIssues();
  clearResult();
  const all = $('batchRange').value === 'all';
  const s = { started: false, active: null, port: null, retry: null, pausePending: false };
  try {
    s.rows = batchSnapshot(all);
    s.machine = createBatch(s.rows.map(row => row.id));
  } catch (e) {
    diagnostic('prepare', e.message, 'not_executed');
    const listed = showPreparationIssues($('batchStatus'), e.message, all);
    return say(e.message === 'BATCH_LIMIT' ? '全行試験は20行までです。選択1行に切り替えてください。'
      : e.message === 'COLUMN_INVALID' ? '操作設定で列の対応を確認してください。入力・クリックは未実行です。'
      : listed ? 'データの不備があるため、入力・クリックは未実行です。修正後に改めて準備してください。'
      : '見出し以外の架空データ行、列対応、登録を含まない手順を確認してください。');
  }
  live = s;
  lock(true);
  paint(s);
  say('対象と手順を照合中です。開始するまで入力しません。');
  try {
    const { id } = await chrome.windows.getCurrent();
    if (live !== s) return;
    s.windowId = id;
    s.port = chrome.runtime.connect({ name: 'batch-panel' });
    s.port.onMessage.addListener(msg => read(s, msg));
    s.port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      stop(s, 'connection', '接続が終了しました。自動で再開しません。');
    });
    s.machine.start();
    next(s);
  } catch { stop(s, 'connection', '接続できませんでした。'); }
};
$('batchStart').onclick = () => {
  if (live?.active?.phase !== 'ready' || live.started) return;
  live.started = true;
  startRow(live);
};
$('batchPause').onclick = () => {
  if (!live?.started || live.machine.snapshot().phase !== 'running') return;
  if (live.active?.phase === 'preparing') live.pausePending = true;
  else live.machine.pause();
  paint(live);
  say('一時停止を要求しました。この行の後は実行しません。');
};
$('batchResume').onclick = () => {
  if (!live || live.active || !live.machine.resume()) return;
  diagnostic('control', 'RESUMED', 'progress');
  next(live);
};
$('batchRetry').onclick = () => {
  if (!live?.retry || !live.machine.retryFailed(live.retry)) return;
  diagnostic('control', 'RETRIED', 'progress', live.rows[live.retry - 1].number);
  live.retry = null;
  next(live);
};
$('batchStop').onclick = () => {
  if (live) stop(live, 'stopped', '連続入力を停止しました。確認済みの内容は取り消しません。');
};
window.addEventListener('pagehide', () => {
  const s = live;
  live = null;
  s?.port?.disconnect();
  clearResult();
  for (const url of resultURLs) revokeResultURL(url);
});
