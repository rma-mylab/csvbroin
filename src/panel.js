'use strict';
const byId = id => document.getElementById(id);
const pick = byId('pick'), cancel = byId('cancel'), apply = byId('apply');
const scroll = byId('scroll'), value = byId('value');
let port = null, kind = '';

function ready(enabled) {
  value.disabled = !enabled || kind === 'button';
  scroll.disabled = apply.disabled = !enabled;
  apply.textContent = kind === 'button' ? '確認ボタンを1回押す' : '反映';
}

function finish(message) {
  const old = port;
  port = null;
  old?.disconnect();
  byId('dataTab').disabled = pick.disabled = false;
  cancel.disabled = true;
  kind = value.value = byId('target').textContent = '';
  ready(false);
  byId('state').textContent = message;
}

function submit(action) {
  if (!port) return;
  ready(false);
  cancel.disabled = true;
  byId('state').textContent = '照合中…';
  try {
    port.postMessage({ action, value: action === 'apply' && kind !== 'button' ? value.value : '' });
  } catch {
    finish('接続が終了しました。操作結果を確認してから再選択してください。');
  }
}

pick.onclick = async () => {
  if (pick.disabled || byId('opsPane').hidden) return;
  byId('dataTab').disabled = pick.disabled = true;
  byId('state').textContent = 'デモ画面を確認中…';
  try {
    const { id: windowId } = await chrome.windows.getCurrent();
    const current = chrome.runtime.connect({ name: 'panel' });
    port = current;
    cancel.disabled = false;
    current.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (current === port) finish('接続終了。操作結果を確認してから再選択してください。');
    });
    current.onMessage.addListener(message => {
      if (current !== port) return;
      if (message.phase === 'end') return finish(message.text);
      if (message.phase === 'selected') {
        kind = message.kind;
        byId('target').textContent = 'タブ ' + message.tabId + ' · 127.0.0.1:41731/csvbroin-demo.html\n' + message.description;
        ready(true);
        cancel.disabled = false;
      }
      byId('state').textContent = message.text;
    });
    current.postMessage({ action: 'pick', windowId });
  } catch {
    finish('接続できません。デモ画面と権限を確認してください。');
  }
};
cancel.onclick = () => finish('選択を取り消しました。');
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || cancel.disabled) return;
  event.preventDefault();
  cancel.click();
});
scroll.onclick = () => submit('scroll');
apply.onclick = () => submit('apply');
window.addEventListener('pagehide', () => finish('終了'));
