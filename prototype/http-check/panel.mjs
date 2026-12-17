import { decode, limits, parse } from './table.mjs';

const $ = id => document.getElementById(id);
const scheme = { origins: ['http://*/*', 'https://*/*'] };
const messages = Object.freeze({
  permission: '対象のHTTP(S)ページを開き、検証版に標準のサイト許可があるか確認してください。入力はしていません。',
  context: '所属ウィンドウ・対象タブ・文書を確認できないため停止しました。入力はしていません。',
  target: '対象欄が対応外、複数一致、または変化したため停止しました。入力はしていません。',
  invalid: '値を対象欄に入れられません。入力はしていません。',
  cancel: '選択を取り消しました。入力はしていません。',
  unknown: '操作結果を確認できません。対象画面を確認するまで再操作しないでください。',
  done: '1項目を入力して照合しました。登録操作はしていません。',
});
let table = null, revision = 0, live = null;
const selection = () => {
  const r = $('row').valueAsNumber, c = $('column').valueAsNumber, header = Number($('header').checked);
  if (!Number.isInteger(r) || !Number.isInteger(c) || r < 1 || c < 1) return null;
  const value = table?.[r - 1 + header]?.[c - 1];
  return typeof value === 'string' ? { r, c, value } : null;
};
function render() {
  $('pick').disabled = live !== null || !selection();
  $('cancel').disabled = live === null || live.phase === 'running';
  $('apply').disabled = live?.phase !== 'ready';
  $('preview').hidden = live?.phase !== 'ready';
  if ($('preview').hidden) $('target').textContent = $('value').textContent = '';
}
function close(text) {
  const s = live;
  live = null;
  s?.port?.disconnect();
  render();
  if (text) $('status').textContent = text;
}
async function permissionText() {
  try {
    $('permission').textContent = await chrome.permissions.contains(scheme)
      ? 'HTTP(S)の検証が許可されています。'
      : '初回のみ、ChromeのHTTP(S)許可が必要です。';
  } catch { $('permission').textContent = 'Chromeのサイト設定を確認してください。'; }
}
$('grant').onclick = async () => {
  if (live) return;
  try { await chrome.permissions.request(scheme); } catch { /* No operations follow consent. */ }
  await permissionText();
};
$('revoke').onclick = async () => {
  if (live) close(live.phase === 'running' ? messages.unknown : messages.cancel);
  try { await chrome.permissions.remove(scheme); } catch { /* The owner can disable the extension. */ }
  await permissionText();
};
chrome.permissions.onRemoved.addListener(() => {
  if (live) close(live.phase === 'running' ? messages.unknown : messages.permission);
  void permissionText();
});
$('source').onchange = async () => {
  const rev = ++revision, file = $('source').files[0];
  if (live?.phase === 'running') return;
  if (live) close(messages.cancel);
  table = null;
  render();
  $('source').value = '';
  try {
    if (!file || !/\.(csv|tsv)$/i.test(file.name) || file.size > limits.bytes) throw Error();
    const next = parse(decode(new Uint8Array(await file.arrayBuffer()), 'utf-8'),
      /\.tsv$/i.test(file.name) ? '\t' : ',');
    if (rev !== revision) return;
    table = next;
    $('tableStatus').textContent = '読み込みました。データ行と列を番号で指定してください。';
  } catch { if (rev === revision) $('tableStatus').textContent = 'UTF-8のCSV/TSVを確認してください。'; }
  render();
};
for (const id of ['header', 'row', 'column']) {
  $(id).addEventListener('input', () => {
    if (live && live.phase !== 'running') close(messages.cancel);
    render();
  });
}
$('pick').onclick = async () => {
  const cell = selection();
  if (live || !cell) return;
  const s = { phase: 'picking', cell, port: null, bound: false };
  live = s;
  render();
  $('status').textContent = '現在のページの入力欄を指定してください。';
  try {
    s.port = chrome.runtime.connect({ name: 'http-check-panel' });
    s.port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (live === s) close(messages[s.phase === 'running' ? 'unknown' : 'context']);
    });
    s.port.onMessage.addListener(message => {
      if (live !== s) return;
      if (message?.kind === 'bound' && s.phase === 'picking') { s.bound = true; return; }
      if (message?.kind === 'selected' && s.bound && s.phase === 'picking' &&
          ['text', 'textarea', 'select'].includes(message.field) && typeof message.origin === 'string') {
        s.phase = 'ready';
        render();
        $('target').textContent = message.origin + ' の選択欄（' + message.field + '）に、' +
          s.cell.r + '行目・' + s.cell.c + '列目を入力します。';
        $('value').textContent = s.cell.value === '' ? '（空欄）' : s.cell.value;
        $('status').textContent = '対象と入力内容を確認し、明示的に開始してください。';
      } else if (message?.kind === 'end') {
        close(Object.hasOwn(messages, message.code) ? messages[message.code] :
          messages[s.phase === 'running' ? 'unknown' : 'context']);
      } else close(messages[s.phase === 'running' ? 'unknown' : 'context']);
    });
    s.port.postMessage({ action: 'begin' });
    // Use getCurrent in the calling panel, never in the service worker.
    const hint = await chrome.windows.getCurrent();
    if (live === s) s.port.postMessage({ action: 'pick', hint: hint?.id });
  } catch { if (live === s) close(messages.context); }
};
function stopEarly() {
  if (live?.phase === 'picking' && !live.bound) close(messages.context);
}
chrome.tabs.onActivated.addListener(stopEarly);
chrome.tabs.onUpdated.addListener((_tab, change) => {
  if (change.status === 'loading' || change.discarded || change.url) stopEarly();
});
$('apply').onclick = () => {
  const s = live;
  if (s?.phase !== 'ready') return;
  s.phase = 'running';
  render();
  $('status').textContent = '入力と照合を試しています。';
  try { s.port.postMessage({ action: 'apply', value: s.cell.value }); }
  catch { close(messages.unknown); }
};
$('cancel').onclick = () => { if (live?.phase !== 'running') close(messages.cancel); };
window.addEventListener('pagehide', () => { ++revision; table = null; close(); });
void permissionText();
render();
