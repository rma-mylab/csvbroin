(() => {
  if (window !== top || globalThis.csvbroinComboWebSurface) return;
  globalThis.csvbroinComboWebSurface = true;
  /* COMBO_FIELD_SCOPE */
  let live = null;
  function valid(s) {
    return s === live && location.href === s.url && document.visibilityState === 'visible' &&
      ['http:', 'https:'].includes(location.protocol);
  }
  function releasePick(s) {
    s.pick?.abort();
    s.shield?.remove();
    s.pick = s.shield = null;
  }
  function dispose(s) {
    if (s !== live) return;
    live = null;
    s.life.abort();
    releasePick(s);
    s.fields.clear();
    s.rows = null;
  }
  function finish(s, code) {
    if (s !== live) return;
    dispose(s);
    try { s.port.postMessage({ kind: 'end', code }); } catch {}
  }
  function pointing(s, column) {
    if (!valid(s) || s.pendingPick || !Number.isSafeInteger(column) || column < 1 || s.fields.has(column) || s.fields.size >= 24) return finish(s, 'target');
    releasePick(s);
    s.pendingPick = true;
    const shield = document.createElement('div'), outline = document.createElement('div');
    s.shield = shield;
    s.pick = new AbortController();
    Object.assign(shield.style, { position: 'fixed', inset: '0', zIndex: '2147483647', cursor: 'crosshair' });
    Object.assign(outline.style, { position: 'fixed', pointerEvents: 'none', border: '3px solid #07567b', boxSizing: 'border-box', display: 'none' });
    shield.append(outline);
    document.documentElement.append(shield);
    const under = event => {
      shield.style.pointerEvents = 'none';
      try { return document.elementFromPoint(event.clientX, event.clientY); }
      finally { shield.style.pointerEvents = 'auto'; }
    };
    const options = { capture: true, signal: s.pick.signal };
    window.addEventListener('pointermove', event => {
      if (!valid(s)) return finish(s, 'context');
      const selected = s.pendingPick ? identity(under(event)) : null;
      if (!selected) { outline.style.display = 'none'; return; }
      const r = selected.el.getBoundingClientRect();
      Object.assign(outline.style, { display: 'block', left: r.left + 'px', top: r.top + 'px',
        width: r.width + 'px', height: r.height + 'px' });
    }, options);
    for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu']) {
      window.addEventListener(name, event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!s.pendingPick || name !== 'click' || !event.isTrusted || event.button !== 0) return;
        if (!valid(s) || event.target !== shield) return finish(s, 'context');
        const field = identity(under(event));
        if (!field || [...s.fields.values()].some(other => other.el === field.el)) {
          // A rejected target (including a submit control) is still inside
          // the same pointer gesture. Keep its remaining events covered.
          s.pendingPick = false;
          outline.style.display = 'none';
          shield.style.cursor = 'default';
          s.port.postMessage({ kind: 'rejected', column });
          return;
        }
        s.fields.set(column, field);
        // Keep covering the page until the next mapping or an explicit
        // row write, including the rest of this click/double-click gesture.
        s.pendingPick = false;
        outline.style.display = 'none';
        shield.style.cursor = 'default';
        s.port.postMessage({ kind: 'mapped', column, field: field.field });
      }, options);
    }
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(s, 'cancel');
      }
    }, options);
  }
  function valueAllowed(field, value) {
    const { el, field: type } = field;
    if (typeof value !== 'string' || value.length > 120 || value.includes('\r') ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value) ||
        (type !== 'textarea' && value.includes('\n')) ||
        (type !== 'select' && el.maxLength >= 0 && value.length > el.maxLength)) return false;
    return type !== 'select' || Array.from(el.options).filter(option =>
      option.value === value && !option.matches(':disabled')).length === 1;
  }
  function checkRow(s, row, sent) {
    if (!valid(s)) return 'context';
    for (const [column, value] of row) {
      const field = s.fields.get(column);
      if (!field || !matches(field)) return 'target';
      if (!valueAllowed(field, value)) return 'value';
      if (sent.has(column) ? field.el.value !== value : field.el.value !== '') return 'blank';
    }
    return null;
  }
  function prepare(s, rows) {
    if (!valid(s) || s.pendingPick || s.rows || !s.fields.size ||
        !Array.isArray(rows) || !rows.length || rows.length > 20) return finish(s, 'target');
    if (!rows.every(row => Array.isArray(row) && row.length === s.fields.size &&
      row.every(pair => Array.isArray(pair) && pair.length === 2 && s.fields.has(pair[0])) &&
      new Set(row.map(pair => pair[0])).size === s.fields.size)) return finish(s, 'target');
    for (const row of rows) {
      const error = checkRow(s, row, new Set());
      if (error) return finish(s, error);
    }
    s.rows = rows;
    s.port.postMessage({ kind: 'checked' });
  }
  async function fill(s, position) {
    if (!s.rows || s.filling || position !== s.position || !s.rows[position - 1]) return finish(s, 'context');
    s.filling = true;
    releasePick(s);
    const row = s.rows[position - 1], sent = new Set();
    let affected = false;
    const deadline = performance.now() + 8000;
    function inspect() {
      if (s !== live) return false;
      const code = performance.now() > deadline ? 'context' : checkRow(s, row, sent);
      if (!code) return true;
      finish(s, !affected ? code : code === 'context' ? 'unknown' : 'partial');
      return false;
    }
    try {
      if (!inspect()) return;
      for (const [column, value] of row) {
        if (!inspect()) return;
        const { el, field } = s.fields.get(column);
        const prototype = field === 'text' ? HTMLInputElement.prototype :
          field === 'textarea' ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
        affected = true;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, value);
        sent.add(column);
        if (!inspect()) return;
        for (const type of ['input', 'change']) {
          el.dispatchEvent(new Event(type, { bubbles: true }));
          if (!inspect()) return;
        }
        // Let queued page effects run before any later field is touched.
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!inspect()) return;
      }
      s.position += 1;
      s.filling = false;
      s.port.postMessage({ kind: 'filled', position });
    } catch { finish(s, affected ? 'unknown' : 'target'); }
  }
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'combo-web-top' || port.sender?.id !== chrome.runtime.id || port.sender.tab || live) {
      port.disconnect();
      return;
    }
    const s = { port, life: new AbortController(), url: null, fields: new Map(), rows: null, position: 1, filling: false };
    live = s;
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; dispose(s); });
    const scope = { signal: s.life.signal };
    for (const type of ['pagehide', 'popstate', 'hashchange']) window.addEventListener(type, () => finish(s, s.filling ? 'unknown' : 'context'), scope);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') finish(s, s.filling ? 'unknown' : 'context');
    }, scope);
    window.navigation?.addEventListener('currententrychange', () => finish(s, s.filling ? 'unknown' : 'context'), scope);
    port.onMessage.addListener(m => {
      try {
        if (m?.action === 'begin' && !s.url && typeof m.url === 'string') {
          s.url = m.url;
          pointing(s, m.column);
        } else if (m?.action === 'select' && s.url && !s.pendingPick && !s.rows) pointing(s, m.column);
        else if (m?.action === 'preflight') prepare(s, m.rows);
        else if (m?.action === 'fill') void fill(s, m.position);
        else finish(s, 'context');
      } catch { finish(s, s.filling ? 'unknown' : 'context'); }
    });
  });
})();
