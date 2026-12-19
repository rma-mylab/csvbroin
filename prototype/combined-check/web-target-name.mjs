// Short, safe description of a page element chosen as a target: a kind word and,
// only where that is safe, a name. Pure functions over a minimal element
// interface. The page script and the router inline this file (no imports);
// the panel imports it. A name is untrusted text. It only labels what the
// user sees. It is never used to identify a target or to decide anything.
const targetShapes = ['button', 'heading', 'section', 'link', 'input', 'textarea', 'select', 'other'];
const namedShapes = ['button', 'input', 'textarea', 'select'];
const maxTargetName = 30;
const nameSkipTags = ['INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'OPTGROUP', 'DATALIST', 'OUTPUT', 'BUTTON',
  'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG', 'MATH'];
const sectionTags = ['SECTION', 'ARTICLE', 'MAIN', 'ASIDE', 'NAV', 'HEADER', 'FOOTER', 'FORM', 'FIELDSET',
  'DIV', 'DETAILS', 'UL', 'OL', 'TABLE'];

// Whitespace is folded; control, format (including bidirectional and zero-width),
// surrogate, private-use and unassigned characters are removed; the result is cut
// to 30 characters with an ellipsis. Cleaning a cleaned name changes nothing.
export function cleanTargetName(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.slice(0, 400).replace(/[\s\p{Z}]+/gu, ' ').replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, '')
    .replace(/ {2,}/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > maxTargetName ? chars.slice(0, maxTargetName - 1).join('') + '…' : text;
}
// What the router and the panel accept from the page: exactly what the page would send.
export function acceptTargetName(value) {
  return typeof value === 'string' && value !== '' && value.length <= 64 && cleanTargetName(value) === value ? value : '';
}
export function acceptTargetShape(value) {
  return typeof value === 'string' && targetShapes.includes(value) ? value : 'other';
}
// A name is shown only for controls, and for a link that is to be clicked. Never for a
// heading, a section, or any other element whose text is page content.
export function targetNameAllowed(shape, role) {
  return namedShapes.includes(shape) || (shape === 'link' && role === 'click');
}

const nameUpper = value => String(value ?? '').toUpperCase();
const nameAttr = (el, name) => {
  const value = el?.getAttribute?.(name);
  return typeof value === 'string' ? value : '';
};
export function targetShapeOf(el) {
  const tag = nameUpper(el?.tagName), role = nameAttr(el, 'role').toLowerCase();
  const type = (nameAttr(el, 'type') || String(el?.type ?? '')).toLowerCase();
  if (tag === 'BUTTON' || role === 'button' || (tag === 'INPUT' && ['button', 'submit', 'reset'].includes(type))) return 'button';
  if (/^H[1-6]$/.test(tag) || role === 'heading') return 'heading';
  if (tag === 'TEXTAREA') return 'textarea';
  if (tag === 'SELECT') return 'select';
  if (tag === 'INPUT') return 'input';
  if (tag === 'A') return 'link';
  return sectionTags.includes(tag) ? 'section' : 'other';
}
// Parts of an element whose text is not what it says: fields, buttons, hidden or editable content.
export function isUnsaid(el) {
  return nameSkipTags.includes(nameUpper(el.tagName)) || Boolean(el.hasAttribute?.('hidden')) ||
    nameAttr(el, 'aria-hidden') === 'true' || Boolean(el.hasAttribute?.('contenteditable'));
}
// Text of an element without anything a user could have typed or chosen:
// no input, select, textarea, option, button, output or editable content.
function plainText(node, parts = [], used = { n: 0 }) {
  for (const child of node?.childNodes ?? []) {
    if (used.n >= 400) break;
    if (child.nodeType === 3) {
      const text = typeof child.data === 'string' ? child.data : '';
      parts.push(text);
      used.n += text.length;
    } else if (child.nodeType === 1) {
      if (isUnsaid(child)) continue;
      plainText(child, parts, used);
    }
  }
  return parts;
}
// The name of a group of radio buttons: what its own frame is called. Never one of its choices,
// and never the name of a frame that holds other fields too.
function groupName(el) {
  const box = el.closest?.('fieldset, [role=radiogroup]');
  if (!box) return '';
  const aria = cleanTargetName(nameAttr(box, 'aria-label'));
  if (aria || nameUpper(box.tagName) !== 'FIELDSET') return aria;
  if (!Array.from(box.elements).every(other => other.type === 'radio' && other.name === el.name)) return '';
  const legend = Array.from(box.children).find(child => nameUpper(child.tagName) === 'LEGEND');
  return legend ? cleanTargetName(plainText(legend).join('')) : '';
}
export function targetNameOf(el) {
  try {
    const tag = nameUpper(el.tagName), type = (nameAttr(el, 'type') || String(el.type ?? '')).toLowerCase();
    if (tag === 'INPUT' && type === 'radio') return groupName(el);
    const aria = cleanTargetName(nameAttr(el, 'aria-label'));
    if (aria) return aria;
    // The caption of a button-type input is its value. No other value is read.
    if (tag === 'INPUT' && ['button', 'submit', 'reset'].includes(type)) return cleanTargetName(el.value);
    if (tag === 'BUTTON' || tag === 'A' || nameAttr(el, 'role').toLowerCase() === 'button') return cleanTargetName(plainText(el).join(''));
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
      const labels = Array.from(el.labels ?? []);
      return labels.length === 1 ? cleanTargetName(plainText(labels[0]).join('')) : '';
    }
  } catch {}
  return '';
}
export function describeTarget(el, role) {
  try {
    const shape = targetShapeOf(el);
    return { shape, name: targetNameAllowed(shape, role) ? targetNameOf(el) : '' };
  } catch { return { shape: 'other', name: '' }; }
}
