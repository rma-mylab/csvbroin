// Source for the combined private kit. Its only write protocol is a value
// in an explicitly requested row. The fictional receipt router is separate.
function createComboWebRouter({ panelUrl, isDemoBusy }) {
  const windowValid = id => Number.isInteger(id) && id >= 0;
  /* COMBO_PANEL_SCOPE */
  const live = new Set();
  function tell(s, message) {
    if (!live.has(s)) return;
    try { s.port.postMessage(message); } catch { finish(s, 'context', false); }
  }
  function finish(s, code, notify = true) {
    if (!live.delete(s)) return;
    clearTimeout(s.timer);
    try { s.page?.disconnect(); } catch {}
    if (notify) {
      try { s.port.postMessage({ kind: 'end', code: s.sent && !['partial', 'target', 'blank', 'value'].includes(code) ? 'unknown' : code }); }
      catch {}
    }
  }
  function expire(s, ms) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => finish(s, 'context'), ms);
  }
  async function bound(s) {
    if (!live.has(s) || isDemoBusy()) throw Error('context');
    const own = await panelWindow(s.port.sender, s.windowId);
    if (!live.has(s) || own.windowId !== s.windowId || own.documentId !== s.panelDocument) throw Error('context');
    const now = await active(s.windowId);
    if (!live.has(s) || now.tabId !== s.tabId || now.url !== s.url || isDemoBusy()) throw Error('context');
  }
  async function dispatch(s, command, stage, timeout) {
    await bound(s);
    s.stage = stage;
    if (stage === 'applying') s.sent = true;
    expire(s, timeout);
    s.page.postMessage(command);
  }
  function receive(s, m) {
    if (!live.has(s)) return;
    if (m?.kind === 'end') {
      const code = ['cancel', 'context', 'target', 'value', 'blank', 'partial', 'unknown'].includes(m.code) ? m.code : 'context';
      return finish(s, code);
    }
    if (s.stage === 'selecting' && m?.kind === 'rejected' && m.column === s.column) {
      s.stage = 'mapping';
      expire(s, 300000);
      return tell(s, { kind: 'rejected', column: m.column });
    }
    if (s.stage === 'selecting' && m?.kind === 'mapped' && m.column === s.column &&
        ['text', 'textarea', 'select'].includes(m.field)) {
      s.stage = 'mapping';
      expire(s, 300000);
      return tell(s, { kind: 'mapped', column: m.column, field: m.field });
    }
    if (s.stage === 'preflight' && m?.kind === 'checked') {
      s.stage = 'ready';
      s.position = 1;
      expire(s, 300000);
      return tell(s, { kind: 'checked' });
    }
    if (s.stage === 'applying' && m?.kind === 'filled' && m.position === s.position) {
      s.sent = false;
      s.stage = 'ready';
      s.position += 1;
      expire(s, 300000);
      return tell(s, { kind: 'filled', position: m.position });
    }
    finish(s, 'context');
  }
  async function bind(s, hint, column) {
    if (isDemoBusy() || !Number.isSafeInteger(column) || column < 1) throw Error('context');
    const own = await panelWindow(s.port.sender, hint);
    if (!live.has(s)) throw Error('context');
    s.windowId = own.windowId;
    s.panelDocument = own.documentId;
    const tab = await active(s.windowId);
    if (!live.has(s) || [...live].some(other => other !== s && other.tabId === tab.tabId)) throw Error('context');
    Object.assign(s, tab);
    const probe = await chrome.scripting.executeScript({
      target: { tabId: s.tabId, frameIds: [0] }, func: () => location.href,
    });
    if (probe.length !== 1 || probe[0].frameId !== 0 || !probe[0].documentId || probe[0].result !== s.url) throw Error('context');
    s.documentId = probe[0].documentId;
    await bound(s);
    const injected = await chrome.scripting.executeScript({
      target: { tabId: s.tabId, documentIds: [s.documentId] }, files: ['combo-web-surface.js'],
    });
    if (injected.length !== 1 || injected[0].frameId !== 0 || injected[0].documentId !== s.documentId) throw Error('context');
    await bound(s);
    const page = chrome.tabs.connect(s.tabId, { documentId: s.documentId, name: 'combo-web-top' });
    s.page = page;
    page.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(s, 'context'); });
    page.onMessage.addListener(m => receive(s, m));
    s.stage = 'selecting';
    s.column = column;
    expire(s, 60000);
    tell(s, { kind: 'bound', origin: s.origin });
    page.postMessage({ action: 'begin', url: s.url, column });
  }
  function connect(port) {
    if (port.name !== 'combo-web-panel') return false;
    if (port.sender?.id !== chrome.runtime.id || port.sender.url !== panelUrl || isDemoBusy()) {
      port.disconnect();
      return true;
    }
    const s = { port, stage: 'initial', sent: false };
    live.add(s);
    expire(s, 10000);
    port.onDisconnect.addListener(() => finish(s, 'context', false));
    port.onMessage.addListener(async m => {
      if (!live.has(s)) return;
      try {
        if (m?.action === 'bind' && s.stage === 'initial') {
          s.stage = 'binding';
          await bind(s, m.hint, m.column);
        } else if (m?.action === 'select' && s.stage === 'mapping' &&
            Number.isSafeInteger(m.column) && m.column > 0) {
          s.column = m.column;
          s.stage = 'checking';
          await dispatch(s, { action: 'select', column: m.column }, 'selecting', 60000);
        } else if (m?.action === 'preflight' && s.stage === 'mapping' && Array.isArray(m.rows) &&
            m.rows.length > 0 && m.rows.length <= 20) {
          s.stage = 'checking';
          await dispatch(s, { action: 'preflight', rows: m.rows }, 'preflight', 10000);
        } else if (m?.action === 'fill' && s.stage === 'ready' && m.position === s.position) {
          s.stage = 'checking';
          await dispatch(s, { action: 'fill', position: m.position }, 'applying', 15000);
        } else finish(s, 'context');
      } catch (err) { finish(s, err?.message === 'permission' ? 'permission' : 'context'); }
    });
    return true;
  }
  // Guard lookup as well as the already-final document and never carry
  // a field assignment into a different tab, window, page, or session.
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    for (const s of live) if (s.windowId === undefined || (s.windowId === windowId && s.tabId !== tabId)) finish(s, 'context');
  });
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (!change.url && !change.discarded && change.status !== 'loading') return;
    for (const s of live) if (s.tabId === id || (s.tabId === undefined &&
        (s.windowId === undefined || tab?.windowId === s.windowId))) finish(s, 'context');
  });
  chrome.tabs.onRemoved.addListener(id => { for (const s of live) if (s.tabId === id) finish(s, 'context'); });
  chrome.windows.onFocusChanged.addListener(id => { for (const s of live) if (s.windowId !== id) finish(s, 'context'); });
  chrome.permissions.onRemoved.addListener(() => { for (const s of live) finish(s, 'permission'); });
  return Object.freeze({ connect, active: () => live.size > 0 });
}
