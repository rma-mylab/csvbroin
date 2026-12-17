// Only this private prototype has optional HTTP(S) hosts. No static injection.
const panelUrl = chrome.runtime.getURL('panel.html');
const sessions = new Set();
const windowValid = id => Number.isInteger(id) && id >= 0;

function setup() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}
setup();
chrome.runtime.onInstalled.addListener(setup);

function finish(s, code, tell = true) {
  if (!sessions.delete(s)) return;
  const result = s.sent && !['done', 'target', 'invalid'].includes(code) ? 'unknown' : code;
  if (tell) { try { s.panel.postMessage({ kind: 'end', code: result }); } catch {} }
  try { s.content?.disconnect(); } catch {}
  if (!tell) return;
  // The panel closes its Port upon observing the terminal message.
}

async function panelWindow(sender, hint) {
  if (sender?.id !== chrome.runtime.id || sender.url !== panelUrl || sender.tab) throw Error('context');
  // A native panel can omit MessageSender.documentId. Use the sole matching
  // browser-reported SIDE_PANEL document, as in the existing fixed kit.
  const views = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'], documentUrls: [panelUrl],
    ...(sender.documentId ? { documentIds: [sender.documentId] } : {}) });
  if (views.length !== 1 || !views[0].documentId || views[0].documentUrl !== panelUrl) throw Error('context');
  const { windowId: own, documentId } = views[0];
  if (windowValid(own)) {
    if (windowValid(hint) && hint !== own) throw Error('context');
    return { windowId: own, documentId };
  }
  // Some Chrome builds omit this field. Only corroborate a usable ID
  // reported by the panel with the sole normal window. Never guess.
  if (!windowValid(hint)) throw Error('context');
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  if (windows.length !== 1 || windows[0].id !== hint) throw Error('context');
  return { windowId: hint, documentId };
}
async function active(windowId) {
  const win = await chrome.windows.get(windowId);
  // The active tab is scoped to the panel's verified window. Some headless
  // windows never report OS focus; actual focus changes still invalidate.
  if (win.type !== 'normal') throw Error('context');
  const candidates = await chrome.tabs.query({ active: true, windowId });
  if (candidates.length !== 1 || candidates[0].status !== 'complete' ||
      candidates[0].pendingUrl || candidates[0].discarded) throw Error('context');
  const tab = candidates[0];
  let url;
  try { url = new URL(tab.url); } catch { throw Error('permission'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !await chrome.permissions.contains({ origins: [url.protocol + '//' + url.hostname + '/*'] })) throw Error('permission');
  return { tabId: tab.id, url: url.href, origin: url.origin };
}
async function same(s) {
  if (!sessions.has(s)) throw Error('context');
  const panel = await panelWindow(s.panel.sender, s.windowId);
  if (!sessions.has(s) || panel.windowId !== s.windowId || panel.documentId !== s.panelDocument) throw Error('context');
  const current = await active(s.windowId);
  if (!sessions.has(s) || current.tabId !== s.tabId || current.url !== s.url) throw Error('context');
}
function failure(s, error) {
  finish(s, ['permission', 'context'].includes(error?.message) ? error.message : 'context');
}
async function pick(s, hint) {
  const panel = await panelWindow(s.panel.sender, hint);
  s.windowId = panel.windowId;
  s.panelDocument = panel.documentId;
  if (!sessions.has(s)) throw Error('context');
  const { tabId, url, origin } = await active(s.windowId);
  if (!sessions.has(s) || [...sessions].some(other => other !== s && other.tabId === tabId)) throw Error('context');
  Object.assign(s, { tabId, url, origin });
  const probe = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] }, func: () => location.href,
  });
  if (probe.length !== 1 || probe[0].frameId !== 0 || !probe[0].documentId || probe[0].result !== url) throw Error('context');
  s.documentId = probe[0].documentId;
  await same(s);
  const injection = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [s.documentId] }, files: ['surface.js'],
  });
  if (injection.length !== 1 || injection[0].frameId !== 0 ||
      injection[0].documentId !== s.documentId) throw Error('context');
  await same(s);
  s.panel.postMessage({ kind: 'bound' });
  const content = chrome.tabs.connect(tabId, { documentId: s.documentId, name: 'http-check-top' });
  s.content = content;
  content.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(s, 'context'); });
  content.onMessage.addListener(message => {
    if (!sessions.has(s)) return;
    if (message?.kind === 'selected' && s.phase === 'picking' &&
        ['text', 'textarea', 'select'].includes(message.field)) {
      s.phase = 'selected';
      try { s.panel.postMessage({ kind: 'selected', field: message.field, origin: s.origin }); }
      catch { finish(s, 'context', false); }
    } else if (message?.kind === 'end' &&
        (['context', 'target', 'invalid', 'cancel'].includes(message.code) ||
          (s.sent && ['done', 'unknown'].includes(message.code)))) finish(s, message.code);
    else finish(s, 'context');
  });
  content.postMessage({ action: 'begin', url });
}
chrome.runtime.onConnect.addListener(panel => {
  if (panel.name !== 'http-check-panel') { panel.disconnect(); return; }
  const s = { panel, phase: 'initial', sent: false };
  sessions.add(s);
  panel.onDisconnect.addListener(() => finish(s, 'context', false));
  panel.onMessage.addListener(async message => {
    if (!sessions.has(s)) return;
    try {
      if (s.phase === 'initial' && message?.action === 'begin') {
        s.phase = 'locating';
      } else if (s.phase === 'locating' && message?.action === 'pick') {
        s.phase = 'picking';
        await pick(s, message.hint);
      } else if (s.phase === 'selected' && message?.action === 'apply' &&
          typeof message.value === 'string' && message.value.length <= 32768) {
        s.phase = 'applying';
        await same(s);
        s.sent = true;
        s.content.postMessage({ action: 'apply', value: message.value });
      } else finish(s, 'context');
    } catch (error) { failure(s, error); }
  });
});
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  for (const s of sessions) {
    if (s.windowId === undefined || (s.windowId === windowId && s.tabId !== tabId)) finish(s, 'context');
  }
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== 'loading' && !change.discarded && !change.url) return;
  for (const s of sessions) {
    if (s.tabId === undefined && (s.windowId === undefined || tab?.windowId === s.windowId)) finish(s, 'context');
    else if (s.tabId === tabId && (change.status === 'loading' || change.discarded || change.url !== s.url)) finish(s, 'context');
  }
});
chrome.tabs.onRemoved.addListener(tabId => {
  for (const s of sessions) if (s.tabId === tabId) finish(s, 'context');
});
chrome.windows.onFocusChanged.addListener(id => {
  for (const s of sessions) if (id !== s.windowId) finish(s, 'context');
});
chrome.permissions.onRemoved.addListener(() => { for (const s of sessions) finish(s, 'permission'); });
