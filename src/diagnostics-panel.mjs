import { createDiagnosticLog, diagnosticFilename, readChromiumMajor } from './diagnostics.mjs';

export function bindDiagnostics(byId) {
  const section = byId('diagnostics');
  const preview = byId('diagnosticPreview');
  const status = byId('diagnosticStatus');
  const save = byId('diagnosticSave');
  const cancel = byId('diagnosticCancel');
  const log = createDiagnosticLog({
    extensionVersion: chrome.runtime.getManifest().version,
    browserMajor: readChromiumMajor(navigator.userAgentData?.brands),
  });
  let snapshot = null;
  const links = new Set();

  function release(url) {
    if (links.delete(url)) URL.revokeObjectURL(url);
  }
  function closePreview(message = '') {
    snapshot = null;
    save.disabled = cancel.disabled = true;
    preview.hidden = true;
    preview.textContent = '';
    status.textContent = message;
  }
  byId('diagnosticShow').onclick = () => {
    snapshot = log.snapshot();
    preview.textContent = snapshot;
    preview.hidden = false;
    save.disabled = cancel.disabled = false;
    status.textContent = 'この表示と同じ内容を保存します。';
  };
  cancel.onclick = () => closePreview('保存を取り消しました。記録は残っています。');
  byId('diagnosticClear').onclick = () => {
    log.clear();
    closePreview('パネル内の診断記録を消去しました。保存済みファイルは変更していません。');
  };
  section.addEventListener('toggle', () => {
    if (!section.open) closePreview();
  });
  save.onclick = () => {
    if (typeof snapshot !== 'string') return;
    let url;
    try {
      const link = document.createElement('a');
      url = URL.createObjectURL(new Blob([snapshot], { type: 'application/json;charset=utf-8' }));
      links.add(url);
      link.download = diagnosticFilename;
      link.href = url;
      link.click();
      setTimeout(() => release(url), 30000);
      status.textContent = '保存を依頼しました。ダウンロードの完了と内容を確認してください。';
    } catch {
      if (url) release(url);
      status.textContent = '保存を開始できませんでした。ブラウザーのダウンロード設定を確認してください。';
    }
  };
  window.addEventListener('pagehide', () => {
    closePreview();
    log.clear();
    for (const url of links) release(url);
  });
  return (operation, phase, code) => log.record(operation, phase, code);
}
