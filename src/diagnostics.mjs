// First-party extension diagnostics. No data from tab, form, file or exception payloads.
const limit = 64;
const maxElapsedMs = 86_400_000;
const operations = new Set(['pick', 'input', 'select', 'scroll', 'check_button']);
const definitions = Object.freeze({
  PICK_REQUESTED: [['binding'], 'progress', '要素選択を開始しました。'],
  TARGET_SELECTED: [['identify'], 'progress', '対象を選択しました。'],
  ACTION_REQUESTED: [['dispatch'], 'progress', '操作を要求しました。この時点では結果は確定していません。'],
  ACTION_VERIFIED: [['verify_result'], 'verified', '試験操作の結果を照合しました。'],
  PICK_CANCELLED: [['binding', 'identify', 'ready'], 'not_executed', '要素選択を取り消しました。'],
  CONTENT_UNAVAILABLE: [['binding'], 'not_executed', '架空デモとの接続を確認できません。対象ページと拡張のサイト権限を確認してください。'],
  PANEL_CONTEXT_UNAVAILABLE: [['binding'], 'not_executed', '操作するウィンドウを確認できません。'],
  PANEL_WINDOW_INVALID: [['binding'], 'not_executed', '操作ウィンドウをChromeから確認できませんでした。'],
  PANEL_DOCUMENT_MISSING: [['binding'], 'not_executed', '拡張パネルの文書をChromeから確認できませんでした。'],
  PANEL_DOCUMENT_AMBIGUOUS: [['binding'], 'not_executed', '候補のパネル文書が複数あり、操作せず停止しました。'],
  PANEL_WINDOW_MISMATCH: [['binding'], 'not_executed', 'パネルの所属と要求のウィンドウが一致せず、操作せず停止しました。'],
  PANEL_NORMAL_WINDOW_MISSING: [['binding'], 'not_executed', 'パネルの所属が不明で、通常ウィンドウも見つからず停止しました。'],
  PANEL_NORMAL_WINDOW_AMBIGUOUS: [['binding'], 'not_executed', 'パネルの所属が不明で、通常ウィンドウが複数あるため停止しました。'],
  CONTEXT_CHANGED: [['binding', 'identify', 'ready', 'verify_target'], 'not_executed', '対象タブ・画面が変わったため、操作前に停止しました。'],
  CONTEXT_CHANGED_RESULT_UNKNOWN: [['dispatch', 'verify_result'], 'unknown', '対象画面が変わり、操作結果を確認できません。再操作前に対象画面を確認してください。'],
  TARGET_AMBIGUOUS: [['identify', 'verify_target'], 'not_executed', '対象が複数一致しました。対象を再選択してください。'],
  TARGET_CHANGED: [['identify', 'verify_target'], 'not_executed', '対象を照合できませんでした。対象を再選択してください。'],
  UNSUPPORTED_TARGET: [['identify', 'verify_target'], 'not_executed', '対象は対応範囲外です。対応する要素で試してください。'],
  INVALID_VALUE: [['verify_target'], 'not_executed', '試験値を適用できません。操作条件を確認してください。'],
  CONNECTION_LOST_BEFORE_ACTION: [['binding', 'identify', 'ready', 'verify_target'], 'not_executed', '操作前に接続が切れました。対象画面を確認してください。'],
  CONNECTION_LOST_RESULT_UNKNOWN: [['dispatch', 'verify_result'], 'unknown', '接続が切れ、操作結果を確認できません。再操作前に対象画面を確認してください。'],
  RESULT_NOT_VERIFIED: [['verify_result'], 'unknown', '操作結果を照合できません。再操作前に対象画面を確認してください。'],
  INTERNAL_BEFORE_ACTION: [['binding', 'identify', 'ready', 'verify_target'], 'not_executed', '予期しない問題で操作前に停止しました。'],
  INTERNAL_RESULT_UNKNOWN: [['dispatch', 'verify_result'], 'unknown', '予期しない問題で操作結果を確認できません。再操作前に対象画面を確認してください。'],
});

export function diagnosticOutcome(code) {
  return typeof code === 'string' && Object.hasOwn(definitions, code) ? definitions[code][1] : null;
}

function safeExtensionVersion(value) {
  if (typeof value !== 'string' || value.length > 23 ||
      value.match(/^\d{1,5}(?:\.\d{1,5}){0,3}$/)?.[0] !== value) return null;
  return value.split('.').every(part => Number(part) <= 65535) ? value : null;
}

function safeBrowserMajor(value) {
  return Number.isInteger(value) && value > 0 && value <= 999 ? value : null;
}

// Caller supplies low-entropy browser brand/version entries, never a raw UA or full version list.
export function readChromiumMajor(brands) {
  if (!Array.isArray(brands)) return null;
  for (const brandName of ['Google Chrome', 'Chromium']) {
    const entries = brands.slice(0, 10).filter(entry => entry?.brand === brandName);
    if (entries.length !== 1) continue;
    const version = entries[0].version;
    if (typeof version === 'string' && version.length <= 3 && version.match(/^[1-9]\d{0,2}$/)?.[0] === version) {
      return safeBrowserMajor(Number(version));
    }
  }
  return null;
}

export const diagnosticFilename = 'csvbroin-diagnostics.json';

