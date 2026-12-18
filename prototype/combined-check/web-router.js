// Private kit; one bound top document, with the fictional receipt router separate.
function createComboWebRouter({ panelScope, isDemoBusy }) {
  const panelCodes = ['panel-record','panel-sender','panel-document','panel-owner','panel-options','panel-tab'];
  /* COMBO_PANEL_SCOPE */
  const live = new Set();
  const roles = ['input','click','scroll','register','key','receipt','state','nonce','echo'];
  function pickValid(column,role) {
    return roles.includes(role) && (role === 'input' ?
      Number.isSafeInteger(column) && column > 0 : typeof column === 'string' && /^[1-9][0-9]?$/.test(column));
  }
  const markValid = mark => Number.isSafeInteger(mark) && mark >= 1 && mark <= 99;
  // Mappings the panel still uses. The page releases all others.
  function keepValid(keep) {
    return Array.isArray(keep?.inputs) && Array.isArray(keep.actions) && keep.inputs.length + keep.actions.length <= 30 &&
      keep.inputs.every(x => pickValid(x,'input')) && keep.actions.every(x => pickValid(x,'click'));
  }
  function tell(s, message) {
    if (!live.has(s)) return;
    try { s.port.postMessage(message); } catch { finish(s, 'context', false); }
  }
  function finish(s, code, notify = true, issue = null) {
    if (!live.delete(s)) return;
    clearTimeout(s.timer);
    try { s.page?.disconnect(); } catch {}
    if (notify) {
      try { s.port.postMessage({ kind: 'end', code: s.sent && !['partial', 'target', 'value','receipt'].includes(code) ? 'unknown' : code, ...(issue ? { issue } : {}) }); }
      catch {}
    }
  }
  function expire(s, ms) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => finish(s, 'timeout'), ms);
  }
  // Only choosing and setting up may wait for the user to come back. Everything
  // from the check onwards stops as soon as the window is left.
  const pausable = s => s.stage === 'selecting' || s.stage === 'mapping';
  const stopCode = err => ['permission', 'panel', 'tab', 'connection', ...panelCodes].includes(err?.message) ? err.message : 'context';
  function pause(s, why) {
    s.away[why] = true;
    ++s.visit; // Ends any check for returning that is still under way.
    if (!s.paused) {
      s.paused = true;
      tell(s, { kind: 'paused' });
    }
    if (!live.has(s)) return;
    try { s.page.postMessage({ action: 'pause' }); } catch { finish(s, 'context'); }
  }
  // Back in the window with the page visible: go on only if window, tab, URL, document,
  // panel and (checked by the page) every chosen element are still the same ones.
  // The time limit is neither stopped nor extended.
  async function resume(s, why) {
    s.away[why] = false;
    if (!s.paused || Object.values(s.away).some(Boolean)) return;
    const visit = ++s.visit;
    const current = () => live.has(s) && s.paused && s.visit === visit;
    try {
      await bound(s);
      const probe = await chrome.scripting.executeScript({
        target: { tabId: s.tabId, frameIds: [0] }, func: () => location.href,
      });
      if (!current()) return;
      if (probe.length !== 1 || probe[0].frameId !== 0 || probe[0].documentId !== s.documentId || probe[0].result !== s.url) throw Error('context');
      await bound(s);
      if (current()) s.page.postMessage({ action: 'resume', visit });
    } catch (err) {
      if (current()) finish(s, stopCode(err));
    }
  }
  // Chrome does not always report that another application came to the front while its
  // own window stays visible (seen on Windows), nor the return from it. So ask, whenever
  // the page or the panel gains or loses the focus, and on the panel's regular message.
  async function look(s) {
    if (!pausable(s)) return;
    const turn = ++s.looks;
    const win = await chrome.windows.get(s.windowId).catch(() => null);
    if (!live.has(s) || !pausable(s) || turn !== s.looks || !win) return;
    if (win.focused === false) { if (!s.away.app) pause(s, 'app'); }
    else if (s.away.app) await resume(s, 'app');
  }
  // The page only knows that it is hidden. Chrome knows whether another tab took its place.
  async function leftBy(s) {
    const tabs = await chrome.tabs.query({ active: true, windowId: s.windowId }).catch(() => []);
    return tabs.length !== 1 ? 'context' : tabs[0].id === s.tabId ? 'window-switched' : 'tab-switched';
  }
  async function hidden(s, ended) {
    if (s.sent) return finish(s, 'unknown');
    if (!ended && pausable(s)) {
      pause(s, 'hidden');
      const code = await leftBy(s);
      if (code !== 'window-switched') finish(s, code);
      return;
    }
    // Stops here; only the reason is still being looked up.
    s.stage = 'ending';
    clearTimeout(s.timer);
    s.timer = setTimeout(() => finish(s, 'context'), 2000);
    finish(s, await leftBy(s));
  }
  async function bound(s) {
    if (!live.has(s) || isDemoBusy()) throw Error('context');
    const own = await panelScope.verify(s.port.sender);
    if (!live.has(s) || own.windowId !== s.windowId || own.documentId !== s.panelDocument ||
        own.tabId !== s.tabId || own.binding !== s.panelBinding) throw Error('context');
    const now = await active(s.windowId);
    if (!live.has(s) || now.tabId !== s.tabId || now.url !== s.url || isDemoBusy()) throw Error('context');
  }
  async function dispatch(s, command, stage, timeout) {
    const turn = s.turn;
    await bound(s);
    if (s.turn !== turn) return; // Cancelled meanwhile: the page never hears of it.
    s.stage = stage;
    s.choosing = false;
    if (stage === 'preflight') {
      s.coordinates = command.rows.map(row => Array.isArray(row) ? row.map(pair => pair?.[0]) : []);
    }
    if (stage === 'applying') s.sent = true;
    expire(s, timeout);
    s.page.postMessage(command);
  }
  function receive(s, m) {
    if (!live.has(s) || s.stage === 'ending') return;
    if (m?.kind === 'hidden') return void hidden(s, false);
    if (m?.kind === 'end' && m.code === 'hidden') return void hidden(s, true);
    if (m?.kind === 'look') return void look(s);
    if (m?.kind === 'visible') return void resume(s, 'hidden');
    if (m?.kind === 'resumed') {
      if (!pausable(s) || !s.paused || m.visit !== s.visit || Object.values(s.away).some(Boolean)) return;
      s.paused = false;
      return tell(s, { kind: 'resumed' });
    }
    if (m?.kind === 'end') {
      const code = ['cancel', 'context', 'navigated', 'target', 'value', 'partial', 'unknown','receipt'].includes(m.code) ? m.code : 'context';
      const { position, columnId } = m.issue ?? {};
      const issue = s.stage === 'preflight' && !s.sent && ['target', 'value'].includes(code) &&
        Number.isSafeInteger(position) && position > 0 && Number.isSafeInteger(columnId) && columnId > 0 &&
        s.coordinates?.[position - 1]?.includes(columnId) ? { position, columnId } : null;
      return finish(s, code, true, issue);
    }
    // After a cancel only the page's answer to that cancel counts. What it had
    // already sent (a target, a refusal, an Escape) is undone or void.
    if (s.stage === 'selecting' && s.cancelling && ['mapped', 'rejected', 'pick-cancelled'].includes(m?.kind) &&
        m.id !== s.cancelling) return;
    if (s.stage === 'selecting' && m?.kind === 'pick-cancelled') {
      return cancelled(s);
    }
    if (s.stage === 'selecting' && m?.kind === 'rejected' && m.column === s.column) {
      s.stage = 'mapping';
      s.outcome = 'rejected';
      expire(s, 300000);
      return tell(s, { kind: 'rejected', column: m.column });
    }
    if (s.stage === 'selecting' && m?.kind === 'mapped' && m.column === s.column &&
        (s.role === 'input' ? ['text', 'textarea', 'select'].includes(m.field) : m.field === s.role)) {
      s.stage = 'mapping';
      s.outcome = 'mapped';
      expire(s, 300000);
      // The name is page text. Pass it on only if it is exactly a short, clean
      // name for a control; anything else is dropped, never repaired.
      const shape = acceptTargetShape(m.shape), name = targetNameAllowed(s.role, shape) ? acceptTargetName(m.name) : '';
      return tell(s, { kind: 'mapped', column: m.column, field: m.field, shape, ...(name ? { name } : {}) });
    }
    if (s.stage === 'preflight' && m?.kind === 'checked') {
      s.stage = 'ready';
      s.position = 1;
      expire(s, 300000);
      const overwrite = Number.isSafeInteger(m.overwrite) && m.overwrite > 0 && m.overwrite <= 30 ? m.overwrite : 0;
      return tell(s, { kind: 'checked', overwrite });
    }
    if (s.stage === 'applying' && m?.kind === 'pending-receipt' && m.position === s.position) {
      s.stage = 'pending-receipt'; expire(s,120000);
      return tell(s,{kind:'pending-receipt',position:m.position});
    }
    if (s.stage === 'applying' && m?.kind === 'registered' && m.position === s.position) {
      s.sent = false; s.stage = 'ready'; ++s.position; expire(s,300000);
      return tell(s,{kind:'registered',position:m.position});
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
  function cancelled(s) {
    s.stage = 'mapping';
    s.outcome = 'cancelled';
    s.cancelling = 0;
    expire(s, 300000);
    tell(s, { kind: 'pick-cancelled' });
  }
  // Ends the current selection wherever it is: not sent to the page yet, waiting
  // for a click, or just finished (the page then puts the former target back).
  function cancelPick(s) {
    if (s.stage === 'checking' && s.choosing) { ++s.turn; s.choosing = false; return cancelled(s); }
    if (s.stage === 'mapping' && ['cancelled', 'rejected'].includes(s.outcome)) return; // Already over.
    if (s.stage === 'mapping' && s.outcome !== 'mapped') return finish(s, 'context');
    s.stage = 'selecting';
    s.outcome = null;
    s.cancelling = ++s.cancels;
    s.page.postMessage({ action: 'cancel-pick', id: s.cancelling });
  }
  async function bind(s, column, role) {
    if (isDemoBusy() || !pickValid(column,role)) throw Error('context');
    const own = await panelScope.verify(s.port.sender).catch(err => {
      throw Error(panelCodes.includes(err?.message) ? err.message : 'panel');
    });
    if (!live.has(s)) throw Error('context');
    s.windowId = own.windowId;
    s.panelDocument = own.documentId;
    s.panelBinding = own.binding;
    const tab = await active(s.windowId).catch(err => { throw Error(err?.message === 'permission' ? 'permission' : 'tab'); });
    if (!live.has(s) || own.tabId !== tab.tabId ||
        [...live].some(other => other !== s && other.tabId === tab.tabId)) throw Error('context');
    Object.assign(s, tab);
    const probe = await chrome.scripting.executeScript({
      target: { tabId: s.tabId, frameIds: [0] }, func: () => location.href,
    }).catch(() => { throw Error('connection'); });
    if (probe.length !== 1 || probe[0].frameId !== 0 || !probe[0].documentId || probe[0].result !== s.url) throw Error('context');
    s.documentId = probe[0].documentId;
    await bound(s);
    const injected = await chrome.scripting.executeScript({
      target: { tabId: s.tabId, documentIds: [s.documentId] }, files: ['combo-web-surface.js'],
    }).catch(() => { throw Error('connection'); });
    if (injected.length !== 1 || injected[0].frameId !== 0 || injected[0].documentId !== s.documentId) throw Error('context');
    await bound(s);
    const page = chrome.tabs.connect(s.tabId, { documentId: s.documentId, name: 'combo-web-top' });
    s.page = page;
    page.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(s, 'context'); });
    page.onMessage.addListener(m => receive(s, m));
    s.stage = 'selecting';
    s.column = column;
    s.role = role;
    expire(s, 60000);
    tell(s, { kind: 'bound', origin: s.origin });
    page.postMessage({ action: 'begin', url: s.url, column, role, mark: s.mark });
  }
  function connect(port) {
    if (port.name !== 'combo-web-panel') return false;
    if (port.sender?.id !== chrome.runtime.id || !panelScope.isScopedUrl(port.sender.url) || isDemoBusy()) {
      port.disconnect();
      return true;
    }
    const s = { port, stage: 'initial', sent: false, paused: false, away: { focus: false, hidden: false, app: false }, looks: 0, visit: 0,
      turn: 0, choosing: false, outcome: null, cancelling: 0, cancels: 0 };
    live.add(s);
    expire(s, 10000);
    port.onDisconnect.addListener(() => finish(s, 'context', false));
    port.onMessage.addListener(async m => {
      if (!live.has(s)) return;
      // Sent by the panel while choosing or setting up. It also keeps the worker alive,
      // which Chrome stops after about 30 idle seconds. It never extends a limit.
      if (m?.action === 'look') return void look(s);
      try {
        if (m?.action === 'bind' && s.stage === 'initial') {
          if (!markValid(m.mark)) throw Error('context');
          s.stage = 'binding';
          s.mark = m.mark;
          await bind(s, m.column, m.role ?? 'input');
        } else if (m?.action === 'select' && s.stage === 'mapping' &&
            pickValid(m.column,m.role ?? 'input') && typeof m.repick === 'boolean' && keepValid(m.keep) && markValid(m.mark)) {
          // Left the window before the panel heard of it: nothing may be chosen.
          // The time limit keeps running as it was.
          if (s.paused) { s.outcome = 'cancelled'; return tell(s, { kind: 'pick-cancelled' }); }
          s.column = m.column;
          s.role = m.role ?? 'input';
          s.stage = 'checking';
          s.choosing = true;
          s.outcome = null;
          await dispatch(s, { action: 'select', column: m.column, role: s.role,
            repick: m.repick, mark: m.mark, keep: { inputs: m.keep.inputs, actions: m.keep.actions } }, 'selecting', 60000);
        } else if (m?.action === 'keep' && s.stage === 'mapping' && keepValid(m.keep)) {
          // Only releases what the panel no longer lists; the stage does not change.
          s.page.postMessage({ action: 'keep', keep: { inputs: m.keep.inputs, actions: m.keep.actions } });
        } else if (m?.action === 'cancel-pick' && !s.cancelling &&
            (pausable(s) || (s.stage === 'checking' && s.choosing))) {
          cancelPick(s);
        } else if (s.paused && ['workflow', 'preflight'].includes(m?.action)) {
          finish(s, 'window-switched'); // No check may start while the window is left.
        } else if (m?.action === 'workflow' && s.stage === 'mapping' && Array.isArray(m.steps) &&
            m.steps.length > 0 && m.steps.length <= 24 && Array.isArray(m.rows) && m.rows.length <= 20) {
          s.stage = 'checking';
          await dispatch(s,{action:'workflow',steps:m.steps,rows:m.rows,registration:m.registration},'preflight',10000);
        } else if (m?.action === 'receipt' && s.stage === 'pending-receipt' && m.position === s.position) {
          s.stage = 'checking';
          await dispatch(s,{action:'receipt',position:m.position},'applying',8000);
        } else if (m?.action === 'preflight' && s.stage === 'mapping' && Array.isArray(m.rows) &&
            m.rows.length > 0 && m.rows.length <= 20) {
          s.stage = 'checking';
          await dispatch(s, { action: 'preflight', rows: m.rows }, 'preflight', 10000);
        } else if (m?.action === 'fill' && s.stage === 'ready' && m.position === s.position) {
          s.stage = 'checking';
          await dispatch(s, { action: 'fill', position: m.position }, 'applying', 15000);
        } else finish(s, 'context');
      } catch (err) {
        finish(s, stopCode(err));
      }
    });
    return true;
  }
  // Guard lookup as well as the already-final document and never carry
  // a field assignment into a different tab, window, page, or session.
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    for (const s of live) if (s.windowId === undefined || (s.windowId === windowId && s.tabId !== tabId))
      finish(s, s.windowId === undefined || s.tabId === undefined ? 'context' : 'tab-switched');
  });
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (!change.url && !change.discarded && change.status !== 'loading') return;
    for (const s of live) if (s.tabId === id || (s.tabId === undefined &&
        (s.windowId === undefined || tab?.windowId === s.windowId)))
      finish(s, s.tabId === id && !change.discarded ? 'navigated' : 'context');
  });
  chrome.tabs.onDetached.addListener(id => { for (const s of live) if (s.tabId === id) finish(s,'context'); });
  chrome.tabs.onRemoved.addListener(id => { for (const s of live) if (s.tabId === id) finish(s, 'context'); });
  chrome.windows.onFocusChanged.addListener(id => {
    for (const s of live) {
      if (s.windowId === id) void resume(s, 'focus');
      else if (pausable(s)) pause(s, 'focus');
      else if (s.stage !== 'ending') finish(s, s.windowId === undefined ? 'context' : 'window-switched');
    }
  });
  chrome.permissions.onRemoved.addListener(() => { for (const s of live) finish(s, 'permission'); });
  return Object.freeze({ connect, active: () => live.size > 0 });
}
