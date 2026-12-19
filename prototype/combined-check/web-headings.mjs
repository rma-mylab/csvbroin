// What a field is called on the page, read from the page's own words, for fields that have no
// id or name to be found by. Pure: it only reads. The page script inlines this file. Nothing is
// guessed: where it is not clear to which field some words belong, the field has no heading.
// Values, choices of a list and what was typed are never read. See DESIGN.md for the forms.
import { isUnsaid } from './web-target-name.mjs';
import { foldText } from './web-values.mjs';

// Parts of a line. Every other element begins a line of its own.
const headingLineTags = ['A', 'ABBR', 'ACRONYM', 'B', 'BDI', 'BDO', 'BIG', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS', 'KBD',
  'LABEL', 'MARK', 'NOBR', 'Q', 'S', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP', 'TIME', 'TT', 'U', 'VAR', 'WBR'];
const headingLimit = 200; // Longer text is a passage, not a heading.
const headingTag = node => String(node?.tagName ?? '').toUpperCase();
const headingAttr = (el, name) => el.getAttribute?.(name) ?? '';
const headingSpan = text => { const n = Number.parseInt(text, 10); return n >= 1 ? Math.min(n, 100) : 1; };
const isCell = node => ['TD', 'TH'].includes(headingTag(node));

// Anything the user can fill in. Also the kinds that cannot be chosen: words may belong to them.
export function isField(el) {
  const tag = headingTag(el);
  return tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && !['hidden', 'submit', 'button', 'reset', 'image'].includes(el.type));
}