export function createDiagnosticLog(options) {
  return createLog((operation, phase, code) => {
    // Only exact event keys are accepted, without reading or coercing any extra payload.
    if (!operations.has(operation) || typeof phase !== 'string' ||
        typeof code !== 'string' || !Object.hasOwn(definitions, code)) return false;
    const [phases, outcome, summary] = definitions[code];
    if (!phases.includes(phase) || (operation === 'pick' && outcome === 'unknown') ||
        (['PICK_REQUESTED', 'TARGET_SELECTED', 'PICK_CANCELLED', 'CONTENT_UNAVAILABLE', 'PANEL_CONTEXT_UNAVAILABLE', 'PANEL_WINDOW_INVALID', 'PANEL_DOCUMENT_MISSING', 'PANEL_DOCUMENT_AMBIGUOUS', 'PANEL_WINDOW_MISMATCH', 'PANEL_NORMAL_WINDOW_MISSING', 'PANEL_NORMAL_WINDOW_AMBIGUOUS'].includes(code) && operation !== 'pick') ||
        (['ACTION_REQUESTED', 'ACTION_VERIFIED'].includes(code) && operation === 'pick')) return false;
    return { operation, phase, code, outcome, summary };
  }, options);
}

export const runDiagnosticFilename = 'csvbroin-run-diagnostics.json';
const runCodes = Object.freeze({
  PREPARE_REQUESTED: '対象と手順の照合を要求しました。',
  READY: '対象と手順を照合しました。',
  START_REQUESTED: '試験実行を要求しました。結果は未確定です。',
  COMPLETE: '照合しました。登録は行っていません。',
  ROW_INVALID: '対象行を確認できません。',
  COLUMN_INVALID: '列の対応を確認できません。',
  PLAN_SIZE: '手順の件数が無効です。',
  STEP_INVALID: '手順または対象を確認できません。',
  EDITING: '手順を編集中です。',
  CLICK_DENIED: '登録の手順は実行できません。',
  SEARCH_CHECK: '検索後の待機・確認手順が必要です。',
  CONDITION_INVALID: '条件と先行手順を照合できません。',
  OPTION_INVALID: '選択肢の値が無効です。',
  VALUE_INVALID: '値の種類、形式または長さが無効です。',
  WAIT_INVALID: '待機時間が範囲外です。',
  BATCH_LIMIT: '全行試験の件数が上限を超えました。',
  INVALID: '実行条件を確認できません。',
  BUSY: '別の操作が進行中です。',
  IDENTITY: '対象要素を照合できません。',
  CONTEXT: '対象タブ・ページを照合できません。',
  VALUE: '対象の入力値を照合できません。',
  CONDITION: '操作結果を照合できません。',
  CONNECTION: '接続が終了しました。',
  PROTOCOL: '手順の順序または応答を照合できません。',
  TIME: '待機時間を超えました。',
  CANCEL: '停止しました。',
  PAUSED: '連続入力を一時停止しました。',
  RESUMED: '連続入力の再開を要求しました。',
  RETRIED: '未実行の行の再試行を要求しました。',
});
const runPhases = new Set(['prepare', 'dispatch', 'verify_result', 'control']);
const runOutcomes = new Set(['progress', 'not_executed', 'partial', 'unknown', 'verified']);

export function createRunDiagnosticLog(options) {
  return createLog((operation, phase, code, outcome, rowNumber) => {
    if (!['single_run', 'batch_run'].includes(operation) || !runPhases.has(phase) ||
        !runOutcomes.has(outcome)) return false;
    if (rowNumber !== undefined && (!Number.isSafeInteger(rowNumber) || rowNumber < 1 || rowNumber > 2000)) return false;
    const key = typeof code === 'string' && Object.hasOwn(runCodes, code) ? code : 'PROTOCOL';
    return { operation, phase, code: key, outcome, summary: runCodes[key],
      ...(rowNumber === undefined ? {} : { rowNumber }) };
  }, options);
}

function createLog(describe, { extensionVersion, browserMajor, now = () => performance.now() } = {}) {
  const entries = [];
  const extensionVersionSafe = safeExtensionVersion(extensionVersion);
  const chromeMajorSafe = safeBrowserMajor(browserMajor);
  let dropped = 0, sequence = 0, elapsedMs = 0, startMs = sampleTime();

  function sampleTime() {
    try {
      const sample = now();
      return Number.isFinite(sample) ? sample : null;
    } catch {
      return null;
    }
  }

  function record(...event) {
    const description = describe(...event);
    if (!description) return false;
    const time = sampleTime();
    if (startMs === null) startMs = time;
    if (time !== null && startMs !== null) {
      const estimate = Math.floor((time - startMs) / 100) * 100;
      elapsedMs = Math.max(elapsedMs, Math.min(maxElapsedMs, estimate));
    }
    if (entries.length === limit) {
      entries.shift();
      dropped = Math.min(Number.MAX_SAFE_INTEGER, dropped + 1);
    }
    sequence = Math.min(Number.MAX_SAFE_INTEGER, sequence + 1);
    entries.push({ sequence, elapsedMs, ...description });
    return true;
  }

  return Object.freeze({
    record,
    // Return the exact immutable text to preview and use for a later explicit save.
    snapshot() {
      return JSON.stringify({
        schemaVersion: 1,
        extensionVersion: extensionVersionSafe,
        chromiumMajor: chromeMajorSafe,
        dropped,
        events: entries,
      }, null, 2) + '\n';
    },
    clear() {
      entries.length = 0;
      dropped = sequence = elapsedMs = 0;
      startMs = sampleTime();
    },
  });
}
