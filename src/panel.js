import { bindDiagnostics } from './diagnostics-panel.mjs';
import { diagnosticOutcome } from './diagnostics.mjs';

const byId = id => document.getElementById(id);
byId('aboutVersion').textContent = chrome.runtime.getManifest().version;
const pick = byId('pick'), cancel = byId('cancel'), apply = byId('apply');
const scroll = byId('scroll'), value = byId('value');
const planPick = byId('planPick'), planCancel = byId('planCancel'), planUse = byId('planUseTarget');
const nav = ['dataTab', 'opsTab', 'planTab', 'runTab'].map(byId);
let port = null, kind = '', mode = null, plannedKey = null;
let operation = 'pick', phase = 'binding';
const record = bindDiagnostics(byId);

function recordStop(before, after) {
  const uncertain = phase === 'dispatch';
  record(operation, phase, uncertain ? after : before);
  return uncertain;
}

function stopMessage(text, uncertain) {
  if (!uncertain) return text;
  const reason = text.replace(/再選択してください。$/, '');
  const warning = reason.includes('結果が不明') ? '' : '操作結果が不明です。';
  return reason + warning + '再操作する前に対象画面で結果を確認してください。';
}

function ready(enabled) {
  value.disabled = !enabled || kind === 'button';
  scroll.disabled = apply.disabled = !enabled;
  apply.textContent = kind === 'button' ? '確認ボタンを1回押す' : '反映';
}

function status(message) {
  byId(mode === 'plan' ? 'planPickState' : 'state').textContent = message;
}

function finish(message) {
  const old = port;
  port = null;
  old?.disconnect();
  if (mode) status(message);
  mode = plannedKey = null;
  operation = 'pick';
  phase = 'binding';
  for (const tab of nav) tab.disabled = false;
  pick.disabled = planPick.disabled = false;
  cancel.disabled = planCancel.disabled = planUse.disabled = true;
  kind = value.value = byId('target').textContent = '';
  ready(false);
}

function submit(action) {
  if (!port || mode !== 'manual') return;
  ready(false);
  cancel.disabled = true;
  status('照合中…');
  operation = action === 'scroll' ? 'scroll' : kind === 'button' ? 'check_button' : kind === 'select' ? 'select' : 'input';
  phase = 'dispatch';
  record(operation, phase, 'ACTION_REQUESTED');
  try {
    port.postMessage({ action, value: action === 'apply' && kind !== 'button' ? value.value : '' });
  } catch {
    const uncertain = recordStop('CONNECTION_LOST_BEFORE_ACTION', 'CONNECTION_LOST_RESULT_UNKNOWN');
    finish(stopMessage('停止：接続が終了しました。', uncertain));
  }
}

async function start(nextMode) {
  if (mode || byId(nextMode === 'plan' ? 'planPane' : 'opsPane').hidden) return;
  mode = nextMode;
  for (const tab of nav) tab.disabled = true;
  pick.disabled = planPick.disabled = true;
  status('デモ画面を確認中…');
  if (mode === 'manual') record(operation, phase, 'PICK_REQUESTED');
  try {
    const { id: windowId } = await chrome.windows.getCurrent();
    if (mode !== nextMode) return;
    const current = chrome.runtime.connect({ name: 'panel' });
    port = current;
    (mode === 'plan' ? planCancel : cancel).disabled = false;
    current.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (current !== port) return;
      if (mode !== 'manual') return finish('接続終了。再選択してください。');
      const uncertain = recordStop('CONNECTION_LOST_BEFORE_ACTION', 'CONNECTION_LOST_RESULT_UNKNOWN');
      finish(uncertain ? stopMessage('停止：接続が切れました。', true)
        : '接続終了。操作結果を確認してから再選択してください。');
    });
    current.onMessage.addListener(message => {
      if (current !== port) return;
      if (message.phase === 'end') {
        if (mode !== 'manual') return finish(message.text);
        const recorded = record(operation, message.diagnosticPhase, message.diagnosticCode);
        const uncertain = recorded ? diagnosticOutcome(message.diagnosticCode) === 'unknown'
          : recordStop('INTERNAL_BEFORE_ACTION', 'INTERNAL_RESULT_UNKNOWN');
        return finish(stopMessage(message.text, uncertain));
      }
      if (message.phase === 'picking' && mode === 'manual') phase = 'identify';
      if (message.phase === 'selected' && mode === 'manual') {
        if (operation === 'scroll') record(operation, 'verify_result', 'ACTION_VERIFIED');
        else record('pick', 'identify', 'TARGET_SELECTED');
        operation = 'pick';
        phase = 'ready';
        kind = message.kind;
        byId('target').textContent = 'タブ ' + message.tabId + ' · 127.0.0.1:41731/csvbroin-demo.html\n' + message.description;
        ready(true);
        cancel.disabled = false;
      }
      if (message.phase === 'planned' && mode === 'plan') {
        plannedKey = message.targetKey;
        planUse.disabled = false;
        return status('要素を選びました。「この要素を使う」で手順の候補にします。');
      }
      status(message.text);
    });
    current.postMessage({ action: mode === 'plan' ? 'pickPlan' : 'pick', windowId });
  } catch {
    if (mode === 'manual') recordStop('INTERNAL_BEFORE_ACTION', 'INTERNAL_RESULT_UNKNOWN');
    finish('接続できません。デモ画面と権限を確認してください。');
  }
}

pick.onclick = () => start('manual');
planPick.onclick = () => start('plan');
cancel.onclick = () => {
  record('pick', phase, 'PICK_CANCELLED');
  finish('選択を取り消しました。');
};
planCancel.onclick = () => finish('選択を取り消しました。');
planUse.onclick = () => {
  if (mode !== 'plan' || !port || !plannedKey) return;
  const targetKey = plannedKey;
  finish('選択した要素を手順の候補にしました。');
  document.dispatchEvent(new CustomEvent('plan-target', { detail: targetKey }));
};
window.addEventListener('keydown', event => {
  const button = mode === 'plan' ? planCancel : cancel;
  if (event.key !== 'Escape' || event.isComposing || button.disabled) return;
  event.preventDefault();
  button.click();
});
scroll.onclick = () => submit('scroll');
apply.onclick = () => submit('apply');
window.addEventListener('pagehide', () => finish('終了'));
