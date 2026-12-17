(() => {
  'use strict';
  const DEMO = 'http://127.0.0.1:41731/csvbroin-demo.html';
  if (window !== top || location.href !== DEMO) return;

  const stopText = '停止：画面または選択対象が変わりました。再選択してください。';
  const unavailable = '停止：この部品は対象外です。標準の入力欄か確認ボタンを選んでください。';
  class GuardStop extends Error {
    constructor(message, code) {
      super(message);
      this.code = code;
    }
  }
  const expect = (condition, message = stopText, code = 'TARGET_CHANGED') => {
    if (!condition) throw new GuardStop(message, code);
  };
  function formHere() {
    expect(window === top && location.href === DEMO && document.visibilityState === 'visible');
    const forms = document.querySelectorAll('form#demo[data-csvbroin="issue-3"]');
    expect(forms.length === 1);
    return forms[0];
  }

  function fingerprint(el) {
    const label = Array.from(el.labels || [], node => node.textContent.trim()).join(' / ');
    const role = el.getAttribute('role'), aria = el.getAttribute('aria-label');
    const title = el.localName === 'button' ? el.textContent.trim() : '';
    const options = el.localName === 'select'
      ? Array.from(el.options, o => [o.value, o.text, o.matches(':disabled')]) : [];
    const items = [el.localName, el.type, el.id, el.name, label, role, aria, title, options];
    expect(JSON.stringify(items).length <= 512, unavailable, 'UNSUPPORTED_TARGET');
    return { key: JSON.stringify(items), label: label || aria || title, options };
  }

  function identify(el, form, planning = false) {
    expect(el && el.isConnected && el.getRootNode() === document && form.contains(el) &&
      el.form === form && !el.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"]') &&
      !el.matches(':disabled') && !el.readOnly && el.getClientRects().length &&
      getComputedStyle(el).visibility === 'visible' && el.checkVisibility({ opacityProperty: true, checkOpacity: true }),
      unavailable, 'UNSUPPORTED_TARGET');
    let kind;
    if (el.localName === 'input' && el.type === 'text') kind = 'text';
    else if (el.localName === 'textarea') kind = 'textarea';
    else if (el.localName === 'select' && !el.multiple) kind = 'select';
    else if (el.localName === 'button' && el.type === 'button' && el.id === 'preview' &&
      el.dataset.action === 'demo-check' && !el.matches('[formaction],[popovertarget],[commandfor]')) kind = 'button';
    else if (planning && el.localName === 'input' && el.type === 'checkbox' && el.id === 'demoEnabled') kind = 'checkbox';
    else if (planning && el.localName === 'input' && el.type === 'radio' && el.id === 'demoPriority') kind = 'radio';
    else if (planning && el.localName === 'button' && el.type === 'button' &&
      ((el.id === 'demoSearch' && el.dataset.action === 'demo-search') ||
       (el.id === 'demoRegister' && el.dataset.action === 'demo-register')) &&
      !el.matches('[formaction],[popovertarget],[commandfor]')) kind = 'button';
    else throw new GuardStop(unavailable, 'UNSUPPORTED_TARGET');

    const { key, label, options } = fingerprint(el);
    // Never use an ordinal or fall back from an ambiguous ID to a weaker signal.
    let candidates;
    if (el.id) candidates = document.querySelectorAll('#' + CSS.escape(el.id));
    else if (el.name) candidates = form.querySelectorAll(el.localName + '[name=' + CSS.escape(el.name) + ']');
    else {
      expect(label, unavailable, 'UNSUPPORTED_TARGET');
      candidates = Array.from(form.querySelectorAll(el.localName)).filter(n => fingerprint(n).label === label);
    }
    expect(candidates.length === 1 && candidates[0] === el, '停止：対象を一意に識別できません。',
      candidates.length > 1 ? 'TARGET_AMBIGUOUS' : 'TARGET_CHANGED');
    const description = [label || el.id || el.name, kind,
      el.id ? 'ID: ' + el.id : el.name ? 'name: ' + el.name : 'ラベルで照合',
      options.map(([v, text]) => text + '=' + v).join('、')].filter(Boolean).join(' · ');
    expect(description.length <= 300, unavailable, 'UNSUPPORTED_TARGET');
    let targetKey = null;
    if (planning) {
      const known = [
        ['item', 'text', 'item'], ['note', 'textarea', '', 'note'], ['region', 'select', ''],
        ['enabled', 'checkbox', 'demoEnabled', 'demoEnabled'], ['priority', 'radio', 'demoPriority', 'demoPriority'],
        ['bottom', 'text', 'bottom'], ['search', 'button', 'demoSearch'],
        ['preview', 'button', 'preview'], ['register', 'button', 'demoRegister'],
      ].find(([code, type, id, name]) =>
        el.dataset.planKey === code && kind === type && el.id === id && (name === undefined || el.name === name));
      expect(known && form.querySelectorAll('[data-plan-key="' + known[0] + '"]').length === 1, unavailable, 'UNSUPPORTED_TARGET');
      targetKey = known[0];
    }
    return { el, form, kind, key, description, targetKey };
  }

  function verify(target) {
    expect(formHere() === target.form);
    const current = identify(target.el, target.form);
    expect(current.key === target.key && current.kind === target.kind);
  }

  function operate(target, command, value, beforeEffect) {
    const { el, kind, form } = target;
    verify(target);
    if (command === 'scroll') {
      beforeEffect();
      el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
      verify(target);
      const box = el.getBoundingClientRect();
      expect(box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth);
      return '対象を表示しました。';
    }
    expect(command === 'apply' && typeof value === 'string' && value.length <= 120);
    if (kind === 'button') {
      const results = form.querySelectorAll('output#result');
      expect(value === '' && results.length === 1);
      const output = results[0], count = Number(output.dataset.count);
      expect(Number.isSafeInteger(count) && count >= 0 && count < 10000);
      beforeEffect();
      el.click();
      verify(target);
      expect(output.isConnected && form.querySelector('output#result') === output &&
        output.dataset.count === String(count + 1) && output.textContent === '確認 ' + (count + 1) + ' 回',
        '停止：クリック結果が不明です。自動再試行しません。');
      return '確認ボタンの結果を照合しました。登録は行っていません。';
    }
    if (kind === 'select') {
      const matches = [...el.options].filter(o => o.value === value);
      expect(matches.length === 1 && !matches[0].matches(':disabled'), '停止：選択肢の値が不正または曖昧です。', 'INVALID_VALUE');
    } else {
      expect((kind !== 'text' || !/[\r\n]/.test(value)) &&
        (el.maxLength < 0 || value.length <= el.maxLength), '停止：改行または長さを確認してください。', 'INVALID_VALUE');
    }
    beforeEffect();
    el.value = value;
    for (const event of ['input', 'change']) {
      verify(target);
      expect(el.value === value, '停止：入力結果が一致しません。');
      el.dispatchEvent(new Event(event, { bubbles: true }));
    }
    verify(target);
    expect(el.value === value, '停止：入力結果が一致しません。');
    return '入力値を照合しました。';
  }

  function suppress(event) {
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
  }

  // Escape, panel cancellation or disconnect can happen while the mouse is
  // held. Swallow only the remainder of that press, never the next gesture.
  function drainRelease() {
    const tail = new AbortController();
    const drain = event => {
      if (!event.isTrusted) return;
      if (event.type === 'pointerdown') return tail.abort();
      suppress(event);
      if (['click', 'auxclick', 'pointercancel'].includes(event.type)) tail.abort();
    };
    for (const type of ['pointerdown', 'pointerup', 'mouseup', 'click', 'auxclick', 'pointercancel']) {
      window.addEventListener(type, drain, { capture: true, signal: tail.signal });
    }
  }

  function startPicker(form, select, cancel, planning) {
    const shield = document.createElement('div');
    const outline = document.createElement('div');
    shield.id = 'csvbroin-picker';
    shield.setAttribute('aria-hidden', 'true');
    shield.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:transparent';
    outline.style.cssText = 'position:fixed;pointer-events:none;outline:3px solid #046bed;background:#0566ff19';
    outline.hidden = true;
    shield.append(outline);
    document.documentElement.append(shield);
    const listeners = new AbortController();
    let down = null, chosen = null, pressed = false;
    const atPoint = e => {
      const hit = document.elementsFromPoint(e.clientX, e.clientY).find(node => !shield.contains(node));
      return hit?.closest('input,textarea,select,button') ?? null;
    };
    const guard = e => {
      if (!e.isTrusted) return;
      if (e.type === 'pointerup' || e.type === 'pointercancel') pressed = false;
      // After picking, protect just that control until Apply/Cancel. The second
      // half of a double click may have a different target and click count.
      if (chosen && !e.composedPath().includes(chosen)) return;
      if (e.type === 'pointerdown') pressed = true;
      suppress(e);
      if (chosen) return;
      if (!shield.isConnected) return cancel(stopText, 'TARGET_CHANGED', 'identify');
      if (e.type === 'keydown' && e.key === 'Escape') return cancel('選択を取り消しました。', 'PICK_CANCELLED', 'identify');
      if (e.type === 'pointercancel') return cancel('選択を取り消しました。', 'PICK_CANCELLED', 'identify');
      if (e.type === 'pointermove') {
        try {
          const el = atPoint(e);
          identify(el, form, planning);
          const r = el.getBoundingClientRect();
          Object.assign(outline.style, {
            left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
          });
          outline.hidden = false;
        } catch { outline.hidden = true; }
      }
      if (e.type === 'pointerdown') down = e.target === shield && e.button === 0 ? atPoint(e) : null;
      // Keep the shield through the terminal click, not just pointerdown.
      if (e.type === 'click') {
        const el = atPoint(e);
        if (!el || !down || down !== el || e.target !== shield || e.button !== 0) return cancel(unavailable, 'UNSUPPORTED_TARGET', 'identify');
        chosen = el;
        shield.remove();
        select(el);
      }
    };
    for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel',
      'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'keydown', 'keyup']) {
      window.addEventListener(type, guard, { capture: true, signal: listeners.signal });
    }
    return () => {
      listeners.abort();
      shield.remove();
      if (pressed) drainRelease();
    };
  }

  let active = null;
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || msg?.action !== 'bind' ||
        typeof msg.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(msg.nonce)) return;
    let form;
    try { form = formHere(); } catch { respond(false); return; }
    active?.close();
    const port = chrome.runtime.connect({ name: 'demo:' + msg.nonce });
    const lifecycle = new AbortController();
    let selected = null, stop = null, planning = false;
    let operationInProgress = false, effectPossible = false;
    function close(text, diagnosticCode, diagnosticPhase) {
      if (active?.port !== port) return;
      active = null;
      lifecycle.abort();
      stop?.();
      selected = null;
      if (text) {
        const message = planning ? { phase: 'end', text } : { phase: 'end', text, diagnosticCode, diagnosticPhase };
        try { port.postMessage(message); } catch { /* disconnected */ }
      } else port.disconnect();
    }
    active = { port, close };
    function describe(text) {
      port.postMessage({ phase: 'selected', kind: selected.kind, description: selected.description, text });
    }
    function fail(error, phase) {
      const guarded = error instanceof GuardStop;
      // Do not report native messages, causes or stacks from unexpected exceptions.
      const text = guarded ? error.message : '停止：予期しない問題が起きました。';
      if (effectPossible) {
        return close(text, guarded ? 'RESULT_NOT_VERIFIED' : 'INTERNAL_RESULT_UNKNOWN', 'verify_result');
      }
      close(text, guarded ? error.code : 'INTERNAL_BEFORE_ACTION', phase);
    }
    function choose(el) {
      try {
        expect(formHere() === form);
        selected = identify(el, form, planning);
        if (planning) port.postMessage({ phase: 'planned', targetKey: selected.targetKey, text: '設定用の要素を選択しました。' });
        else describe('選択しました。反映・取消まで選んだ部品への直接クリックを抑止します。');
      } catch (error) { fail(error, 'identify'); }
    }
    function expire() {
      if (effectPossible) return close(stopText, 'CONTEXT_CHANGED_RESULT_UNKNOWN', 'verify_result');
      close(stopText, 'CONTEXT_CHANGED', operationInProgress ? 'verify_target' : selected ? 'ready' : 'identify');
    }
    const options = { signal: lifecycle.signal };
    window.addEventListener('pagehide', expire, options);
    window.addEventListener('hashchange', expire, options);
    window.addEventListener('popstate', expire, options);
    window.navigation?.addEventListener('currententrychange', expire, options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) expire(); }, options);
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; close(); });
    port.onMessage.addListener(message => {
      if (active?.port !== port) return;
      operationInProgress = Boolean(selected);
      try {
        expect(formHere() === form);
        if (!stop && !selected && message?.action === 'start') {
          expect(['manual', 'plan'].includes(message.intent));
          planning = message.intent === 'plan';
          stop = startPicker(form, choose, close, planning);
          port.postMessage({ phase: 'picking', text: '選択中：青枠の要素をクリックしてください。' });
          return;
        }
        expect(!planning && selected && stop);
        // Input/click handlers can synchronously change this page. expire() must
        // already know the effect may have occurred, even before operate() returns.
        const result = operate(selected, message?.action, message?.value, () => { effectPossible = true; });
        if (active?.port !== port) return;
        if (message.action === 'scroll') {
          describe(result);
          operationInProgress = effectPossible = false;
        } else close(result, 'ACTION_VERIFIED', 'verify_result');
      } catch (error) { fail(error, operationInProgress ? 'verify_target' : 'identify'); }
    });
    respond(true);
  });
})();
