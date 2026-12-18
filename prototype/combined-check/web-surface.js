(() => {
  if (window !== top || globalThis.csvbroinComboWebSurface) return;
  globalThis.csvbroinComboWebSurface = true;
  /* COMBO_PURE_MODULES */
  // A field the user can see on the page, wherever the page is scrolled to.
  function kind(el) {
    if (!el?.isConnected || el.getRootNode() !== document || el.matches(':disabled, [readonly]') ||
        el.closest('[hidden], [inert], [aria-hidden="true"]') || !el.getClientRects().length) return null;
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return null;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (el instanceof HTMLInputElement && el.type === 'text') return 'text';
    if (el instanceof HTMLTextAreaElement) return 'textarea';
    if (el instanceof HTMLSelectElement && !el.multiple && el.type === 'select-one') return 'select';
    return null;
  }
  function identity(el) {
    const field = kind(el), id = el?.id, name = el?.getAttribute('name');
    if (!field || (!id && !name)) return null;
    const found = id ? document.querySelectorAll('#' + CSS.escape(id)) : document.getElementsByName(name);
    if (found.length !== 1 || found[0] !== el) return null;
    return { el, field, id, name, form: el.form };
  }
  function matches(p) {
    const now = identity(p.el);
    return now?.field === p.field && now.id === p.id && now.name === p.name && now.form === p.form;
  }
  // Brings a field into view before it is written. False if it cannot be shown at all.
  function reveal(el) {
    const inside = whole => {
      const r = el.getBoundingClientRect();
      return whole ? r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight :
        r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
    };
    if (!inside(true)) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    return inside(false);
  }
  let live = null;
  function valid(s) {
    return s === live && location.href === s.url &&
      ['http:', 'https:'].includes(location.protocol);
  }
  const leftCode = s => location.href === s.url ? 'context' : 'navigated';
  function releasePick(s) {
    s.pick?.abort();
    s.shield?.remove();
    s.pick = s.shield = null;
  }
  // Marks only show which element was chosen for which step. They sit in one
  // fixed, click-through layer of their own (never inside the page's own
  // elements), change nothing on the target, and are gone before the page is
  // operated and on every way the session can end.
  function clearMarks(s) {
    if (s.markFrame) cancelAnimationFrame(s.markFrame);
    s.markFrame = 0;
    try { s.markHost?.remove(); } catch {}
    s.markHost = null;
  }
  function renderMarks(s) {
    clearMarks(s);
    if (s !== live || s.marksOff) return;
    const groups = new Map();
    for (const mapped of [...s.fields.values(), ...s.actions.values()]) {
      if (!(Number.isSafeInteger(mapped.mark) && mapped.mark > 0 && mapped.mark < 100)) continue;
      groups.set(mapped.el, [...(groups.get(mapped.el) ?? []), mapped.mark].sort((a, b) => a - b));
    }
    if (!groups.size) return;
    const host = document.createElement('div');
    host.setAttribute('data-csvbroin-marks', '');
    for (const [name, value] of [['position', 'fixed'], ['inset', '0'], ['pointer-events', 'none'], ['z-index', '2147483646'],
      ['display', 'block'], ['visibility', 'visible'], ['opacity', '1'], ['margin', '0'], ['padding', '0'], ['border', '0'],
      ['background', 'none'], ['transform', 'none'], ['overflow', 'visible']]) host.style.setProperty(name, value, 'important');
    const root = host.attachShadow({ mode: 'open' });
    const items = [...groups].map(([el, numbers]) => {
      const box = document.createElement('div'), badge = document.createElement('span');
      Object.assign(box.style, { position: 'fixed', display: 'none', pointerEvents: 'none', boxSizing: 'border-box',
        border: '2px dashed #0b6777', margin: '0', padding: '0' });
      Object.assign(badge.style, { position: 'absolute', left: '-2px', top: '-22px', pointerEvents: 'none', font: 'bold 13px/18px sans-serif',
        color: '#fff', background: '#0b6777', padding: '0 6px', borderRadius: '4px', whiteSpace: 'nowrap' });
      badge.textContent = '印' + numbers.join('・');
      box.dataset.mark = numbers.join(',');
      box.append(badge);
      root.append(box);
      return { el, box, rect: '' };
    });
    document.documentElement.append(host);
    s.markHost = host;
    const place = () => {
      if (s !== live || s.markHost !== host) return;
      for (const item of items) {
        let show = item.el.isConnected;
        const r = show ? item.el.getBoundingClientRect() : null;
        if (r && (r.width <= 0 || r.height <= 0 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight)) show = false;
        const next = show ? [r.left, r.top, r.width, r.height].join() : '';
        if (next === item.rect) continue;
        item.rect = next;
        if (!show) { item.box.style.display = 'none'; continue; }
        Object.assign(item.box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px',
          width: r.width + 'px', height: r.height + 'px' });
        // Keep the badge on screen when the element starts at the top edge.
        item.box.firstChild.style.top = r.top < 24 ? '2px' : '-22px';
      }
      s.markFrame = requestAnimationFrame(place);
    };
    place();
  }
  function dispose(s) {
    if (s !== live) return;
    live = null;
    s.life.abort(); s.manual?.abort(); s.observer?.disconnect();
    clearMarks(s);
    s.actions.clear();
    releasePick(s);
    s.fields.clear();
    s.rows = null;
  }
  function finish(s, code) {
    if (s !== live) return;
    dispose(s);
    try { s.port.postMessage({ kind: 'end', code }); } catch {}
  }
  // The check found a problem before anything was written: the chosen targets stay.
  // issue is { step } or { position, columnId }.
  function refuse(s, code, issue = {}) {
    s.workflow = s.receiptGate = null;
    s.port.postMessage({ kind: 'refused', code, ...issue });
  }
  function effectiveTarget(el) {
    return (el.getAttribute('formtarget') || el.form?.getAttribute('target') ||
      document.querySelector('base[target]')?.getAttribute('target') || '').toLowerCase();
  }
  function actionElement(node,role) {
    const evidence = ['key','receipt','state','echo'].includes(role);
    const el = ['click','register'].includes(role) ? node?.closest('button,input[type=button],input[type=submit]') : node;
    if (!(el instanceof HTMLElement) || !el.id || el.getRootNode() !== document ||
        el.closest('[hidden],[inert],[contenteditable=true],dialog') || !el.getClientRects().length ||
        getComputedStyle(el).visibility !== 'visible' || el.matches(':disabled,[aria-disabled=true]')) return null;
    if (role==='nonce' && (!identity(el) || el.type!=='text' || !el.name)) return null;
    if (role==='click' && !el.matches('button[type=button],input[type=button]')) return null;
    if (role==='register') {
      if (!el.matches('button,input[type=submit]') || el.type!=='submit' || !el.form) return null;
      const action=new URL(el.hasAttribute('formaction')?el.formAction:el.form.action,location.href);
      const target=effectiveTarget(el);
      const method=(el.getAttribute('formmethod')??el.form.method).toLowerCase();
      if (action.origin!==location.origin || action.username || action.password ||
          (target!==''&&target!=='_self') || method!=='post') return null;
    }
    if (evidence && (!el.matches('p,span,div,output,strong,em,td,dd') || el.childElementCount || el.closest('button,[role=button],a'))) return null;
    const selector='#'+CSS.escape(el.id);
    if (document.querySelectorAll(selector).length!==1) return null;
    return {el,selector,role,type:el.type??'',form:el.form??null,
      label:evidence||role==='scroll'||role==='nonce'?'':(el.value||el.textContent||'').slice(0,256),
      formAction:el.hasAttribute('formaction')?el.formAction:el.form?.action??'',
      formMethod:el.getAttribute('formmethod')??el.form?.method??'',
      formTarget:effectiveTarget(el)};
  }
  function sameAction(saved) {
    const now=saved && actionElement(saved.el,saved.role);
    return Boolean(now && ['selector','type','form','label','formAction','formMethod','formTarget'].every(k=>now[k]===saved[k]) &&
      document.querySelector(saved.selector)===saved.el);
  }
  function retain(s,keep) {
    for (const [mappings,used] of [[s.fields,keep.inputs],[s.actions,keep.actions]]) {
      if (!used.every(key=>mappings.has(key))) return false;
      for (const key of [...mappings.keys()]) if (!used.includes(key)) mappings.delete(key);
    }
    return true;
  }
  // A repick keeps the former element until the new one is accepted.
  function pointing(s,column,role='input',repick=false,mark=null) {
    const input=role==='input', mappings=input?s.fields:s.actions;
    if (!valid(s) || s.pendingPick || !['input','click','scroll','register','key','receipt','state','nonce','echo'].includes(role) ||
        !(input?Number.isSafeInteger(column)&&column>0:typeof column==='string'&&/^[1-9][0-9]?$/.test(column)) ||
        mappings.has(column)!==repick || (!repick && s.fields.size+s.actions.size>=30) ||
        !(Number.isSafeInteger(mark) && mark>0 && mark<100)) return finish(s,'target');
    const former=mappings.get(column);
    // Each mark number belongs to one target; a new target never takes another's.
    if ([...s.fields.values(),...s.actions.values()].some(other=>other!==former && other.mark===mark)) return finish(s,'target');
    s.undo = null;
    s.choice = { mappings, former, column, role, mark, identify: node=>input?identity(node):actionElement(node,role) };
    s.pendingPick = true;
    cover(s);
  }
  // One transparent layer takes every click on the page: while choosing, and after a
  // choice (including the rest of that gesture).
  function cover(s) {
    releasePick(s);
    const shield = document.createElement('div'), outline = document.createElement('div');
    s.shield = shield;
    s.pick = new AbortController();
    Object.assign(shield.style, { position: 'fixed', inset: '0', zIndex: '2147483647' });
    Object.assign(outline.style, { position: 'fixed', pointerEvents: 'none', border: '3px solid #0b6777', boxSizing: 'border-box', display: 'none' });
    shield.append(outline);
    s.quiet = () => {
      shield.style.cursor = s.pendingPick ? 'crosshair' : 'default';
      outline.style.display = 'none';
    };
    s.quiet();
    document.documentElement.append(shield);
    const under = event => {
      shield.style.pointerEvents = 'none';
      try { return document.elementFromPoint(event.clientX, event.clientY); }
      finally { shield.style.pointerEvents = 'auto'; }
    };
    const options = { capture: true, signal: s.pick.signal };
    window.addEventListener('pointermove', event => {
      if (!valid(s)) return finish(s, leftCode(s));
      const selected = s.pendingPick ? s.choice.identify(under(event)) : null;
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
        if (!valid(s) || event.target !== shield) return finish(s, leftCode(s));
        const { mappings, former, column, role, mark, identify } = s.choice, input = role === 'input';
        const field = identify(under(event));
        // After a choice or a refusal keep covering the page until the next
        // selection, Escape or an explicit row write, including the rest of
        // this click/double-click gesture.
        s.pendingPick = false;
        s.quiet();
        if (!field || [...s.fields.values(),...s.actions.values()].some(other => other !== former && other.el === field.el && role !== "scroll" && other.role !== "scroll")) {
          s.port.postMessage({ kind: 'rejected', column });
          return;
        }
        field.mark = mark;
        mappings.set(column, field);
        s.undo = { mappings, column, former };
        renderMarks(s);
        const shown = describeTarget(field.el, role);
        s.port.postMessage({ kind: 'mapped', column, field: input ? field.field : role,
          shape: shown.shape, ...(shown.name ? { name: shown.name } : {}) });
      }, options);
    }
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // While writing, a stop leaves the result unknown. Between the check and the
      // start it only drops what was checked.
      if (s.rows) return s.filling ? finish(s, 'cancel') : reset(s);
      const choosing = s.pendingPick;
      uncover(s);
      // Removing only the cover changes no setting, so nobody needs to hear of it.
      if (choosing) s.port.postMessage({ kind: 'pick-cancelled' });
    }, options);
  }
  // Ends the selection (if any) and uncovers the page; the chosen targets stay.
  function uncover(s) {
    s.pendingPick = false;
    releasePick(s);
  }
  // Back to the settings on the same page: after a run, or a stop with nothing half
  // done. The chosen targets stay; every run checks them again.
  function reset(s) {
    if (s.filling) return finish(s, 'unknown');
    s.rows = s.workflow = s.receiptGate = s.toSubmit = null;
    s.observer?.disconnect(); s.manual?.abort(); s.observer = s.manual = null;
    s.receiving = false; s.position = 1; s.marksOff = false; s.undo = null;
    uncover(s);
    renderMarks(s);
    s.port.postMessage({ kind: 'reset' });
  }
  // Which column goes into a chosen field. The two columns swap their fields.
  function moveColumn(s, from, to) {
    const a = s.fields.get(from), b = s.fields.get(to);
    s.fields.delete(from); s.fields.delete(to);
    if (a) s.fields.set(to, a);
    if (b) s.fields.set(from, b);
    s.undo = null;
  }
  function valueAllowed(field, value) {
    const { el, field: type } = field;
    if (typeof value !== 'string' || value.includes('\r') ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value) ||
        (type !== 'textarea' && value.includes('\n')) ||
        (type !== 'select' && el.maxLength >= 0 && value.length > el.maxLength)) return false;
    return type !== 'select' || Array.from(el.options).filter(option =>
      option.value === value && !option.matches(':disabled')).length === 1;
  }
  function checkRow(s, row, sent, issue = null) {
    if (!valid(s)) return 'context';
    for (const [column, value] of row) {
      const field = s.fields.get(column);
      const code = !field || !matches(field) ? 'target' : !valueAllowed(field, value) ||
        (sent.has(column) && field.el.value !== value) ? 'value' : null;
      if (code) {
        if (issue) issue.columnId = column;
        return code;
      }
    }
    return null;
  }
  function snapshot(s) {
    const cfg=s.workflow?.registration;
    if (!cfg || !valid(s)) return null;
    const [key,receipt,state,echo]=[cfg.keyTarget,cfg.receiptTarget,cfg.stateTarget,cfg.echoTarget].map(id=>s.actions.get(id));
    if (![key,receipt,state,echo].every(sameAction)) return null;
    const rowKey=key.el.textContent, receiptId=receipt.el.textContent;
    return rowKey.length<=120 && receiptId.length<=512 ?
      {rowKey,receiptId,attempt:echo.el.textContent.slice(0,128),confirmed:state.el.textContent===cfg.finalText} : null;
  }
  function sameSubmitForm(s,wf,target,nonce) {
    const form=target?.el?.form, name=nonce?.el?.name;
    if (!form || !name || !sameAction(target) || !sameAction(nonce) || nonce.el.form!==form) return false;
    if (Array.from(form.elements).filter(el=>el.name===name).length!==1) return false;
    return wf.steps.filter(op=>op.kind==='input').every(op=>s.fields.get(op.column)?.el.form===form);
  }
  function preflightRows(s, rows) {
    for (const [index, row] of rows.entries()) {
      const issue = { position: index + 1 };
      const code = checkRow(s, row, new Set(), issue);
      if (code === 'context') finish(s, 'navigated');
      else if (code) refuse(s, code, issue);
      if (code) return false;
    }
    return true;
  }
  // How many fields already hold something. Only the number leaves the page.
  const overwritten = s => [...s.fields.values()].filter(({ el }) => el.value !== '').length;
  function prepareWorkflow(s,m) {
    const wf=normalizeWebWorkflow(m.steps,m.rows,m.registration);
    if (!valid(s) || s.pendingPick || s.rows) return finish(s,valid(s)?'context':'navigated');
    if (!wf.ok) return refuse(s,wf.code);
    for (const [index,op] of wf.steps.entries()) {
      const mapped=op.kind==='input'?null:s.actions.get(op.target);
      if (op.kind==='input' ? !s.fields.has(op.column) : !sameAction(mapped) || mapped.role!==op.kind)
        return refuse(s,'target',{step:index+1});
    }
    s.workflow=wf;
    if (wf.registration) {
      const refs=[['keyTarget','key'],['receiptTarget','receipt'],['stateTarget','state'],['nonceTarget','nonce'],['echoTarget','echo']];
      if (refs.some(([k,role])=>s.actions.get(wf.registration[k])?.role!==role)) return refuse(s,'receipt');
      const submit=wf.steps.find(x=>x.kind==='register');
      const nonce=s.actions.get(wf.registration.nonceTarget);
      if (!sameSubmitForm(s,wf,s.actions.get(submit?.target),nonce) || nonce.el.value!=='' ||
          (nonce.el.maxLength>=0 && nonce.el.maxLength<32)) return refuse(s,'receipt');
      const baseline=snapshot(s);
      if (!baseline || !((baseline.rowKey===''&&baseline.receiptId==='') ||
          (baseline.rowKey.trim()&&baseline.receiptId.trim())) ||
          baseline.confirmed || wf.rows.some(row=>row.find(([col])=>col===wf.registration.keyColumn)?.[1]===baseline.rowKey))
        return refuse(s,'receipt');
      s.receiptGate=createReceiptGate();
    }
    if (!preflightRows(s, wf.rows)) return;
    s.rows=wf.rows; s.port.postMessage({kind:'checked',overwrite:overwritten(s)});
  }
  function prepare(s, rows) {
    if (!valid(s) || s.pendingPick || s.rows || !s.fields.size ||
        !Array.isArray(rows) || !rows.length || rows.length > 20) return finish(s, 'target');
    if (!rows.every(row => Array.isArray(row) && row.length === s.fields.size &&
      row.every(pair => Array.isArray(pair) && pair.length === 2 && s.fields.has(pair[0])) &&
      new Set(row.map(pair => pair[0])).size === s.fields.size)) return finish(s, 'target');
    if (!preflightRows(s, rows)) return;
    s.rows = rows;
    s.port.postMessage({ kind: 'checked', overwrite: overwritten(s) });
  }
  // Lets queued page work run. Chrome runs the timers of a background tab at most once a
  // second, and chained ones (no task in between) only once a minute after a while.
  async function rest(ms = 0) {
    const { port1, port2 } = new MessageChannel();
    await new Promise(resolve => { port1.onmessage = resolve; port2.postMessage(0); });
    port1.close();
    await new Promise(resolve => setTimeout(resolve, ms));
  }
  async function fill(s, position) {
    if (!s.rows || s.filling || position !== s.position || !s.rows[position - 1]) return finish(s, 'context');
    s.filling = true;
    // The page is about to be operated: no mark may remain, and none is drawn again.
    s.marksOff = true;
    clearMarks(s);
    releasePick(s);
    const row = s.rows[position - 1], sent = new Set();
    const wf=s.workflow, plan=wf?wf.steps:row.map(([column])=>({kind:'input',column}));
    let affected = false;
    // Enough for a background tab, where every step may take a second.
    const deadline = performance.now() + 8000 + plan.length * 1500;
    function inspect() {
      if (s !== live) return false;
      const code = performance.now() > deadline ? 'context' : checkRow(s, row, sent);
      if (!code) return true;
      finish(s, !affected ? code : code === 'context' ? 'unknown' : 'partial');
      return false;
    }
    try {
      if (!inspect()) return;
      if (wf?.registration) {
        const submit=s.actions.get(plan.find(x=>x.kind==='register')?.target);
        const nonce=s.actions.get(wf.registration.nonceTarget);
        const before=snapshot(s);
        if (!sameSubmitForm(s,wf,submit,nonce) || nonce.el.value!=='' || !before || before.confirmed)
          return finish(s,'receipt');
      }
      for (const op of plan) {
        if (!inspect()) return;
        if (op.kind!=='input') {
          const target=s.actions.get(op.target);
          if (!sameAction(target)) return finish(s,affected?'partial':'target');
          if (op.kind==='register') {
            const key=row.find(([column])=>column===wf.registration.keyColumn)?.[1];
            const attemptField=s.actions.get(wf.registration.nonceTarget);
            if (!sameSubmitForm(s,wf,target,attemptField) ||
                attemptField.el.value!=='') return finish(s,affected?'partial':'receipt');
            const attempt=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
            affected=true;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(attemptField.el,attempt);
            for (const type of ['input','change']) {
              if (!inspect() || !sameSubmitForm(s,wf,target,attemptField) || attemptField.el.value!==attempt)
                return finish(s,'partial');
              attemptField.el.dispatchEvent(new Event(type,{bubbles:true}));
            }
            if (!inspect() || !sameSubmitForm(s,wf,target,attemptField) || attemptField.el.value!==attempt)
              return finish(s,'partial');
            const baseline=snapshot(s);
            if (!baseline || baseline.confirmed) return finish(s,affected?'partial':'receipt');
            if (s.receiptGate.arm(key,baseline)!=='ARMED') return finish(s,affected?'partial':'receipt');
            s.toSubmit={target,position,baseline,attempt,clicked:false};
            function observeFromDispatch() {
              const cfg=wf.registration, evidence=[cfg.keyTarget,cfg.receiptTarget,cfg.stateTarget,cfg.echoTarget]
                .map(id=>s.actions.get(id).el);
              const updated=new Set();
              s.toSubmit.updated=updated;
              s.observer=new MutationObserver(records=>{
                for (const rec of records) for (const node of evidence)
                  if (rec.target===node || node.contains(rec.target)) updated.add(node);
              });
              for (const node of evidence) s.observer.observe(node,{characterData:true,childList:true,subtree:true});
            }
            if (wf.registration.mode==='manual') {
              s.manual=new AbortController();
              window.addEventListener('click',event=>{
                if (!event.composedPath().includes(target.el)) return;
                if (!event.isTrusted || !valid(s) || !sameSubmitForm(s,wf,target,attemptField) || checkRow(s,row,sent) || attemptField.el.value!==attempt ||
                    s.receiptGate.dispatch()!=='DISPATCH_ONCE') {
                  event.preventDefault(); event.stopImmediatePropagation(); finish(s,'unknown'); return;
                }
                const current=snapshot(s);
                if (!current || current.confirmed || current.rowKey!==baseline.rowKey || current.receiptId!==baseline.receiptId) {
                  event.preventDefault(); event.stopImmediatePropagation(); finish(s,'unknown'); return;
                }
                observeFromDispatch(); s.toSubmit.clicked=true;
              },{capture:true,signal:s.manual.signal});
              s.port.postMessage({kind:'pending-receipt',position}); return;
            }
            if (s.receiptGate.dispatch()!=='DISPATCH_ONCE') return finish(s,'unknown');
            observeFromDispatch(); s.toSubmit.clicked=true; target.el.click(); return void waitReceipt(s,position);
          }
          affected=true;
          if (op.kind==='click') target.el.click();
          else target.el.scrollIntoView({block:'center',behavior:'instant'});
          await rest();
          if (!inspect()) return;
          continue;
        }
        const column=op.column, value=row.find(([id])=>id===column)[1];
        const { el, field } = s.fields.get(column);
        const prototype = field === 'text' ? HTMLInputElement.prototype :
          field === 'textarea' ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
        if (!reveal(el)) return finish(s, affected ? 'partial' : 'target');
        if (!inspect()) return; // Scrolling may have changed the page.
        affected = true;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, value);
        sent.add(column);
        if (!inspect()) return;
        for (const type of ['input', 'change']) {
          el.dispatchEvent(new Event(type, { bubbles: true }));
          if (!inspect()) return;
        }
        // Let queued page effects run before any later field is touched.
        await rest();
        if (!inspect()) return;
      }
      s.position += 1;
      s.filling = false;
      s.port.postMessage({ kind: 'filled', position });
    } catch { finish(s, affected ? 'unknown' : 'target'); }
  }
  async function waitReceipt(s,position) {
    if (!s.toSubmit?.clicked || s.toSubmit.position!==position || s.receiving) return finish(s,'unknown');
    s.receiving=true;
    const deadline=performance.now()+6000;
    let observed=null;
    while (performance.now()<deadline) {
      if (!valid(s) || !sameAction(s.toSubmit.target)) return finish(s,'unknown');
      observed=snapshot(s);
      if (!observed) return finish(s,'unknown');
      if (s.toSubmit.updated.size===4 && observed.confirmed && observed.attempt===s.toSubmit.attempt && observed.receiptId &&
          (observed.rowKey!==s.toSubmit.baseline.rowKey || observed.receiptId!==s.toSubmit.baseline.receiptId)) break;
      await rest(100);
    }
    if (performance.now()>=deadline || s.toSubmit.updated.size!==4 || observed?.attempt!==s.toSubmit.attempt || s.receiptGate.observe(observed)!=='RECEIPT_CONFIRMED') return finish(s,'unknown');
    s.observer?.disconnect(); s.observer=null; s.manual?.abort(); s.manual=null; s.toSubmit=null; s.receiving=false; s.filling=false; ++s.position;
    s.port.postMessage({kind:'registered',position});
  }
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'combo-web-top' || port.sender?.id !== chrome.runtime.id || port.sender.tab || live) {
      port.disconnect();
      return;
    }
    const s = { port, life: new AbortController(), url: null, fields: new Map(), actions: new Map(), rows: null, position: 1, filling: false, undo: null };
    live = s;
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; dispose(s); });
    const scope = { signal: s.life.signal };
    for (const type of ['pagehide', 'popstate', 'hashchange']) window.addEventListener(type, () => finish(s, s.filling ? 'unknown' : 'navigated'), scope);
    window.navigation?.addEventListener('currententrychange', () => finish(s, s.filling ? 'unknown' : 'navigated'), scope);
    port.onMessage.addListener(m => {
      try {
        if (m?.action === 'begin' && !s.url && typeof m.url === 'string') {
          s.url = m.url;
          pointing(s,m.column,m.role,false,m.mark);
        } else if (m?.action === 'select' && s.url && !s.pendingPick && !s.rows) {
          if (!retain(s,m.keep)) return finish(s,'target');
          renderMarks(s);
          pointing(s,m.column,m.role,m.repick,m.mark);
        } else if (m?.action === 'keep' && s.url && !s.pendingPick && !s.rows) {
          // The panel's review: release whatever its steps no longer use, marks included.
          if (!retain(s,m.keep)) return finish(s,'target');
          renderMarks(s);
        }
        else if (m?.action === 'move' && s.url && !s.pendingPick && !s.rows) moveColumn(s, m.from, m.to);
        else if (m?.action === 'reset' && s.url && !s.pendingPick) reset(s);
        else if (m?.action === 'cancel-pick' && !s.rows) {
          // The selection may have finished just before: put the former target back.
          if (s.undo) {
            const {mappings,column,former}=s.undo;
            if (former) mappings.set(column,former); else mappings.delete(column);
            s.undo=null;
            renderMarks(s);
          }
          uncover(s); s.port.postMessage({kind:'pick-cancelled',id:m.id});
        }
        else if (m?.action === 'edit' && s.rows && !s.filling && s.position === 1) {
          // Back to the settings after the check. The targets stay.
          s.rows = s.workflow = s.receiptGate = null;
        }
        else if (m?.action === 'workflow') prepareWorkflow(s,m);
        else if (m?.action === 'receipt') void waitReceipt(s,m.position);
        else if (m?.action === 'preflight') prepare(s, m.rows);
        else if (m?.action === 'fill') void fill(s, m.position);
        else finish(s, 'context');
      } catch { finish(s, s.filling ? 'unknown' : 'context'); }
    });
  });
})();
