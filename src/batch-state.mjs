// In-memory state only. No extension APIs, operations, persistence or data values.
// The caller must gate start/resume/retry and fixture confirmation behind the
// user's explicit controls, and verify document binding and results separately.
const LIMIT = 2000;
const reasons = new Set(['stopped', 'connection', 'scope', 'timeout', 'preflight', 'invalid-result']);
const done = new Set(['input-verified', 'demo-verified']);

export function createBatch(rowIds, mode = 'input-only') {
  if (!Array.isArray(rowIds) || !rowIds.length || rowIds.length > LIMIT ||
      !['input-only', 'demo-confirmation'].includes(mode)) throw Error('BATCH_SHAPE');
  const ids = Array.from(rowIds);
  if (ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    throw Error('BATCH_ROWS');
  }
  const rows = ids.map(id => ({ id, state: 'pending', reason: null }));
  let phase = 'prepared', active = null, restricted = null;

  function snapshot() {
    return Object.freeze({
      phase, mode,
      rows: Object.freeze(rows.map(({ state, reason }, index) => Object.freeze({ position: index + 1, state, reason }))),
    });
  }
  const isCurrent = token => active !== null && token === active.token;
  function concludeActive() {
    active = null;
    const wasRetry = restricted !== null;
    restricted = null;
    if (rows.every(row => done.has(row.state))) phase = 'complete';
    else if (phase === 'pausing' || wasRetry) phase = 'paused';
  }
  function start() {
    if (phase !== 'prepared') return false;
    phase = 'running';
    return true;
  }
  function next() {
    if (phase !== 'running' || active) return null;
    const index = restricted === null ? rows.findIndex(row => row.state === 'pending') : restricted;
    if (index < 0 || rows[index].state !== 'pending') return null;
    const row = rows[index];
    row.state = 'preflight';
    active = { token: Symbol(), row, inputIssued: false, inputChecked: false, demoIssued: false };
    return Object.freeze({ token: active.token, rowId: row.id, position: index + 1 });
  }
  // Call immediately before the first input/search effect could be dispatched.
  // A thrown transport error afterwards is not evidence of non-execution.
  function beforeInput(token) {
    if (!isCurrent(token) || phase !== 'running' || active.row.state !== 'preflight') return false;
    active.inputIssued = true;
    active.row.state = 'input-pending-result';
    return true;
  }
  function checkedInput(token) {
    if (!isCurrent(token) || active.row.state !== 'input-pending-result' ||
        !['running', 'pausing'].includes(phase)) return false;
    active.inputChecked = true;
    if (mode === 'input-only') {
      active.row.state = 'input-verified';
      concludeActive();
    } else {
      active.row.state = 'awaiting-demo-confirmation';
      if (phase === 'pausing') phase = 'paused';
    }
    return true;
  }
  // Caller has confirmed the specific row in the synthetic, non-submitting
  // fixture. This flag must not be connected to a real registration button.
  function beforeDemoConfirmation(token) {
    if (mode !== 'demo-confirmation' || !isCurrent(token) || phase !== 'running' ||
        active.row.state !== 'awaiting-demo-confirmation') return false;
    active.demoIssued = true;
    active.row.state = 'demo-pending-result';
    return true;
  }
  // Called only for a new, attributable fixture result. An old displayed
  // result, the dispatch itself or a time delay must not call this method.
  function checkedDemoResult(token) {
    if (!isCurrent(token) || active.row.state !== 'demo-pending-result' ||
        !['running', 'pausing'].includes(phase)) return false;
    active.row.state = 'demo-verified';
    concludeActive();
    return true;
  }
  function markInterruption(reason, userStop) {
    if (!active) return;
    const a = active;
    a.row.reason = reason;
    if (a.demoIssued || (a.inputIssued && !a.inputChecked)) a.row.state = 'unknown';
    else if (a.inputChecked) a.row.state = 'input-verified';
    else a.row.state = userStop ? 'pending' : 'failed-before-effect';
    active = null;
    restricted = null;
  }
  function workerNotRun(token, reason) {
    if (!isCurrent(token) || !reasons.has(reason) || active.inputChecked || active.demoIssued) return false;
    active.inputIssued = false;
    return fail(token, reason);
  }
  function workerPartial(token, reason) {
    if (!isCurrent(token) || !active.inputIssued || !reasons.has(reason)) return false;
    active.row.state = 'partial';
    active.row.reason = reason;
    active = null;
    restricted = null;
    phase = 'review';
    return true;
  }
  function fail(token, reason) {
    if (!isCurrent(token) || !reasons.has(reason)) return false;
    markInterruption(reason, false);
    phase = 'review';
    return true;
  }
  function stop(reason = 'stopped') {
    if (!reasons.has(reason) || !['prepared', 'running', 'pausing', 'paused', 'review'].includes(phase)) return false;
    markInterruption(reason, reason === 'stopped');
    restricted = null;
    phase = 'stopped';
    return true;
  }
  function pause() {
    if (phase !== 'running') return false;
    if (!active || active.row.state === 'awaiting-demo-confirmation') phase = 'paused';
    else if (!active.inputIssued) {
      // Nothing has been issued, so a later manual resume may revalidate.
      active.row.state = 'pending';
      active = null;
      phase = 'paused';
    } else phase = 'pausing';
    return true;
  }
  function resume() {
    if (phase !== 'paused') return false;
    phase = 'running';
    return true;
  }
  // Explicitly retry exactly one row that provably issued nothing. Require a
  // separate user resume for any later rows. Unknown/verified cannot requeue.
  function retryFailed(position) {
    if (phase !== 'review' || active || rows.some(row => row.state === 'unknown') ||
        !Number.isSafeInteger(position) || rows[position - 1]?.state !== 'failed-before-effect') return false;
    restricted = position - 1;
    rows[restricted].state = 'pending';
    rows[restricted].reason = null;
    phase = 'running';
    return true;
  }
  return Object.freeze({ snapshot, start, next, beforeInput, checkedInput, beforeDemoConfirmation,
    checkedDemoResult, workerNotRun, workerPartial, fail, stop, pause, resume, retryFailed });
}
