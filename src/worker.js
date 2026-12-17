'use strict';
const DEMO = 'http://127.0.0.1:41731/csvbroin-demo.html';
const PANEL = chrome.runtime.getURL('panel.html');
const denied = '停止：架空デモを開き、拡張のサイト権限を確認してください。';
const changed = '停止：タブ・画面・接続が変わりました。再選択してください。';
const planTargets = new Set(['item', 'note', 'region', 'bottom', 'search', 'preview', 'register']);
const sessions = new Set();
const pending = new Map();

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

function end(s, text) {
  if (!sessions.delete(s)) return;
  clearTimeout(s.timer);
  pending.delete(s.nonce);
  s.page?.disconnect();
  // The panel closes its own end of this port after reading the final status.
  if (text) {
    try { s.panel.postMessage({ phase: 'end', text }); } catch { /* panel closed */ }
  }
}

function reply(s, message) {
  if (!sessions.has(s)) return;
  try { s.panel.postMessage(message); } catch { end(s); }
}

async function activeTab(id) {
  const [tab] = await chrome.tabs.query({ active: true, windowId: id });
  if (!tab || tab.discarded || tab.status !== 'complete') throw Error('inactive');
  return tab.id;
}

// Chromium may omit MessageSender.documentId for a non-tab surface. Bind
// the original Port to one browser-reported document, never to a guessed tab.
async function panelDocument(sender, id) {
  if (!Number.isInteger(id) || id < 0) return null;
  if (sender.tab && !sender.documentId) return null;
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [sender.tab ? 'TAB' : 'SIDE_PANEL'],
    documentUrls: [PANEL],
    ...(sender.documentId ? { documentIds: [sender.documentId] } : {}),
  });
  const [view] = contexts;
  if (contexts.length !== 1 || !view.documentId || view.documentUrl !== PANEL) return null;
  if (sender.tab) {
    if (view.windowId !== id || sender.tab.windowId !== id || view.tabId !== sender.tab.id) return null;
  } else if (view.windowId >= 0) {
    if (view.windowId !== id) return null;
  } else {
    // Native SIDE_PANEL can report both tabId and windowId as -1.
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    if (windows.length !== 1 || windows[0].id !== id) return null;
  }
  return view.documentId;
}

async function command(s, msg) {
  try {
    if (['pick', 'pickPlan'].includes(msg?.action) && s.phase === 'new') {
      s.intent = msg.action === 'pickPlan' ? 'plan' : 'manual';
      const id = msg.windowId;
      s.phase = 'binding';
      s.windowId = id;
      s.panelDocument = await panelDocument(s.panel.sender, id);
      if (!s.panelDocument) return end(s, denied);
      if (!sessions.has(s)) return;
      s.tabId = await activeTab(id);
      if (!sessions.has(s)) return;
      // Only a top-frame message can solicit this one-use, document-bound return port.
      s.nonce = crypto.randomUUID();
      pending.set(s.nonce, s);
      s.timer = setTimeout(() => end(s, denied), 4000);
      const answer = await chrome.tabs.sendMessage(s.tabId, { action: 'bind', nonce: s.nonce }, { frameId: 0 });
      if (answer !== true) end(s, denied);
      return;
    }
    if (s.intent !== 'manual' || s.phase !== 'selected' || !['scroll', 'apply'].includes(msg?.action) ||
        typeof msg.value !== 'string' || msg.value.length > 120 ||
        (msg.action === 'scroll' && msg.value !== '')) return end(s, changed);
    s.phase = 'running';
    if (await panelDocument(s.panel.sender, s.windowId) !== s.panelDocument ||
        await activeTab(s.windowId) !== s.tabId) return end(s, changed);
    if (sessions.has(s)) s.page.postMessage({ action: msg.action, value: msg.value });
  } catch {
    end(s, s.phase === 'binding' ? denied : changed);
  }
}

function bindPage(port) {
  const sender = port.sender;
  const key = port.name.slice('demo:'.length);
  const s = pending.get(key);
  if (!s || s.phase !== 'binding' || sender?.url !== DEMO ||
      sender.frameId !== 0 || !sender.documentId || sender.tab?.id !== s.tabId ||
      sender.tab.windowId !== s.windowId || !sender.tab.active) {
    port.disconnect();
    return;
  }
  pending.delete(key);
  clearTimeout(s.timer);
  // The Port belongs to this specific document. Never reconnect to the same tab on failure.
  s.page = port;
  s.phase = 'picking';
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    end(s, changed);
  });
  port.onMessage.addListener(msg => {
    if (!sessions.has(s)) return;
    if (typeof msg?.text !== 'string' || msg.text.length > 160) return end(s, changed);
    if (msg.phase === 'end') return end(s, msg.text);
    if (msg.phase === 'picking' && s.phase === 'picking') {
      return reply(s, { phase: 'picking', text: msg.text });
    }
    if (s.intent === 'plan') {
      if (msg.phase !== 'planned' || s.phase !== 'picking' || !planTargets.has(msg.targetKey)) {
        return end(s, changed);
      }
      s.phase = 'planned';
      return reply(s, { phase: 'planned', targetKey: msg.targetKey });
    }
    if (msg.phase !== 'selected' || !['picking', 'running'].includes(s.phase) ||
        !['text', 'textarea', 'select', 'button'].includes(msg.kind) ||
        typeof msg.description !== 'string' || msg.description.length > 300) return end(s, changed);
    s.phase = 'selected';
    reply(s, { phase: 'selected', tabId: s.tabId, kind: msg.kind,
      description: msg.description, text: msg.text });
  });
  port.postMessage({ action: 'start', intent: s.intent });
}

chrome.runtime.onConnect.addListener(port => {
  const from = port.sender;
  if (from?.id !== chrome.runtime.id) return port.disconnect();
  if (port.name.startsWith('demo:')) return bindPage(port);
  if (port.name !== 'panel' || from.url !== PANEL) return port.disconnect();
  const s = { panel: port, phase: 'new' };
  sessions.add(s);
  port.onDisconnect.addListener(() => end(s));
  port.onMessage.addListener(msg => { void command(s, msg); });
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  for (const s of sessions) {
    if (s.windowId === windowId && s.tabId !== tabId) end(s, changed);
  }
});
function invalidate(tabId) {
  for (const s of sessions) if (s.tabId === tabId) end(s, changed);
}
chrome.tabs.onRemoved.addListener(invalidate);
chrome.tabs.onDetached.addListener(invalidate);
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading' || change.url !== undefined) invalidate(tabId);
});
