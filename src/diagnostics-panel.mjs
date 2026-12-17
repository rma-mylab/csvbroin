import { createDiagnosticLog, createRunDiagnosticLog, diagnosticFilename, runDiagnosticFilename,
  readChromiumMajor } from './diagnostics.mjs';

const versions = () => ({
  extensionVersion: chrome.runtime.getManifest().version,
  browserMajor: readChromiumMajor(navigator.userAgentData?.brands),
});

export function bindDiagnostics(byId) {
  return bind(byId, 'diagnostic', diagnosticFilename, createDiagnosticLog(versions()));
}

let recordRun = null;
export function bindRunDiagnostics(byId) {
  try { recordRun = bind(byId, 'runDiagnostic', runDiagnosticFilename, createRunDiagnosticLog(versions())); }
  catch { /* Diagnostic setup cannot block execution. */ }
}
export function noteRun(...event) {
  try { recordRun?.(...event); } catch { /* Diagnostic recording cannot block execution. */ }
}

function bind(byId, prefix, filename, log) {
  const section = byId(prefix + 's');
  const preview = byId(prefix + 'Preview');
  const status = byId(prefix + 'Status');
  const save = byId(prefix + 'Save');
  const cancel = byId(prefix + 'Cancel');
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
  byId(prefix + 'Show').onclick = () => {
    snapshot = log.snapshot();
    preview.textContent = snapshot;
    preview.hidden = false;
    save.disabled = cancel.disabled = false;
    status.textContent = 'この表示と同じ内容を保存します。';
  };
  cancel.onclick = () => closePreview('保存を取り消しました。記録は残っています。');
  byId(prefix + 'Clear').onclick = () => {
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
      link.download = filename;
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
  return (...event) => log.record(...event);
}