// fields: all fields of the page in their order. byId: finds an element by its id.
// labels: all labels of the page; asking each field for its own reads the whole page every time.
// One reader is used for one look at the page only; what it found out is kept for that long.
export function createPageReader(fields, byId, labels) {
  const labelled = new Map();
  for (const label of labels) if (label.control) labelled.set(label.control, [...(labelled.get(label.control) ?? []), label]);
  const lines = new Map(), read = new Set(), said = new Map(), tables = new Map(), above = new Map(), sets = new Map();
  let boxes = null;

  // The words in an element, without fields and what is not said. Empty if it is a passage.
  function wordsIn(node) {
    if (said.has(node)) return said.get(node);
    let text = '';
    const walk = parent => {
      for (const child of parent.childNodes ?? []) {
        if (text.length > 5000) return; // Never a part of it as if it were the whole.
        if (child.nodeType === 3) text += child.data;
        else if (child.nodeType === 1 && !isUnsaid(child)) {
          const apart = !headingLineTags.includes(headingTag(child));
          if (apart) text += ' ';
          walk(child);
          if (apart) text += ' ';
        }
      }
    };
    walk(node);
    const words = foldText(text), short = text.length > 5000 || words.length > headingLimit ? '' : words;
    said.set(node, short);
    return short;
  }
  const heading = text => text.length <= headingLimit && /\p{L}/u.test(text) ? text : ''; // Not only marks or numbers.

  // ---- Lines: fields and the words between them, in one block, up to a line break ----
  function readLines(block) {
    read.add(block);
    let items = [];
    const words = text => {
      const last = items.at(-1);
      if (last && last.words !== undefined) last.words += text;
      else items.push({ words: text });
    };
    const walk = (parent, quiet) => {
      for (const child of parent.childNodes ?? []) {
        if (child.nodeType === 3) { if (!quiet) words(child.data); continue; }
        if (child.nodeType !== 1) continue;
        if (isField(child)) {
          lines.set(child, { items, at: items.length });
          items.push({ field: child });
        } else if (isUnsaid(child)) continue;
        // The words of a label that belongs to a field are not for another one.
        else if (headingLineTags.includes(headingTag(child))) walk(child, quiet || (headingTag(child) === 'LABEL' && Boolean(child.control)));
        else items = []; // A line break, or a block of its own.
      }
    };
    walk(block, false);
  }
  function lineOf(el) {
    if (!lines.has(el)) {
      let block = el.parentNode;
      while (block && headingLineTags.includes(headingTag(block))) block = block.parentNode;
      if (block && !read.has(block)) readLines(block);
      if (!lines.has(el)) lines.set(el, { items: [{ field: el }], at: 0 });
    }
    return lines.get(el);
  }
  const wordsAt = (items, at) => foldText(items[at]?.words);
  // "Name [ ]", or "From [ ] To [ ]" where every field has words right before it and none follow
  // the last one. "[ ] year [ ] month" and "Phone [ ]-[ ]" have none.
  function lineHeading(el) {
    const { items, at } = lineOf(el), before = i => heading(wordsAt(items, i - 1));
    const places = items.flatMap((item, i) => item.field ? [i] : []);
    const clear = places.length === 1 || (places.every(i => before(i) || boundWords(items[i].field)) && !wordsAt(items, places.at(-1) + 1));
    return clear ? before(at) : '';
  }

  // ---- Tables and definition lists ----
  // The nearest cell of each field, and for every cell the fields in it.
  function boxOf(el) {
    if (!boxes) {
      boxes = { own: new Map(), inside: new Map() };
      for (const field of fields) for (let node = field.parentNode; node; node = node.parentNode) {
        if (!isCell(node) && headingTag(node) !== 'DD') continue;
        if (!boxes.own.has(field)) boxes.own.set(field, node);
        if (boxes.inside.has(node)) boxes.inside.get(node).push(field); else boxes.inside.set(node, [field]);
      }
    }
    return boxes.own.get(el) ?? null;
  }
  const inside = cell => { boxOf(null); return boxes.inside.get(cell) ?? []; };
  const elementsOf = node => Array.from(node.childNodes ?? []).filter(child => child.nodeType === 1);
  // Which cell stands where, with those that reach over several rows and columns.
  function tableOf(cell) {
    const row = cell.parentNode, part = row?.parentNode, table = headingTag(part) === 'TABLE' ? part : part?.parentNode;
    if (headingTag(row) !== 'TR' || headingTag(table) !== 'TABLE') return null;
    if (tables.has(table)) return tables.get(table);
    const lines = []; // A cell does not reach out of its own part of the table.
    for (const group of elementsOf(table)) {
      const rows = (headingTag(group) === 'TR' ? [group] : ['THEAD', 'TBODY', 'TFOOT'].includes(headingTag(group)) ? elementsOf(group) : []).filter(x => headingTag(x) === 'TR');
      const end = lines.length + rows.length;
      for (const line of rows) lines.push({ line, end });
    }
    const grid = lines.map(() => []), spots = new Map();
    for (const [r, { line, end }] of lines.entries()) {
      let col = 0;
      for (const one of elementsOf(line).filter(isCell)) {
        while (grid[r][col]) col++;
        const wide = headingSpan(headingAttr(one, 'colspan')), tall = headingAttr(one, 'rowspan');
        const high = Math.min(tall === '0' ? Infinity : headingSpan(tall), end - r);
        spots.set(one, { row: r, col, wide, high });
        for (let down = 0; down < high; down++) for (let c = 0; c < wide; c++) grid[r + down][col + c] ??= one;
        col += wide;
      }
    }
    const made = { grid, spots, lefts: new Map(), bare: new Map() };
    tables.set(table, made);
    return made;
  }
  const cellsIn = row => [...new Set(row)].filter(Boolean);
  // Every cell with a field has a cell with a heading on its left: "Name | [ ] | Phone | [ ]".
  function leftHeading(table, cell) {
    const { grid, spots, lefts } = table, { row } = spots.get(cell);
    const left = one => {
      const at = spots.get(one), next = at.col ? grid[at.row][at.col - 1] : null;
      return next && !inside(next).length ? heading(wordsIn(next)) : '';
    };
    if (!lefts.has(row)) lefts.set(row, cellsIn(grid[row]).every(one => !inside(one).length || left(one)));
    return lefts.get(row) ? left(cell) : '';
  }
  // The head of the column, over any number of cells with fields. Every row below it has the
  // same one, so that they cannot be told apart by it.
  function topHeading(table, cell) {
    const { grid, spots, bare } = table, { row, col, wide } = spots.get(cell), passed = [];
    let head = null;
    for (let at = cell; ;) {
      if (above.has(at)) { head = above.get(at); break; }
      passed.push(at);
      const next = grid[spots.get(at).row - 1]?.[col], place = next && spots.get(next);
      if (!next || place.col !== col || place.wide !== wide) break;
      if (!inside(next).length) { head = next; break; }
      at = next;
    }
    for (const one of passed) above.set(one, head);
    if (!head || cellsIn(grid[spots.get(head).row]).some(one => inside(one).length)) return '';
    // Where the head is an ordinary cell, the words beside the field could be what it belongs to.
    if (!bare.has(row)) bare.set(row, cellsIn(grid[row]).every(one => inside(one).length || !heading(wordsIn(one))));
    return headingTag(head) === 'TH' || bare.get(row) ? heading(wordsIn(head)) : '';
  }
  // For the only field in its box.
  function boxHeading(el) {
    const box = boxOf(el);
    if (!box || inside(box).length !== 1) return '';
    if (headingTag(box) === 'DD') {
      let term = box.previousElementSibling;
      while (headingTag(term) === 'DD') term = term.previousElementSibling;
      return headingTag(term) === 'DT' && !inside(term).length ? heading(wordsIn(term)) : '';
    }
    const table = tableOf(box);
    return table ? leftHeading(table, box) || topHeading(table, box) : '';
  }

  // ---- Checkboxes and radio buttons with words only beside them ----
  // One rule for the whole set: each has words right after it, or each has them right before
  // it, and no words are left that could belong to the other side. Otherwise null.
  function pairUp(members, places) {
    const own = new Set(members), fits = (one, way) => {
      const { items, at } = places.get(one), near = wordsAt(items, at + way), other = wordsAt(items, at - way);
      return near && near.length <= headingLimit && !wordsAt(items, at + 2 * way) && (!other || own.has(items[at - 2 * way]?.field)) ? near : '';
    };
    for (const way of [1, -1]) {
      const found = new Map(members.map(one => [one, fits(one, way)]));
      if ([...found.values()].every(Boolean)) return found;
    }
    return null;
  }
  // The cells of one row as a line: "( ) | Yes | ( ) | No".
  function rowOf(el) {
    const box = boxOf(el), table = box && isCell(box) ? tableOf(box) : null;
    if (!table || inside(box).length !== 1 || wordsIn(box)) return null;
    const cells = cellsIn(table.grid[table.spots.get(box).row]);
    return { at: cells.indexOf(box), items: cells.map(cell => inside(cell).length === 1 && !wordsIn(cell) ? { field: inside(cell)[0] } :
      { words: inside(cell).length ? '?' : wordsIn(cell) }) };
  }
  function wordsBeside(members) {
    const places = new Map(members.map(one => [one, lineOf(one)]));
    if (members.some(one => places.get(one).items.some((_, i) => wordsAt(places.get(one).items, i)))) return pairUp(members, places);
    for (const one of members) {
      const row = rowOf(one);
      if (!row) return null;
      places.set(one, row);
    }
    return pairUp(members, places);
  }
  // Checkboxes of one name belong together, and so do those without a name or a label.
  function besideBox(el) {
    const name = headingAttr(el, 'name');
    if (!sets.has(name)) {
      const all = fields.filter(one => one.type === 'checkbox' && headingAttr(one, 'name') === name && (name || !boundWords(one)));
      sets.set(name, all.some(boundWords) ? null : wordsBeside(all));
    }
    return sets.get(name)?.get(el) ?? '';
  }
  function checkboxHeading(el) {
    const own = besideBox(el);
    if (own) return own;
    const { items } = lineOf(el), row = rowOf(el);
    // Words that are there, but not clearly its own: then those of the table are not either.
    return items.some((_, i) => wordsAt(items, i)) || (row && wordsAt(row.items, row.at + 1)) ? '' : boxHeading(el);
  }

  // ---- What is bound to the field by the page itself ----
  function boundWords(el) {
    const named = headingAttr(el, 'aria-labelledby').split(/\s+/).filter(Boolean).map(id => byId(id)).filter(Boolean);
    const words = foldText(named.map(wordsIn).join(' ')) || foldText(headingAttr(el, 'aria-label'));
    if (words) return words.length > headingLimit ? '' : words;
    const all = new Set((labelled.get(el) ?? []).map(wordsIn).filter(Boolean));
    return all.size === 1 ? [...all][0] : '';
  }
  const found = new Map();
  function headingOf(el) {
    if (!found.has(el)) found.set(el, el.type === 'radio' ? '' : boundWords(el) ||
      (el.type === 'checkbox' ? checkboxHeading(el) : lineHeading(el) || boxHeading(el)));
    return found.get(el);
  }

  // ---- The make of the page, to find a field by its place only ----
  // All fields in their order, with what they are and the words between them. Not what comes
  // before the first one (but in its own row), after the last, or outside of the forms where there
  // are forms: messages of the page stand there.
  function makeOf(root) {
    const parts = [], titles = [];
    let text = '', begun = false, former = null;
    const walk = (parent, chain) => {
      for (const child of parent?.childNodes ?? []) {
        if (child.nodeType === 3) { text += child.data; continue; }
        if (child.nodeType !== 1) continue;
        const tag = headingTag(child);
        if (isField(child)) {
          parts.push([foldText(text), chain === former ? '' : chain, tag, child.type, ...['name', 'placeholder', 'title'].map(name => headingAttr(child, name)), headingOf(child)].join('\u0001'));
          text = '';
          former = chain;
          begun = true;
        } else if (tag === 'IMG') text += ' ' + headingAttr(child, 'alt') + ' ';
        else if (!isUnsaid(child) && !(tag === 'LABEL' && child.control?.type === 'radio')) {
          const apart = !headingLineTags.includes(tag);
          if (apart) { if (tag !== 'FORM' && (begun || isCell(child))) text += ' '; else text = ''; }
          if (/^H[1-3]$/.test(tag)) titles.push(wordsIn(child));
          walk(child, apart ? (tag === 'FORM' ? tag : chain + '/' + tag) : chain);
          if (tag === 'FORM') text = ''; else if (apart) text += ' ';
        } else if (tag === 'LABEL') walk(fieldsOnly(child), chain);
      }
    };
    const fieldsOnly = label => ({ childNodes: label.contains?.(label.control) ? [label.control] : [] });
    walk(root, '');
    return [titles.join('\u0001'), ...parts].join('\u0002');
  }
  return { headingOf, wordsBeside, makeOf };
}
