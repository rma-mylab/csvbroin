'use strict';
importScripts('record-contract.js', 'run-worker.js');
const DEMO = 'http://127.0.0.1:41731/csvbroin-demo.html';
const PANEL = chrome.runtime.getURL('panel.html');
const denied = '停止：架空デモとの接続を確認できません。対象ページと拡張のサイト権限を確認してください。';
const unboundPanel = '停止：操作するウィンドウを確認できません。';
const changed = '停止：タブ・画面・接続が変わりました。再選択してください。';
const planTargets = new Set(['item', 'note', 'region', 'enabled', 'priority', 'bottom', 'search', 'preview', 'register']);
const sessions = new Set();
const pending = new Map();
const runner = createRunRouter({ demo: DEMO, panel: PANEL, activeTab, panelDocument,
  otherBusy: () => [...sessions].some(s => s.phase !== 'new') });
const diagnostic = (diagnosticPhase, diagnosticCode) => ({ diagnosticPhase, diagnosticCode });
const contentCodes = {
  identify: new Set(['PICK_CANCELLED', 'CONTEXT_CHANGED', 'TARGET_AMBIGUOUS', 'TARGET_CHANGED',
    'UNSUPPORTED_TARGET', 'INTERNAL_BEFORE_ACTION']),
  ready: new Set(['CONTEXT_CHANGED']),
  verify_target: new Set(['CONTEXT_CHANGED', 'TARGET_AMBIGUOUS', 'TARGET_CHANGED', 'UNSUPPORTED_TARGET',
    'INVALID_VALUE', 'INTERNAL_BEFORE_ACTION']),
  verify_result: new Set(['ACTION_VERIFIED', 'CONTEXT_CHANGED_RESULT_UNKNOWN', 'RESULT_NOT_VERIFIED',
    'INTERNAL_RESULT_UNKNOWN']),
};
function contentDiagnostic(message) {
  const { diagnosticPhase: phase, diagnosticCode: code } = message;
  if (typeof phase === 'string' && typeof code === 'string' && Object.hasOwn(contentCodes, phase) &&
      contentCodes[phase].has(code)) return diagnostic(phase, code);
}
function interrupted(s, reason) {
  if (s.forwarded) {
    return diagnostic('dispatch', reason === 'context' ? 'CONTEXT_CHANGED_RESULT_UNKNOWN'
      : reason === 'connection' ? 'CONNECTION_LOST_RESULT_UNKNOWN' : 'INTERNAL_RESULT_UNKNOWN');
  }
  const phase = s.phase === 'running' ? 'verify_target'
    : s.phase === 'selected' ? 'ready' : s.phase === 'picking' ? 'identify' : 'binding';
  return diagnostic(phase, reason === 'context' ? 'CONTEXT_CHANGED'
    : reason === 'connection' ? 'CONNECTION_LOST_BEFORE_ACTION' : 'INTERNAL_BEFORE_ACTION');
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

function end(s, text, event) {
  if (!sessions.delete(s)) return;
  clearTimeout(s.timer);
  pending.delete(s.nonce);
  s.page?.disconnect();
  // The panel closes its own end of this port after reading the final status.
  if (text) {
    const message = { phase: 'end', text, ...(s.intent === 'manual' ? event : undefined) };
    try { s.panel.postMessage(message); } catch { /* panel closed */ }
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
async function panelBinding(sender, id) {
  const fail = code => ({ id: null, code });
  if (!Number.isInteger(id) || id < 0) return fail('PANEL_WINDOW_INVALID');
  if (sender.tab && !sender.documentId) return fail('PANEL_DOCUMENT_MISSING');
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [sender.tab ? 'TAB' : 'SIDE_PANEL'],
    documentUrls: [PANEL],
    ...(sender.documentId ? { documentIds: [sender.documentId] } : {}),
  });
  const [view] = contexts;
  if (!contexts.length) return fail('PANEL_DOCUMENT_MISSING');
  if (contexts.length !== 1) return fail('PANEL_DOCUMENT_AMBIGUOUS');
  if (!view.documentId || view.documentUrl !== PANEL) return fail('PANEL_DOCUMENT_MISSING');
  if (sender.tab) {
    if (view.windowId !== id || sender.tab.windowId !== id || view.tabId !== sender.tab.id) return fail('PANEL_WINDOW_MISMATCH');
  } else if (view.windowId >= 0) {
    if (view.windowId !== id) return fail('PANEL_WINDOW_MISMATCH');
  } else {
    // Native SIDE_PANEL can report both tabId and windowId as -1.
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    if (!windows.length) return fail('PANEL_NORMAL_WINDOW_MISSING');
    if (windows.length !== 1) return fail('PANEL_NORMAL_WINDOW_AMBIGUOUS');
    if (windows[0].id !== id) return fail('PANEL_WINDOW_MISMATCH');
  }
  return { id: view.documentId };
}

async function panelDocument(sender, id) {
  return (await panelBinding(sender, id)).id;
}

async function command(s, msg) {
  try {
    if (['pick', 'pickPlan'].includes(msg?.action) && s.phase === 'new') {
      if (runner.active()) return end(s, changed);
      s.intent = msg.action === 'pickPlan' ? 'plan' : 'manual';
      const id = msg.windowId;
      s.phase = 'binding';
      s.windowId = id;
      const binding = await panelBinding(s.panel.sender, id);
      if (!binding.id) return end(s, unboundPanel, diagnostic('binding', binding.code));
      s.panelDocument = binding.id;
      if (!sessions.has(s)) return;
      try { s.tabId = await activeTab(id); }
      catch { return end(s, denied, diagnostic('binding', 'CONTENT_UNAVAILABLE')); }
      if (!sessions.has(s)) return;
      // Only a top-frame message can solicit this one-use, document-bound return port.
      s.nonce = crypto.randomUUID();
      pending.set(s.nonce, s);
      const unavailable = diagnostic('binding', 'CONTENT_UNAVAILABLE');
      s.timer = setTimeout(() => end(s, denied, unavailable), 4000);
      try {
        const answer = await chrome.tabs.sendMessage(s.tabId, { action: 'bind', nonce: s.nonce }, { frameId: 0 });
        if (answer !== true) end(s, denied, unavailable);
      } catch { end(s, denied, unavailable); }
      return;
    }
    if (s.intent !== 'manual' || s.phase !== 'selected' || !['scroll', 'apply'].includes(msg?.action) ||
        typeof msg.value !== 'string' || msg.value.length > 120 ||
        (msg.action === 'scroll' && msg.value !== '')) return end(s, changed, interrupted(s, 'internal'));
    s.phase = 'running';
    if (await panelDocument(s.panel.sender, s.windowId) !== s.panelDocument ||
        await activeTab(s.windowId) !== s.tabId) return end(s, changed, interrupted(s, 'context'));
    if (sessions.has(s)) {
      s.forwarded = true;
      s.page.postMessage({ action: msg.action, value: msg.value });
    }
  } catch {
    end(s, s.phase === 'binding' ? denied : changed, interrupted(s, 'internal'));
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
    end(s, changed, interrupted(s, 'connection'));
  });
  port.onMessage.addListener(msg => {
    if (!sessions.has(s)) return;
    if (typeof msg?.text !== 'string' || msg.text.length > 160) return end(s, changed, interrupted(s, 'internal'));
    if (msg.phase === 'end') return end(s, msg.text, contentDiagnostic(msg));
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
        typeof msg.description !== 'string' || msg.description.length > 300) return end(s, changed, interrupted(s, 'internal'));
    s.phase = 'selected';
    s.forwarded = false;
    reply(s, { phase: 'selected', tabId: s.tabId, kind: msg.kind,
      description: msg.description, text: msg.text });
  });
  port.postMessage({ action: 'start', intent: s.intent });
}

