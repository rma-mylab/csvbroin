// Which fields can be written, and what a cell of the table means for each of them. Pure:
// the page script and the router inline this file, the panel imports it. Nothing is guessed.
// What cannot be told for certain does not fit, and the row is passed over.
const inputTypes = ['text', 'email', 'tel', 'number', 'date', 'search', 'url', 'checkbox', 'radio'];
export function isInputType(type) {
  return inputTypes.includes(type);
}
// The kinds of field as the page names them.
export function isFieldType(type) {
  return type === 'textarea' || type === 'select' || inputTypes.includes(type);
}
// Fields that are pressed, not typed into.
export function isPressed(type) {
  return type === 'checkbox' || type === 'radio';
}
// Words as they are shown: white space of any kind and length is one space.
export function foldText(text) {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
}
function fitDate(text) {
  // Excel writes a date without a time of day as 0:00.
  const plain = text.normalize('NFKC').trim().replace(/\s+0?0:00(:00)?$/, '');
  const found = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(plain)?.toSpliced(2, 1) ??
    /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$/.exec(plain) ?? /^(\d{4})(\d\d)(\d\d)$/.exec(plain);
  if (!found) return null;
  const [year, month, day] = found.slice(1).map(Number);
  const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || !(day >= 1 && day <= days[month - 1])) return null;
  return [found[1], String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}
function fitNumber(text) {
  const plain = text.normalize('NFKC').trim().replace(/^\u2212/, '-').replace(/^\+(?=[\d.])/, '');
  const bare = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(plain) ? plain.replaceAll(',', '') : plain;
  return /^-?(\d+(\.\d+)?|\.\d+)(e[-+]?\d+)?$/i.test(bare) ? bare : null;
}
// The same value in the form the field takes, or null if there is none. Only the way of
// writing changes, never the meaning: which of two numbers is the month is not guessed.
export function fitValue(type, text) {
  if (text === '') return '';
  if (type === 'date') return fitDate(text);
  if (type === 'number') return fitNumber(text);
  // The browser itself takes the white space around these away.
  if (type === 'email' || type === 'url') return text.trim() || null;
  return text;
}
// Whether a checkbox is to be on (true) or off (false); null for any other word.
const switches = new Map([['1', true], ['はい', true], ['○', true], ['〇', true], ['◯', true], ['TRUE', true], ['0', false], ['いいえ', false], ['FALSE', false]]);
export function switchValue(text) {
  return text === '' ? false : switches.get(text.normalize('NFKC').trim().toUpperCase()) ?? null;
}
// list: the choices on offer, each { value, words }; value is left out where only the words
// count. Returns a function that finds the one choice a cell means, as { item, worded }, or null.
// The value inside comes first. Two that are the same are none.
export function choiceFinder(list) {
  const values = new Map(), words = new Map();
  const add = (map, key, item) => map.set(key, map.has(key) ? null : item);
  for (const item of list) {
    if (item.value !== undefined) add(values, item.value, item);
    if (item.words) add(words, item.words, item);
  }
  return text => {
    const worded = !values.has(text), item = worded ? words.get(foldText(text)) : values.get(text);
    return item ? { item, worded } : null;
  };
}
// A number made from a text, to compare two texts without keeping either. Saved steps hold such
// numbers: another way to make them needs another version in web-plans.mjs.
export function numberOf(line) {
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
// The same for words that may be missing: 0 only if there are none.
export function wordsNumber(text) {
  return text ? numberOf(text) || 1 : 0;
}
