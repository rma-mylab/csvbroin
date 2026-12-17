// A one-use execution channel, separate from manual and planning ports.
function createRunRouter({ demo, panel, activeTab, panelDocument, otherBusy }) {
  const byNonce = new Map();
  const opened = new WeakSet();
  let current = null;
  function tell(s, message) {
    if (s !== current) return;
    try { s.input.postMessage(message); } catch { close(s); }
  }
  function close(s, code) {
    if (s !== current) return;
    current = null;
    clearTimeout(s.timer);
    byNonce.delete(s.nonce);
    s.output?.disconnect();
    if (code) {
      try {
        s.input.postMessage({ phase: 'end', code, count: s.checked,
          outcome: code === 'COMPLETE' ? 'done' : s.sent ? 'unknown' : s.checked ? 'partial' : 'not-run' });
      } catch { /* closed */ }
    }
  }
  function expire(s, ms, code) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => close(s, code), ms);
  }
  async function bound(s) {
    if (s !== current || !s.documentId) return false;
    const doc = await panelDocument(s.input.sender, s.windowId);
    return doc === s.documentId && await activeTab(s.windowId) === s.tabId && s === current;
  }
  async function next(s) {
    try {
      if (!await bound(s) || s.phase !== 'running' || s.sent || otherBusy()) return close(s, 'CONTEXT');
      if (s.checked === s.steps.length) return close(s, 'COMPLETE');
      s.output.postMessage({ action: 'execute', index: s.checked });
      s.sent = true;
    } catch { close(s, 'CONNECTION'); }
  }
  async function receive(input, msg) {
    const s = current;
    if (s?.input === input) {
      if (msg?.action === 'cancel') return close(s, 'CANCEL');
      if (msg?.action !== 'start' || s.phase !== 'ready') return close(s, 'PROTOCOL');
      s.phase = 'running';
      expire(s, csvbroinRun.maxRun, 'TIME');
      tell(s, { phase: 'running', count: 0 });
      return void next(s);
    }
    if (msg?.action !== 'prepare' || s || otherBusy()) {
      return input.postMessage({ phase: 'end', code: 'BUSY', count: 0, outcome: 'not-run' });
    }
    if (opened.has(input)) return input.postMessage({ phase: 'end', code: 'PROTOCOL', count: 0, outcome: 'not-run' });
    opened.add(input);
    let steps;
    try {
      csvbroinRun.shape(msg, 'action', 'windowId', 'steps');
      steps = csvbroinRun.plan(msg.steps);
    } catch {
      return input.postMessage({ phase: 'end', code: 'INVALID', count: 0, outcome: 'not-run' });
    }
    const state = { input, steps, checked: 0, sent: false, phase: 'binding', windowId: msg.windowId };
    current = state;
    expire(state, 4000, 'CONTEXT');
    try {
      state.documentId = await panelDocument(input.sender, state.windowId);
      if (!state.documentId) return close(state, 'CONTEXT');
      if (state !== current) return;
      state.tabId = await activeTab(state.windowId);
      if (state !== current) return;
      state.nonce = crypto.randomUUID();
      byNonce.set(state.nonce, state);
      const ready = await chrome.tabs.sendMessage(state.tabId, { action: 'bindRun', nonce: state.nonce }, { frameId: 0 });
      if (ready !== true) close(state, 'CONTEXT');
    } catch { close(state, 'CONNECTION'); }
  }
  function connect(port) {
    if (port.name === 'run-panel') {
      if (port.sender?.url !== panel) port.disconnect();
      else {
        port.onMessage.addListener(msg => {
          void receive(port, msg).catch(() => {
            if (current?.input === port) close(current, 'CONNECTION');
          });
        });
        port.onDisconnect.addListener(() => {
          void chrome.runtime.lastError;
          if (current?.input === port) close(current);
        });
      }
      return true;
    }
    if (!port.name.startsWith('run-demo:')) return false;
    const nonce = port.name.slice('run-demo:'.length), s = byNonce.get(nonce), sender = port.sender;
    if (!s || s !== current || s.phase !== 'binding' || sender?.url !== demo ||
      sender?.frameId !== 0 || !sender.documentId || sender.tab?.id !== s.tabId ||
      sender.tab?.windowId !== s.windowId || !sender.tab.active) {
      port.disconnect();
      return true;
    }
    byNonce.delete(nonce);
    s.phase = 'preparing';
    s.output = port;
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      close(s, 'CONNECTION');
    });
    port.onMessage.addListener(msg => {
      if (s !== current) return;
      if (msg?.phase === 'stop') {
        if (s.sent && msg.index === s.checked && msg.outcome === 'not-run') s.sent = false;
        const code = ['IDENTITY', 'VALUE', 'CONDITION', 'CONTEXT', 'TIME'].includes(msg.code) ? msg.code : 'PROTOCOL';
        return close(s, code);
      }
      if (msg?.phase === 'ready' && s.phase === 'preparing') {
        s.phase = 'checking';
        void bound(s).then(valid => {
          if (!valid || s.phase !== 'checking' || otherBusy()) return close(s, 'CONTEXT');
          s.phase = 'ready';
          expire(s, 60000, 'TIME');
          tell(s, { phase: 'ready' });
        }, () => close(s, 'CONTEXT'));
        return;
      }
      if (s.phase !== 'running' || !s.sent || msg?.phase !== 'verified' || msg.index !== s.checked) {
        return close(s, 'PROTOCOL');
      }
      s.sent = false;
      ++s.checked;
      tell(s, { phase: 'progress', count: s.checked });
      void next(s);
    });
    try { port.postMessage({ action: 'prepare', steps: s.steps }); } catch { close(s, 'CONNECTION'); }
    return true;
  }
  return {
    connect, active: () => current !== null,
    activate(tabId, windowId) {
      if (current?.windowId === windowId && current.tabId !== undefined && current.tabId !== tabId) close(current, 'CONTEXT');
    },
    invalidate(tabId) { if (current?.tabId === tabId) close(current, 'CONTEXT'); },
  };
}
