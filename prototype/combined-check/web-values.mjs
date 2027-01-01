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
export function initialCheckbox(text) {
  const value=switchValue(text);
  if (value!==null) return value ? 'on' : 'off';
  return ['あり','有'].includes(text) ? 'on' : ['なし','無'].includes(text) ? 'off' : '';
}
// A label is selectable only when it identifies one enabled option in the entire group.
export function radioOptions(items) {
  const options=new Map();
  for (const item of items) {
    const text=foldText(item.text);
    if (!text) continue;
    const key=numberOf(text);
    options.set(key,options.has(key)?null:{...item,text,key});
  }
  return [...options.values()].filter(Boolean);
}
export function mappedEntry(mapping,text) {
  const source=numberOf(text);
  return mapping.entries.find(e=>e.source===source);
}
export function checkboxAction(mapping,text,keep=false) {
  if (keep && text==='') return 'keep';
  return mappedEntry(mapping,text)?.action ?? 'unset';
}
export function checkboxGroups(values) {
  const words=new Map(), sources=new Map();
  for (const text of values) {
    if (!words.has(text)) {
      const source=numberOf(text), prior=sources.get(source);
      const word={text,source,count:0,ambiguous:!!prior};
      if (prior) prior.ambiguous=true;
      words.set(text,word);
      sources.set(source,word);
    }
    words.get(text).count++;
  }
  return [...words.values()];
}
// list: the choices on offer, each { value, words }; value is left out where only the words
// count. Returns a function that finds the one choice a cell means, as { item, worded }, or null.
// The value inside comes first. Two that are the same are none.
export function choiceFinder(list, key = text=>text, duplicate = null) {
  const values = new Map(), words = new Map();
  const add = (map, key, item) => map.set(key, map.has(key) ? null : item);
  for (const item of list) {
    if (item.value !== undefined) add(values, item.value, item);
    if (item.words) add(words, item.words, item);
  }
  return text => {
    const value = key(text), worded = !values.has(value), item = worded ? words.get(key(foldText(text))) : values.get(value);
    return item ? { item, worded } : item === null ? duplicate : null;
  };
}
// ---- The value of a row on the page (#121) ----
// One way of writing: width, dashes, whole dates and grouped digits. White space is one space.
export function plainForm(text) {
  return text.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/(?<!\d)(\d{4})(?:([-/.])(\d{1,2})\2(\d{1,2})(?!\d)|\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日)/g,
      (_, year, sign, m, d, month = m, day = d) => [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-'))
    .replace(/(?<![\d,.])\d{1,3}(?:,\d{3})+(?![\d,])/g, all => all.replaceAll(',', ''))
    .replace(/\s+/g, ' ').trim();
}
// What a cell says when it is looked for. '' if it has no letter or digit: nothing can be told by it.
export function valueForm(value) {
  const plain = typeof value === 'string' ? plainForm(value) : '';
  return /[\p{L}\p{N}]/u.test(plain) ? plain : '';
}
const letterLike = /[\p{L}\p{M}\p{N}]/u, latinLike = /[\p{Script=Latin}\p{N}]/u;
const politeAfter = /^ ?(?:様|さま|さん|殿|氏|御中)(?=$|[^\p{L}\p{N}]|[のをはがにと])/u;
const amountAfter = /^ \d+(?:\.\d+)?(?:個|冊|枚|本|台|点|件|箱|袋|円|歳|才)(?!\p{L})/u;
const doneBefore = /(?:^|[^\p{L}\p{N}])(?:新規|更新|変更|追加|削除|修正) $/u;
// Whether a line has the value as a whole, both in the form above: not as a part of another name,
// word or number ("12" in "123", "ノート" in "ノート A4"). What cannot be told for certain is no.
export function holdsValue(line, value) {
  if (!value) return false;
  // The spaces between Japanese letters mean nothing. Those between Latin letters and digits do.
  let source = '', former = '', gap = false;
  for (const c of value) {
    if (c === ' ') { gap = true; continue; }
    if (former) source += latinLike.test(former) && latinLike.test(c) ? gap ? ' ' : '' : ' ?';
    source += letterLike.test(c) ? c : '\\u{' + c.codePointAt(0).toString(16) + '}';
    former = c;
    gap = false;
  }
  const chars = Array.from(value), look = RegExp(source, 'gu');
  // "1001 佐藤" is a number and a name, but "ノート A4 方眼" is another thing than "ノート A4".
  const worded = chars.some(c => /\p{L}/u.test(c) && !latinLike.test(c));
  for (let found; (found = look.exec(line)); look.lastIndex = found.index + 1) {
    if (beginsThere(line.slice(0, found.index), chars[0]) && endsThere(line.slice(found.index + found[0].length), chars.at(-1), worded)) return true;
  }
  return false;
}
function beginsThere(before, first) {
  if (!letterLike.test(first)) return !/(?:[\p{L}\p{N}]|(?!\p{Script=Latin})\p{L}\p{M}* )$/u.test(before);
  if (latinLike.test(first)) return /(?:^|[^\p{L}\p{N}])(?:ID|No)[ .:#]+$/iu.test(before) ||
    !/(?:[\p{Script=Latin}\p{N}] ?|[\p{Script=Latin}\p{N}] ?[-_'@~・]|\d[.,:/])$/u.test(before);
  return doneBefore.test(before) || !/(?:(?![\p{Script=Latin}\p{N}])[\p{L}\p{M}] ?|[\p{L}\p{N}][-・=]|[\p{Script=Latin}\p{N}])$/u.test(before);
}
function endsThere(after, last, worded) {
  if (latinLike.test(last)) return !(worded && /^ \p{L}/u.test(after) && !politeAfter.test(after)) && !/^(?: ?[\p{Script=Latin}\p{N}]|[-_'@~・] ?[\p{Script=Latin}\p{N}]|[.,:/][\p{Script=Latin}\p{N}]|[+#%])/u.test(after) &&
    // A number with a unit is an amount, not a number that names something.
    !(/\p{N}/u.test(last) && /^(?:(?![番号円\p{Script=Latin}\p{N}])\p{L}| (?:年|月|日|時|分|秒|件|個|人|名|歳|才|回|点|行|頁|ページ|週|か月|円)(?!\p{L}))/u.test(after));
  if (politeAfter.test(after)) return true;
  if (!letterLike.test(last)) return !/^(?:[\p{L}\p{N}]| (?![\p{Script=Latin}\p{N}])[\p{L}\p{M}])/u.test(after);
  return amountAfter.test(after) || !/^(?: ?[\p{L}\p{M}\p{N}]|[-・=] ?[\p{L}\p{N}])/u.test(after);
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

// Only for the panel's hints. Never part of a saved clue or a decision to skip.
// Discard an oversized list as a whole: truncating it could hide a duplicate.
export function hintRule(type, rule) {
  if (!rule || !isFieldType(type)) return null;
  if (type !== 'radio' && type !== 'select')
    return Number.isSafeInteger(rule.limit) && rule.limit >= -1 ? { limit:rule.limit, multiple:rule.multiple === true } : null;
  if (!Array.isArray(rule.items) || rule.items.length > 4096) return null;
  const items = [];
  for (const item of rule.items) {
    if (!Number.isSafeInteger(item?.words) || item.words<0 || (type === 'select' && (!Number.isSafeInteger(item.value) || item.value<0))) return null;
    const { words } = item;
    items.push(type === 'select' ? { words, value:item.value } : { words });
  }
  return { items };
}

export function invalidCellText(type, value) {
  return typeof value !== 'string' || value.includes('\r') || (type !== 'textarea' && value.includes('\n')) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value);
}

export function hintChecker(type, rule, sample) {
  const find = rule?.items && choiceFinder(rule.items,numberOf,'duplicate');
  const format = ['number','date','checkbox'].includes(type);
  return { unknown: !rule && !format, reason(value) {
    if (invalidCellText(type,value)) return '入力できない改行か制御文字が含まれています。';
    if (type === 'checkbox') return switchValue(value) === null ? 'オン・オフを判別できません。' : '';
    if (find) {
      const choice=find(value);
      return choice==='duplicate' ? '一致する選択肢が複数あります。' : choice ? '' : 'この値は選択肢にありません。';
    }
    if (!rule && !format) return '';
    let fit = fitValue(type,value);
    if (fit !== null && sample && ['number','date','email','url'].includes(type)) fit = sample(type,fit,rule?.multiple);
    if (fit === null || (!fit && value)) return type === 'number' ? '数値として入力できません。' :
      type === 'date' ? '日付として入力できません。' : 'この形式では入力できません。';
    return !format && rule?.limit >= 0 && fit.length > rule.limit ? rule.limit+'文字までの欄です。' : '';
  }};
}
