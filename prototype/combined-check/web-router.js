// Private kit; one bound top document per Web or practice session.
function createComboWebRouter({ panelScope }) {
  const panelCodes = ['panel-record','panel-sender','panel-document','panel-owner','panel-options','panel-tab'];
  /* COMBO_PURE_MODULES */
  const sleep = ms => new Promise(done => setTimeout(done, ms));
  const permitted = url => chrome.permissions.contains({ origins: [url.protocol + '//' + url.hostname + '/*'] });
  // The practice page of the tutorial (#72), the only page of the extension that can be operated.
  // Chrome does not tell the address of such a tab here, but which document it shows.
  const practiceUrl = chrome.runtime.getURL('tutorial.html');
  const practicePage = { href: practiceUrl, origin: practiceUrl.slice(0, practiceUrl.lastIndexOf('/')), pathname: '/tutorial.html' };
  async function practiceDocument(tab) {
    if (tab.url !== undefined && tab.url !== practiceUrl) return null;
    const found = await chrome.runtime.getContexts({ contextTypes: ['TAB'], tabIds: [tab.id], documentUrls: [practiceUrl], frameIds: [0] });
    return found.length === 1 && found[0].documentUrl === practiceUrl && found[0].documentId || null;
  }
  // The tab the panel was opened for, in front or not. No other tab is ever looked up.
  async function target(tabId) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.id !== tabId || tab.status !== 'complete' || tab.pendingUrl || tab.discarded) throw Error('context');
    if (await practiceDocument(tab)) return practicePage;
    let url;
    try { url = new URL(tab.url); } catch { throw Error('permission'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !await permitted(url)) throw Error('permission');
    return url;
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
  const roles = ['input','click','scroll'];
  function pickValid(target,role) {
    return roles.includes(role) && (role === 'input' ?
      markValid(target) : typeof target === 'string' && /^[1-9][0-9]?$/.test(target));
  }
  const keyOf = (target, role) => (role === 'input' ? 'input:' : 'action:') + target;
  const markValid = mark => Number.isSafeInteger(mark) && mark >= 1 && mark <= 99;
  // What the page writes beside each target (#94): [mark, place of its step, or 0 for the way back]. At most 24 steps and
  // the way back. Only shown: no target is found, checked or operated by it.
  const numbersValid = list => Array.isArray(list) && list.length <= 25 && new Set(list.map(x => x?.[0])).size === list.length &&
    list.every(x => Array.isArray(x) && x.length === 2 && markValid(x[0]) && Number.isSafeInteger(x[1]) && x[1] >= 0 && x[1] <= 24);
  function takeNumbers(s, list) {
    if (!numbersValid(list)) throw Error('context');
    s.numbers = list;
    post(s, { action: 'numbers', numbers: list });
  }
  // Mappings the panel still uses. All others are released.
  function keepValid(keep) {
    return Array.isArray(keep?.inputs) && Array.isArray(keep.actions) && keep.inputs.length + keep.actions.length <= 30 &&
      keep.inputs.every(x => pickValid(x,'input')) && keep.actions.every(x => pickValid(x,'click'));
  }
  function tell(s, message) {
    if (!live.has(s)) return;
    try { s.port.postMessage(message); } catch { finish(s, 'context', false); }
  }
  // To the page. One that is gone hears nothing; its disconnect tells what to do.
  function post(s, message) {
    try { s.page?.postMessage(message); } catch {}
  }
  function closeWorkerPort(s) {
    const port = s.workerPort;
    s.workerPort = null;
    try { port?.disconnect(); } catch {}
  }
  function finish(s, code, notify = true) {
    if (!live.delete(s)) {
      if (!notify) closeWorkerPort(s);
      return;
    }
    keepAwake();
    clearTimeout(s.timer);
    s.workerPortReady?.(false);
    s.workerPortReady = null;
    const touched = s.run?.progress.state().touched;
    settle(s, 'stale');
    releasePause(s);
    try { s.page?.disconnect(); } catch {}
    s.page = s.run = s.plan = s.start = null;
    s.targets.clear();
    // Let the panel read the result before it closes both ports. A disconnect on
    // the other port before that result could turn a known outcome into 'unknown'.
    if (notify) try { s.port.postMessage({ kind: 'end', code: touched ? 'unknown' : code }); return; } catch {}
    closeWorkerPort(s);
  }
  const stopCode = err => ['permission', 'panel', 'tab', 'connection', ...panelCodes].includes(err?.message) ? err.message : 'context';

  // ---- The page the session is connected to ----
  // ready: the starting site is loaded; busy: not yet; away: another site is shown.
  // Anything that ends the session is thrown.
  async function standing(s) {
    const own = await panelScope.verify(s.port.sender);
    if (own.windowId !== s.windowId || own.documentId !== s.panelDocument || own.tabId !== s.tabId) throw Error('context');
    const tab = await chrome.tabs.get(s.tabId);
    if (tab.id !== s.tabId || tab.discarded) throw Error('context');
    const loaded = tab.status === 'complete' && !tab.pendingUrl;
    if (s.origin === practicePage.origin) return !loaded ? 'busy' : await practiceDocument(tab) ? 'ready' : 'away';
    let url;
    try { url = new URL(tab.url); } catch {}
    if (url?.origin !== s.origin) return loaded ? 'away' : 'busy';
    if (!await permitted(url)) throw Error('permission');
    return loaded ? 'ready' : 'busy';
  }
  // Runs in the page's world so the site's own click handler can still call
  // confirm normally. The isolated script brackets the click synchronously.
  function observeConfirm(eventName) {
    const replace = 'csvbroin:replace-confirm-observer';
    window.dispatchEvent(new Event(replace));
    const life = new AbortController();
    window.addEventListener(replace, () => life.abort(), { once: true });
    window.addEventListener(eventName, () => {
      const saved = Object.getOwnPropertyDescriptor(window, 'confirm');
      if (typeof saved?.value !== 'function' || !saved.writable) return;
      const scope = new AbortController();
      function observed(...args) {
        if (scope.signal.aborted) return Reflect.apply(saved.value, this, args);
        window.dispatchEvent(new Event(eventName + ':opening'));
        const answer = Reflect.apply(saved.value, this, args);
        if (answer === false) window.dispatchEvent(new Event(eventName + ':dismissed'));
        return answer;
      }
      const restore = () => {
        scope.abort();
        const current = Object.getOwnPropertyDescriptor(window, 'confirm');
        if (current?.value === observed && (current.writable || current.configurable))
          Object.defineProperty(window, 'confirm', { value: saved.value });
      };
      Object.defineProperty(window, 'confirm', { ...saved, value: observed });
      const timer = setTimeout(restore, 0);
      window.addEventListener(eventName + ':end', () => {
        clearTimeout(timer);
        restore();
      }, { once: true, signal: scope.signal });
    }, { signal: life.signal });
    return true;
  }
  // Puts the script into the document that is there now and connects to exactly that one.
  async function attach(s) {
    if (s.origin === practicePage.origin) { // Its script is part of the page.
      const documentId = await practiceDocument(await chrome.tabs.get(s.tabId));
      if (!documentId) throw Error('context');
      return join(s, documentId);
    }
    const probe = await chrome.scripting.executeScript({
      target: { tabId: s.tabId, frameIds: [0] }, func: () => location.origin,
    });
    if (probe.length !== 1 || probe[0].frameId !== 0 || !probe[0].documentId || probe[0].result !== s.origin) throw Error('context');
    const { documentId } = probe[0];
    const injected = await chrome.scripting.executeScript({
      target: { tabId: s.tabId, documentIds: [documentId] }, files: ['combo-web-surface.js'],
    });
    if (injected.length !== 1 || injected[0].frameId !== 0 || injected[0].documentId !== documentId) throw Error('context');
    let confirmEvent;
    try {
      const name = 'csvbroin:confirm:' + crypto.randomUUID();
      const seen = await chrome.scripting.executeScript({ target: { tabId: s.tabId, documentIds: [documentId] },
        world: 'MAIN', func: observeConfirm, args: [name] });
      if (seen.length === 1 && seen[0].documentId === documentId && seen[0].frameId === 0 && seen[0].result === true)
        confirmEvent = name;
    } catch {} // The isolated implementation and its generic page-wait notice remain available.
    join(s, documentId, confirmEvent);
  }
  function join(s, documentId, confirmEvent) {
    if (!live.has(s) || s.page) return;
    const page = s.page = chrome.tabs.connect(s.tabId, { documentId, name: 'combo-web-top' });
    page.onDisconnect.addListener(() => { void chrome.runtime.lastError; left(s, page); });
    page.onMessage.addListener(m => { if (s.page === page) receive(s, m); });
    post(s, { action: 'begin', hints:true, targets: [...s.targets.values()], numbers: s.numbers, marks: s.stage !== 'running',
      ...(confirmEvent ? { confirmEvent } : {}),
      ...(s.unnamed.size ? { unnamed: [...s.unnamed] } : {}) });
  }
  const tryAttach = s => s.attaching ??= attach(s).catch(() => {}).finally(() => { s.attaching = null; });
  // Waits until the tab shows the starting site and the script is in it. It is also the
  // check right before every command. False if the work it was asked for is over.
  async function linked(s, turn = null) {
    const over = () => !live.has(s) || (turn !== null && s.turn !== turn);
    for (let left = 60000; ; left -= 200) {
      const at = await standing(s);
      if (over()) return false;
      if (at === 'away') throw Error('elsewhere');
      if (at === 'ready' && s.page) return true;
      if (left <= 0) throw Error('loading');
      if (turn !== null) note(s, 'load');
      if (at === 'ready') await Promise.race([tryAttach(s), sleep(200)]);
      if (at !== 'ready' || !s.page) await sleep(200);
      if (over()) return false;
    }
  }
  // The document is gone: the page moved on or was loaded again. What was chosen stays.
  function left(s, page) {
    if (!live.has(s) || s.page !== page) return;
    s.page = null;
    if (s.optionRequests?.size && ['mapping','ready'].includes(s.stage)) {
      s.optionRequests.clear();
      tell(s,{kind:'radio-clear'});
    }
    settle(s, 'moved');
    if (s.stage === 'selecting' && s.pick.sent) cancelled(s, 'moved');
    void restore(s);
  }
  async function restore(s) {
    if (s.restoring || s.page || ['initial', 'binding'].includes(s.stage)) return;
    s.restoring = true;
    try { await linked(s); }
    catch (err) {
      if (['elsewhere', 'loading'].includes(err?.message)) tell(s, { kind: 'place', at: err.message });
      else finish(s, stopCode(err));
    } finally { s.restoring = false; }
  }

  // ---- One command, one answer ----
  // Every command has a number and the page answers with it. A stop, a page that moved on
  // or a newer command makes the former number void, so late answers change nothing.
  function settle(s, kind) {
    clearTimeout(s.quiet);
    const { asked } = s;
    s.asked = null;
    asked?.done({ kind, ...(kind === 'moved' && asked.clicked ? { clicked: true } : {}) });
  }
  // A page that shows a dialog answers nothing. That is said, and waited for.
  function listen(s) {
    clearTimeout(s.quiet);
    s.quiet = setTimeout(() => note(s, 'page'), 3000);
  }
  function ask(s, command) {
    settle(s, 'stale');
    if (!s.page) return Promise.resolve({ kind: 'moved' });
    return new Promise(done => {
      s.asked = { id: ++s.serial, done, mark: command.target?.mark, commit: command.action === 'act' && command.target?.role !== 'scroll',
        click: command.action === 'act' && command.target?.role === 'click' };
      listen(s);
      post(s, { ...command, id: s.serial, sent: Date.now() });
    });
  }
  // What a check or a run is waiting for, for the panel to show.
  // ms: how long it goes on at most, told in whole seconds. Time that does not count is not in it.
  function note(s, waiting, ms, step = s.run && !s.run.home ? s.run.progress.state().step : 0) {
    if (!['preflight', 'running'].includes(s.stage)) return;
    const left = Number.isFinite(ms) ? Math.min(300, Math.max(0, Math.ceil(ms / 1000))) : undefined;
    const key = [step, waiting, left].join(':');
    if (s.noted === key) return;
    s.noted = key;
    tell(s, { kind: 'progress', step, waiting, ...(left === undefined ? {} : { left }) });
  }
  const hindrances = ['missing', 'many', 'changed', 'shifted', 'blocked', 'value', 'text', 'mark', 'stale', 'reload', 'former-click', 'former-input',
    'former-last-click', 'former-last-input', 'former-back', 'same', 'gone'];
  // Where the text that tells a success was shown before, as numbers. Never the text itself.
  const keepLines = (s, { lines }) => { if (s.run && Array.isArray(lines)) s.run.lines = lines.filter(Number.isSafeInteger); };
  // What the page showed right before the click that is on its way. Only numbers, and marks that are known.
  function keepSeen(s, { seen }) {
    const { last } = s.plan ?? {}, known = [...s.targets.values()].map(x => x.mark);
    if (last && [seen?.screen, seen?.there].every(list => Array.isArray(list) && list.every(Number.isSafeInteger)))
      last.seen = { screen: seen.screen, there: seen.there.filter(mark => known.includes(mark)) };
  }
  // What the page showed of the values that are waited for, right before a step (#121). Only numbers.
  function keepValues({ page, plan, run, asked }, { before, sure, screen }) {
    const whole = list => Array.isArray(list) ? list.filter(Number.isSafeInteger) : [];
    if (!plan || !run) return;
    if (Array.isArray(before)) run.before = { page, lines: before.map(whole) };
    if (Array.isArray(sure) && run.still) plan.sureNow.set(run.still.at, whole(sure));
    if (Array.isArray(screen) && run.sure) plan.doneOn.set(asked.mark, { row: run.position, thing: plan.thing, screen: whole(screen) });
  }
  const count = (n, most) => Number.isSafeInteger(n) && n > 0 && n <= most ? n : 0;
  function receive(s, m) {
    if (!live.has(s)) return;
    if (m?.kind==='radio-options') {
      const request=s.optionRequests?.get(m.mark);
      if (!request || request.ticket!==m.ticket || request.page!==s.page || request.stage!==s.stage ||
          s.targets.get(keyOf(request.slot,'input'))!==request.target) return;
      if (m.labels!==null && (!Array.isArray(m.labels) || !m.labels.every(x=>typeof x==='string'))) return;
      return tell(s,{kind:'radio-options',ticket:m.ticket,mark:m.mark,labels:m.labels});
    }
    if (m?.kind === 'present') {
      const known = [...s.targets.values()].map(x => x.mark);
      const among = list => Array.isArray(list) ? list.filter(x => known.includes(x)) : [];
      // How targets of saved steps are called, once for each, checked like the name of a choice.
      const named = (Array.isArray(m.named) ? m.named : []).filter(x => s.unnamed.delete(x?.mark)).map(x => ({ mark: x.mark,
        ...shownOf(x, [...s.targets.values()].find(target => target.mark === x.mark)?.role) }));
      const rules = [];
      if (Array.isArray(m.rules) && m.rules.length <= known.length) {
        for (const item of m.rules) {
          const target = [...s.targets.values()].find(t => t.mark === item?.mark && t.role === 'input');
          const rule = target && hintRule(target.type,item.rule);
          if (rule) rules.push({ mark:target.mark, rule });
        }
      }
      return tell(s, { kind: 'place', at: 'page', missing: among(m.missing), ...(rules.length ? { rules } : {}),
        ...(m.ambiguous ? { ambiguous: among(m.ambiguous) } : {}), ...(m.placed ? { placed: among(m.placed) } : {}), ...(named.length ? { named } : {}) });
    }
    if (s.asked && m?.id === s.asked.id) {
      if (m.kind === 'commit-request') {
        if (!s.asked.commit) return;
        s.asked.commit = false;
        if (s.asked.click) keepSeen(s, m);
        keepValues(s, m);
        return post(s, { action: 'commit', id: m.id });
      }
      if (m.kind === 'clicked' && s.asked.click) {
        s.asked.clicked = true;
        keepLines(s, m);
        return;
      }
      if (m.kind === 'confirm-wait' && s.asked.click) {
        clearTimeout(s.quiet);
        return note(s, 'confirm');
      }
      if (m.kind === 'waiting') {
        listen(s);
        keepLines(s, m);
        s.heard = Number.isFinite(m.left) ? { left: m.left, at: Date.now() } : null;
        return note(s, hindrances.includes(m.why) ? m.why : 'missing', ['text', 'mark', 'stale', 'same'].includes(m.why) ? m.left : undefined);
      }
      const { done } = s.asked;
      clearTimeout(s.quiet);
      s.asked = null;
      return done(m);
    }
    if (s.stage === 'selecting' && s.pick.sent && m?.id === s.pick.id) picked(s, m);
  }
  // Back to the settings. Whatever the page still does about the former work is void.
  function settings(s) {
    ++s.turn;
    settle(s, 'stale');
    releasePause(s);
    s.stage = 'mapping';
    s.plan = s.run = null;
    post(s, { action: 'reset' });
  }

  // ---- Choosing ----
  const shared = s => post(s, { action: 'targets', targets: [...s.targets.values()] });
  function cancelled(s, why) {
    ++s.turn;
    s.stage = 'mapping';
    tell(s, { kind: 'pick-cancelled', ...(why ? { why } : {}) });
  }
  // The way back to the first page and a click step never have one element, nor the same words. alone: the way back
  // is being chosen. back: its number, while a step is being chosen.
  async function select(s, { target, role, mark, alone, back }) {
    const turn = ++s.turn;
    s.stage = 'selecting';
    s.undo = null;
    s.pick = { id: ++s.serial, target, role, mark, sent: false };
    try { if (!await linked(s, turn)) return; }
    catch (err) {
      if (!live.has(s) || s.turn !== turn) return;
      return ['elsewhere', 'loading'].includes(err?.message) ? cancelled(s, err.message) : finish(s, stopCode(err));
    }
    s.pick.sent = true;
    post(s, { action: 'select', id: s.pick.id, role, mark, ...(alone ? { alone } : {}), ...(back ? { back } : {}) });
  }
  // A name is page text. It is passed on only if it is exactly a short, clean name for a
  // control; anything else is dropped, never repaired.
  function shownOf(m, role) {
    const shape = acceptTargetShape(m.shape), name = targetNameAllowed(shape, role) ? acceptTargetName(m.name) : '';
    return { shape, ...(name ? { name } : {}) };
  }
  function picked(s, m) {
    const { target, role, mark } = s.pick;
    if (m.kind === 'pick-cancelled') return cancelled(s);
    if (m.kind === 'rejected') { s.stage = 'mapping'; return tell(s, { kind: 'rejected', target, ...(['many', 'words'].includes(m.why) ? { why: m.why } : {}) }); }
    if (m.kind !== 'mapped' || !(role === 'input' ? isFieldType(m.field) : m.field === role) ||
        !clueValid(m.clue, role)) return finish(s, 'context');
    const key = keyOf(target, role);
    s.undo = { key, former: s.targets.get(key) };
    s.unnamed.delete(mark);
    s.targets.set(key, { mark, ...clueOf(m.clue) });
    s.stage = 'mapping';
    shared(s);
    // The clues go along, for the panel to save them with the steps. They are never shown.
    tell(s, { kind: 'mapped', target, field: m.field, ...shownOf(m, role), clue: clueOf(m.clue) });
  }
  // Ends the current selection wherever it is: not sent to the page yet, waiting
  // for a click, or just finished (the former target is then put back).
  function cancelPick(s) {
    if (s.stage === 'mapping' && s.undo) {
      const { key, former } = s.undo;
      if (former) s.targets.set(key, former); else s.targets.delete(key);
      shared(s);
    } else if (s.stage === 'mapping') return; // Already over.
    s.undo = null;
    post(s, { action: 'cancel-pick' });
    cancelled(s);
  }
  // Forgets the targets that no step uses any more.
  function retain(s, keep) {
    const used = [...keep.inputs.map(x => keyOf(x, 'input')), ...keep.actions.map(x => keyOf(x, 'click'))];
    if (!used.every(key => s.targets.has(key))) throw Error('context');
    for (const key of [...s.targets.keys()]) if (!used.includes(key)) s.targets.delete(key);
    shared(s);
  }
  // ---- The check, and one row ----
  function releasePause(s) {
    if (typeof s.run?.pause === 'function') s.run.pause();
  }
  // The current operation has answered. Keep the stack and progress in memory
  // so resuming cannot send that operation again. Halt also releases the wait.
  async function pauseAtBoundary(s) {
    const { run } = s;
    if (!run?.pause) return false;
    await new Promise(resume => {
      run.pause = resume;
      tell(s, { kind: 'paused', position: run.position });
    });
    run.pause = null;
    run.resuming = true;
    if (s.run === run) s.noted = null;
    return true;
  }
  const targetOf = (s, op) => s.targets.get(keyOf(op.target, op.kind));
  // The step that was clicked last with the same words, for the page to tell whether its screen is
  // still shown (#108). Kept with the plan: over documents and rows, never for another run.
  // told: a text that the user waits for has come since that click. was: what the page showed right before it.
  // last: the step that was clicked last in this row, with any words, if its page had this target too (#118).
  // Between two rows neither was nor last: see lastOf.
  const afterOf = (s, target) => {
    const { clicked, told, last } = s.run?.home ? { ...s.plan, last: null } : s.plan ?? {}, after = target.role === 'click' && clicked?.get(target.label);
    return { ...(after ? { after: { ...after.target, ...(told.has(target.label) ? { told: true, ...(after.seen && !s.run?.home ? { was: after.seen.screen } : {}) } : {}) } } : {}),
      ...(last?.target.screen && last.seen?.there.includes(target.mark) ? { last: { screen: last.target.screen, was: last.seen.screen, ...sameScreen(s, target) } } : {}) };
  };
  // The screen on which this step was done for the row before, if that row had the same thing (#121).
  function sameScreen({ plan, run }, { mark }) {
    const former = run?.sure && plan.doneOn.get(mark);
    return former && former.row !== run.position && former.thing === plan.thing ? { same: former.screen } : {};
  }
  // Notes a click before it is sent. Returns what takes the note back. returning: the way back is no last click.
  function noteClick(plan, target, returning) {
    const { clicked, told, last } = plan, { label } = target, former = clicked.get(label), was = told.delete(label);
    const click = { target, seen: null, over: false };
    clicked.set(label, click);
    plan.last = returning ? null : click;
    return () => {
      plan.last = last;
      if (former) clicked.set(label, former); else clicked.delete(label);
      if (was) told.add(label);
    };
  }
  // Something told that the screen of the last click is over: a text came that the user waits for, or that tells a success.
  const lastOver = ({ plan }) => { if (plan.last) plan.last.over = true; };
  // Only the checkbox sees the translation. Blocked rows get no executable value.
  function inputCell(op,row) {
    const raw=row.get(op.column);
    if (!op.mapping) return raw;
    if (op.mapping.kind==='radio') {
      const entry=mappedEntry(op.mapping,raw);
      return entry?.action==='choose' ? {option:entry.option} : null;
    }
    const action=checkboxAction(op.mapping,raw);
    return action==='on' ? '1' : action==='off' ? '0' : null;
  }
  async function check(s, m) {
    const turn = ++s.turn;
    s.stage = 'preflight';
    s.optionRequests?.clear();
    s.noted = null;
    s.undo = null;
    const refuse = issue => { settings(s); tell(s, { kind: 'refused', ...issue }); };
    const plan = normalizeWebWorkflow(m.steps, m.rows);
    if (!plan.ok) return refuse({ code: plan.code });
    for (const [index, op] of plan.steps.entries()) {
      if (!['input', 'click', 'scroll'].includes(op.kind)) continue;
      const mapping=m.steps[index].mapping;
      if (mapping!==undefined) {
        if (op.kind!=='input' || !validMapping(mapping,targetOf(s,op)?.type))
          return refuse({code:'target',step:index+1});
        op.mapping=mapping;
      }
      if (targetOf(s, op)?.role !== op.kind) return refuse({ code: 'target', step: index + 1 });
    }
    const home = m.home ?? null;
    if (home && !homeValid(s, home)) return refuse({ code: 'target' });
    const mark = bareText(m.mark) || null, markSeconds = m.markSeconds ?? 30;
    if (mark && waitProblem({ mode: 'seconds', seconds: markSeconds })) return refuse({ code: 'target' });
    const rows = plan.rows.map(row => new Map(row));
    const steps = plan.steps.map(op => ({ target: targetOf(s, op) ?? null,
      ...(op.mapping?.kind==='radio'?{mappedRadio:true}:{}),
      ...(op.kind === 'input' ? { values: rows.map(row => inputCell(op,row) ?? '') } : {}) }));
    let found, url, page;
    try {
      do {
        if (!await linked(s, turn)) return;
        page = s.page;
        url = s.origin === practicePage.origin ? practicePage.href : (await chrome.tabs.get(s.tabId)).url;
        if (!live.has(s) || s.turn !== turn) return;
        if (page !== s.page) { found = { kind: 'moved' }; continue; }
        found = await ask(s, { action: 'check', steps, rows: rows.length, home: Boolean(home), ...(mark ? { mark } : {}) });
        if (!live.has(s) || s.turn !== turn) return;
      } while (found.kind === 'moved');
    } catch (err) {
      if (!live.has(s) || s.turn !== turn) return;
      return ['elsewhere', 'loading'].includes(err?.message) ? refuse({ code: err.message }) : finish(s, stopCode(err));
    }
    const { step } = found, known = count(step, steps.length);
    if (found.kind === 'refused' && ['target', 'value'].includes(found.code)) {
      // Nothing was written. Pass on only places that were part of this check.
      const columnId = plan.steps[known - 1]?.column, position = count(found.position, rows.length);
      return refuse({ code: found.code, ...(known ? { step } : {}), ...(hindrances.includes(found.why) ? { why: found.why } : {}),
        ...(found.code === 'value' && columnId && position ? { position, columnId } : {}) });
    }
    if (found.kind !== 'checked') return finish(s, 'context');
    const radioSets=[];
    for (const item of found.radioSets??[]) {
      const op=plan.steps[item.step-1];
      if (op?.mapping?.kind!=='radio' || !Array.isArray(item.keys) || !item.keys.every(Number.isSafeInteger))
        return finish(s,'context');
      op.available=new Set(item.keys);
      radioSets.push({step:item.step,keys:item.keys});
    }
    const places = list => Array.isArray(list) ? list.filter(x => count(x, steps.length)) : [];
    const bad = (Array.isArray(found.bad) ? found.bad : []).filter(x => count(x?.position, rows.length) && count(x.step, steps.length))
      .map(({ position, step, filled }) => ({ position, step, ...(filled === undefined ? {} : { filled: count(filled, steps.length) }) }));
    // An empty cell cannot be waited for (#121): such a row is passed over before anything of it is done.
    for (const [i, op] of plan.steps.entries()) if (op.mode === 'value') for (const [at, row] of rows.entries()) {
      if (valueForm(row.get(op.column))) continue;
      const known = bad.find(x => x.position === at + 1);
      if (!known) bad.push({ position: at + 1, step: i + 1 });
      else if (known.filled === 0) known.filled = i + 1; // It would run once its empty cells are left alone.
    }
    const [none] = bad;
    if (bad.length === rows.length && plan.steps[none.step - 1].mode === 'value')
      return refuse({ code: 'value', step: none.step, position: none.position, columnId: plan.steps[none.step - 1].column });
    const worded = (Array.isArray(found.worded) ? found.worded : []).filter(x => plan.steps[count(x?.step, steps.length) - 1]?.kind === 'input' && Array.isArray(x.rows))
      .map(({ step, rows: list }) => ({ step, rows: list.filter(x => count(x, rows.length)) }));
    const away = found.away === true;
    const choices = new Map();
    for (const { step, choices: list } of Array.isArray(found.choices) ? found.choices : []) {
      if (steps[step - 1]?.target?.type !== 'select' || !Array.isArray(list)) continue;
      choices.set(step, new Map(list.filter(x => Array.isArray(x) && Number.isSafeInteger(x[1]))));
    }
    // The page with the first target. Its address stays here and is never shown.
    if (!away) s.start = url;
    s.stage = 'ready';
    s.position = 1;
    s.plan = { steps: plan.steps, rows, home, away, mark, markSeconds, choices, page, url, begun: false, clicked: new Map(), told: new Set(), last: null,
      // Of the values that were waited for (#121): the thing of the last row that was sure of its own, the lines that
      // showed the value of each wait, in the row before and in this one, and on which screens the steps after it were done.
      thing: null, sureThen: new Map(), sureNow: new Map(), doneOn: new Map() };
    const path = url === practicePage.href ? practicePage.pathname : new URL(url).pathname;
    tell(s, { kind: 'checked', ...(radioSets.length?{radioSets}:{}), ...(away ? {} : { path, ...(pageAddress(s.origin, path) === url ? {} : { canReopen: false }) }),
      overwrite: count(found.overwrite, 30), ...(found.holds ? { holds: places(found.holds) } : {}), later: places(found.later),
      ...(found.ambiguous ? { ambiguous: places(found.ambiguous) } : {}), blocked: places(found.blocked),
      ...(bad.length ? { bad } : {}), ...(worded.length ? { worded } : {}), ...(found.placed ? { placed: places(found.placed) } : {}),
      ...(found.renamed ? { renamed: places(found.renamed) } : {}), ...(found.shifted ? { shifted: places(found.shifted) } : {}), ...(away ? { away } : {}), ...(found.shown === true ? { shown: true } : {}) });
  }
  // Another document is shown than the one that was typed into. What was typed since the last
  // click must still be there before anything else is done; it is never typed again. must: the
  // field whose command was cut off. Returns why the row cannot go on, or null.
  async function held(s, turn, must = null) {
    const { run } = s;
    for (let tries = 0; run.typed.size && tries < 30; tries++) {
      if (!await linked(s, turn) || run.page === s.page) return null;
      const { page } = s;
      const found = await ask(s, { action: 'held', fields: [...run.typed.values()], must, row: run.position, limit: 10000 });
      if (!live.has(s) || s.turn !== turn) return null;
      if (found.kind === 'moved') continue;
      if (found.kind !== 'ready') return 'reload';
      run.page = page;
      return null;
    }
    return run.typed.size ? 'reload' : null;
  }
  // The page said that it is about to move on. It may still stay, for example for a download.
  async function leaving(s, turn, page) {
    for (let calm = 0; s.page === page && calm < 2000; calm += 200) {
      if (!await linked(s, turn)) return;
      await sleep(200);
    }
    if (s.run?.page === page) s.run.page = null;
  }
  // Whether the lists still offer for this row what the user confirmed. Asked once, right before
  // the first step that operates the page: what changes after it is the page's answer to it,
  // such as the towns of the chosen prefecture. "moved" if another document is shown now.
  async function sameChoices(s, skip) {
    const { plan: { steps, rows, choices }, run: { position } } = s;
    const fields = steps.flatMap((op, i) => choices.get(i + 1)?.has(position) && !skip(op) ?
      [{ step: i + 1, target: targetOf(s, op), value: inputCell(op,rows[position - 1]) }] : []);
    if (!fields.length) return 'same';
    const now = await ask(s, { action: 'choices', fields });
    if (now.kind !== 'choices' || !Array.isArray(now.choices)) return now.kind === 'moved' ? 'moved' : 'unknown';
    return now.choices.every(([step, number]) => choices.get(step)?.get(position) === number) ? 'same' : 'changed';
  }
  // The interval is a read-only command, before a click is issued or after an input is done.
  async function pace(s, turn, page, target, delay, step) {
    const over = () => !live.has(s) || s.turn !== turn;
    if (!await linked(s, turn)) return null;
    if (s.page !== page) return 'page-changed';
    note(s, 'pace-' + target.role, undefined, step);
    const seen = await ask(s, { action: 'pace', target, delay, row: s.run.position });
    if (over() || !await linked(s, turn)) return null;
    if (seen.kind === 'moved' || s.page !== page) return 'page-changed';
    return seen.kind === 'paced' ? null : seen.why === 'page-changed' ? seen.why : 'pace-changed';
  }
  // Does one step. Returns why the row cannot go on, or null. mark: the text that tells a
  // success, for the last step that operates the page. blank: only waits for the field.
  const checkHomeAgain = Symbol();
  async function perform(s, turn, op, value, progress, { mark = null, blank = false, skip = () => false, clickDelay = 0, returning = false } = {}) {
    const target = targetOf(s, op), over = () => !live.has(s) || s.turn !== turn;
    for (let tries = 0; tries < 30; tries++) {
      if (!await linked(s, turn)) return null;
      if (s.run.confirmedPage && s.page !== s.run.confirmedPage) return 'page-changed';
      const lost = await held(s, turn);
      if (over()) return null;
      if (lost) return lost;
      note(s, null);
      const { page, run } = s, row = run.position, told = mark ? { mark } : {};
      // Nothing is done to the page yet. If it moves on now, the next page is asked again.
      const found = await ask(s, { action: 'ready', target, ...afterOf(s, target), value, row, limit: 10000, ...told, ...stillOf(s),
        ...(blank ? { blank } : {}), ...(run.resuming ? { unique: true } : {}) });
      if (over()) return null;
      if (run.pause && await pauseAtBoundary(s)) {
        if (over()) return null;
        if (returning) return checkHomeAgain;
        continue;
      }
      if (found.kind === 'moved') continue;
      if (found.kind !== 'ready') return hindrances.includes(found.why) ? found.why : 'blocked';
      if (blank) return null;
      if (clickDelay) {
        const changed = await pace(s, turn, page, target, clickDelay, progress.state().step);
        if (over() || changed) return changed;
      }
      if (!await linked(s, turn)) return null;
      if (s.page !== page) {
        if (clickDelay) return 'page-changed';
        continue;
      }
      if (run.confirmedPage) {
        const lists = await sameChoices(s, skip);
        if (over()) return null;
        if (lists === 'moved') {
          if (clickDelay) return 'page-changed';
          continue;
        }
        if (lists !== 'same') return lists === 'changed' ? 'choice-changed' : 'blocked';
        const url = s.origin === practicePage.origin ? practicePage.href : (await chrome.tabs.get(s.tabId)).url;
        if (over()) return null;
        if (s.page !== run.confirmedPage || url !== s.plan.url) return 'page-changed';
      }
      // A request during preparation or click pacing must stop before the act.
      // Prepare again after resuming because the target may have changed.
      if (run.pause && await pauseAtBoundary(s)) {
        if (over()) return null;
        if (returning) return checkHomeAgain;
        continue;
      }
      if (!progress.issue(op.kind !== 'scroll')) return 'unknown';
      if (mark) keepLines(s, { lines: [], ...found });
      if (op.kind === 'input') {
        run.typed.set(target.mark, { target, value });
        run.page = page;
      }
      const before = afterOf(s, target), takeBack = op.kind === 'click' && s.plan ? noteClick(s.plan, target, returning) : null;
      const values = s.plan && !returning && op.kind !== 'scroll' && !run.searched ? rowValues(s) : [];
      const done = await ask(s, { action: 'act', target, ...before, value, row, ...told, ...(clickDelay ? { paced: true } : {}),
        ...(values.length ? { values } : {}), ...(s.plan && run.sure ? { look: true } : {}), ...stillOf(s) });
      if (over()) return null;
      // Only the page's own word that nothing was done allows this step to be sent again.
      if (done.kind === 'notyet') {
        progress.notDone();
        takeBack?.();
        if (run.resuming) return hindrances.includes(done.why) ? done.why : 'changed';
        if (target.dialog !== undefined && ['many', 'changed'].includes(done.why)) return done.why;
        if (clickDelay) return done.why === 'page-changed' ? done.why : 'pace-changed';
        if (op.kind === 'input') run.typed.delete(target.mark);
        continue;
      }
      run.confirmedPage = null;
      // The first click after an input is what searches. Until then what is there is not what was found (#121).
      if (op.kind === 'input') run.typedOnce = true;
      if (op.kind === 'click') { run.searched ||= run.typedOnce; run.still = null; }
      // After a click the page may empty its form.
      if (op.kind === 'click') run.typed.clear();
      if (op.kind === 'click' && done.kind === 'confirm-dismissed') {
        if (s.plan) s.plan.last = null; // Nothing is on its way.
        return 'confirm-dismissed';
      }
      // On navigation, carry on only when the page acknowledged the click itself.
      if (op.kind === 'input' && ['moved', 'leaving'].includes(done.kind)) {
        if (done.kind === 'leaving') await leaving(s, turn, page);
        return over() ? null : held(s, turn, target.mark);
      }
      if (done.kind === 'moved') {
        if (op.kind !== 'click' || done.clicked) return null;
        // Another site, or a page that does not load, ends the run whatever the user chose.
        return await linked(s, turn) ? 'unknown' : null;
      }
      if (done.kind !== 'done') return done.kind === 'reverted' ? 'reverted' : 'unknown';
      s.run.reshaped += count(done.reshaped, 30);
      return null;
    }
    return 'blocked';
  }
  // ---- The value of the row (#121) ----
  const valueSteps = ({ steps }) => steps.filter(op => op.mode === 'value');
  const valueNow = ({ plan, run }, op) => valueForm(plan.rows[run.position - 1].get(op.column));
  const rowValues = s => valueSteps(s.plan).map(op => valueNow(s, op));
  // From the wait to the next click the value must stay: the user may pause there, and a late answer may come.
  const stillOf = ({ page, run }) => !run.still ? {} : { still: run.still.value, ...(run.still.page === page ? { known: run.still.known } : {}) };
  // Waits until the page shows the value of this row, and not only where it did before the row searched for it: that may
  // be the row before, another one of the same name, or a list of all.
  async function valueStep(s, turn, op) {
    const { plan, run } = s, value = valueNow(s, op), row = plan.rows[run.position - 1];
    if (!run.sure && !run.before) return 'same'; // Nothing of this row was done.
    const at = valueSteps(plan).indexOf(op), first = !run.sure;
    // The same thing as in the row before: all that is typed until here, and the value. Where nothing is typed, nothing
    // tells it from another one of the same name.
    const typed = plan.steps.slice(0, plan.steps.indexOf(op)).filter(x => x.kind === 'input');
    const thing = typed.length ? JSON.stringify([...typed, op].map(x => row.get(x.column))) : null;
    const known = () => {
      if (!first || run.before.page !== s.page) return undefined;
      const there = run.before.lines[at].slice();
      if (thing === null || plan.thing !== thing) return there;
      // Then the lines that showed it there are right, but only if all of them are there yet, each as often as it was. A
      // list may still have the value where the page has gone on to something else.
      const others = there.slice();
      for (const line of plan.sureThen.get(at) ?? []) {
        const i = others.indexOf(line);
        if (i < 0) return there;
        others.splice(i, 1);
      }
      return others;
    };
    let left;
    const code = await watch(s, turn, op.seconds, 'text', () => ({ action: 'watch', mode: 'value', value, first, known: known() }),
      found => { left = found.known; });
    if (code || !live.has(s) || s.turn !== turn) return code;
    if (first) {
      for (const label of plan.clicked.keys()) plan.told.add(label); // As for a text. Between two rows it tells nothing.
      plan.thing = thing;
      run.sure = true;
    }
    run.still = { at, value, page: s.page, known: Array.isArray(left) ? left.filter(Number.isSafeInteger) : undefined };
    return null;
  }
  // Waits for a text, also on the pages that follow, or for some seconds.
  async function waitStep(s, turn, op) {
    if (op.mode === 'seconds') {
      const end = Date.now() + op.seconds * 1000;
      for (let left = op.seconds * 1000; left > 0 && live.has(s) && s.turn === turn; left = end - Date.now()) {
        note(s, 'seconds', left);
        await sleep(Math.min(left, 1000));
      }
      return null;
    }
    if (op.mode === 'value') return valueStep(s, turn, op);
    const code = await watch(s, turn, op.seconds, 'text', () => ({ action: 'watch', mode: op.mode, text: op.text }));
    // The text that the user named is there. It may be on the former screen too, so the clicks are not forgotten:
    // the page only needs less to tell that their screens are over (#108).
    if (!code && op.mode === 'appear' && live.has(s) && s.turn === turn) {
      for (const label of s.plan.clicked.keys()) s.plan.told.add(label);
      lastOver(s);
    }
    return code;
  }
  // After the last step: the text that tells a success, and only if it is new for this row.
  const succeeded = (s, turn, mark) => watch(s, turn, s.plan.markSeconds, 'mark', () => ({ action: 'mark', mark, lines: s.run.lines }));
  // came: gets the answer that ended the wait.
  async function watch(s, turn, seconds, why, command, came = () => {}) {
    const over = () => !live.has(s) || s.turn !== turn;
    for (let limit = seconds * 1000, tries = 0; tries < 100; tries++) {
      if (!await linked(s, turn)) return null;
      note(s, why, limit);
      const from = Date.now();
      s.heard = null;
      const found = await ask(s, { ...command(), row: s.run.position, limit });
      if (over()) return null;
      if (found.kind === 'ready') { came(found); return null; }
      if (found.kind !== 'moved') return ['stale', 'same'].includes(found.why) ? found.why : why;
      // Goes on from what the page told last. The time it stood still does not count, as there.
      limit = Math.max(0, s.heard ? s.heard.left - Math.min(Date.now() - s.heard.at, 2000) : limit - (Date.now() - from));
    }
    return why;
  }

  // ---- Between two rows ----
  // home: how the user lets the first page come back. button: the slot of a button or link
  // of the page; open: the address of the first page is opened again.
  const homeValid = (s, home) => home.how === 'open' ||
    (home.how === 'button' && pickValid(home.back, 'click') && s.targets.get(keyOf(home.back, 'click'))?.role === 'click');
  // How long the page may take to move on after the last click of a row, before the way back is used, or the next row
  // begins where it was already possible before that click (#116). Approved as a limit, not measured.
  const leaveTime = 5000;
  // That click, for the page to tell whether its screen is still shown. Not once something told that it is over, and
  // only one time: also after a pause.
  function lastOf(s, { first, back }, home) {
    const { last } = s.plan ?? {};
    if (!last?.seen || last.over) return null;
    const { target: { screen }, seen, waited } = last, there = target => seen.there.includes(target.mark);
    return { last: { ...(screen ? { screen } : {}), was: seen.screen, first: there(first), back: Boolean(home && (!back || there(back))) },
      grace: waited ? 0 : leaveTime };
  }
  // Waits for the first target, or for the button that leads back to it. "first", "back",
  // "many", the code of a former screen that stayed (#108, #116), or null if neither came.
  const isFormer = code => Boolean(code?.startsWith('former-'));
  async function seek(s, turn, command, home = null) {
    const before = lastOf(s, command, home);
    for (let tries = 0; tries < 30; tries++) {
      if (!await linked(s, turn)) return null;
      const limit = 10000 + (before?.grace ?? 0);
      s.heard = null;
      const found = await ask(s, { action: 'home', back: null, stay: 0, patience: 10000, ...command, ...before, ...afterOf(s, command.first), row: s.run.position, limit });
      if (!live.has(s) || s.turn !== turn) return null;
      if (found.kind === 'moved') { // Another document has only what is left of that time.
        if (before && s.heard) before.grace = Math.max(0, before.grace - (limit - s.heard.left) - Math.min(Date.now() - s.heard.at, 2000));
        continue;
      }
      if (before) s.plan.last.waited = true;
      if (command.unique && found.kind === 'stuck' && found.why === 'many') return 'many';
      if (found.kind === 'stuck' && isFormer(found.why)) return found.why;
      return found.kind !== 'ready' ? null : found.at === 'back' ? 'back' : 'first';
    }
    return null;
  }
  // Makes sure that the first target can be used. Returns why not, or null. The button is
  // pressed like any other target: once, and never again when its answer is lost.
  async function goHome(s, turn, first, home, stay) {
    const over = () => !live.has(s) || s.turn !== turn;
    const back = home?.how === 'button' ? s.targets.get(keyOf(home.back, 'click')) : null;
    for (;;) {
      const at = await seek(s, turn, { first, back, stay, ...(home?.how === 'open' ? { patience: 1000 } : {}),
        ...(s.run.resuming ? { unique: true } : {}) }, home);
      if (over()) return null;
      if (at !== 'first' && home?.how === 'open' && (!s.start || !await linked(s, turn))) return over() ? null : 'lost';
      if (s.run.pause) {
        await pauseAtBoundary(s);
        if (over()) return null;
        continue;
      }
      if (at === 'first') return null;
      if (at === 'many') return 'many';
      if (!home) return isFormer(at) ? at : 'lost';
      if (home.how === 'button') {
        if (at !== 'back') return at === 'former-back' ? at : 'back';
        const code = await perform(s, turn, { kind: 'click', target: home.back }, undefined, createStepRun(1), { returning: true });
        if (over()) return null;
        // The user may have brought back the first target while paused.
        if (code === checkHomeAgain) continue;
        if (code) return 'back';
      } else {
        await chrome.tabs.update(s.tabId, { url: s.start });
        if (over()) return null;
        if (s.plan) s.plan.last = null; // As after the button.
      }
      const arrived = await seek(s, turn, { first, ...(s.run.resuming ? { unique: true } : {}) });
      if (arrived === 'many' || isFormer(arrived)) return arrived;
      return over() || arrived === 'first' ? null : 'lost';
    }
  }
  // Tries the way back that the user has just chosen, right on the page after a row.
  async function tryHome(s, { home, first }) {
    const turn = ++s.turn, target = s.targets.get(keyOf(first?.target, first?.role));
    if (!target || !homeValid(s, home)) return finish(s, 'context');
    s.stage = 'running';
    s.noted = s.undo = null;
    s.run = { position: 0, progress: createStepRun(1), reshaped: 0, home: true, testingHome: true, typed: new Map(), page: null, lines: null };
    let code;
    try { code = await goHome(s, turn, target, home, 0); }
    catch (err) {
      if (!live.has(s) || s.turn !== turn) return;
      if (!['elsewhere', 'loading'].includes(err?.message)) return finish(s, stopCode(err));
      code = err.message;
    }
    if (!live.has(s) || s.turn !== turn) return;
    settings(s);
    tell(s, { kind: 'home', code });
  }
  // What was shown before a click of the former row tells nothing about the steps of this one.
  function forgetSeen({ plan }) {
    plan.last = null;
    for (const click of plan.clicked.values()) click.seen = null;
  }
  // The values of one row, where the check before the run could not see the fields.
  async function unfit(s, turn, position, keepBlank) {
    const { steps, rows } = s.plan, row = rows[position - 1];
    for (let tries = 0; tries < 30; tries++) {
      if (!await linked(s, turn)) return 0;
      const found = await ask(s, { action: 'check', rows: 1, home: true, steps: steps.map(op => ({ target: targetOf(s, op) ?? null,
        ...(op.kind === 'input' ? { values: [keepBlank && row.get(op.column)==='' ? '' : inputCell(op,row) ?? ''] } : {}) })) });
      if (found.kind === 'moved') continue;
      const bad = found.kind === 'refused' && found.code === 'value' ? found : found.bad?.[0];
      return bad ? count(keepBlank ? bad.filled ?? bad.step : bad.step, steps.length) : 0;
    }
    return 0;
  }
  // One row of the checked plan, step by step. The panel decides which row comes next.
  // onward: when the row ends on the way, the next one may still come; nothing is done again.
  // keepBlank: an empty cell writes nothing, and the field keeps what it holds.
  async function runRow(s, position, { onward, keepBlank, speed, resumed }) {
    const turn = ++s.turn, { steps, rows, home, away, mark, begun, page, url } = s.plan, progress = createStepRun(steps.length);
    const isBlank = op => keepBlank && op.kind === 'input' && rows[position - 1].get(op.column) === '';
    // The last step that operates the page. Only what is shown after it can tell a success.
    const last = steps.findLastIndex(op => ['input', 'click'].includes(op.kind) && !isBlank(op));
    s.stage = 'running';
    s.noted = null;
    const run = s.run = { position, progress, reshaped: 0, home: false, typed: new Map(), page: null, lines: null, resuming: resumed };
    if (!begun) s.plan.delay = speed === 'slow' ? 1500 : speed === 'normal' ? 500 : 0;
    const delay = s.plan.delay;
    Object.assign(s.plan, { begun: true, sureThen: s.plan.sureNow, sureNow: new Map() });
    const over = () => !live.has(s) || s.turn !== turn;
    // Nothing of this row was done: it is passed over, and the next one may come.
    const pass = step => {
      s.stage = 'ready';
      s.position = position + 1;
      s.run = null;
      tell(s, { kind: 'skipped', position, step });
    };
    const ended = code => {
      const { step, done, touched, unsure } = progress.state();
      if (run.resuming || !onward || !(touched || unsure)) return stopped(s, code);
      s.stage = 'ready';
      s.position = position + 1;
      s.run = null;
      tell(s, { kind: 'review', code, position, step, done, touched, unsure });
    };
    try {
      if (steps.some(op=>{
        if (!op.mapping || isBlank(op)) return false;
        const value=inputCell(op,rows[position-1]);
        return value===null || (op.available && !op.available.has(value.option));
      }))
        return stopped(s,'value');
      if (!begun) {
        if (!await linked(s, turn)) return;
        const currentUrl = s.origin === practicePage.origin ? practicePage.href : (await chrome.tabs.get(s.tabId)).url;
        if (over()) return;
        if (s.page !== page || currentUrl !== url) return stopped(s, 'page-changed');
        if (!away) s.run.confirmedPage = page;
      }
      const first = steps.find(op => targetOf(s, op));
      if ((begun || away) && first) {
        s.run.home = true;
        // Where a way back is needed, the page may still be about to move on.
        const code = await goHome(s, turn, targetOf(s, first), home, begun && home ? 1500 : 0);
        if (over()) return;
        if (code) return stopped(s, code);
        s.run.home = false;
        forgetSeen(s);
        if (away) {
          const step = await unfit(s, turn, position, keepBlank);
          if (over()) return;
          if (step) return pass(step);
        }
      }
      const radios=steps.flatMap((op,i)=>op.mapping?.kind==='radio' && !isBlank(op)
        ? [{step:i+1,target:targetOf(s,op),confirmed:!away && !!op.available,value:inputCell(op,rows[position-1])}] : []);
      if (radios.length) {
        const result=await ask(s,{action:'radio-check',fields:radios});
        if (over()) return;
        if (result.kind!=='radio-check') return stopped(s,'page-changed');
        if (!Number.isInteger(result.step) || (result.step!==0 && !radios.some(x=>x.step===result.step)))
          return stopped(s,'context');
        if (result.step) return pass(result.step);
      }
      while (progress.current() !== null) {
        if (run.pause) {
          await pauseAtBoundary(s);
          if (over()) return;
        }
        const at = progress.current(), op = steps[at];
        const code = op.kind === 'wait' ? await waitStep(s, turn, op) :
          await perform(s, turn, op, inputCell(op,rows[position - 1]), progress, { mark: at === last ? mark : null,
            blank: isBlank(op), skip: isBlank, clickDelay: op.kind === 'click' ? delay : 0 });
        if (over()) return;
        const { touched, unsure, step } = progress.state();
        if (code === 'value' && !touched && !unsure) return pass(step);
        if (code) return ended(code);
        progress.finish();
        if (op.kind !== 'wait' && !isBlank(op)) run.resuming = false;
        if (delay && op.kind === 'input' && !isBlank(op)) {
          const changed = await pace(s, turn, s.run.page, targetOf(s, op), delay, step);
          if (over()) return;
          if (changed) return ended(changed);
        }
      }
      let code = await held(s, turn);
      if (!code && mark && !over()) {
        if (run.pause) await pauseAtBoundary(s);
        if (!over()) code = await succeeded(s, turn, mark);
        if (!over() && !code) lastOver(s);
      }
      if (over()) return;
      if (code) return ended(code);
    } catch (err) {
      if (over()) return;
      return ['elsewhere', 'loading'].includes(err?.message) ? stopped(s, err.message) : finish(s, stopCode(err));
    }
    s.stage = 'ready';
    s.position = position + 1;
    const { reshaped } = s.run;
    s.run = null;
    tell(s, { kind: 'filled', position, changed: Math.min(reshaped, 30), ...(mark ? { success: true } : {}) });
  }
  // The row ends here and is never started again by itself. The targets stay.
  function stopped(s, code) {
    const { position, progress, home } = s.run, at = progress.state();
    settings(s);
    tell(s, { kind: 'stopped', code, position, step: home ? 0 : at.step, done: at.done, touched: at.touched, unsure: at.unsure });
  }

  // Saved steps: their targets, as they were kept. Nothing is chosen, written or run by this.
  function takeIn(s, { origin, path, targets }) {
    if (!Array.isArray(targets) || !targets.length || targets.length > 30) return false;
    for (const { role, target, mark, clue } of targets) {
      const key = keyOf(target, role);
      if (!pickValid(target, role) || !markValid(mark) || !clueValid(clue, role) || s.targets.has(key) || s.unnamed.has(mark)) return false;
      s.targets.set(key, { mark, ...clueOf(clue) });
      s.unnamed.add(mark);
    }
    s.start = pageAddress(origin, path);
    return true;
  }
  function openWorkerPort(s, name) {
    if (typeof name !== 'string' || !/^combo-web-worker:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(name)) throw Error('connection');
    const port = s.workerPort = chrome.runtime.connect({ name });
    // The panel proves it received the matching worker port before any target is
    // offered. The existing initial connection deadline covers this exchange.
    return new Promise(ready => {
      s.workerPortReady = ready;
      port.onMessage.addListener(message => {
        if (message !== 'ready' || s.workerPort !== port || !s.workerPortReady) return;
        s.workerPortReady = null;
        ready(true);
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (s.workerPort !== port) return;
        s.workerPort = null;
        finish(s, 'connection');
      });
    });
  }
  async function bind(s, m) {
    const { target: slot, mark } = m, role = m.role ?? 'input', again = m.action === 'restore';
    if (!(again ? takeIn(s, m) : pickValid(slot, role))) throw Error('context');
    const own = await panelScope.verify(s.port.sender).catch(err => {
      throw Error(panelCodes.includes(err?.message) ? err.message : 'panel');
    });
    if (!live.has(s)) throw Error('context');
    s.windowId = own.windowId;
    s.panelDocument = own.documentId;
    s.tabId = own.tabId;
    const { origin, pathname } = await target(s.tabId).catch(err => { throw Error(err?.message === 'permission' ? 'permission' : 'tab'); });
    if (!live.has(s) || [...live].some(other => other !== s && other.tabId === s.tabId)) throw Error('context');
    if (again && origin !== m.origin) throw Error('tab');
    s.origin = origin;
    if (!await openWorkerPort(s, m.workerPort) || !live.has(s)) return;
    await attach(s).catch(() => { throw Error('connection'); });
    if (!live.has(s)) return;
    clearTimeout(s.timer);
    tell(s, { kind: 'bound', origin, path: pathname });
    if (again) {
      s.stage = 'mapping';
      return void restore(s); // The page may have moved on meanwhile.
    }
    await select(s, { target: slot, role, mark });
  }
  function connect(port) {
    if (port.name !== 'combo-web-panel') return false;
    if (port.sender?.id !== chrome.runtime.id || !panelScope.isScopedUrl(port.sender.url)) {
      port.disconnect();
      return true;
    }
    const s = { port, stage: 'initial', origin: null, page: null, attaching: null, restoring: false,
      // One target slot per step: the clues to find it again. In memory only.
      targets: new Map(), numbers: [], unnamed: new Set(), pick: null, undo: null, plan: null, run: null, position: 1, start: null,
      turn: 0, serial: 0, asked: null, quiet: 0, noted: null, heard: null };
    live.add(s);
    keepAwake();
    // Only until the first page is connected. Waiting for the user has no limit.
    s.timer = setTimeout(() => finish(s, 'timeout'), 10000);
    port.onDisconnect.addListener(() => finish(s, 'context', false));
    port.onMessage.addListener(async m => {
      if (!live.has(s)) return;
      const role = m?.role ?? 'input';
      try {
        if (m?.action === 'bind' && s.stage === 'initial') {
          if (!markValid(m.mark)) throw Error('context');
          takeNumbers(s, m.numbers);
          s.stage = 'binding';
          await bind(s, m);
        } else if (m?.action === 'restore' && s.stage === 'initial') {
          takeNumbers(s, m.numbers);
          s.stage = 'binding';
          await bind(s, m);
        } else if (m?.action==='radio-options' && ['mapping','ready'].includes(s.stage)) {
          const target=s.targets.get(keyOf(m.target,'input'));
          if (target?.type!=='radio' || target.mark!==m.mark || !Number.isSafeInteger(m.ticket)) return;
          if (!s.page) return tell(s,{kind:'radio-options',ticket:m.ticket,mark:m.mark,labels:null});
          s.optionRequests??=new Map();
          s.optionRequests.set(m.mark,{target,slot:m.target,page:s.page,ticket:m.ticket,stage:s.stage});
          const op=s.plan?.steps.find(x=>x.kind==='input' && x.target===m.target);
          const keys=s.stage==='ready'?op?.mapping?.entries.filter(e=>e.action==='choose').map(e=>e.option)??[]:null;
          post(s,{action:'radio-options',ticket:m.ticket,target,keys});
        } else if (m?.action === 'numbers' && s.stage !== 'initial') {
          takeNumbers(s, m.numbers);
        } else if (m?.action === 'select' && s.stage === 'mapping' &&
            pickValid(m.target, role) && keepValid(m.keep) && markValid(m.mark) && (m.back === undefined || markValid(m.back))) {
          const key = keyOf(m.target, role);
          retain(s, m.keep);
          if (s.targets.has(key) !== m.repick || (!m.repick && s.targets.size >= 30) ||
              [...s.targets].some(([other, { mark }]) => other !== key && mark === m.mark)) throw Error('context');
          await select(s, { target: m.target, role, mark: m.mark, alone: m.alone === true, back: m.back });
        } else if (m?.action === 'keep' && s.stage === 'mapping' && keepValid(m.keep)) {
          s.undo = null;
          retain(s, m.keep);
        } else if (m?.action === 'cancel-pick' && ['selecting', 'mapping'].includes(s.stage)) {
          cancelPick(s);
        } else if (m?.action === 'workflow' && s.stage === 'mapping') {
          await check(s, m);
        } else if (m?.action === 'home' && s.stage === 'mapping') {
          await tryHome(s, m);
        } else if (m?.action === 'reset' && ['preflight', 'ready', 'mapping'].includes(s.stage)) {
          settings(s);
          tell(s, { kind: 'reset' });
        } else if (m?.action === 'fill' && s.stage === 'ready' && Number.isSafeInteger(m.position) &&
            m.position >= s.position && m.position <= s.plan.rows.length) { // Rows may be passed over, never repeated.
          await runRow(s, m.position, { onward: m.onward === true, keepBlank: m.keepBlank === true, speed: m.speed, resumed: m.resumed === true });
        } else if (m?.action === 'pause') {
          // The row may already have finished. The panel then waits before fill.
          if (s.stage === 'running' && !s.run.testingHome) s.run.pause ??= true;
        } else if (m?.action === 'resume') {
          if (s.stage === 'running') releasePause(s);
        } else if (m?.action === 'halt') {
          if (s.stage === 'running') stopped(s, 'cancel');
          else if (s.stage === 'ready') {
            // A row result may already be on its way to the panel. Drop the
            // plan after that result and acknowledge the stop on the same port.
            settings(s);
            tell(s, { kind: 'reset' });
          }
        } else finish(s, 'context');
      } catch (err) {
        finish(s, stopCode(err));
      }
    });
    return true;
  }
  // A page that moves on is noticed by its connection. These events say when to look again
  // after another site was shown or a page did not load.
  chrome.tabs.onUpdated.addListener((id, change) => {
    for (const s of live) if (s.tabId === id) {
      if (change.discarded) finish(s, 'context');
      else void restore(s);
    }
  });
  chrome.tabs.onDetached.addListener(id => { for (const s of live) if (s.tabId === id) finish(s,'context'); });
  chrome.tabs.onRemoved.addListener(id => { for (const s of live) if (s.tabId === id) finish(s, 'context'); });
  chrome.permissions.onRemoved.addListener(() => { for (const s of live) finish(s, 'permission'); });
  return Object.freeze({ connect, active: () => live.size > 0 });
}
