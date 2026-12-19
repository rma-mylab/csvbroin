(() => {
  if (window !== top || globalThis.csvbroinComboWebSurface) return;
  globalThis.csvbroinComboWebSurface = true;
  /* COMBO_PURE_MODULES */
  // ---- Finding a target by its clues ----
  // The worker keeps the clues { role, type, id, name, label } and sends them with every
  // command, so an element that was built again, or is on the next page, is found again.
  function typeOf(el, role) {
    if (role === 'scroll') return el.tagName;
    // Links and buttons that send a form are ordinary click targets; reset buttons are not.
    if (role === 'click') return el.tagName === 'A' ? 'A' : ['BUTTON', 'INPUT'].includes(el.tagName) && ['button', 'submit'].includes(el.type) ?
      el.tagName + ':' + el.type : null;
    if (el instanceof HTMLInputElement && el.type === 'text') return 'text';
    if (el instanceof HTMLTextAreaElement) return 'textarea';
    if (el instanceof HTMLSelectElement && !el.multiple && el.type === 'select-one') return 'select';
    return null;
  }
  // What is written on a button, to tell "next" from "send". Not shown anywhere.
  const captionOf = el => String((el.tagName === 'INPUT' ? el.value : el.textContent) ?? '').replace(/\s+/g, ' ').trim().slice(0, 256);
  // Something the user could operate now, wherever the page is scrolled to.
  function usable(el, role) {
    if (!el.isConnected || el.getRootNode() !== document || !el.getClientRects().length) return false;
    if (role !== 'input') return !el.closest('[hidden],[inert],[contenteditable=true],dialog') &&
      getComputedStyle(el).visibility === 'visible' && !el.matches(':disabled,[aria-disabled=true]');
    if (el.matches(':disabled, [readonly]') || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }
  // Buttons and links without an id: of the same kind, with exactly the same words. Those that
  // are not shown count too, so that another one is never taken for the chosen one.
  const worded = (type, label) => Array.from(document.querySelectorAll(type.split(':')[0].toLowerCase()))
    .filter(el => typeOf(el, 'click') === type && captionOf(el) === label);
  // One element, or why there is none. Never a guess by place or likeness.
  function resolve({ role, type, id, name, label }) {
    const found = id ? document.querySelectorAll('#' + CSS.escape(id)) : name ? document.getElementsByName(name) :
      role === 'click' && label ? worded(type, label) : [];
    if (found.length !== 1) return { why: found.length ? 'many' : 'missing' };
    const el = found[0];
    if (typeOf(el, role) !== type || (role === 'click' && captionOf(el) !== label)) return { why: 'changed' };
    return usable(el, role) ? { el } : { el, why: 'blocked' };
  }
  // The clues of an element the user points at, or null if it cannot be a target.
  function cluesOf(node, role) {
    const el = role === 'click' ? node?.closest('button,input[type=button],input[type=submit],a') : node;
    if (!(el instanceof HTMLElement)) return null;
    const type = typeOf(el, role), id = el.id, name = role === 'input' ? el.getAttribute('name') ?? '' : '';
    const label = role === 'click' ? captionOf(el) : '';
    if (!type || (!id && !name && !label)) return null;
    const clue = { role, type, id, name, label };
    const now = resolve(clue);
    return now.el === el && !now.why ? { el, clue } : null;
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
  function answer(s, m, kind, extra) {
    if (s !== live) return;
    try { s.port.postMessage({ kind, ...(m ? { id: m.id } : {}), ...extra }); } catch {}
  }
  function releasePick(s) {
    clearTimeout(s.hold);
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
    for (const { el, mark } of s.drawn) groups.set(el, [...(groups.get(el) ?? []), mark].sort((a, b) => a - b));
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
  // Looks for every target again: the page may have built its elements anew. Draws the
  // marks on what is there, and tells which numbers are not on this page.
  function refresh(s) {
    if (s !== live) return;
    const found = s.targets.map(target => ({ mark: target.mark, ...resolve(target) }));
    const missing = found.filter(x => x.why === 'missing' || x.why === 'changed').map(x => x.mark).sort((a, b) => a - b);
    if (missing.join() !== s.missing) {
      s.missing = missing.join();
      answer(s, null, 'present', { missing });
    }
    const drawn = found.filter(x => x.el);
    if (s.marksOff || (drawn.length === s.drawn.length && drawn.every((x, i) => x.el === s.drawn[i].el && x.mark === s.drawn[i].mark))) return;
    s.drawn = drawn;
    renderMarks(s);
  }
  function dispose(s) {
    if (s !== live) return;
    live = null;
    clearInterval(s.timer);
    s.life.abort();
    clearMarks(s);
    releasePick(s);
    s.job = null;
    s.targets = s.drawn = [];
    s.written.clear();
    forgetMark(s);
  }
  // ---- Choosing a target ----
  function pointing(s, m) {
    if (!['input', 'click', 'scroll'].includes(m.role) || !(Number.isSafeInteger(m.mark) && m.mark > 0 && m.mark < 100)) throw Error('select');
    s.choice = m;
    cover(s);
  }
  // One transparent layer takes every click on the page while choosing, and the rest of the
  // gesture that chose: the second half of a double click comes within Windows' longest
  // double-click time (0.9 seconds between the two presses). Then it goes away by itself.
  const holdTime = 800; // From the end of the first click.
  function cover(s) {
    releasePick(s);
    let down = false;
    const hold = () => {
      clearTimeout(s.hold);
      // Never in the middle of a press: its click would reach the page.
      s.hold = setTimeout(() => { if (down) hold(); else releasePick(s); }, holdTime);
    };
    const shield = document.createElement('div'), outline = document.createElement('div');
    s.shield = shield;
    s.pick = new AbortController();
    Object.assign(shield.style, { position: 'fixed', inset: '0', zIndex: '2147483647' });
    Object.assign(outline.style, { position: 'fixed', pointerEvents: 'none', border: '3px solid #0b6777', boxSizing: 'border-box', display: 'none' });
    shield.append(outline);
    const quiet = () => {
      shield.style.cursor = s.choice ? 'crosshair' : 'default';
      outline.style.display = 'none';
    };
    quiet();
    document.documentElement.append(shield);
    const under = event => {
      shield.style.pointerEvents = 'none';
      try { return document.elementFromPoint(event.clientX, event.clientY); }
      finally { shield.style.pointerEvents = 'auto'; }
    };
    const options = { capture: true, signal: s.pick.signal };
    window.addEventListener('pointermove', event => {
      if (event.buttons === 0) down = false; // Let go outside the window.
      const selected = s.choice ? cluesOf(under(event), s.choice.role) : null;
      if (!selected) { outline.style.display = 'none'; return; }
      const r = selected.el.getBoundingClientRect();
      Object.assign(outline.style, { display: 'block', left: r.left + 'px', top: r.top + 'px',
        width: r.width + 'px', height: r.height + 'px' });
    }, options);
    for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu']) {
      window.addEventListener(name, event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (name === 'pointerdown') down = true;
        if (name === 'pointerup') down = false;
        // The second half of a double click chooses nothing for the step that comes next.
        if (name !== 'click' || !event.isTrusted || event.button !== 0 || event.target !== shield || event.detail > 1) return;
        if (!s.choice) return;
        const m = s.choice, chosen = cluesOf(under(event), m.role);
        s.choice = null;
        quiet();
        hold();
        // The same number is the target being replaced. A scroll may share its element.
        const taken = chosen && m.role !== 'scroll' && s.targets.some(other => other.mark !== m.mark &&
          other.role !== 'scroll' && resolve(other).el === chosen.el);
        if (!chosen || taken) return answer(s, m, 'rejected');
        const shown = describeTarget(chosen.el, m.role);
        answer(s, m, 'mapped', { field: m.role === 'input' ? chosen.clue.type : m.role,
          shape: shown.shape, ...(shown.name ? { name: shown.name } : {}), clue: chosen.clue });
      }, options);
    }
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const m = s.choice;
      s.choice = null;
      releasePick(s);
      if (m) answer(s, m, 'pick-cancelled');
    }, options);
  }
  // Back to the settings: after a run, a stop, or a check that is dropped.
  function reset(s) {
    s.job = s.choice = s.row = null;
    s.marksOff = false;
    s.written.clear();
    s.reshaped.clear();
    forgetMark(s);
    releasePick(s);
    s.drawn = [];
    clearMarks(s);
    refresh(s);
  }
  // ---- Values ----
  // The values a list offers now, each with how often it does.
  function choicesOf(el) {
    const found = new Map();
    for (const option of Array.from(el.options)) if (!option.matches(':disabled')) found.set(option.value, (found.get(option.value) ?? 0) + 1);
    return found;
  }
  // choices: from choicesOf, when many values are looked at.
  function valueAllowed(el, type, value, choices) {
    if (typeof value !== 'string' || value.includes('\r') ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value) ||
        (type !== 'textarea' && value.includes('\n')) ||
        (type !== 'select' && el.maxLength >= 0 && value.length > el.maxLength)) return false;
    return type !== 'select' || (choices ?? choicesOf(el)).get(value) === 1;
  }
  // A value without the marks a site adds or removes when it formats: width, spaces,
  // digit grouping and date separators. A decimal point and a minus sign stay.
  function unformatted(text) {
    const plain = text.normalize('NFKC').replace(/\u2212/g, '-').replace(/\s+/g, '');
    const date = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(plain);
    return date ? date[1] + date[2].padStart(2, '0') + date[3].padStart(2, '0') : plain.replace(/(?<=\d)[,\-/](?=\d)/g, '');
  }
  // A written field may be reformatted by the page. It must not be empty, or back to what it
  // held before, unless that is only another way of writing the data.
  const lost = (el, { value, before }) => el.value !== value &&
    (el.value === '' || (el.value === before && unformatted(el.value) !== unformatted(value)));
  // What was written since the last click still stands. A field that is gone (the page shows
  // something else now) is not judged. After a click the page may empty its form.
  function intact(s) {
    for (const [mark, entry] of s.written) {
      const { el } = resolve(entry.target);
      if (!el) continue;
      if (lost(el, entry)) return false;
      if (el.value !== entry.value) s.reshaped.add(mark);
    }
    return true;
  }
  // ---- One command at a time ----
  // The check before a run. Nothing is written. A target that is not on this page is no
  // defect, except the one that is operated first, unless the way back to it is known. Rows
  // whose values do not fit are told by place only; it is a refusal when no row is left.
  // Empty cells may be left alone instead, as the user chooses after this check. So both are
  // told: filled is the step that does not fit when they are (0: none), if it differs.
  function check(s, m) {
    const later = [], blocked = [], here = [], bad = [], holds = [];
    let first = true, away = false;
    for (const [index, op] of m.steps.entries()) {
      if (!op.target) continue;
      const step = index + 1, { el, why } = resolve(op.target);
      const absent = why === 'missing' || why === 'changed';
      if (why === 'many' || (first && absent && !m.home)) return answer(s, m, 'refused', { code: 'target', step, why });
      away ||= first && absent;
      first = false;
      if (why === 'blocked') blocked.push(step);
      else if (why) later.push(step);
      else if (op.values) {
        here.push({ step, el, type: op.target.type, values: op.values, choices: op.target.type === 'select' ? choicesOf(el) : null });
        if (el.value !== '') holds.push(step); // Never what it holds.
      }
    }
    for (let row = 0; row < m.rows; row++) {
      const unfit = here.filter(({ el, type, values, choices }) => !valueAllowed(el, type, values[row], choices));
      if (!unfit.length) continue;
      const [{ step }] = unfit, filled = unfit.find(({ values }) => values[row] !== '')?.step ?? 0;
      bad.push({ position: row + 1, step, ...(filled === step ? {} : { filled }) });
    }
    if (bad.length === m.rows && bad.every(x => x.filled !== 0)) return answer(s, m, 'refused', { code: 'value', ...bad[0] });
    answer(s, m, 'checked', { overwrite: holds.length, ...(holds.length ? { holds } : {}), later, blocked, ...(bad.length ? { bad } : {}), ...(away ? { away } : {}),
      ...(m.mark && showsText(m.mark) ? { shown: true } : {}) });
  }
  // Lets queued page work run. Chrome runs the timers of a background tab at most once a
  // second, and chained ones (no task in between) only once a minute after a while.
  async function hop() {
    const { port1, port2 } = new MessageChannel();
    await new Promise(resolve => { port1.onmessage = resolve; port2.postMessage(0); });
    port1.close();
  }
  async function rest(ms = 0) {
    await hop();
    await new Promise(resolve => setTimeout(resolve, ms));
  }
  // The page is about to be operated: no mark may remain, and none is drawn until the end.
  function operate(s, m) {
    if (s.row !== m.row) {
      s.row = m.row;
      s.written.clear();
      s.reshaped.clear();
    }
    s.marksOff = true;
    s.choice = null;
    s.drawn = [];
    clearMarks(s);
    releasePick(s);
  }
  // Looks again and again until check finds nothing missing, or the limit is over. The time
  // the page stood still (a dialog, a sleeping tab) does not count. at, lines: for the worker.
  async function wait(s, m, every, check) {
    s.job = m.id;
    let spent = 0, told = -1000, last = performance.now();
    for (;;) {
      const { why, final, at, lines } = check(spent);
      const extra = { ...(at ? { at } : {}), ...(lines ? { lines } : {}) };
      if (!why) return answer(s, m, 'ready', extra);
      if (final || spent >= m.limit) return answer(s, m, 'stuck', { why });
      if (spent - told >= 1000) { told = spent; answer(s, m, 'waiting', { why, ...extra }); }
      await rest(every);
      if (s !== live || s.job !== m.id) return;
      const now = performance.now();
      spent += Math.min(now - last, 2000);
      last = now;
    }
  }
  // ---- Text on the page ----
  const unread = ['INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'DATALIST', 'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'];
  // What is shown of these nodes of one parent, white space aside. Never what a field holds.
  // Text of separate blocks (two cells, two paragraphs) comes on separate lines.
  function shownText(parent, nodes) {
    let all = '';
    for (const child of nodes) {
      if (child.nodeType === 3) {
        const part = bareText(child.data);
        if (part && parent.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true })) all += part;
      } else if (child.nodeType === 1 && !unread.includes(child.tagName.toUpperCase()) && !child.isContentEditable) {
        const { display } = getComputedStyle(child);
        if (display === 'none') continue;
        const block = child.tagName !== 'BR' && !['inline', 'contents'].includes(display);
        const inner = shownText(child, child.childNodes);
        all += block ? '\n' + inner + '\n' : inner;
      }
    }
    return all;
  }
  const linesWith = text => !document.body || !bareText(document.body.textContent).includes(text) ? [] :
    shownText(document.body, document.body.childNodes).split('\n').filter(line => line.includes(text));
  const showsText = text => linesWith(text).length > 0;
  // ---- The text that tells a success ----
  // It must be new for this row. Remembered from just before the last operation of the row:
  // the lines that showed the text already. Only numbers made from them leave the page, so that
  // the next page can compare too. New is a line that was not there, or not as often; or the
  // text written again into this page. What only stayed, or cannot be told apart, is not new.
  function numberOf(line) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < line.length; i++) {
      const code = line.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return 4294967296 * (2097151 & b) + (a >>> 0);
  }
  const markLines = text => linesWith(text).map(numberOf);
  function forgetMark(s) {
    s.mark?.observer.disconnect();
    s.mark = null;
  }
  // lines: what showed the text before. armed: whether a text written again counts already.
  function followMark(s, { row, mark: text }, lines, armed) {
    forgetMark(s);
    const mark = s.mark = { row, text, lines, armed, came: false, again: [] };
    const take = records => {
      for (const { type, target: at, addedNodes } of records) {
        const parent = type === 'characterData' ? at.parentNode : at, nodes = type === 'characterData' ? [at] : Array.from(addedNodes);
        if (parent?.nodeType === 1 && bareText(nodes.map(node => node.textContent ?? '').join('')).includes(text)) mark.again.push({ parent, nodes });
      }
    };
    // Written again, and shown. It may still be on its way in.
    const rewritten = () => {
      mark.again = mark.again.filter(({ parent, nodes }) => parent.isConnected && nodes.every(node => node.parentNode === parent)).slice(-50);
      return mark.again.some(({ parent, nodes }) => !parent.closest(unread.join()) && shownText(parent, nodes).includes(text));
    };
    mark.observer = new MutationObserver(records => {
      if (!mark.armed || mark.came) return;
      take(records);
      mark.came = rewritten(); // A short message may be gone when the worker asks.
    });
    mark.observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
    mark.look = () => {
      const left = mark.lines.slice(), stayed = [];
      const now = markLines(text);
      for (const line of now) {
        const at = left.indexOf(line);
        if (at < 0) mark.came = true;
        else { left.splice(at, 1); stayed.push(line); }
      }
      mark.lines = stayed; // What went away counts as new when it comes back.
      mark.came ||= mark.armed && rewritten();
      return mark.came ? {} : { why: now.length ? 'stale' : 'mark', lines: mark.lines };
    };
    return mark;
  }
  function markWait(s, m) {
    const mark = s.mark?.row === m.row && s.mark.text === m.mark ? s.mark : followMark(s, m, m.lines ?? markLines(m.mark), true);
    return () => {
      const found = mark.look();
      if (!found.why) forgetMark(s);
      return found;
    };
  }
  // After the page was loaded again in the middle of a row: what was typed is still there.
  // must: the field whose own command was cut off. Others may belong to the former page.
  function heldWait(s, { fields, must }) {
    let off = null;
    return spent => {
      const found = fields.map(field => ({ ...field, el: resolve(field.target).el }));
      if (found.some(({ el, value }) => el && el.value !== value && unformatted(el.value) !== unformatted(value))) {
        off ??= spent;
        return { why: 'reload', final: spent - off >= 3000 };
      }
      off = null;
      if (found.some(({ el, target }) => !el && target.mark === must)) return { why: 'reload' };
      // From here on they are looked after like fields written on this page.
      for (const { target, value } of found) s.written.set(target.mark, { target, value, before: value });
      return {};
    };
  }
  // "Until it is gone" first gives the text a moment to appear.
  function textWait({ mode, text }) {
    let seen = false;
    return spent => {
      const shown = showsText(text);
      seen ||= shown;
      return { why: (mode === 'appear' ? shown : !shown && (seen || spent >= 800)) ? null : 'text' };
    };
  }
  // Between two rows: whether the first target can be used here, or else the button that leads
  // back to it. stay: how long the first one must be there, when the page is known to move on
  // after a row; it may just not have done so yet. patience: how long it may be missing.
  function homeWait({ first, back, stay, patience }) {
    let there = null, gone = null;
    return spent => {
      const { why } = resolve(first);
      if (!why) {
        there ??= spent;
        gone = null;
        return spent - there >= stay ? { at: 'first' } : { why: 'missing' };
      }
      there = null;
      gone ??= spent;
      if (back && !resolve(back).why) return { at: 'back' };
      return { why, final: spent - gone >= patience };
    };
  }
  // Why the step cannot be done now. Nothing is written; a field is brought into view.
  // blank: an empty cell that is left alone. The field must be there, so that the steps after
  // it are not done on a former page, but it need not be usable and is not brought into view.
  function hindrance({ target, value, blank }) {
    const { el, why } = resolve(target);
    if (blank && el) return { el };
    if (why) return { why };
    if (target.role !== 'input') return { el };
    // The choices of a list may still arrive. Nothing else about a value changes by waiting.
    if (!valueAllowed(el, target.type, value)) return { why: 'value', final: target.type !== 'select' };
    return reveal(el) ? { el } : { why: 'blocked' };
  }
  // Operates the page once. "notyet" is the only answer that says nothing was done.
  async function act(s, m) {
    s.job = m.id;
    // Held up by a dialog: a stop that was sent meanwhile counts first.
    if (Date.now() - m.sent > 1000) {
      await rest();
      if (s !== live || s.job !== m.id) return;
    }
    const { target, value } = m, { el, why } = hindrance(m);
    if (why) return answer(s, m, 'notyet');
    if (!intact(s)) return answer(s, m, 'reverted');
    const mark = m.mark ? followMark(s, m, markLines(m.mark), false) : null;
    // What the page does at once with the old message is no answer to what was sent.
    const arm = async () => {
      if (!mark) return;
      await hop();
      mark.look();
      mark.armed = true;
    };
    const reshapedBefore = s.reshaped.size;
    const done = () => answer(s, m, 'done', { reshaped: s.reshaped.size - reshapedBefore });
    if (target.role === 'scroll') {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      await rest();
      return done();
    }
    // Whether the page is about to move on because of this step.
    let leaving = false;
    const watch = new AbortController();
    window.navigation?.addEventListener('navigate', event => { leaving ||= event.destination?.sameDocument === false; },
      { signal: watch.signal });
    if (target.role === 'click') {
      s.written.clear();
      try {
        el.click(); // Returns only after the user answered a dialog of the page.
        await arm();
        await rest(50);
        if (leaving) await rest(500); // So that the next step is not done on the old page.
      } finally { watch.abort(); }
      return done();
    }
    const prototype = target.type === 'text' ? HTMLInputElement.prototype :
      target.type === 'textarea' ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
    const entry = { target, value, before: el.value };
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, value);
    s.written.set(target.mark, entry);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    // The page may have built the field again because of it.
    const now = resolve(target);
    if (now.el && !lost(now.el, entry)) now.el.dispatchEvent(new Event('change', { bubbles: true }));
    await arm();
    // Let queued page effects run before any later field is touched.
    await rest(20);
    watch.abort();
    if (leaving) return answer(s, m, 'leaving'); // The next page tells whether the value arrived.
    for (let tries = 0; tries < 20 && resolve(target).why === 'missing'; tries++) await rest(50);
    if (s !== live || s.job !== m.id) return;
    const after = resolve(target).el;
    if (!after || lost(after, entry) || !intact(s)) return answer(s, m, 'reverted');
    done();
  }
  function connected(port) {
    if (port.name !== 'combo-web-top' || port.sender?.id !== chrome.runtime.id || port.sender.tab) {
      port.disconnect();
      return;
    }
    // The worker keeps one session per tab. A newer connection replaces one it gave up.
    if (live) dispose(live);
    const s = { port, life: new AbortController(), targets: [], drawn: [], missing: null, choice: null, hold: 0,
      marksOff: false, job: null, row: null, written: new Map(), reshaped: new Set(), mark: null, timer: 0 };
    live = s;
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; dispose(s); });
    // Only another document ends this one. A change of the URL inside it does not.
    window.addEventListener('pagehide', () => { dispose(s); port.disconnect(); }, { signal: s.life.signal });
    port.onMessage.addListener(m => {
      if (s !== live) return;
      const failed = () => answer(s, m, 'failed');
      try {
        switch (m?.action) {
          case 'begin':
            s.marksOff = m.marks === false;
            s.targets = m.targets;
            if (!s.timer) s.timer = setInterval(() => refresh(s), 500);
            return refresh(s);
          case 'targets': s.targets = m.targets; return refresh(s);
          case 'select': return pointing(s, m);
          case 'cancel-pick': s.choice = null; return releasePick(s);
          case 'check': return check(s, m);
          case 'ready': operate(s, m); return void wait(s, m, 100, () => {
            const { why, final } = hindrance(m);
            return why ? { why, final } : m.mark ? { lines: markLines(m.mark) } : {};
          }).catch(failed);
          case 'home': operate(s, m); return void wait(s, m, 100, homeWait(m)).catch(failed);
          case 'watch': operate(s, m); return void wait(s, m, 200, textWait(m)).catch(failed);
          case 'mark': operate(s, m); return void wait(s, m, 200, markWait(s, m)).catch(failed);
          case 'held': operate(s, m); return void wait(s, m, 100, heldWait(s, m)).catch(failed);
          case 'act': operate(s, m); return void act(s, m).catch(failed);
          case 'reset': return reset(s);
          default: throw Error('command');
        }
      } catch { failed(); }
    });
  }
  chrome.runtime.onConnect.addListener(connected);
})();
