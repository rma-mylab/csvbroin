(() => {
  'use strict';
  const demo = 'http://127.0.0.1:41731/csvbroin-demo.html';
  if (window !== top || location.href !== demo) return;
  const check = csvbroinRun.check;
  const specs = new Map([
    ['item', ['input', 'text', 'item', 'item']],
    ['bottom', ['input', 'text', 'bottom', '']],
    ['note', ['textarea', 'textarea', '', 'note']],
    ['region', ['select', 'select-one', '', '']],
    ['enabled', ['input', 'checkbox', 'demoEnabled', 'demoEnabled']],
    ['priority', ['input', 'radio', 'demoPriority', 'demoPriority']],
    ['search', ['button', 'button', 'demoSearch', '', 'demo-search']],
    ['preview', ['button', 'button', 'preview', '', 'demo-check']],
  ]);
  function one(root, selector) {
    const nodes = root.querySelectorAll(selector);
    check(nodes.length === 1, 'IDENTITY');
    return nodes[0];
  }
  function formHere() {
    check(window === top && location.href === demo && document.visibilityState === 'visible', 'CONTEXT');
    return one(document, 'form#demo[data-csvbroin="issue-3"]');
  }
  function usable(el, form) {
    return el.isConnected && el.getRootNode() === document && el.form === form && form.contains(el) &&
      !el.matches(':disabled') && !el.readOnly && !el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') &&
      getComputedStyle(el).visibility === 'visible' && el.checkVisibility({ opacityProperty: true, checkOpacity: true });
  }
  function fingerprint(el) {
    const key = JSON.stringify([el.localName, el.type, el.id, el.name, el.maxLength, el.getAttribute('role'),
      el.getAttribute('aria-label'), Array.from(el.labels || [], label => label.textContent.trim()),
      el.localName === 'button' ? el.textContent.trim() : '', el.getAttribute('data-action'),
      el.type === 'checkbox' || el.type === 'radio' ? el.value : '',
      Array.from(el.options || [], option => [option.value, option.text, option.matches(':disabled')])]);
    check(key.length <= 512, 'IDENTITY');
    return key;
  }
  function target(form, key) {
    const spec = specs.get(key);
    check(spec, 'IDENTITY');
    const [tag, type, id, name, action] = spec;
    const el = one(document, '[data-plan-key="' + key + '"]');
    check(usable(el, form) && el.localName === tag && el.type === type && el.id === id && el.name === name, 'IDENTITY');
    if (id) check(one(document, '#' + id) === el, 'IDENTITY');
    if (key === 'note') check(one(form, 'textarea[name="note"]') === el, 'IDENTITY');
    if (action) check(el.dataset.action === action &&
      !el.matches('[formaction],[formmethod],[formtarget],[popovertarget],[command],[commandfor]'), 'IDENTITY');
    let elements = [el];
    if (key === 'priority') {
      const other = one(document, '#demoPriorityOther');
      const group = Array.from(document.querySelectorAll('input[name="demoPriority"]'));
      check(el.value === 'normal' && usable(other, form) && other.type === 'radio' && other.name === el.name &&
        other.value === 'urgent' && group.length === 2 && group.includes(el) && group.includes(other), 'IDENTITY');
      elements = [el, other];
    }
    return { elements, keys: elements.map(fingerprint) };
  }
  function marker(form, id) {
    const el = one(document, '#'+id);
    check(el.localName === 'output' && el.form === form && form.contains(el) && el.getRootNode() === document, 'IDENTITY');
    return el;
  }
  function counter(value) {
    const number = Number(value);
    check(Number.isSafeInteger(number) && number >= 0 && number < 10000 && String(number) === value, 'CONDITION');
    return number;
  }
  function forValue(step, boundTarget) {
    if (!Object.hasOwn(step, 'value')) return;
    const [el] = boundTarget.elements;
    if (el.type === 'select-one') {
      const options = Array.from(el.options).filter(option => option.value === step.value);
      check(options.length === 1 && !options[0].matches(':disabled'), 'VALUE');
    } else if (step.type === 'fill') {
      check(el.maxLength < 0 || step.value.length <= el.maxLength, 'VALUE');
    }
  }
  let active = null;
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || msg?.action !== 'bindRun' ||
      typeof msg.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(msg.nonce)) return;
    let form;
    try { form = formHere(); } catch { respond(false); return; }
    if (active) { respond(false); return; }
    const port = chrome.runtime.connect({ name: 'run-demo:' + msg.nonce });
    active = port;
    const lifetime = new AbortController();
    const targets = new Map();
    let plan = null, next = 0, inStep = false, changed = false;
    let searchOutput, previewOutput, searchNumber, previewNumber;
    const post = message => port.postMessage(message);
    const stopped = new Set(['IDENTITY', 'VALUE', 'CONDITION', 'CONTEXT', 'TIME']);
    function close(code) {
      if (active !== port) return;
      active = null;
      lifetime.abort();
      if (code) {
        try {
          post({ phase: 'stop', code: stopped.has(code) ? code : 'IDENTITY', index: next,
            outcome: changed ? 'unknown' : 'not-run' });
        } catch { /* disconnected */ }
      } else port.disconnect();
    }
    function verify() {
      check(active === port && formHere() === form, 'CONTEXT');
      for (const [name, original] of targets) {
        const current = target(form, name);
        check(original.elements.length === current.elements.length && original.elements.every((el, i) =>
          el === current.elements[i] && original.keys[i] === current.keys[i]), 'IDENTITY');
      }
      if (searchOutput) check(marker(form, 'demoSearchResult') === searchOutput, 'IDENTITY');
      if (previewOutput) check(marker(form, 'result') === previewOutput, 'IDENTITY');
    }
    function prepare(steps) {
      check(!plan, 'IDENTITY');
      plan = csvbroinRun.plan(steps);
      for (const step of plan) {
        const key = step.targetKey || (step.conditionKey === 'item-visible' ? 'item' : null);
        if (key && !targets.has(key)) targets.set(key, target(form, key));
        if (step.targetKey) forValue(step, targets.get(step.targetKey));
        if (step.type === 'click' && key === 'search') {
          searchOutput = marker(form, 'demoSearchResult');
          check(counter(searchOutput.dataset.completed) <= counter(searchOutput.dataset.request), 'CONDITION');
        }
        if (step.type === 'click' && key === 'preview') {
          previewOutput = marker(form, 'result');
          counter(previewOutput.dataset.count);
        }
      }
      verify();
      post({ phase: 'ready' });
    }
    function condition(key) {
      if (key === 'item-visible') return true; // verify() checked the pinned element
      if (key === 'demo-search-result') return searchNumber !== undefined &&
        searchOutput.dataset.request === String(searchNumber) && searchOutput.dataset.completed === String(searchNumber) &&
        searchOutput.checkVisibility({ opacityProperty: true, checkOpacity: true }) &&
        !searchOutput.hidden && searchOutput.textContent === '架空の検索結果：入力できます';
      return key === 'demo-preview-result' && previewNumber !== undefined &&
        previewOutput.dataset.count === String(previewNumber) &&
        previewOutput.checkVisibility({ opacityProperty: true, checkOpacity: true }) &&
        previewOutput.textContent === '確認 ' + previewNumber + ' 回';
    }
    async function execute(step) {
      verify();
      if (step.type === 'wait' || step.type === 'assert') {
        const deadline = performance.now() + (step.timeoutMs ?? 0);
        for (;;) {
          verify();
          if (step.type === 'wait' && performance.now() > deadline) throw Error('TIME');
          if (condition(step.conditionKey)) return;
          if (step.type === 'assert') throw Error('CONDITION');
          const remaining = deadline - performance.now();
          if (remaining <= 0) throw Error('TIME');
          await new Promise(resolve => setTimeout(resolve, Math.min(25, remaining)));
          // verify at the top aborts after page/port shutdown or DOM change.
        }
      }
      const pinned = targets.get(step.targetKey);
      const [el, other] = pinned.elements;
      forValue(step, pinned);
      if (step.type === 'scroll') {
        changed = true;
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        verify();
        const rect = el.getBoundingClientRect();
        check(rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth, 'CONDITION');
      } else if (step.type === 'click') {
        check(el.type === 'button' && step.purpose === step.targetKey &&
          (step.targetKey === 'search' || step.targetKey === 'preview'), 'IDENTITY');
        if (step.targetKey === 'search') {
          searchNumber = counter(searchOutput.dataset.request) + 1;
          check(searchNumber < 10000, 'CONDITION');
          changed = true;
          el.click();
          verify();
          check(searchOutput.dataset.request === String(searchNumber), 'CONDITION');
        } else {
          previewNumber = counter(previewOutput.dataset.count) + 1;
          check(previewNumber < 10000, 'CONDITION');
          changed = true;
          el.click();
          verify();
          check(condition('demo-preview-result'), 'CONDITION');
        }
      } else {
        const value = step.value, isCheck = el.type === 'checkbox', isRadio = el.type === 'radio';
        const choice = isRadio && value === 'urgent' ? other : el;
        const valueMatches = () => isRadio ? choice.checked && !(choice === el ? other : el).checked
          : isCheck ? el.checked === (value === '1') : el.value === value;
        changed = true;
        if (isRadio) choice.checked = true;
        else if (isCheck) el.checked = value === '1';
        else el.value = value;
        for (const name of ['input', 'change']) {
          verify();
          check(valueMatches(), 'CONDITION');
          choice.dispatchEvent(new Event(name, { bubbles: true }));
        }
        verify();
        check(valueMatches(), 'CONDITION');
      }
    }
    const events = { signal: lifetime.signal };
    for (const type of ['pagehide', 'popstate', 'hashchange']) window.addEventListener(type, () => close('CONTEXT'), events);
    window.navigation?.addEventListener('currententrychange', () => close('CONTEXT'), events);
    document.addEventListener('visibilitychange', () => { if (document.hidden) close('CONTEXT'); }, events);
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; close(); });
    port.onMessage.addListener(async msg => {
      if (active !== port) return;
      try {
        if (msg?.action === 'prepare' && !plan) return prepare(msg.steps);
        check(plan && !inStep && msg?.action === 'execute' && msg.index === next && next < plan.length, 'IDENTITY');
        inStep = true;
        changed = false;
        await execute(plan[next]);
        if (active !== port) return;
        verify();
        post({ phase: 'verified', index: next++ });
        inStep = false;
      } catch (error) { close(error.message); }
    });
    respond(true);
  });
})();
