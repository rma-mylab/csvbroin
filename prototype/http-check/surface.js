(() => {
  if (window !== top || globalThis.csvbroinHttpCheckSurface) return;
  globalThis.csvbroinHttpCheckSurface = true;
  let live = null;
  const secret = /password|passwd|passcode|one.?time|otp|2fa|mfa|auth.*code|verification.*code|security.*code|(^|[^a-z])pin([^a-z]|$)|credit|card|cc-|cvv|cvc|secret|token|パスワード|認証|暗証|カード/iu;
  const secretAttrs = ['id', 'name', 'autocomplete', 'placeholder', 'aria-label', 'title'];
  const sensitive = el => secretAttrs.some(name => secret.test(el.getAttribute(name) || '')) ||
    Array.from(el.labels ?? []).some(label => secret.test(label.textContent || '')) ||
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .some(id => secret.test(document.getElementById(id)?.textContent || ''));
  function kind(el) {
    if (!el?.isConnected || el.getRootNode() !== document || el.matches(':disabled, [readonly]') ||
        el.closest('[hidden], [inert], [aria-hidden="true"]') ||
        !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible' ||
        Number(getComputedStyle(el).opacity) === 0 || sensitive(el)) return null;
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return null;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 ||
        rect.left >= innerWidth || rect.top >= innerHeight) return null;
    if (el instanceof HTMLInputElement && el.type === 'text') return 'text';
    if (el instanceof HTMLTextAreaElement) return 'textarea';
    if (el instanceof HTMLSelectElement && !el.multiple && el.type === 'select-one') return 'select';
    return null;
  }
  function identity(el) {
    const field = kind(el), id = el?.id, name = el?.getAttribute('name');
    if (!field || (!id && !name)) return null;
    const matches = id ? document.querySelectorAll('#' + CSS.escape(id)) : document.getElementsByName(name);
    if (matches.length !== 1 || matches[0] !== el) return null;
    return { el, field, id, name, form: el.form };
  }
  const matches = p => {
    const now = identity(p.el);
    return now?.field === p.field && now.id === p.id && now.name === p.name && now.form === p.form;
  };
  function valid(s) {
    return s === live && location.href === s.url && document.visibilityState === 'visible' &&
      ['http:', 'https:'].includes(location.protocol);
  }
  function tidy(s) {
    if (s !== live) return;
    live = null;
    s.lifecycle.abort();
    s.pick.abort();
    s.shield?.remove();
  }
  function end(s, code) {
    if (s !== live) return;
    tidy(s);
    try { s.port.postMessage({ kind: 'end', code }); } catch {}
  }
  function pick(s) {
    const shield = document.createElement('div');
    const outline = document.createElement('div');
    s.shield = shield;
    Object.assign(shield.style, { position: 'fixed', inset: '0', zIndex: '2147483647',
      cursor: 'crosshair', background: 'transparent' });
    Object.assign(outline.style, { position: 'fixed', pointerEvents: 'none',
      boxSizing: 'border-box', border: '3px solid #07567b', display: 'none' });
    shield.append(outline);
    document.documentElement.append(shield);
    const under = event => {
      shield.style.pointerEvents = 'none';
      try { return document.elementFromPoint(event.clientX, event.clientY); }
      finally { shield.style.pointerEvents = 'auto'; }
    };
    const options = { capture: true, signal: s.pick.signal };
    document.addEventListener('pointermove', event => {
      if (!valid(s)) return end(s, 'context');
      const target = identity(under(event));
      if (!target) { outline.style.display = 'none'; return; }
      const rect = target.el.getBoundingClientRect();
      Object.assign(outline.style, { display: 'block', left: rect.left + 'px', top: rect.top + 'px',
        width: rect.width + 'px', height: rect.height + 'px' });
    }, options);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu']) {
      window.addEventListener(type, event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (s.pinned || type !== 'click' || !event.isTrusted || event.button !== 0) return;
        if (!valid(s) || event.target !== shield) return end(s, 'context');
        const pinned = identity(under(event));
        if (!pinned) return end(s, 'target');
        s.pinned = pinned;
        // Swallow a follow-up double-click from the same gesture.
        shield.style.cursor = 'default';
        s.port.postMessage({ kind: 'selected', field: pinned.field });
      }, options);
    }
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); end(s, 'cancel'); }
    }, options);
  }
  function apply(s, value) {
    if (!valid(s) || !s.pinned || !matches(s.pinned)) return end(s, 'target');
    const { el, field } = s.pinned;
    if (typeof value !== 'string' || value.length > 120 || value.includes('\r') ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value) ||
        (field !== 'textarea' && value.includes('\n')) ||
        (field !== 'select' && el.maxLength >= 0 && value.length > el.maxLength)) return end(s, 'invalid');
    if (field === 'select' && Array.from(el.options).filter(option =>
      option.value === value && !option.matches(':disabled')).length !== 1) return end(s, 'invalid');
    s.shield.remove();
    s.pick.abort();
    if (!valid(s) || !matches(s.pinned)) return end(s, 'target');
    try {
      const prototype = field === 'text' ? HTMLInputElement.prototype :
        field === 'textarea' ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, value);
      if (!valid(s) || !matches(s.pinned) || el.value !== value) return end(s, 'unknown');
      for (const type of ['input', 'change']) {
        el.dispatchEvent(new Event(type, { bubbles: true }));
        if (!valid(s) || !matches(s.pinned) || el.value !== value) return end(s, 'unknown');
      }
      end(s, 'done');
    } catch { end(s, 'unknown'); }
  }
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'http-check-top' || port.sender?.id !== chrome.runtime.id || live) {
      port.disconnect();
      return;
    }
    const s = { port, url: null, pinned: null, lifecycle: new AbortController(), pick: new AbortController() };
    live = s;
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; tidy(s); });
    const lifecycle = { signal: s.lifecycle.signal };
    for (const type of ['pagehide', 'popstate', 'hashchange'])
      window.addEventListener(type, () => end(s, 'context'), lifecycle);
    window.navigation?.addEventListener('currententrychange', () => end(s, 'context'), lifecycle);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') end(s, 'context');
    }, lifecycle);
    port.onMessage.addListener(message => {
      try {
        if (!s.url && message?.action === 'begin' && typeof message.url === 'string') {
          s.url = message.url;
          if (!valid(s)) return end(s, 'context');
          pick(s);
        } else if (message?.action === 'apply' && s.pinned) apply(s, message.value);
        else end(s, 'target');
      } catch { end(s, 'context'); }
    });
  });
})();
