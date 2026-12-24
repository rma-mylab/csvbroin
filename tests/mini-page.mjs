// A small page made from HTML text, with only what the page script uses of a browser. Every
// element must be closed. For the unit tests; the real browser is used by the ZIP test.
import vm from 'node:vm';
const empty = ['INPUT', 'BR', 'IMG', 'HR'];
class Text { constructor(data) { this.nodeType = 3; this.data = data; } get textContent() { return this.data; } }
class HTMLElement {
  constructor(tagName, attrs = {}) {
    Object.assign(this, { nodeType: 1, tagName, attrs, childNodes: [], parentNode: null, events: [], clicks: 0, scrolls: 0,
      rect: { left: 10, top: 10, width: 80, height: 20 }, style: { setProperty() {} }, dataset: {}, checked: 'checked' in attrs, current: attrs.value ?? '', maxLength: -1 });
  }
  get id() { return this.attrs.id ?? ''; }
  get name() { return this.attrs.name ?? ''; }
  get type() { return this.tagName === 'SELECT' ? 'select-one' : this.tagName === 'TEXTAREA' ? 'textarea' : this.attrs.type ?? (this.tagName === 'BUTTON' ? 'submit' : 'text'); }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { let top = this; while (top.parentNode) top = top.parentNode; return top.tagName === 'HTML'; }
  getRootNode() { let top = this; while (top.parentNode) top = top.parentNode; return top.tagName === 'HTML' ? top.document : top; }
  get children() { return this.childNodes.filter(x => x.nodeType === 1); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get previousElementSibling() { const all = this.parentNode?.children ?? []; return all[all.indexOf(this) - 1] ?? null; }
  get textContent() { return this.childNodes.map(x => x.textContent).join(''); }
  set textContent(text) { this.childNodes = text ? [new Text(text)] : []; }
  getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; }
  setAttribute(name, value) { this.attrs[name] = value; }
  hasAttribute(name) { return Object.hasOwn(this.attrs, name); }
  append(...kids) { for (const kid of kids) { kid.remove?.(); if (kid.nodeType === 1) kid.parentNode = this; this.childNodes.push(kid); } }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter(x => x !== this); this.parentNode = null; }
  contains(other) { for (; other; other = other.parentNode) if (other === this) return true; return false; }
  matches(list) {
    return list.split(',').some(one => {
      if (one.trim() === ':disabled') return 'disabled' in this.attrs;
      const [, tag, id, attr, value] = /^([a-z0-9]*)(?:#([\w-]+))?(?:\[([\w-]+)(?:="?([\w-]+)"?)?\])?$/.exec(one.trim());
      return (!tag || tag.toUpperCase() === this.tagName) && (!id || id === this.id) && (!attr || (value === undefined ? this.hasAttribute(attr) : (attr === 'type' ? this.type : this.getAttribute(attr)) === value));
    });
  }
  closest(list) { for (let el = this; el; el = el.parentElement) if (el.matches(list)) return el; return null; }
  all() { const found = []; const walk = el => { for (const child of el.children) { found.push(child); walk(child); } }; walk(this); return found; }
  querySelectorAll(list) { return this.all().filter(el => el.matches(list)); }
  get form() { return this.closest('form'); }
  get control() { const { for: id } = this.attrs; return this.tagName !== 'LABEL' ? undefined : id !== undefined ? this.getRootNode().getElementById?.(id) ?? null : this.querySelectorAll('input,select,textarea')[0] ?? null; }
  get labels() { const root = this.getRootNode(); return root.labelsOf?.(this) ?? []; }
  get options() { return this.querySelectorAll('option').map(el => Object.assign(el, { value: el.attrs.value ?? el.textContent, label: el.textContent })); }
  getBoundingClientRect() { const r = this.rect; return { ...r, right: r.left + r.width, bottom: r.top + r.height }; }
  getClientRects() { return this.closest('[hidden]') ? [] : [this.rect]; }
  checkVisibility() { return this.getClientRects().length > 0; }
  scrollIntoView() { this.scrolls++; }
  focus() { this.getRootNode().activeElement = this; }
  attachShadow() { return new HTMLElement('SHADOW'); }
  dispatchEvent({ type }) { this.events.push(type); this.effect?.(type); return true; }
  click() {
    this.clicks++;
    if (this.type === 'checkbox') this.checked = !this.checked;
    if (this.type === 'radio') { for (const x of this.getRootNode().getElementsByName(this.name)) if (x.form === this.form) x.checked = false; this.checked = true; }
    this.pressed?.();
  }
}
class HTMLInputElement extends HTMLElement {}
class HTMLTextAreaElement extends HTMLElement {}
class HTMLSelectElement extends HTMLElement {
  get value() { return this.current; }
  get selectedIndex() { return this.options.findIndex(x => x.value === this.current); }
  set selectedIndex(at) { this.current = this.options[at].value; }
}
for (const type of [HTMLInputElement, HTMLTextAreaElement]) Object.defineProperty(type.prototype, 'value', { get() { return this.current; }, set(next) { this.current = next; }, configurable: true });
const kinds = { INPUT: HTMLInputElement, TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement };
const make = (tag, attrs) => new (kinds[tag] ?? HTMLElement)(tag, attrs);
function parse(html, root) {
  let at = root;
  for (const [, text, close, tag, rest] of html.matchAll(/([^<]+)|<(\/?)([a-zA-Z0-9-]+)([^>]*)>/g)) {
    if (text !== undefined) { at.childNodes.push(new Text(text.replaceAll('&nbsp;', '\u00a0'))); continue; }
    const name = tag.toUpperCase();
    if (close) { if (at.tagName !== name) throw Error('not closed: ' + at.tagName + ' / ' + name); at = at.parentNode; continue; }
    const el = make(name, Object.fromEntries([...rest.matchAll(/([\w-]+)(?:=(?:"([^"]*)"|([^\s"]+)))?/g)].map(([, key, a, b]) => [key, a ?? b ?? ''])));
    at.append(el);
    if (!empty.includes(name)) at = el;
  }
  if (at !== root) throw Error('not closed: ' + at.tagName);
}
// Runs the page script. show(html): another page in its place. clock: other timers than the real ones.
export function openPage(code, clock = {}) {
  const html = new HTMLElement('HTML'), body = new HTMLElement('BODY');
  html.append(body);
  const beats = new Set(), listeners = {};
  let onConnect, under = null;
  const listen = (type, fn, options) => (listeners[type] ??= []).push({ fn, signal: options?.signal });
  const document = { documentElement: html, body, title: '', createElement: tag => make(tag.toUpperCase(), {}), elementFromPoint: () => under,
    querySelector: list => html.querySelectorAll(list)[0] ?? null, querySelectorAll: list => html.querySelectorAll(list),
    getElementById: id => html.all().find(x => x.id === id) ?? null,
    getElementsByName: name => html.all().filter(x => x.getAttribute('name') === name),
    labelsOf: el => html.querySelectorAll('label').filter(x => x.control === el) };
  html.document = document;
  const window = { document, location: new URL('https://sample.invalid/'), innerWidth: 800, innerHeight: 600, HTMLElement, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement,
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }), CSS: { escape: x => x }, MutationObserver: class { observe() {} disconnect() {} },
    performance, setTimeout, clearTimeout, MessageChannel, ...clock, Event, AbortController, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    setInterval: fn => { beats.add(fn); return fn; }, clearInterval: fn => beats.delete(fn), addEventListener: listen,
    chrome: { runtime: { id: 'ext', onConnect: { addListener: fn => { onConnect = fn; } } } } };
  window.window = window.top = window;
  vm.createContext(window);
  vm.runInContext(code, window);
  const port = { name: 'combo-web-top', sender: { id: 'ext' }, sent: [], postMessage(m) {
    if (m.kind === 'commit-request') return queueMicrotask(() => port.say({ action: 'commit', id: m.id }));
    port.sent.push(structuredClone(m));
  }, disconnect() {},
    onMessage: { addListener: fn => { port.say = m => fn(structuredClone(m)); } }, onDisconnect: { addListener() {} } };
  onConnect(port);
  port.say({ action: 'begin', targets: [], marks: true });
  const targets = new Map();
  let id = 0;
  const share = () => port.say({ action: 'targets', targets: [...targets.values()] });
  const page = {
    document, targets, port,
    show(text, title = '') { body.childNodes = []; parse(text, body); document.title = title; document.activeElement = body; },
    find: list => html.querySelectorAll(list),
    look: () => { for (const fn of [...beats]) fn(); return port.sent.findLast(x => x.kind === 'present'); },
    // The user clicks this element. Returns the answer; what it was chosen by is kept in targets.
    choose(mark, el, role = 'input') {
      port.say({ action: 'select', id: ++id, role, mark });
      under = el;
      const cover = html.children.find(x => x.style.cursor === 'crosshair');
      for (const { fn, signal } of listeners.click) if (!signal?.aborted) fn({ isTrusted: true, button: 0, detail: 1, target: cover, preventDefault() {}, stopImmediatePropagation() {} });
      const { clue, ...answer } = port.sent.findLast(x => x.id === id);
      if (clue) { targets.set(mark, { ...clue, mark }); share(); }
      return answer;
    },
    async ask(action, mark, extra = {}) {
      const own = ++id;
      port.say({ action, id: own, sent: (clock.Date ?? Date).now(), row: 1, limit: 0, target: targets.get(mark), ...extra });
      for (;;) {
        const found = port.sent.find(x => x.id === own && !['waiting', 'clicked'].includes(x.kind));
        if (found) return found;
        await new Promise(done => (clock.setTimeout ?? setTimeout)(done, 5));
      }
    },
    // Does one step as the worker does it. Returns why it stopped, or 'done'.
    async step(mark, value) {
      const ready = await page.ask('ready', mark, { value });
      return ready.kind === 'ready' ? (await page.ask('act', mark, { value })).kind : ready.why;
    },
    check(marks, values = []) {
      const own = ++id;
      port.say({ action: 'check', id: own, rows: 1, steps: marks.map((mark, i) => ({ target: targets.get(mark), ...(targets.get(mark).role === 'input' ? { values: [values[i] ?? ''] } : {}) })) });
      return port.sent.find(x => x.id === own);
    },
    forget() { targets.clear(); share(); },
  };
  return page;
}
