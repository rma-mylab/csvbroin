// Private kit; one bound top document, with the fictional receipt router separate.
function createComboWebRouter({ panelScope, isDemoBusy }) {
  const panelCodes = ['panel-record','panel-sender','panel-document','panel-owner','panel-options','panel-tab'];
  /* COMBO_PURE_MODULES */
  // The tab the panel was opened for, in front or not. No other tab is ever looked up.
  async function target(tabId) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.id !== tabId || tab.status !== 'complete' || tab.pendingUrl || tab.discarded) throw Error('context');
    let url;
    try { url = new URL(tab.url); } catch { throw Error('permission'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        !await chrome.permissions.contains({ origins: [url.protocol + '//' + url.hostname + '/*'] })) throw Error('permission');
    return { url: url.href, origin: url.origin };
  }
  const live = new Set();
  // Chrome stops an idle worker after about 30 seconds, and the settings with it. Calling
  // one of its functions counts as activity. The worker's own timer is used because
  // Chrome slows down the timers of a panel that is not shown.
  let beat = null;
  function keepAwake() {
    if (live.size && beat === null) beat = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
    else if (!live.size && beat !== null) { clearInterval(beat); beat = null; }
  }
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
  function finish(s, code, notify = true) {
    if (!live.delete(s)) return;
    keepAwake();
    clearTimeout(s.timer);
    try { s.page?.disconnect(); } catch {}
    if (notify) {
      try { s.port.postMessage({ kind: 'end', code: s.sent && !['partial', 'target', 'value','receipt'].includes(code) ? 'unknown' : code }); }
      catch {}
    }
  }
  // Only for an answer that should come at once. Waiting for the user has no limit.
  function expire(s, ms) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => finish(s, 'timeout'), ms);
  }
  const stopCode = err => ['permission', 'panel', 'tab', 'connection', ...panelCodes].includes(err?.message) ? err.message : 'context';
  async function bound(s) {
    if (!live.has(s) || isDemoBusy()) throw Error('context');
    const own = await panelScope.verify(s.port.sender);
    if (!live.has(s) || own.windowId !== s.windowId || own.documentId !== s.panelDocument ||
        own.tabId !== s.tabId) throw Error('context');
    const now = await target(s.tabId);
    if (!live.has(s) || now.url !== s.url || isDemoBusy()) throw Error('context');
  }
  async function dispatch(s, command, stage, timeout) {
    const turn = s.turn;
    await bound(s);
    if (s.turn !== turn) return; // Cancelled meanwhile: the page never hears of it.
    s.stage = stage;
    s.choosing = false;
    if (stage === 'preflight') {
      s.steps = (command.steps ?? command.rows[0]).length;
      s.coordinates = command.rows.map(row => Array.isArray(row) ? row.map(pair => pair?.[0]) : []);
    }
    if (stage === 'applying') s.sent = true;
    if (timeout) expire(s, timeout); else clearTimeout(s.timer);
    s.page.postMessage(command);
  }
  function receive(s, m) {
    if (!live.has(s)) return;
    if (m?.kind === 'end') {
      const code = ['cancel', 'context', 'navigated', 'target', 'value', 'partial', 'unknown','receipt'].includes(m.code) ? m.code : 'context';
      return finish(s, code);
    }
    // While going back to the settings, only the page's answer to that counts. The
    // page also does it on its own for Escape after the check.
    if (s.stage === 'resetting' || m?.kind === 'reset') {
      if (m?.kind !== 'reset') return;
      if (!['resetting', 'preflight', 'ready'].includes(s.stage)) return finish(s, 'context');
      ++s.turn;
      s.stage = 'mapping';
      clearTimeout(s.timer);
      return tell(s, { kind: 'reset' });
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
      return tell(s, { kind: 'rejected', column: m.column });
    }
    if (s.stage === 'selecting' && m?.kind === 'mapped' && m.column === s.column &&
        (s.role === 'input' ? ['text', 'textarea', 'select'].includes(m.field) : m.field === s.role)) {
      s.stage = 'mapping';
      s.outcome = 'mapped';
      // The name is page text. Pass it on only if it is exactly a short, clean
      // name for a control; anything else is dropped, never repaired.
      const shape = acceptTargetShape(m.shape), name = targetNameAllowed(s.role, shape) ? acceptTargetName(m.name) : '';
      return tell(s, { kind: 'mapped', column: m.column, field: m.field, shape, ...(name ? { name } : {}) });
    }
    if (s.stage === 'preflight' && m?.kind === 'refused' && ['target', 'value', 'receipt'].includes(m.code)) {
      // Nothing was written. Pass on only places that were part of this check.
      const { position, columnId, step } = m;
      clearTimeout(s.timer);
      s.stage = 'mapping';
      return tell(s, { kind: 'refused', code: m.code,
        ...(Number.isSafeInteger(position) && s.coordinates[position - 1]?.includes(columnId) ? { position, columnId } : {}),
        ...(Number.isSafeInteger(step) && step >= 1 && step <= s.steps ? { step } : {}) });
    }
    if (s.stage === 'preflight' && m?.kind === 'checked') {
      s.stage = 'ready';
      s.position = 1;
      clearTimeout(s.timer);
      const overwrite = Number.isSafeInteger(m.overwrite) && m.overwrite > 0 && m.overwrite <= 30 ? m.overwrite : 0;
      return tell(s, { kind: 'checked', overwrite });
    }
    if (s.stage === 'applying' && m?.kind === 'pending-receipt' && m.position === s.position) {
      s.stage = 'pending-receipt'; expire(s,120000);
      return tell(s,{kind:'pending-receipt',position:m.position});
    }
    if (s.stage === 'applying' && m?.kind === 'registered' && m.position === s.position) {
      s.sent = false; s.stage = 'ready'; ++s.position; clearTimeout(s.timer);
      return tell(s,{kind:'registered',position:m.position});
    }
    if (s.stage === 'applying' && m?.kind === 'filled' && m.position === s.position) {
      s.sent = false;
      s.stage = 'ready';
      s.position += 1;
      clearTimeout(s.timer);
      return tell(s, { kind: 'filled', position: m.position });
    }
    finish(s, 'context');
  }
  function cancelled(s) {
    s.stage = 'mapping';
    s.outcome = 'cancelled';
    s.cancelling = 0;
    clearTimeout(s.timer);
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
    expire(s, 10000);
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
    s.tabId = own.tabId;
    const tab = await target(s.tabId).catch(err => { throw Error(err?.message === 'permission' ? 'permission' : 'tab'); });
    if (!live.has(s) || [...live].some(other => other !== s && other.tabId === s.tabId)) throw Error('context');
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
    clearTimeout(s.timer);
    tell(s, { kind: 'bound', origin: s.origin });
    page.postMessage({ action: 'begin', url: s.url, column, role, mark: s.mark });
  }
  function connect(port) {
    if (port.name !== 'combo-web-panel') return false;
    if (port.sender?.id !== chrome.runtime.id || !panelScope.isScopedUrl(port.sender.url) || isDemoBusy()) {
      port.disconnect();
      return true;
    }
    const s = { port, stage: 'initial', sent: false,
      turn: 0, choosing: false, outcome: null, cancelling: 0, cancels: 0 };
    live.add(s);
    keepAwake();
    expire(s, 10000);
    port.onDisconnect.addListener(() => finish(s, 'context', false));
    port.onMessage.addListener(async m => {
      if (!live.has(s)) return;
      try {
        if (m?.action === 'bind' && s.stage === 'initial') {
          if (!markValid(m.mark)) throw Error('context');
          s.stage = 'binding';
          s.mark = m.mark;
          await bind(s, m.column, m.role ?? 'input');
        } else if (m?.action === 'select' && s.stage === 'mapping' &&
            pickValid(m.column,m.role ?? 'input') && typeof m.repick === 'boolean' && keepValid(m.keep) && markValid(m.mark)) {
          s.column = m.column;
          s.role = m.role ?? 'input';
          s.stage = 'checking';
          s.choosing = true;
          s.outcome = null;
          await dispatch(s, { action: 'select', column: m.column, role: s.role,
            repick: m.repick, mark: m.mark, keep: { inputs: m.keep.inputs, actions: m.keep.actions } }, 'selecting', 0);
        } else if (m?.action === 'keep' && s.stage === 'mapping' && keepValid(m.keep)) {
          // Only releases what the panel no longer lists; the stage does not change.
          s.page.postMessage({ action: 'keep', keep: { inputs: m.keep.inputs, actions: m.keep.actions } });
        } else if (m?.action === 'cancel-pick' && !s.cancelling &&
            (['selecting', 'mapping'].includes(s.stage) || (s.stage === 'checking' && s.choosing))) {
          cancelPick(s);
        } else if (m?.action === 'workflow' && s.stage === 'mapping' && Array.isArray(m.steps) &&
            m.steps.length > 0 && m.steps.length <= 24 && Array.isArray(m.rows) && m.rows.length <= 20) {
          s.stage = 'checking';
          await dispatch(s,{action:'workflow',steps:m.steps,rows:m.rows,registration:m.registration},'preflight',10000);
        } else if (m?.action === 'edit' && s.stage === 'ready' && s.position === 1) {
          s.stage = 'mapping'; // Back to the settings; no row has been started.
          s.page.postMessage({ action: 'edit' });
        } else if (m?.action === 'move' && s.stage === 'mapping' && pickValid(m.from,'input') && pickValid(m.to,'input')) {
          s.page.postMessage({ action: 'move', from: m.from, to: m.to });
        } else if (m?.action === 'reset' && !s.sent &&
            (['ready', 'preflight'].includes(s.stage) || (s.stage === 'checking' && !s.choosing))) {
          ++s.turn; // A check not sent to the page yet is dropped.
          s.stage = 'resetting';
          expire(s, 10000);
          s.page.postMessage({ action: 'reset' });
        } else if (m?.action === 'receipt' && s.stage === 'pending-receipt' && m.position === s.position) {
          s.stage = 'checking';
          await dispatch(s,{action:'receipt',position:m.position},'applying',8000);
        } else if (m?.action === 'preflight' && s.stage === 'mapping' && Array.isArray(m.rows) &&
            m.rows.length > 0 && m.rows.length <= 20) {
          s.stage = 'checking';
          await dispatch(s, { action: 'preflight', rows: m.rows }, 'preflight', 10000);
        } else if (m?.action === 'fill' && s.stage === 'ready' && m.position === s.position) {
          s.stage = 'checking';
          // Longer than the page's own limit, which depends on the number of steps too.
          await dispatch(s, { action: 'fill', position: m.position }, 'applying', 15000 + s.steps * 1500);
        } else finish(s, 'context');
      } catch (err) {
        finish(s, stopCode(err));
      }
    });
    return true;
  }
  // Never carry a field assignment into another page, tab or session.
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (!change.url && !change.discarded && change.status !== 'loading') return;
    for (const s of live) if (s.tabId === id) finish(s, change.discarded ? 'context' : 'navigated');
  });
  chrome.tabs.onDetached.addListener(id => { for (const s of live) if (s.tabId === id) finish(s,'context'); });
  chrome.tabs.onRemoved.addListener(id => { for (const s of live) if (s.tabId === id) finish(s, 'context'); });
  chrome.permissions.onRemoved.addListener(() => { for (const s of live) finish(s, 'permission'); });
  return Object.freeze({ connect, active: () => live.size > 0 });
}
