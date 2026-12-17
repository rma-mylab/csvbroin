import { batchDataRows, scenarioTableView } from './data.mjs';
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
});
const labels = { text: '入力欄', textarea: '複数行入力欄', select: '選択肢' };
let live = null, needsReview = false;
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
  const available = cols.filter(id => !live?.mapped.has(id));
  if (available.includes(old)) $('webColumn').value = String(old);
  else if (available.length) $('webColumn').value = String(available[0]);
}
function state() {
  refreshColumns();
  const s = live, stage = s?.stage;
  $('webPick').disabled = needsReview || (s !== null && stage !== 'mapping') ||
    !Number.isSafeInteger(selected()) || selected() <= 0 || Boolean(s?.mapped.has(selected()));
  $('webPrepare').disabled = needsReview || stage !== 'mapping' || !s?.mapped.size;
  $('webRange').disabled = Boolean(s && stage !== 'mapping');
  $('webCancel').disabled = !s || stage === 'applying';
  $('webStart').disabled = needsReview || stage !== 'ready';
  $('webNext').disabled = needsReview || stage !== 'next';
  $('webMappings').replaceChildren();
  const cols = scenarioTableView()?.columns ?? [];
  for (const [id, field] of s?.mapped ?? []) {
    const item = document.createElement('li');
    item.textContent = (cols.indexOf(id) + 1) + '列目 → ' + labels[field];
    $('webMappings').append(item);
  }
  const plan = s?.rows?.[s?.position - 1];
  $('webPreview').hidden = !plan || (stage !== 'ready' && stage !== 'next');
  $('webPreview').textContent = $('webPreview').hidden ? '' : plan.number + '行目の予定値\n' +
    plan.cells.map(([col, value]) => (cols.indexOf(col) + 1) + '列目: ' + (value || '（空欄）')).join('\n');
}
function finish(code, message) {
  const s = live;
  live = null;
  if (s?.active && code === 'partial') s.machine.workerPartial(s.active.token, 'invalid-result');
  else if (s?.active && ['target', 'blank', 'value', 'permission', 'context'].includes(code))
    s.machine.workerNotRun(s.active.token, 'scope');
  s?.machine?.stop(code === 'cancel' ? 'stopped' : 'scope');
  if (code === 'unknown' || code === 'partial') needsReview = true;
  s?.port?.disconnect();
  lock(false);
  state();
  if (s) say(message ?? (Object.hasOwn(notices, code) ? notices[code] : notices.unknown));
}
function post(s, command) {
  try { s.port.postMessage(command); }
  catch { finish(s.stage === 'applying' ? 'unknown' : 'context'); }
}
function read(s, message) {
  if (s !== live) return;
  if (message?.kind === 'end') return finish(message.code);
  if (message?.kind === 'bound' && s.stage === 'binding' && typeof message.origin === 'string') {
    s.stage = 'selecting';
    s.origin = message.origin;
    say('対象: ' + s.origin + '。対応する欄をクリックで指定してください。');
  } else if (message?.kind === 'rejected' && s.stage === 'selecting' && message.column === s.column) {
    s.stage = 'mapping';
    say('この欄は対象外または重複です。選び直すか中止してください。');
  } else if (message?.kind === 'mapped' && s.stage === 'selecting' && message.column === s.column &&
      Object.hasOwn(labels, message.field)) {
    s.mapped.set(message.column, message.field);
    s.stage = 'mapping';
    say('欄を指定しました。ほかの列も割り当てるか、転記前の確認へ進めます。');
  } else if (message?.kind === 'checked' && s.stage === 'preflight') {
    s.stage = 'ready';
    say('全欄・全行を事前に照合しました。対象と予定値を確認して、1行目の転記を開始してください。');
  } else if (message?.kind === 'filled' && s.stage === 'applying' && s.active?.position === message.position &&
      s.machine.checkedInput(s.active.token)) {
    s.active = null;
    if (message.position === s.rows.length) return finish('done', '指定した各行を転記しました。送信や登録はしていません。');
    s.position += 1;
    s.stage = 'next';
    say('この行は入力済みです。利用者が処理し、同じ欄が空になったことを確認してから、明示的に次の行を転記してください。');
  } else return finish(s.stage === 'applying' ? 'unknown' : 'context');
  state();
}
$('webPick').onclick = async () => {
  if (needsReview || $('webPane').hidden || $('webPick').disabled) return;
  const column = selected();
  if (live) {
    if (live.stage !== 'mapping' || live.mapped.has(column)) return;
    live.stage = 'selecting';
    live.column = column;
    state();
    say('対応する欄をクリックで指定してください。');
    return post(live, { action: 'select', column });
  }
  const s = { stage: 'binding', column, position: 1, mapped: new Map(), port: null };
  live = s;
  lock(true);
  state();
  say('現在の対象を確認しています。');
  try {
    s.port = chrome.runtime.connect({ name: 'combo-web-panel' });
    s.port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (live === s) finish(s.stage === 'applying' ? 'unknown' : 'context');
    });
    s.port.onMessage.addListener(message => read(s, message));
    const hint = await chrome.windows.getCurrent();
    if (live === s) post(s, { action: 'bind', hint: hint?.id, column });
  } catch { if (live === s) finish('context'); }
};
function stopEarly() { if (live?.stage === 'binding') finish('context'); }
chrome.tabs.onActivated.addListener(stopEarly);
chrome.tabs.onUpdated.addListener((_tab, info) => {
  if (info.url || info.status === 'loading' || info.discarded) stopEarly();
});
$('webPrepare').onclick = () => {
  const s = live;
  if (s?.stage !== 'mapping' || !s.mapped.size) return;
  try {
    const rows = batchDataRows($('webRange').value === 'all');
    s.rows = rows.map(r => ({ number: r.number,
      cells: [...s.mapped.keys()].map(id => [id, r.values[r.columns.indexOf(id)]]) }));
    s.machine = createBatch(rows.map(r => r.id));
    s.machine.start();
    s.stage = 'preflight';
    state();
    post(s, { action: 'preflight', rows: s.rows.map(row => row.cells) });
  } catch { say('データ行と列を確認してください。全行は20行までです。'); }
};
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
$('webCancel').onclick = () => { if (live?.stage !== 'applying') finish('cancel'); };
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
  if (live) finish(live.stage === 'applying' ? 'unknown' : 'permission');
  try { await chrome.permissions.remove(scheme); } catch {}
  await permissionText();
};
chrome.permissions.onRemoved.addListener(() => {
  if (live) finish(live.stage === 'applying' ? 'unknown' : 'permission');
  void permissionText();
});
document.addEventListener('combo-web-show', state);
window.addEventListener('pagehide', () => { if (live) finish('cancel'); });
state();
void permissionText();