chrome.runtime.onConnect.addListener(port => {
  const from = port.sender;
  if (from?.id !== chrome.runtime.id) return port.disconnect();
  if (runner.connect(port)) return;
  if (port.name.startsWith('demo:')) return bindPage(port);
  if (port.name !== 'panel' || from.url !== PANEL) return port.disconnect();
  const s = { panel: port, phase: 'new' };
  sessions.add(s);
  port.onDisconnect.addListener(() => end(s));
  port.onMessage.addListener(msg => { void command(s, msg); });
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  runner.activate(tabId, windowId);
  for (const s of sessions) {
    if (s.windowId !== windowId) continue;
    if (s.phase === 'binding' && s.tabId === undefined) {
      // Do not let an outstanding tab query bind a different destination.
      end(s, unboundPanel, diagnostic('binding', 'PANEL_CONTEXT_UNAVAILABLE'));
    } else if (s.tabId !== tabId) end(s, changed, interrupted(s, 'context'));
  }
});
function invalidate(tabId) {
  runner.invalidate(tabId);
  for (const s of sessions) if (s.tabId === tabId) end(s, changed, interrupted(s, 'context'));
}
chrome.tabs.onRemoved.addListener(invalidate);
chrome.tabs.onDetached.addListener(invalidate);
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading' || change.url !== undefined) invalidate(tabId);
});
