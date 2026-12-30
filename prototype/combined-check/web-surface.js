(() => {
  if (window !== top || globalThis.csvbroinComboWebSurface) return;
  globalThis.csvbroinComboWebSurface = true;
  /* COMBO_PURE_MODULES */
  // ---- Finding a target by its clues ----
  // The worker keeps the clues { role, type, id, name, label, form, heading, buttons, place, dialog, screen, beside, kin } and
  // sends them with every command, so an element that was built again, or is on the next page, is
  // found again. label and heading are numbers made from the words (wordsNumber), 0 for none.
  // DESIGN.md tells what each one means, in which order they count, and what stops.
  function typeOf(el, role) {
    if (role === 'scroll') return el.tagName;
    // Links and buttons that send a form are ordinary click targets; reset buttons are not.
    if (role === 'click') return el.tagName === 'A' ? 'A' : ['BUTTON', 'INPUT'].includes(el.tagName) && ['button', 'submit'].includes(el.type) ?
      el.tagName + ':' + el.type : null;
    if (el instanceof HTMLInputElement) return isInputType(el.type) ? el.type : null;
    if (el instanceof HTMLTextAreaElement) return 'textarea';
    if (el instanceof HTMLSelectElement && !el.multiple && el.type === 'select-one') return 'select';
    return null;
  }
  // What is written on a button, to tell "next" from "send". Not shown anywhere.
  const captionOf = el => String((el.tagName === 'INPUT' ? el.value : el.textContent) ?? '').replace(/\s+/g, ' ').trim().slice(0, 256);
  // Shown to the user, wherever the page is scrolled to.
  function visible(el) {
    if (!el.getClientRects().length || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }
  // What the user sees and presses of a checkbox or radio button: itself, or else its label.
  // Many pages hide the real one (one pixel, or far outside the page) and draw another in the label.
  const faceOf = el => [el, ...Array.from(el.labels ?? [])].find(node => {
    if (!visible(node)) return false;
    const r = node.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.right + (window.scrollX || 0) > 0 && r.bottom + (window.scrollY || 0) > 0;
  }) ?? null;
  // Something the user could operate now.
  function usable(el, role) {
    if (!el.isConnected || el.getRootNode() !== document) return false;
    if (role !== 'input') return el.getClientRects().length > 0 && !el.closest('[hidden],[inert],[contenteditable=true],dialog') &&
      getComputedStyle(el).visibility === 'visible' && !el.matches(':disabled,[aria-disabled=true]');
    if (isPressed(el.type)) return !el.matches(':disabled') && !el.closest('[inert]') && Boolean(faceOf(el));
    return !el.matches(':disabled, [readonly]') && visible(el);
  }
  // ---- What was beside the chosen one (#115) ----
  // The others that were called the same when a target was chosen, as numbers of their ids (0: none), are kept in
  // "beside". They count only where the id of the target is gone and one is left: that one may be another of them.
  const besideMost = 256; // As web-plans.mjs takes them in.
  const besideOf = keys => keys.map(wordsNumber).sort((a, b) => a - b).slice(0, besideMost);
  const wasBeside = (beside, key) => Boolean(key && beside?.includes(wordsNumber(key)));
  // Fewer than then: the chosen one may be what is gone.
  const fewer = (beside, count) => Boolean(beside && count <= beside.length);
  // ---- Radio buttons ----
  // A group is one target: the buttons with the same name in the same form. Each has an id of
  // its own, so ids are not used. Its first button stands for the group.
  const formKey = form => !form ? '' : form.getAttribute('id') ? '#' + form.getAttribute('id') :
    form.getAttribute('name') ? '@' + form.getAttribute('name') : '?';
  function groupsOf(name) {
    const groups = new Map();
    for (const el of document.getElementsByName(name)) if (typeOf(el, 'input') === 'radio') groups.set(el.form, [...(groups.get(el.form) ?? []), el]);
    return [...groups.values()];
  }
  function groupOf({ name, form, buttons, beside }, view, others) {
    const all = groupsOf(name), keyOf = options => formKey(options[0].form);
    let own = all.filter(options => keyOf(options) === form), moved = false;
    if (!own.length && form.startsWith('#')) {
      // The form may have got another id. Then no other group of this name may be on the page,
      // also not one of another target: what those leave over may be another group (#107).
      const rest = all.filter(options => !others.some(other => other.type === 'radio' && other.name === name && other.form === keyOf(options)));
      if (rest.some(options => keyOf(options).startsWith('#') && view.buttonsOf(options[0]) === buttons)) own = rest;
      if (own.length === 1 && all.length > 1) return { why: 'many', loose: true };
      if (own.length === 1 && wasBeside(beside, keyOf(own[0]))) return { why: 'missing' };
      if (own.length === 1 && fewer(beside, all.length)) return { why: 'many', loose: true };
      moved = true;
    }
    if (own.length !== 1) return { why: own.length ? 'many' : 'missing' };
    const [options] = own, found = { el: options[0], options, words: wordsOf(options, view), moved };
    return options.some(option => usable(option, 'input')) ? found : { ...found, why: 'blocked' };
  }
  // What is written beside each radio button of a group: its label. Where no button has one, the
  // text next to it, if the same rule tells for the whole group which text belongs to which.
  function wordsOf(options, view) {
    const bound = new Map(options.map(option => {
      const all = new Set(Array.from(option.labels ?? [], label => foldText(plainText(label).join(''))).filter(Boolean));
      return [option, all.size === 1 ? [...all][0] : all.size ? null : ''];
    }));
    const own = [...bound.values()].some(words => words !== '') ? bound : view.reader().wordsBeside(options) ?? bound;
    return option => own.get(option) ?? '';
  }
  // Buttons and links without an id: of the same kind, with exactly the same words. Those that
  // are not shown count too, so that another one is never taken for the chosen one.
  const worded = (type, label, root = document) => Array.from(root.querySelectorAll(type.split(':')[0].toLowerCase()))
    .filter(el => typeOf(el, 'click') === type && wordsNumber(captionOf(el)) === label);
  const dialogs = 'dialog,[role=dialog],[role=alertdialog]';
  function dialogNumber(dialog) {
    const labels = (dialog.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/).filter(Boolean);
    const named = labels.map(id => {
      const found = document.querySelectorAll('#' + CSS.escape(id));
      return found.length === 1 ? plainText(found[0]).join('') : '';
    }).join(' ').trim();
    const heading = Array.from(dialog.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]'))
      .find(el => el.closest(dialogs) === dialog);
    const title = named || dialog.getAttribute('aria-label') || plainText(heading).join('');
    // A site can show different messages with the same title in one dialog element.
    const body = shownText(dialog, dialog.childNodes, dialogTextRules);
    const fold = text => text.replace(/\s+/g, ' ').trim();
    return wordsNumber(JSON.stringify([dialog.tagName === 'DIALOG' ? 'dialog' : dialog.getAttribute('role'), dialog.id, fold(title), fold(body)]));
  }
  function dialogButton({ dialog, type, id, label }) {
    const scopes = Array.from(document.querySelectorAll(dialogs)).filter(el => dialogNumber(el) === dialog);
    if (scopes.length !== 1) return { why: scopes.length ? 'many' : 'missing' };
    const [scope] = scopes;
    const matches = (id ? Array.from(scope.querySelectorAll('#' + CSS.escape(id))) : worded(type, label, scope))
      .filter(el => el.closest(dialogs) === scope);
    if (matches.length !== 1) return { why: matches.length ? 'many' : 'missing' };
    const [el] = matches;
    if (typeOf(el, 'click') !== type || wordsNumber(captionOf(el)) !== label) return { why: 'changed' };
    if ((scope.tagName === 'DIALOG' && !scope.hasAttribute('open')) ||
        !visible(el) || el.closest('[contenteditable=true]') || el.matches(':disabled,[aria-disabled=true]')) return { el, why: 'blocked' };
    return { el };
  }
  // One look at the page, for as many targets as are looked for at once. What it reads is read
  // only when a target needs it, and only once. Never kept after the page could have changed.
  function pageView() {
    const once = make => { let made; return () => (made ??= { it: make() }).it; };
    const fields = once(() => Array.from(document.querySelectorAll('input,select,textarea')).filter(isField));
    const reader = once(() => createPageReader(fields(), id => document.getElementById(id), document.querySelectorAll('label')));
    const pressable = once(() => Array.from(document.querySelectorAll('button,input')).filter(el => typeOf(el, 'click')));
    const groups = once(() => {
      const all = new Map();
      for (const el of pressable()) {
        const form = el.form ?? null;
        if (all.has(form)) all.get(form).push(el); else all.set(form, [el]);
      }
      return new Map([...all].map(([form, list]) => {
        const sends = list.filter(el => el.type === 'submit');
        return [form, numberOf([...new Set((sends.length ? sends : list).map(captionOf))].sort().join('\n'))];
      }));
    });
    const page = once(() => numberOf([document.title ?? '', pressable().filter(el => el.type === 'submit').map(captionOf).join('\n'),
      reader().makeOf(document.body)].join('\n\n')));
    const alike = type => fields().filter(el => typeOf(el, 'input') === type);
    // What the user sees of this screen, as numbers: the fields, the headings, the title and the words of the
    // buttons. A digit in a heading or title is like any other: many of them count something.
    const traits = once(() => {
      const all = new Set(), add = (...parts) => all.add(numberOf(parts.join('\n')));
      const { shown } = waitTextRules, words = text => foldText(text).replace(/[0-9０-９]+/g, '#');
      for (const el of fields().filter(shown)) {
        const type = typeOf(el, 'input') ?? el.type, name = el.getAttribute('name'), heading = reader().headingOf(el);
        if (name) add('name', type, name);
        if (heading) add('field', type, heading);
      }
      for (const el of document.querySelectorAll('h1,h2,h3')) if (shown(el)) add('heading', words(el.textContent));
      for (const el of pressable()) if (shown(el)) add('button', captionOf(el));
      return all.add(numberOf('title\n' + words(document.title ?? '')));
    });
    return { reader, alike,
      shows: trait => traits().has(trait),
      // All of it, for the next steps of this run; and whether there is nothing now that was not there then.
      traits: () => [...traits()],
      nothingNew(was) {
        const before = new Set(was);
        return before.size > 0 && [...traits()].every(trait => before.has(trait));
      },
      // Whether it is as it was then: all of that is still there, or nothing is new.
      asBefore(was) { return was.every(trait => traits().has(trait)) || this.nothingNew(was); },
      // The screen as it is kept with a step that is chosen on it.
      screen: () => [...traits()].sort((a, b) => a - b).slice(0, screenMost),
      // What the buttons of the same form say, as a number: those that send it, or else all. It
      // tells a form to search from one to register where the fields are called the same.
      buttonsOf: el => groups().get(el.form ?? null) ?? 0,
      placeOf(el, type) {
        const all = alike(type);
        return { at: all.indexOf(el) + 1, of: all.length, page: page() };
      },
      // Only while every field of the page, and what is written between them, is as it was.
      at(place, type) {
        const all = alike(type);
        return all.length === place.of && page() === place.page ? all[place.at - 1] : undefined;
      } };
  }
  const among = (all, fits) => {
    const good = all.filter(fits);
    return good.length ? all.length > 1 ? { why: 'many' } : { el: good[0] } : { why: 'missing' };
  };
  // The fields that are called the same: by their name, or else their heading; checkboxes by both.
  const sameFields = ({ type, name, heading }, view) => view.alike(type).filter(el => (!name || el.getAttribute('name') === name) &&
    (!heading || (name && type !== 'checkbox') || wordsNumber(view.reader().headingOf(el)) === heading));
  // A field that is not found by its id: by the same name if it has one, and by its heading, or
  // else its place. Another page may have a field that is called the same, so that the buttons
  // of its form must be the same too. A field of another target is never taken, but it counts, so
  // that none is taken only because the others are spoken for (#107). Nor is one that was beside it, or
  // the last one of several (#115).
  function fieldAway({ type, id, name, heading, buttons, place, beside }, view, others) {
    const theirs = el => Boolean(id) && others.some(other => other.id && other.id === el.id);
    const called = el => wordsNumber(view.reader().headingOf(el)) === heading;
    const every = sameFields({ type, name, heading }, view);
    const all = every.filter(el => !theirs(el));
    const alone = found => !found.el ? found : every.length > 1 ? { why: 'many', loose: true } : // Loose as for a button.
      wasBeside(beside, found.el.id) ? { why: 'missing' } : fewer(beside, every.length) ? { why: 'many', loose: true } : found;
    if (heading) return alone(among(all, el => called(el) && view.buttonsOf(el) === buttons));
    const el = place && view.at(place, type);
    if (!el || !all.includes(el)) return { why: 'missing' };
    if (!name) return wasBeside(beside, el.id) ? { why: 'missing' } : { el, placed: true };
    return all.length > 1 ? { why: 'many' } : alone({ el });
  }
  // A button or link with an id that is not there: the same kind and words, beside the same buttons.
  // Every one of those words counts, also one of another target, so that none is taken only because
  // the others are spoken for. Another target's own is never taken (#97), nor one that was beside it. That there are
  // fewer now tells nothing: a list of results has as many as were found (#115).
  function buttonAway({ type, label, buttons, beside }, view, others) {
    const theirs = el => others.some(other => other.id && other.id === el.id);
    const found = among(worded(type, label), el => !theirs(el) && view.buttonsOf(el) === buttons);
    if (found.el && beside && (beside.length >= besideMost || (found.el.id ? wasBeside(beside, found.el.id) : beside.includes(0)))) return { why: 'missing' };
    return found.why === 'many' ? { ...found, loose: true } : found; // They may be on another page than the target.
  }
  // Whether a field that is found by its id is still called as it was when it was chosen (#138): 'renamed' if it is not,
  // 'shifted' if another field of its kind is called so now that was not when it was chosen. Then its number has passed on
  // to a neighbour, or the page changed its words: the id and the heading mean two fields, and nothing tells which.
  // One that was called the same all along tells nothing: in a table with a row for each article, the words of a row
  // change what its own fields are called, and those of the next row are called as before.
  function calledNow(el, { type, name, heading, beside, kin }, view) {
    if (!heading || wordsNumber(view.reader().headingOf(el)) === heading) return null;
    const known = (name ? kin : beside) ?? [], all = known.length >= besideMost; // Beyond those nobody knows.
    return !all && sameFields({ type, name: '', heading }, view).some(other => other !== el && !(other.id ? wasBeside(known, other.id) : known.includes(0))) ? 'shifted' : 'renamed';
  }
  // One element, or why there is none. Never a guess by likeness. For a group of radio buttons
  // also its options and their words. moved: it has another id now. placed: by its place only.
  // renamed: found by its id, but called otherwise now. That is only told.
  function resolve(clue, view = pageView()) {
    const { role, type, id, name, label } = clue, others = live?.targets.filter(other => other.mark !== clue.mark) ?? [];
    if (clue.dialog !== undefined) return dialogButton(clue);
    if (role === 'input' && type === 'radio') return groupOf(clue, view, others);
    let found = id ? document.querySelectorAll('#' + CSS.escape(id)) : name && !clue.heading ?
      // Many sites put a hidden field of the same name beside a checkbox.
      type === 'checkbox' ? Array.from(document.getElementsByName(name)).filter(el => typeOf(el, role) === type) : document.getElementsByName(name) :
      role === 'click' && label ? worded(type, label) : [], extra = {};
    if (!found.length && (role === 'input' ? id || !name || clue.heading : role === 'click' && id && label)) {
      const { el, placed, ...none } = (role === 'input' ? fieldAway : buttonAway)(clue, view, others);
      if (!el) return none;
      found = [el];
      extra = { ...(id ? { moved: true } : {}), ...(placed ? { placed } : {}) };
    }
    if (found.length !== 1) return { why: found.length ? 'many' : 'missing' };
    const el = found[0];
    if (typeOf(el, role) !== type || (role === 'click' && wordsNumber(captionOf(el)) !== label)) return { why: 'changed' };
    if (role === 'input' && id && !extra.moved && !clue.loosely) {
      const now = calledNow(el, clue, view);
      if (now === 'shifted') return { why: now, loose: true }; // It may be a field of another page.
      if (now) extra.renamed = true;
    }
    return usable(el, role) ? { el, ...extra } : { el, ...extra, why: 'blocked' };
  }
  // The same without what was beside the target (#115) and how it was called (#138). Those only stop what would be
  // written or pressed. Whatever looks after values and former screens must see what is left over too: for it, nothing
  // there would mean that all is well.
  const leftOver = (clue, view = pageView()) => resolve(clue.beside || clue.heading ? { ...clue, beside: undefined, loosely: true } : clue, view);
  // ---- The screen of a former step (#108) ----
  const screenMost = 256; // As web-plans.mjs takes them in.
  // What only the first of two screens had. Of a long list only the lowest numbers were kept: whether it had a
  // higher one is not known.
  const only = (a, b) => a.filter(x => !b.includes(x) && (b.length < screenMost || x < b.at(-1)));
  // After a click the page may take a while to show the next screen. Until then the target of the next step may
  // be found on the former one: the same button is pressed twice, or a field is written over.
  // Whether the screen of the step "other" is still shown and not that of "own", by what only one of the
  // two had when they were chosen. null: nothing tells them apart. undefined: an older version chose one.
  // told: a text that the user waits for has come since. Then nothing of "own" needs to be seen (a name may be
  // another one than when it was chosen), if "other" had something of its own and all of it is gone.
  // last: "other" was only clicked last, with any words (#118). Then it need not have had something of its own.
  // Both only if something is there that was not in was: all that the page showed right before the click.
  function stillOn(other, own, view, { told, last, was }) {
    if (!other.screen || !own.screen) return undefined;
    const share = list => list.length && list.filter(view.shows).length / list.length;
    const theirs = only(other.screen, own.screen), mine = only(own.screen, other.screen);
    if (!theirs.length && !mine.length) return null;
    const left = share(theirs), here = share(mine);
    if (!mine.length || here) return left > here;
    return !(last || (told && theirs.length)) || left > 0 || view.nothingNew(was);
  }
  // after: the step that was clicked last with the same words. Where nothing tells the screens apart the
  // button is pressed: one button may belong to several steps (#92).
  function formerButton(target, found, after, view) {
    if (!after || after.mark === target.mark || target.dialog !== undefined) return false;
    // Its own id tells enough, unless the former one has the same.
    if (target.id && !found.moved && (after.id !== target.id || after.type !== target.type)) return false;
    const still = stillOn(after, target, view, after);
    // Without screens: only another button that was there beside the pressed one, taken because its id is gone.
    return still === undefined ? Boolean(found.moved) && live.beside.get(target.label)?.get(found.el) === found.el.id : still === true;
  }
  const named = clue => Boolean(clue.id || clue.form?.startsWith('#'));
  // Only a field that was written before a click on this document can be one of a former screen.
  function formerField(target, found, view) {
    const { el } = found;
    if (named(target) && !found.moved) return false;
    let taken = false, gone = false;
    for (const x of live.behind.values()) {
      if (x.target.mark === target.mark || x.target.type !== target.type) continue;
      const now = leftOver(x.target, view), same = x.el === el && x.id === el.id;
      if (!same && now.el !== el) continue;
      const still = stillOn(x.target, target, view, x);
      if (still) return true;
      gone ||= still === false;
      // The screens do not tell. It is the one that was written, or was built again with the same id or value.
      const rebuilt = !x.el.isConnected && ((x.target.id && !now.moved) || (still === null && x.value && stateOf(now, target.type) === x.value));
      // Of steps without screens only those count that cannot mean one field: one has an id and the other has none.
      taken ||= Boolean(same || rebuilt) && (still === null || named(x.target) !== named(target));
    }
    return taken && !gone;
  }
  // Whether a target is found on the screen of the step that was clicked last. Its own id tells enough, except (ids) for the
  // first target of a row: that one may be on every page.
  const onLast = (target, found, last, view) => target.dialog === undefined && (last.ids || !named(target) || found.moved) &&
    stillOn(last, target, view, { last: true, was: last.was }) === true;
  // The target of the step to do now. What is still that of a former step does not count as found.
  // last: the step that was clicked last, if its page had this target too. Its same: see sameScreen in the worker.
  function due(target, { after, last } = {}, view = pageView()) {
    const found = leftOver(target, view), sure = () => target.beside || target.heading ? resolve(target, view) : found;
    if (found.why || target.role === 'scroll') return found.el ? sure() : found; // Blocked: it may be the other one too.
    if (target.role === 'click' ? formerButton(target, found, after, view) : formerField(target, found, view)) return { why: 'former-' + target.role };
    // The same thing twice (#121): all that was shown when this step was done for the row before is there again, and
    // nothing that only the screen of the click has. A next screen may be a part of the former one.
    if (last?.same?.length && last.same.every(view.shows) && !(last.screen && target.screen && only(last.screen, target.screen).some(view.shows))) return sure();
    return last && onLast(target, found, last, view) ? { why: 'former-last-' + target.role } : sure();
  }
  // Right before a click: all that the page shows, and which other targets are found on it already (#118).
  function seenNow(s, { mark }) {
    const view = pageView();
    return { screen: view.traits(), there: s.targets.filter(other => other.mark !== mark && other.role !== 'scroll' &&
      leftOver(other, view).why !== 'missing').map(other => other.mark) };
  }
  // And what the next steps must not take for theirs. was: that screen.
  function leaveBehind(s, target, { el, moved }, was) {
    for (const [mark, x] of s.written) {
      const el = again(x.target, x.el).el ?? x.el;
      if (el) s.behind.set(mark, { target: x.target, el, id: el.id, value: x.value, was });
    }
    const others = target.id && !moved && target.type !== 'A' ? Array.from(document.querySelectorAll('button,input'))
      .filter(other => other !== el && typeOf(other, 'click') && wordsNumber(captionOf(other)) === target.label) : [];
    s.beside.set(target.label, new Map(others.map(other => [other, other.id])));
  }
  // A field that is found by its place, after this page wrote into it: what the page shows
  // beside it may be different now. It is still the same one as long as it is in the page.
  function again(clue, el, find = resolve) {
    const found = find(clue);
    // It was written as the right one. What the page calls it since then does not matter, only whether the value is there.
    // instead: another element has the id now. It may be another field, with a value of its own (see lost).
    if (found.why === 'shifted') {
      const own = leftOver(clue);
      return own.el && own.el !== el ? { ...own, instead: true } : own;
    }
    return found.why === 'missing' && clue.place && el?.isConnected && typeOf(el, 'input') === clue.type ? { el } : found;
  }
  // Whether a target is looked for by its place only, here or wherever it is.
  const byPlace = (clue, found) => Boolean(found.placed || (clue?.place && !clue.id && !clue.name));
  // The ids, or keys of forms, of the others that are called the same as this one.
  function besides(el, clue, view) {
    if (clue.type === 'radio') return groupsOf(clue.name).filter(options => !options.includes(el)).map(options => formKey(options[0].form));
    const all = clue.role === 'click' ? clue.id && clue.dialog === undefined ? worded(clue.type, clue.label) : [] :
      clue.role === 'input' && clue.heading !== undefined ? sameFields(clue, view) : [];
    return all.filter(other => other !== el).map(other => other.id);
  }
  // The clues of an element the user points at, null if it cannot be a target, or only why if
  // there are several that cannot be told apart.
  function cluesOf(node, role, view = pageView()) {
    let el = role === 'click' ? node?.closest('button,input[type=button],input[type=submit],a') : node;
    if (role === 'input' && node && !typeOf(node, role)) {
      const { control } = node.closest('label') ?? {};
      if (control && isPressed(typeOf(control, role))) el = control;
    }
    if (!(el instanceof HTMLElement)) return null;
    const type = typeOf(el, role), radio = type === 'radio', id = radio ? '' : el.id, name = role === 'input' ? el.getAttribute('name') ?? '' : '';
    const label = role === 'click' ? wordsNumber(captionOf(el)) : 0;
    if (!type || (role === 'input' ? radio && !name : !id && !label)) return null;
    const clue = { role, type, id, name, label, ...(radio ? { form: formKey(el.form), buttons: view.buttonsOf(el) } : {}) };
    // A name that only one field has is enough, as is the text of a button without an id.
    const twice = type === 'checkbox' && !id && name && view.alike(type).filter(other => other.getAttribute('name') === name).length > 1;
    const dialog = role === 'click' && el.closest(dialogs);
    if (dialog) clue.dialog = dialogNumber(dialog);
    else if (role === 'click' && id) clue.buttons = view.buttonsOf(el);
    if (role === 'input' && !radio && (id || !name || twice)) {
      const heading = wordsNumber(view.reader().headingOf(el));
      if (!heading && twice) return { why: 'many' };
      Object.assign(clue, { heading, buttons: view.buttonsOf(el) }, heading ? {} : { place: view.placeOf(el, type) });
    }
    const others = besides(el, clue, view);
    if (others.length) clue.beside = besideOf(others);
    // With a name those are the fields of that name. Which ones have its heading is kept too (#138).
    const kin = id && name && clue.heading ? sameFields({ type, name: '', heading: clue.heading }, view).filter(other => other !== el) : [];
    if (kin.length) clue.kin = besideOf(kin.map(other => other.id));
    const now = resolve(clue, view);
    if (now.why === 'many') return { why: 'many' };
    if (now.why || (radio ? !now.options.includes(el) || !now.options.some(now.words) : now.el !== el)) return null;
    return { el: now.el, faces: facesOf(now), clue };
  }
  // Where a target is seen on the page: for a group of radio buttons, all of them.
  const facesOf = ({ el, options }) => !isPressed(typeOf(el, 'input')) ? [el] : (options ?? [el]).map(option => faceOf(option) ?? option);
  // The one rectangle around them, or null when none is shown.
  function areaOf(faces) {
    const all = faces.filter(el => el.isConnected).map(el => el.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    if (!all.length) return null;
    const left = Math.min(...all.map(r => r.left)), top = Math.min(...all.map(r => r.top));
    const right = Math.max(...all.map(r => r.right)), bottom = Math.max(...all.map(r => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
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
  // What is written is the place of the step (s.numbers), not the mark that tells the targets apart. One without it is
  // not shown: its step was deleted, or it is no longer the way back.
  function renderMarks(s, active) {
    clearMarks(s);
    if (s !== live || (s.marksOff && !active)) return;
    const groups = new Map();
    for (const { el, mark, faces } of active ? [active] : s.drawn.filter(x => s.numbers.has(x.mark))) {
      const former = groups.get(faces[0]);
      groups.set(faces[0], { faces: former?.faces.length > faces.length ? former.faces : faces,
        numbers: [...(former?.numbers ?? []), s.numbers.get(mark)].sort((a, b) => a - b) });
    }
    if (!groups.size) return;
    const host = document.createElement('div');
    host.setAttribute('data-csvbroin-marks', '');
    if (active) host.setAttribute('data-csvbroin-active', active.role);
    for (const [name, value] of [['position', 'fixed'], ['inset', '0'], ['pointer-events', 'none'], ['z-index', '2147483646'],
      ['display', 'block'], ['visibility', 'visible'], ['opacity', '1'], ['margin', '0'], ['padding', '0'], ['border', '0'],
      ['background', 'none'], ['transform', 'none'], ['overflow', 'visible']]) host.style.setProperty(name, value, 'important');
    const root = host.attachShadow({ mode: 'open' });
    const items = [...groups.values()].map(({ faces, numbers }) => {
      const box = document.createElement('div'), badge = document.createElement('span');
      Object.assign(box.style, { position: 'fixed', display: 'none', pointerEvents: 'none', boxSizing: 'border-box',
        border: active ? '3px solid #0b6777' : '2px dashed #0b6777', margin: '0', padding: '0',
        ...(active ? { boxShadow: '0 0 0 2px white' } : {}) });
      // It may lie over another field (#92): what is under it shows through, and it sits at the
      // right end, where typed text rarely reaches. The white glow keeps its own words readable.
      Object.assign(badge.style, { position: 'absolute', left: '-2px', top: '-18px', pointerEvents: 'none', font: 'bold 13px/16px sans-serif',
        color: '#053a43', background: 'rgba(203, 233, 238, 0.4)', border: '1px solid #0b6777', padding: '0 4px', borderRadius: '4px',
        textShadow: '0 0 2px white, 0 0 2px white', whiteSpace: 'nowrap' });
      const steps = numbers.filter(Boolean);
      badge.textContent = [...(steps.length ? ['印' + steps.join('・')] : []), ...(steps.length < numbers.length ? ['戻り方'] : [])].join('・');
      box.dataset.mark = numbers.join(',');
      if (!active) box.append(badge);
      root.append(box);
      return { faces, box, rect: '' };
    });
    document.documentElement.append(host);
    s.markHost = host;
    const place = () => {
      if (s !== live || s.markHost !== host) return;
      for (const item of items) {
        const r = areaOf(item.faces);
        const show = Boolean(r) && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
        const next = show ? [r.left, r.top, r.width, r.height].join() : '';
        if (next === item.rect) continue;
        item.rect = next;
        if (!show) { item.box.style.display = 'none'; continue; }
        Object.assign(item.box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px',
          width: r.width + 'px', height: r.height + 'px' });
        const badge = item.box.firstChild;
        if (!badge) continue;
        // Its right end is that of the element, and it stays on screen, also at the top edge.
        badge.style.left = Math.max(0, Math.min(r.right, innerWidth) - (badge.offsetWidth || 0)) - r.left - 2 + 'px';
        badge.style.top = r.top < 16 ? '0px' : '-18px';
      }
      s.markFrame = requestAnimationFrame(place);
    };
    place();
  }
  // How a target is called on screen. Never used to find it.
  function shownAs(el, role, view) {
    const { shape, name } = describeTarget(el, role), shown = name || (role === 'input' ? cleanTargetName(view.reader().headingOf(el)) : '');
    return { shape, ...(shown ? { name: shown } : {}) };
  }
  // Looks for every target again: the page may have built its elements anew. Draws the
  // marks on what is there, and tells which numbers are not on this page.
  function refresh(s) {
    if (s !== live) return;
    const view = pageView(), found = s.targets.map(target => ({ mark: target.mark, placed: byPlace(target, {}), ...resolve(target, view) }));
    const marksOf = list => list.map(x => x.mark).sort((a, b) => a - b);
    const missing = marksOf(found.filter(x => x.why === 'missing' || x.why === 'changed' || x.loose)), placed = marksOf(found.filter(x => x.placed));
    // Saved targets come without a name. It is told once, when the element is here.
    const named = s.unnamed.size ? found.filter(x => x.el && s.unnamed.delete(x.mark)).map(x => ({ mark: x.mark, ...shownAs(x.el, s.targets.find(target => target.mark === x.mark).role, view) })) : [];
    // Keep missing intact: it also drives page switching and the way back.
    const ambiguous = marksOf(found.filter(x => x.why === 'many'));
    // Reuse the identity check above. No table data goes to the page for hints.
    const rules = [];
    let budget = 131072;
    found.forEach((field,i) => {
      const { role, type, mark } = s.targets[i];
      if (!s.hints || role !== 'input' || field.why || !field.el || field.loose) return;
      const { el } = field;
      let rule;
      if (type === 'select' || type === 'radio') {
        const options = type === 'select' ? el.options : field.options;
        if (!options || options.length > 4096 || options.length > budget) return;
        const items = [];
        for (const option of options) {
          if (option.matches(':disabled')) continue;
          const item = type === 'select' ? { value:option.value, words:foldText(option.label) } : { words:field.words(option) };
          budget -= 1 + item.words.length + (item.value?.length ?? 0);
          if (budget < 0) return;
          items.push({ words:wordsNumber(item.words), ...(type==='select' ? {value:numberOf(item.value)} : {}) });
        }
        rule = hintRule(type,{ items });
      } else rule = hintRule(type,{ limit:el.maxLength ?? -1, multiple:el.multiple });
      if (rule) rules.push({ mark, rule });
    });
    const key = [missing, placed, ambiguous, JSON.stringify(rules)].join('/');
    if (key !== s.told || named.length) {
      s.told = key;
      answer(s, null, 'present', { missing, ...(rules.length ? { rules } : {}), ...(ambiguous.length ? { ambiguous } : {}), ...(placed.length ? { placed } : {}), ...(named.length ? { named } : {}) });
    }
    if (s.marksOff) return;
    const drawn = found.filter(x => x.el).map(x => ({ el: x.el, mark: x.mark, faces: facesOf(x) }));
    const same = (a, b) => a.mark === b.mark && a.faces.length === b.faces.length && a.faces.every((el, i) => el === b.faces[i]);
    if (drawn.length === s.drawn.length && drawn.every((x, i) => same(x, s.drawn[i]))) return;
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
    s.commit?.done(false);
    s.commit = null;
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
    // Moving over one element asks for it once; the click itself always looks again.
    let over = { node: null, role: null, at: 0, selected: null };
    window.addEventListener('pointermove', event => {
      if (event.buttons === 0) down = false; // Let go outside the window.
      const node = s.choice ? under(event) : null, role = s.choice?.role, now = performance.now();
      if (node !== over.node || role !== over.role || now - over.at > 500) over = { node, role, at: now, selected: node && cluesOf(node, role) };
      const { selected } = over;
      if (!selected?.el) { outline.style.display = 'none'; return; }
      const r = areaOf(selected.faces);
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
        if (name !== 'click' || !event.isTrusted || event.button !== 0 || event.detail > 1) return;
        if (!s.choice) return;
        // A native modal is in the top layer and makes the picker shield inert.
        if (event.target !== shield && !event.target.closest?.('dialog:modal')) return;
        const m = s.choice, view = pageView(), chosen = cluesOf(under(event), m.role, view);
        s.choice = null;
        quiet();
        hold();
        // The same number is the target being replaced. A scroll may share its element, and so
        // may several click steps (#92), but not with the button that leads back to the first
        // page, whichever is chosen first (alone: it is being chosen; back: its number).
        // That one and a click step never say the same either (#98): a page that builds its
        // buttons again gives them other ids, so that only the words tell that it may be the
        // same button. One of another page with the same words is refused too; this is decided.
        // Without words, and for a field, only the same element counts, and one of another
        // page that is only called the same is not this one.
        const apart = other => m.role === 'input' || m.alone || (m.role === 'click' && other.mark === m.back);
        const rivals = chosen?.el ? s.targets.filter(other => other.mark !== m.mark && other.role !== 'scroll' && apart(other)) : [];
        const sameWords = rivals.some(other => other.role === 'click' && m.role === 'click' && chosen.clue.label && other.label === chosen.clue.label);
        const own = s.targets.find(other => other.mark === m.mark), was = own && resolve(own, view), anew = Boolean(was && (!was.el || was.renamed));
        const taken = sameWords || rivals.some(other => {
          // Where the numbers have shifted, every step is chosen again, one after the other: one that still waits for
          // that does not keep its old field from another one that is not found either, or is called otherwise now (#138).
          const { el, moved } = (anew ? resolve : leftOver)(other, view);
          return el === chosen.el && !moved;
        });
        if (!chosen?.el || taken) return answer(s, m, 'rejected', chosen?.why ? { why: chosen.why } : sameWords ? { why: 'words' } : {});
        if (m.role !== 'scroll') chosen.clue.screen = view.screen();
        answer(s, m, 'mapped', { field: m.role === 'input' ? chosen.clue.type : m.role,
          ...shownAs(chosen.el, m.role, view), clue: chosen.clue });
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
    s.dialogReady = s.pacedClick = null;
    s.commit?.done(false);
    s.commit = null;
    s.marksOff = false;
    s.written.clear();
    s.behind.clear();
    s.beside.clear();
    s.reshaped.clear();
    forgetMark(s);
    releasePick(s);
    s.drawn = [];
    clearMarks(s);
    refresh(s);
  }
  // ---- Values ----
  // Finds the choice a cell means among those that are offered now. Null for other fields.
  function finderOf({ el, options, words }, type) {
    const open = option => !option.matches(':disabled');
    return type === 'select' ? choiceFinder(Array.from(el.options).filter(open).map(option => ({ option, value: option.value, words: foldText(option.label) }))) :
      type === 'radio' ? choiceFinder(options.filter(open).map(option => ({ option, words: words(option) }))) : null;
  }
  // What a field of this kind makes of a text. The browser empties it if it does not take it.
  let sample = null;
  function taken(el, type, text) {
    if (!['number', 'date', 'email', 'url'].includes(type)) return text;
    sample ??= document.createElement('input'); // Never in the page.
    sample.type = type;
    sample.multiple = el.multiple === true;
    sample.value = text;
    return sample.value;
  }
  // What a cell means for a field: { text } to write, { on } for a checkbox, or { option, worded }
  // to choose; null if it does not fit. find: from finderOf, when many values are looked at.
  function availableRadios(found) {
    if (!found.options || (found.why && found.why!=='blocked')) return null;
    return radioOptions(found.options.filter(option=>usable(option,'input'))
      .map(option=>({option,text:found.words(option)})));
  }
  function aim(found, type, value, find, candidates) {
    if (type==='radio' && Number.isSafeInteger(value?.option)) {
      const match=(candidates??availableRadios(found))?.find(x=>x.key===value.option);
      return match ? {option:match.option} : null;
    }
    if (invalidCellText(type,value)) return null;
    if (type === 'checkbox') {
      const on = switchValue(value);
      return on === null ? null : { on };
    }
    if (type === 'select' || type === 'radio') {
      const choice = (find ?? finderOf(found, type))(value);
      return choice && { option: choice.item.option, worded: choice.worded };
    }
    const { el } = found, fit = fitValue(type, value), text = fit === null ? null : taken(el, type, fit);
    if (text === null || (text === '' && value !== '')) return null;
    // A limit of the length means nothing to a number or a date.
    return !['number', 'date'].includes(type) && el.maxLength >= 0 && text.length > el.maxLength ? null : { text };
  }
  // What a field holds, as one text. Two choices of a list may have the same value inside.
  const choiceState = (el, option) => Array.from(el.options).filter(other => other.value === option.value).length > 1 ?
    option.value + '\n' + foldText(option.label) : option.value;
  function stateOf({ el, options, words }, type) {
    if (type === 'checkbox') return el.checked ? 'on' : '';
    if (type === 'radio') {
      const on = options.find(option => option.checked);
      return on ? 'on:' + words(on) : '';
    }
    const chosen = type === 'select' ? el.options[el.selectedIndex] : null;
    return chosen ? choiceState(el, chosen) : el.value;
  }
  // What it will hold once it has what is aimed at.
  const goalOf = ({ el, words }, type, { text, on, option }) => type === 'checkbox' ? (on ? 'on' : '') :
    type === 'radio' ? 'on:' + words(option) : type === 'select' ? choiceState(el, option) : text;
  function goalFor(found, type, value) {
    const aimed = aim(found, type, value);
    return aimed && goalOf(found, type, aimed);
  }
  // Which choice of a list it is, as a number: the words of the page stay here.
  const choiceNumber = option => wordsNumber(JSON.stringify([option.value, foldText(option.label)]));
  // A value without the marks a site adds or removes when it formats: width, spaces,
  // digit grouping and date separators. A decimal point and a minus sign stay.
  function unformatted(text) {
    const plain = text.normalize('NFKC').replace(/\u2212/g, '-').replace(/\s+/g, '');
    const date = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(plain);
    return date ? date[1] + date[2].padStart(2, '0') + date[3].padStart(2, '0') : plain.replace(/(?<=\d)[,\-/](?=\d)/g, '');
  }
  // Normalize recognizable numeric, date and telephone displays in plain text.
  // Punctuation and spacing in identifiers and search terms can be significant.
  function focusValueOf(type, value, normalizeFraction) {
    if (type !== 'text') return value;
    const digits = value.replace(/[０-９，．／－]/g, character => character.normalize('NFKC')).replace(/^−/, '-');
    if (/^-?(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?$/.test(digits)) {
      const number = digits.replaceAll(',', '');
      return normalizeFraction ? number.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1') : number;
    }
    if (/^\d{4}(?:[-/.]\d{1,2}[-/.]\d{1,2}|年\d{1,2}月\d{1,2}日)$/.test(digits)) return fitValue('date', digits) ?? value;
    if (/^0\d{1,4}-\d{1,4}-\d{4}$/.test(digits)) {
      const phone = digits.replaceAll('-', '');
      if (phone.length === 10 || phone.length === 11) return phone;
    }
    return value;
  }
  const decimalInput = el => ['decimal', 'numeric'].includes(el.inputMode);
  const tooLong = (el, value) => el.maxLength >= 0 && value.length > el.maxLength;
  function sameFocusValue(el, type, expected, shown, numericMode) {
    // A site can add grouping to an ungrouped number. A comma already present
    // in the transferred text can be part of a literal search term.
    const grouped = /[,，]/.test(shown);
    const numeric = numericMode && decimalInput(el);
    if (!numeric && !grouped && /[,，]/.test(expected)) return false;
    const normalizeFraction = numeric || grouped;
    return focusValueOf(type, expected, normalizeFraction) === focusValueOf(type, shown, normalizeFraction);
  }
  // A written field may be reformatted by the page. It must not be empty, or back to what it
  // held before, unless that is only another way of writing the data.
  // A checkbox or a radio button has no other way of writing.
  function lost(found, { target: { type }, value, before, checkLength, numericMode, raw }) {
    if (type==='radio' && raw?.option!==undefined && !aim(found,type,raw)?.option.checked) return true;
    const now = stateOf(found, type);
    if (now === value) return false;
    if (isPressed(type) || now === '') return true;
    // A value that is neither is one that the site has put into its form, but not in a field that may be another one (#138).
    if (now !== before && !found.instead) return false;
    return checkLength ? !sameFocusValue(found.el, type, value, now, numericMode) : unformatted(now) !== unformatted(value);
  }
  // Fields written on this document must still be identifiable until the next click.
  // A field absent when we arrived from a different document may belong to that former page.
  function intact(s, beforeFocus = false) {
    for (const [mark, entry] of s.written) {
      const found = again(entry.target, entry.el), { type } = entry.target;
      if (!found.el) {
        if (entry.unseen && again(entry.target, entry.el, leftOver).why === 'missing') continue;
        return false;
      }
      entry.unseen = false;
      // Written on a former page, and not on this one until now.
      if (entry.value === undefined) entry.value = entry.before = goalFor(found, type, entry.raw);
      if (entry.value === null || lost(found, entry)) return false;
      const current = stateOf(found, type);
      if (entry.checkLength && tooLong(found.el, current)) return false;
      if (beforeFocus || entry.focusValue !== undefined) {
        // Focus can run page handlers on any previously written field. Keep the
        // comparison until the next click, including changes queued by a handler.
        entry.focusValue ??= current;
        entry.numericMode ??= decimalInput(found.el);
        if (!sameFocusValue(found.el, type, entry.focusValue, current, entry.numericMode)) return false;
      }
      if (current !== entry.value) s.reshaped.add(mark);
    }
    return true;
  }
  // ---- One command at a time ----
  // The check before a run. Nothing is written. A target that is not on this page is no
  // defect, except the one that is operated first, unless the way back to it is known. Rows
  // whose values do not fit are told by place only; it is a refusal when no row is left.
  // Empty cells may be left alone instead, as the user chooses after this check. So both are
  // told: filled is the step that does not fit when they are (0: none), if it differs.
  // worded: the rows for which a choice of a list is found by its words, by place only.
  function check(s, m) {
    const radioSets=[];
    const later = [], ambiguous = [], blocked = [], here = [], bad = [], holds = [], placed = [], renamed = [], shifted = [], view = pageView();
    let first = true, away = false;
    for (const [index, op] of m.steps.entries()) {
      if (!op.target) continue;
      const step = index + 1, { target: { type } } = op, found = resolve(op.target, view), { why } = found;
      const available=op.mappedRadio && type==='radio' ? availableRadios(found) : null;
      if (available) radioSets.push({step,keys:available.map(x=>x.key)});
      const absent = why === 'missing' || why === 'changed' || (Boolean(found.loose) && !first);
      if (byPlace(op.target, found)) placed.push(step);
      if (found.renamed) renamed.push(step);
      const needsFirst = first && absent && op.target.dialog === undefined;
      if ((['many', 'shifted'].includes(why) && !absent) || (needsFirst && !m.home)) return answer(s, m, 'refused', { code: 'target', step, why });
      if (why === 'many') ambiguous.push(step); // Display only. Still counted in later.
      away ||= needsFirst;
      first = false;
      if (why === 'blocked') blocked.push(step);
      else if (why) (why === 'shifted' ? shifted : later).push(step);
      else if (op.values) {
        const find = finderOf(found, type);
        if (!op.mappedRadio) here.push({ step, found, type, values: op.values, find, rows: [], choices: [] });
        // Never what it holds. A box that is pressed only where it differs is not written over otherwise.
        const now = stateOf(found, type);
        if (now !== '' && (!isPressed(type) || op.values.some(value => {
          const aimed = aim(found, type, value, find, available);
          return aimed && (op.mappedRadio ? !aimed.option.checked : goalOf(found, type, aimed) !== now);
        }))) holds.push(step);
      }
    }
    for (let row = 0; row < m.rows; row++) {
      const unfit = here.filter(({ found, type, values, find, rows, choices }) => {
        const aimed = aim(found, type, values[row], find);
        if (aimed && type === 'select') {
          choices.push([row + 1, choiceNumber(aimed.option)]);
          if (aimed.worded) rows.push(row + 1);
        }
        return !aimed;
      });
      if (!unfit.length) continue;
      const [{ step }] = unfit, filled = unfit.find(({ values }) => values[row] !== '')?.step ?? 0;
      bad.push({ position: row + 1, step, ...(filled === step ? {} : { filled }) });
    }
    if (bad.length === m.rows && bad.every(x => x.filled !== 0)) return answer(s, m, 'refused', { code: 'value', ...bad[0] });
    const worded = here.filter(({ rows }) => rows.length).map(({ step, rows }) => ({ step, rows }));
    const choices = here.filter(x => x.choices.length).map(({ step, choices }) => ({ step, choices }));
    answer(s, m, 'checked', { ...(radioSets.length?{radioSets}:{}), overwrite: holds.length, ...(holds.length ? { holds } : {}), later, blocked, ...(ambiguous.length ? { ambiguous } : {}), ...(bad.length ? { bad } : {}), ...(away ? { away } : {}), ...(worded.length ? { worded } : {}), ...(placed.length ? { placed } : {}),
      ...(renamed.length ? { renamed } : {}), ...(shifted.length ? { shifted } : {}), ...(choices.length ? { choices } : {}),
      ...(m.mark && showsText(m.mark) ? { shown: true } : {}) });
  }
  // The choices of one row as they are now, to compare them with the check before the run. A
  // list that is not here or has no such choice at the moment is left out: its step waits for it.
  function choicesNow(s, m) {
    const view = pageView();
    answer(s, m, 'choices', { choices: m.fields.flatMap(({ step, target, value }) => {
      const found = resolve(target, view), aimed = found.why ? null : aim(found, target.type, value);
      return aimed ? [[step, choiceNumber(aimed.option)]] : [];
    }) });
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
  // Hide the setup marks while a run is working, including between rows.
  function operate(s, m) {
    if (s.row !== m.row) {
      s.row = m.row;
      s.written.clear();
      s.reshaped.clear();
      for (const x of s.behind.values()) x.was = null; // Only for the row of the click, as in the worker.
    }
    s.marksOff = true;
    s.choice = null;
    s.drawn = [];
    clearMarks(s);
    releasePick(s);
  }
  // Looks again and again until check finds nothing missing, or the limit is over. The time
  // the page stood still (a dialog, a sleeping tab) does not count. at, lines: for the worker.
  // left: how much of the limit remains, to be shown.
  async function wait(s, m, every, check) {
    s.job = m.id;
    let spent = 0, told = -1000, last = performance.now();
    for (;;) {
      const { why, final, at, lines, known } = check(spent);
      const extra = { ...(at ? { at } : {}), ...(lines ? { lines } : {}), ...(known ? { known } : {}) };
      if (!why) return answer(s, m, 'ready', extra);
      if (final || spent >= m.limit) return answer(s, m, 'stuck', { why });
      if (spent - told >= 1000) { told = spent; answer(s, m, 'waiting', { why, left: Math.max(0, m.limit - spent), ...extra }); }
      await rest(every);
      if (s !== live || s.job !== m.id) return;
      const now = performance.now();
      spent += Math.min(now - last, 2000);
      last = now;
    }
  }
  // ---- Text on the page ----
  const unread = ['INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'DATALIST', 'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'];
  const skipWaitText = el => unread.includes(el.tagName.toUpperCase()) || el.isContentEditable;
  const waitTextRules = {
    skip: skipWaitText,
    clean: text => bareText(text),
    shown: el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true }),
  };
  const dialogTextRules = {
    skip: el => skipWaitText(el) || el.tagName === 'BUTTON' || el.matches(dialogs),
    clean: String,
    shown(el) {
      // aria-hidden can leave text visually readable, and display:contents has no box of its own.
      if (getComputedStyle(el).visibility !== 'visible') return false;
      let box = el;
      while (box && getComputedStyle(box).display === 'contents') box = box.parentElement;
      return box?.checkVisibility({ opacityProperty: true, checkOpacity: true });
    },
  };
  // What is shown of these nodes of one parent, white space aside. Never what a field holds.
  // Text of separate blocks (two cells, two paragraphs) comes on separate lines.
  function shownText(parent, nodes, rules = waitTextRules) {
    let all = '';
    for (const child of nodes) {
      if (rules.breaks && child.tagName === 'BR') all += '\n';
      else if (child.nodeType === 3) {
        const part = rules.clean(child.data);
        if (part && rules.shown(parent)) all += part;
      } else if (child.nodeType === 1 && !rules.skip(child)) {
        const { display } = getComputedStyle(child);
        if (display === 'none') continue;
        const block = child.tagName !== 'BR' && !['inline', 'contents'].includes(display);
        const inner = shownText(child, child.childNodes, rules);
        all += block ? '\n' + inner + '\n' : inner;
      }
    }
    return all;
  }
// ---- The value of the row (#121) ----
  // Unlike the other texts it keeps its spaces, and a line ends at a BR.
  const valueTextRules = { ...waitTextRules, clean: text => text.replace(/\s+/g, ' '), breaks: true };
  const wordless = ['hidden', 'password', 'checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file'];
  // Every line that has the value, as a number. Of the fields only those where nobody can type now, and never one
  // that a step writes: a site may close it while it searches, and it holds what was typed, not what was found.
  function valueLines(value) {
    const lines = shownText(document.body, document.body.childNodes, valueTextRules).split('\n');
    const closed = Array.from(document.querySelectorAll('input,textarea,select')).filter(el => !wordless.includes(el.type) &&
      (el.matches(':disabled') || el.hasAttribute('readonly')) && waitTextRules.shown(el));
    if (closed.length) {
      const view = pageView(), own = new Set(live.targets.filter(({ role }) => role === 'input').map(target => leftOver(target, view).el));
      for (const el of closed) if (!own.has(el)) lines.push(el.tagName === 'SELECT' ? el.options[el.selectedIndex]?.label ?? '' : el.value);
    }
    return lines.map(plainForm).filter(line => holdsValue(line, value)).map(numberOf);
  }
  // Takes the known lines away, each as often as it was there. fresh: whether one is left. stayed: the known ones that are there.
  function beyond(value, known) {
    const rest = known?.slice() ?? [], stayed = [], lines = valueLines(value);
    let fresh = false;
    for (const line of lines) {
      const at = rest.indexOf(line);
      if (at < 0) fresh = true; else { rest.splice(at, 1); stayed.push(line); }
    }
    return { fresh, stayed, some: lines.length > 0 };
  }
  // known: the lines that had the value before the row searched for it.
  function valueWait({ value, known, first }) {
    let left = known;
    return () => {
      const { fresh, stayed, some } = beyond(value, left);
      if (left) left = stayed; // What went away counts as new when it comes back.
      if (!fresh) return { why: some ? 'same' : 'text' };
      if (first) for (const x of live.behind.values()) x.told = true; // As for a text.
      return left ? { known: left } : {};
    };
  }
  const linesWith = text => !document.body || !bareText(document.body.textContent).includes(text) ? [] :
    shownText(document.body, document.body.childNodes).split('\n').filter(line => line.includes(text));
  const showsText = text => linesWith(text).length > 0;
  // ---- The text that tells a success ----
  // It must be new for this row. Remembered from just before the last operation of the row:
  // the lines that showed the text already. Only numbers made from them leave the page, so that
  // the next page can compare too. New is a line that was not there, or not as often; or the
  // text written again into this page. What only stayed, or cannot be told apart, is not new.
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
      const view = pageView(), found = fields.map(field => {
        const { target: { type }, value } = field, now = leftOver(field.target, view), el = now.el;
        const goal = el ? goalFor(now, type, value) : undefined, state = el ? stateOf(now, type) : undefined;
        return { ...field, el, goal, off: (el && type==='radio' && value?.option!==undefined && !aim(now,type,value)?.option.checked) || now.why === 'many' || (state !== goal && (goal === null || isPressed(type) || unformatted(state) !== unformatted(goal))) };
      });
      if (found.some(({ off }) => off)) {
        off ??= spent;
        return { why: 'reload', final: spent - off >= 3000 };
      }
      off = null;
      if (found.some(({ el, target }) => !el && target.mark === must)) return { why: 'reload' };
      // From here on they are looked after like fields written on this page.
      for (const { target, value, el, goal } of found) s.written.set(target.mark, { target, el, raw: value, value: goal, before: goal, unseen: !el });
      return {};
    };
  }
  // "Until it is gone" first gives the text a moment to appear.
  function textWait({ mode, text }) {
    let seen = false;
    return spent => {
      const shown = showsText(text);
      seen ||= shown;
      if (mode === 'appear' && shown) for (const x of live.behind.values()) x.told = true; // As the worker notes it for clicks.
      return { why: (mode === 'appear' ? shown : !shown && (seen || spent >= 800)) ? null : 'text' };
    };
  }
  // Between two rows: whether the first target can be used here, or else the button that leads
  // back to it. stay: how long the first one must be there, when the page is known to move on
  // after a row; it may just not have done so yet. patience: how long it may be missing.
  // last: the step that was clicked last in the row before, unless something told that its screen is over (#116):
  // what the page showed right before it, and whether the first target (first) and the way back (back) were there
  // already. For as long as grace such a target is not used while that screen stays.
  function homeWait({ first, back, stay, patience, unique, after, last, grace }) {
    let there = null, gone = null, held = false;
    // Where the first target was chosen on a screen with nothing of its own, that screen tells nothing here: a site of
    // one screen begins every row on the last one.
    const begins = last?.first && last.screen && first.screen && only(first.screen, last.screen).length ? { ...last, ids: true } : undefined;
    // What only the screen has where the way back was chosen.
    const beyond = back?.screen && last?.screen ? only(back.screen, last.screen) : [];
    return spent => {
      const view = pageView(), { why } = due(first, { after, last: spent < grace ? begins : undefined }, view);
      if (why?.startsWith('former-last-')) {
        held = true;
        there = null;
        return { why };
      }
      if (!why) {
        there ??= held && spent >= grace ? spent - stay : spent; // It had its time.
        gone = null;
        return spent - there >= stay ? { at: 'first' } : { why: 'missing' };
      }
      if (unique && why === 'many') return { why, final: true };
      there = null;
      gone ??= spent;
      // The screen of the last step is still there. It gets the same time to move on as above.
      const early = why.startsWith('former-') && spent - gone < stay, way = back && resolve(back, view);
      if (last?.back && !beyond.some(view.shows) && view.asBefore(last.was)) {
        if (spent < grace) return { why: 'former-back' };
        // It was chosen on the screen that comes after the click, that one does not come, and all of the former one is
        // there: the click may have done nothing.
        if (way && !way.why && last.was.every(view.shows) && onLast(back, way, last, view)) return { why: 'former-back', final: spent - grace >= patience };
      }
      if (!early && way && !way.why) return { at: 'back' };
      return { why, final: !early && spent - gone >= patience };
    };
  }
  // Why the step cannot be done now. Nothing is written; a field is brought into view.
  // blank: an empty cell that is left alone. The field must be there, so that the steps after
  // it are not done on a former page, but it need not be usable and is not brought into view.
  // after: the step that was clicked last with the same words. last: with any words.
  // still: the value that was waited for (#121). It must be there yet, beside the lines that are known.
  function hindrance({ target, value, blank, after, last, still, known }) {
    if (still !== undefined && !beyond(still, known).fresh) return { why: 'gone' };
    const found = due(target, { after, last }), { el, why } = found;
    if (blank && el) return { el };
    if (why) return { why, final: why === 'many' && target.dialog !== undefined };
    if (target.role !== 'input') return { el, found };
    // Choices may still arrive. Nothing else about a value changes by waiting.
    const aimed = aim(found, target.type, value);
    if (!aimed) return { why: 'value', final: !['select', 'radio'].includes(target.type) };
    const own = target.type === 'radio' ? aimed.option : el; // The one to press.
    return usable(own, 'input') && reveal(isPressed(target.type) ? faceOf(own) : own) ? { el: own, found, aimed } : { why: 'blocked' };
  }
  // Compare the resolved navigation/submit attributes, including any per-button overrides.
  function clickDestination(el) {
    const baseTarget = document.querySelector('base[target]')?.target;
    if (el.tagName === 'A') return JSON.stringify([el.href, el.target || baseTarget]);
    const { form } = el;
    if (el.type !== 'submit' || !form) return null;
    return JSON.stringify([
      el.hasAttribute('formaction') ? el.formAction : form.action,
      el.hasAttribute('formmethod') ? el.formMethod : form.method,
      el.hasAttribute('formenctype') ? el.formEnctype : form.enctype,
      (el.hasAttribute('formtarget') ? el.formTarget : form.target) || baseTarget,
      el.formNoValidate || form.noValidate, el.name, el.value,
    ]);
  }
  const sameClick = (shown, el) => shown.el === el && shown.form === el.form && shown.destination === clickDestination(el);
  async function pace(s, m) {
    s.job = m.id;
    s.pacedClick = null;
    const { target } = m, isClick = target.role === 'click', href = location.href;
    const locate = () => {
      if (isClick) {
        const found = resolve(target);
        return found.why ? null : found.el;
      }
      const entry = s.written.get(target.mark);
      if (!entry) return null;
      const found = again(target, entry.el);
      return target.type === 'radio' ? found.options?.find(option => option.checked) : found.el;
    };
    const el = locate();
    if (!el || !intact(s) || ![500, 1500].includes(m.delay)) return answer(s, m, 'stuck', { why: 'changed' });
    const shown = isClick ? { el, href, form: el.form, destination: clickDestination(el), mark: target.mark } : null;
    const face = !isClick && isPressed(target.type) ? faceOf(el) ?? el : el;
    if (isClick) reveal(face);
    renderMarks(s, { el, mark: target.mark, role: target.role, faces: [face] });
    await rest(m.delay);
    if (s !== live || s.job !== m.id) return;
    clearMarks(s);
    if (location.href !== href) return answer(s, m, 'stuck', { why: 'page-changed' });
    if (locate() !== el || !intact(s) || (shown && !sameClick(shown, el))) return answer(s, m, 'stuck', { why: 'changed' });
    if (shown) s.pacedClick = shown;
    answer(s, m, 'paced');
  }
  // Operates the page once. "notyet" is the only answer that says nothing was done.
  async function act(s, m) {
    s.job = m.id;
    const seen = m.target.role === 'click' ? seenNow(s, m.target) : null;
    // A page resuming after a pause cannot act on a command that the worker
    // cancelled while it was queued.
    if (m.target.role !== 'scroll') {
      const accepted = await new Promise(done => {
        s.commit = { id: m.id, done };
        // What is there right before, for the worker: the lines with the values that this row waits for, those with the
        // one that it waited for already, and the screen (#121).
        answer(s, m, 'commit-request', { ...(seen ? { seen } : {}), ...(m.values ? { before: m.values.map(valueLines) } : {}),
          ...(m.still !== undefined ? { sure: valueLines(m.still) } : {}), ...(m.look ? { screen: seen?.screen ?? pageView().traits() } : {}) });
      });
      if (!accepted) return;
    }
    // Let a queued reset or disconnect take effect before any DOM mutation, even
    // when a busy page resumes less than a second after the command was sent.
    await rest();
    if (s !== live || s.job !== m.id) return;
    const { target } = m, { type } = target, readyTarget = hindrance(m);
    const { el, why, found } = readyTarget;
    let { aimed } = readyTarget;
    if (target.dialog !== undefined) {
      const ready = s.dialogReady;
      s.dialogReady = null;
      if (why === 'many') return answer(s, m, 'notyet', { why });
      if (why || !ready || ready.mark !== target.mark || ready.row !== m.row ||
          ready.scope !== el.closest(dialogs) || !sameClick(ready, el)) return answer(s, m, 'notyet', { why: 'changed' });
    }
    if (m.paced) {
      const shown = s.pacedClick;
      s.pacedClick = null;
      if (shown && shown.href !== location.href) return answer(s, m, 'notyet', { why: 'page-changed' });
      if (!shown || why || shown.mark !== target.mark || !sameClick(shown, el))
        return answer(s, m, 'notyet', { why: 'changed' });
    }
    if (why) return answer(s, m, 'notyet');
    const textInput = type === 'text' || type === 'search';
    const willFocus = textInput && document.activeElement !== el;
    if (!intact(s, willFocus)) return answer(s, m, 'reverted');
    const lines = m.mark ? markLines(m.mark) : null;
    const mark = lines ? followMark(s, m, lines, false) : null;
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
      leaveBehind(s, target, found, seen.screen);
      s.written.clear();
      try {
        let dismissed = false;
        const opening = () => answer(s, m, 'confirm-wait');
        const cancelled = () => { dismissed = true; };
        const event = s.confirmEvent;
        if (event) {
          window.addEventListener(event + ':opening', opening);
          window.addEventListener(event + ':dismissed', cancelled);
        }
        try {
          if (event) window.dispatchEvent(new Event(event));
          el.click();
        } finally {
          if (event) {
            window.removeEventListener(event + ':opening', opening);
            window.removeEventListener(event + ':dismissed', cancelled);
            window.dispatchEvent(new Event(event + ':end'));
          }
        }
        if (dismissed) return answer(s, m, 'confirm-dismissed');
        // On navigation the next document needs the baseline from after the preview, just before the click.
        answer(s, m, 'clicked', m.paced && lines ? { lines } : undefined);
        await arm();
        await rest(50);
        if (leaving) await rest(500); // So that the next step is not done on the old page.
      } finally { watch.abort(); }
      return done();
    }
    if (willFocus) {
      // A page can initialize its editing state on focus before accepting input.
      const href = location.href;
      el.focus({ preventScroll: true });
      // Let the focus and blur handlers' queued work run before checking the target again.
      await rest();
      if (s !== live || s.job !== m.id) {
        watch.abort();
        return;
      }
      const focused = resolve(target);
      const afterFocus = !focused.why && focused.el === el ? aim(focused, type, m.value) : null;
      if (leaving || location.href !== href || document.activeElement !== el || !afterFocus || !intact(s)) {
        watch.abort();
        return answer(s, m, 'reverted');
      }
      aimed = afterFocus;
    }
    const entry = { target, el, raw:m.value, value: goalOf(found, type, aimed), before: stateOf(found, type),
      checkLength: textInput, numericMode: textInput && decimalInput(el) };
    s.written.set(target.mark, entry);
    if (isPressed(type)) {
      // As the user does it: one press, with every event that belongs to it. Not if it is so already.
      if (type==='radio' && m.value?.option!==undefined ? !el.checked : entry.before !== entry.value) el.click();
    } else {
      const { prototype } = type === 'textarea' ? HTMLTextAreaElement : type === 'select' ? HTMLSelectElement : HTMLInputElement;
      const [key, next] = type === 'select' ? ['selectedIndex', Array.from(el.options).indexOf(aimed.option)] : ['value', aimed.text];
      Object.getOwnPropertyDescriptor(prototype, key).set.call(el, next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (textInput) {
        // Let input handlers settle before change can trigger a page action.
        await rest();
        if (s !== live || s.job !== m.id || leaving) {
          watch.abort();
          if (s === live && s.job === m.id) return answer(s, m, 'leaving');
          return;
        }
      }
      // The page may have built the field again because of it.
      const now = again(target, el);
      if (textInput) {
        const current = now.el ?? el;
        const shown = now.el ? stateOf(now, type) : entry.value;
        // Keep the same comparison for later handlers and clicks.
        entry.focusValue = entry.value;
        if (tooLong(current, shown) || !sameFocusValue(current, type, entry.focusValue, shown, entry.numericMode) ||
            (now.el && !intact(s))) {
          watch.abort();
          return answer(s, m, 'reverted');
        }
      }
      if (now.el && !lost(now, entry)) now.el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await arm();
    // Let queued page effects run before any later field is touched.
    await rest(20);
    watch.abort();
    if (leaving) return answer(s, m, 'leaving'); // The next page tells whether the value arrived.
    for (let tries = 0; tries < 20 && again(target, el).why === 'missing'; tries++) await rest(50);
    if (s !== live || s.job !== m.id) return;
    const after = again(target, el);
    if (!after.el || lost(after, entry) || !intact(s)) return answer(s, m, 'reverted');
    done();
  }
  function connected(port) {
    if (port.name !== 'combo-web-top' || port.sender?.id !== chrome.runtime.id || port.sender.tab) {
      // The practice page belongs to the extension, so it also hears the panels calling the worker.
      // Closing such a call here would close it for the worker too.
      if (location.protocol !== 'chrome-extension:') port.disconnect();
      return;
    }
    // The worker keeps one session per tab. A newer connection replaces one it gave up.
    if (live) dispose(live);
    const s = { port, life: new AbortController(), targets: [], numbers: new Map(), unnamed: new Set(), drawn: [], told: null, choice: null, hold: 0,
      marksOff: false, job: null, row: null, written: new Map(), reshaped: new Set(), mark: null, pacedClick: null, dialogReady: null, timer: 0,
      // Fields written before a click, by their mark; buttons beside a pressed one, by their words.
      behind: new Map(), beside: new Map() };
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
            s.hints = m.hints === true;
            s.marksOff = m.marks === false;
            s.confirmEvent = m.confirmEvent;
            s.targets = m.targets;
            s.numbers = new Map(m.numbers);
            s.unnamed = new Set(m.unnamed ?? []);
            if (!s.timer) s.timer = setInterval(() => refresh(s), 500);
            return refresh(s);
          case 'targets': if (s.hints) s.told = null; s.targets = m.targets; return refresh(s);
          case 'numbers':
            s.numbers = new Map(m.numbers);
            return s.marksOff ? undefined : renderMarks(s); // During a run only the frame of a slow step may be there.
          case 'select': return pointing(s, m);
          case 'cancel-pick': s.choice = null; return releasePick(s);
          case 'radio-options': {
            const list=availableRadios(resolve(m.target));
            return answer(s,null,'radio-options',{ticket:m.ticket,mark:m.target.mark,
              labels:list?.filter(x=>!m.keys || m.keys.includes(x.key)).map(x=>x.text) ?? null});
          }
          case 'radio-check': {
            const view=pageView();
            for (const {step,target,value,confirmed} of m.fields) {
              const found=resolve(target,view);
              const options=availableRadios(found);
              if (options ? !aim(found,'radio',value,null,options) : confirmed || found.why==='many')
                return answer(s,m,'radio-check',{step});
            }
            return answer(s,m,'radio-check',{step:0});
          }
          case 'check': return check(s, m);
          case 'choices': return choicesNow(s, m);
          case 'pace': operate(s, m); return void pace(s, m).catch(failed);
          case 'ready':
            operate(s, m);
            s.dialogReady = null;
            return void wait(s, m, 100, () => {
              const { el, why, final } = hindrance(m);
              if (why) return { why, final: final || (m.unique && why === 'many') };
              if (m.target.dialog !== undefined) s.dialogReady = { el, scope: el.closest(dialogs), form: el.form,
                destination: clickDestination(el), mark: m.target.mark, row: m.row };
              return m.mark ? { lines: markLines(m.mark) } : {};
            }).catch(failed);
          case 'home': operate(s, m); return void wait(s, m, 100, homeWait(m)).catch(failed);
          case 'watch': operate(s, m); return void wait(s, m, 200, m.mode === 'value' ? valueWait(m) : textWait(m)).catch(failed);
          case 'mark': operate(s, m); return void wait(s, m, 200, markWait(s, m)).catch(failed);
          case 'held': operate(s, m); return void wait(s, m, 100, heldWait(s, m)).catch(failed);
          case 'act': operate(s, m); return void act(s, m).catch(failed);
          case 'commit': {
            if (s.commit?.id !== m.id || s.job !== m.id) return;
            const { done } = s.commit;
            s.commit = null;
            return done(true);
          }
          case 'reset': return reset(s);
          default: throw Error('command');
        }
      } catch { failed(); }
    });
  }
  chrome.runtime.onConnect.addListener(connected);
})();
