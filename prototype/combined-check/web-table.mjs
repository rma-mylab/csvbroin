// Putting a table in on the ordinary Web screen (#94): what a paste from Excel says, and the places for it.
// The table itself is kept by data.mjs alone. Nothing here is saved or logged.

// 1 is A, 27 is AA.
export function columnLetter(number) {
  let letter = '';
  for (let index = number; index > 0; index = Math.floor((index - 1) / 26)) letter = String.fromCharCode(65 + (index - 1) % 26) + letter;
  return letter;
}

// Excel puts a cell between quotes only if there is a line break or a tab in it (seen with Excel 16.0, 2026-12-25), and
// doubles the quotes inside. Any other cell comes as it is seen, quotes included: 5" or "A". Its rows end with CR LF.
// So a cell that begins with a quote may be read in two ways: as quoted, or as it is. Every way to read the whole text
// that gives a table is looked for: rows of one width. What Excel meant is among them, so that a single one is it; with
// two of them nothing is guessed. One reading that fails says nothing for another (found by the audit of #94 4a).
// strict: only CR LF ends a row, and a cell that is not quoted has no line break. Returns { ways: 0, 1 or 2, rows }.
function readings(text, strict) {
  // By the place where a cell begins: the readings that come there, by the width of the rows and the cells before it in its row.
  const waiting = new Map([[0, new Map([['0/0', { ways: 1, width: 0, column: 0, from: null }]])]]), ends = [];
  const reach = (at, state) => {
    const there = waiting.get(at) ?? waiting.set(at, new Map()).get(at), key = state.width + '/' + state.column, known = there.get(key);
    if (known) known.ways = 2; else there.set(key, state);
  };
  for (let at = 0; at <= text.length; at = next(at)) {
    const here = waiting.get(at);
    if (!here) continue;
    waiting.delete(at);
    if (here.size > 50) return { ways: 2 }; // Far more than any table that was meant.
    const cells = [];
    let end = at;
    while (end < text.length && !'\t\r\n'.includes(text[end])) ++end;
    if (!strict || end === text.length || text[end] === '\t' || text.startsWith('\r\n', end)) cells.push([text.slice(at, end), end]);
    if (text[at] === '"') {
      let close = at + 1;
      while (close < text.length && (text[close] !== '"' || text[close + 1] === '"')) close += text[close] === '"' ? 2 : 1;
      const inner = text.slice(at + 1, close), after = close + 1;
      if (close < text.length && /[\t\r\n]/.test(inner) && (after === text.length || text[after] === '\t' || (strict ? text.startsWith('\r\n', after) : '\r\n'.includes(text[after]))))
        cells.push([inner.replaceAll('""', '"'), after]);
    }
    for (const from of here.values()) for (const [value, stop] of cells) {
      const cell = { ways: from.ways, value, from }, column = from.column + 1;
      if (text[stop] === '\t') { reach(stop + 1, { ...cell, width: from.width, column }); continue; }
      if (from.width && from.width !== column) continue;
      const begin = stop + (text.startsWith('\r\n', stop) ? 2 : 1); // The last row may end with a line break, or without one.
      if (begin >= text.length) ends.push({ ...cell, column }); else reach(begin, { ...cell, width: column, column: 0, last: true });
    }
  }
  const ways = Math.min(2, ends.reduce((sum, end) => sum + end.ways, 0));
  if (ways !== 1) return { ways };
  const rows = [];
  for (let cell = ends[0], row = null; cell.from; cell = cell.from) {
    if (!row || cell.last) rows.push(row = []);
    row.push(cell.value);
  }
  return { ways, rows: rows.reverse().map(row => row.reverse()) };
  // A cell begins after every tab and line break, whichever way it is read.
  function next(at) {
    while (at < text.length && !'\t\r\n'.includes(text[at])) ++at;
    return at >= text.length ? text.length + 1 : at + (text.startsWith('\r\n', at) ? 2 : 1);
  }
}
const quoted = rows => rows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join('\t')).join('\r\n') + '\r\n';
const mostText = 4 * 1024 * 1024; // As in table.mjs, which refuses more at once.

// parse: the strict reader of table.mjs, with its limits. Without a quote there is nothing to decide.
export function readPaste(text, parse, ambiguous) {
  if (!text.includes('"') || text.length > mostText) return parse(text, '\t');
  let found = text.includes('\r\n') ? readings(text, true) : { ways: 0 };
  if (!found.ways) found = readings(text, false); // Not from Excel, or not a table.
  if (found.ways > 1) throw ambiguous();
  if (found.ways) return parse(quoted(found.rows), '\t');
  // No table: the first row that has another number of cells is told, with every cell as it is.
  const rows = text.split(/\r\n|\r|\n/);
  if (rows.at(-1) === '') rows.pop();
  return parse(quoted(rows.map(row => row.split('\t'))), '\t');
}

// ---- Rewriting a cell (#94 4b) ----
// What is typed belongs to one cell, known by the ids of its row and its column, never by its place. Until it is settled
// it is only here. table: { read(at): the value or undefined, write(at, value): throws a reason and changes nothing }.
const plainBreaks = value => value.replace(/\r\n?/g, '\n'); // As a textarea gives them.
export function createCellEdit({ read, write }) {
  let at = null, kept = '', typed = '', error = null;
  const shut = () => { at = error = null; kept = typed = ''; };
  const changed = () => at !== null && typed !== kept;
  return Object.freeze({
    at: () => at, text: () => typed, error: () => error, changed,
    type(text) { if (at && text !== typed) { typed = text; error = null; } },
    undo() { typed = kept; error = null; },
    // Whether nothing is left to be settled. A cell that was not changed is not written: its line breaks stay as they were.
    settle() {
      if (!changed()) return true;
      const former = kept;
      kept = typed; // Writing draws the table anew, which comes back to refresh().
      try { write(at, typed); } catch (reason) { kept = former; error = reason; return false; }
      error = null;
      return true;
    },
    // Another cell, once this one is settled.
    open(next) {
      if (changed()) return false;
      const value = read(next);
      if (value === undefined) { shut(); return false; }
      at = next;
      kept = typed = plainBreaks(value);
      error = null;
      return true;
    },
    shut,
    // The table was changed by something else: a cell that is gone is let go, and a new value is shown.
    refresh() {
      if (!at) return;
      const value = read(at);
      if (value === undefined) shut();
      else if (!changed()) kept = typed = plainBreaks(value);
    },
  });
}
// The Enter that ends the conversion of Japanese text is not one that settles.
export function cellKey({ key, isComposing, keyCode, shiftKey, ctrlKey, altKey, metaKey }) {
  if (isComposing || keyCode === 229) return null;
  if (key === 'Escape') return 'undo';
  return key === 'Enter' && !shiftKey && !ctrlKey && !altKey && !metaKey ? 'down' : null;
}
// Whether the first row can become the heading, or stop being it. After a run it cannot: the rows would be counted anew,
// and the heading would be a row that was not run yet. The reason, or an empty text.
export const headingLock = ({ rows, ran }) => ran ? '実行した後は切り替えられません。変更するときは、「データを切り替える」で入れ直します。' :
  rows < 2 ? '1行だけの表では切り替えられません。' : '';

// The box below the table. table: read and write as above, name(at): how the cell is called, below(at): the cell under it
// or null, show(at, pressed): makes it the current one, why(error): the reason in words.
export function mountCellBox(doc, table) {
  const $ = id => doc.getElementById(id), edit = createCellEdit(table);
  function draw() {
    const at = edit.at(), changed = edit.changed(), error = edit.error();
    $('webCellBox').hidden = !at;
    $('webCellHint').hidden = Boolean(at);
    const name = at ? table.name(at) : '';
    if ($('webCellAt').textContent !== name) $('webCellAt').textContent = name;
    if ($('webCell').value !== edit.text()) $('webCell').value = edit.text();
    $('webCell').setAttribute('aria-invalid', String(Boolean(error)));
    $('webCellError').textContent = error ? 'この値は入れられません。' + table.why(error) : '';
    $('webCellSettle').disabled = $('webCellUndo').disabled = !changed;
    // One button is filled: what comes next.
    $('webCellSettle').classList.toggle('primary', changed && !error);
    $('webBack').classList.toggle('primary', !changed);
  }
  // What is in the box counts, whether an event told of it or not.
  function settle() {
    edit.type($('webCell').value);
    const done = edit.settle();
    draw();
    if (!done) $('webCell').focus();
    return done;
  }
  function open(at, focus) {
    if (!settle()) return false;
    table.show(at, focus);
    edit.open(at);
    draw();
    if (focus && edit.at()) $('webCell').focus();
    return true;
  }
  $('webCell').oninput = () => { edit.type($('webCell').value); draw(); };
  $('webCell').onkeydown = event => {
    const what = cellKey(event);
    if (!what) return;
    event.preventDefault();
    if (what === 'undo') { edit.undo(); return draw(); }
    if (!settle()) return;
    const next = table.below(edit.at());
    if (next) open(next, true);
  };
  $('webCellSettle').onclick = () => { if (settle()) $('webCell').focus(); };
  $('webCellUndo').onclick = () => { edit.undo(); draw(); $('webCell').focus(); };
  // Any other button settles first, and does nothing if that is refused. Before the button hears of the click.
  doc.addEventListener('click', event => {
    if (!edit.at() || $('webCellBox').contains(event.target) || !event.target.closest?.('button, a, input, select, summary, label')) return;
    if (settle()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  return Object.freeze({
    settle, open,
    pending: () => { edit.type($('webCell').value); return edit.changed(); },
    close() { edit.shut(); draw(); },
    refresh() { edit.refresh(); draw(); },
  });
}

// The places to put a table in: before there is one, and 「データを切り替える」 on the table screen. The box to paste into and
// the settings are one each, and are moved to the screen that is shown. A button alone cannot paste: that would need the
// permission to read the clipboard. table: what the panel knows of the table, or null. retry: reads the refused file again. changed: the box was opened or closed.
export function mountSource(doc, { table, retry, changed }) {
  const $ = id => doc.getElementById(id);
  if (!$('webSwap')) return Object.freeze({ pasting: () => false, update() {} }); // The panel of the demo.
  let pasting = false, swapping = false, known = null, there = false, busy = false;
  const onTable = () => !$('dataPane').hidden;
  function draw() {
    $('webPasteBox').hidden = !pasting;
    $('webPaste').hidden = there || pasting;
    $('webNew').hidden = $('webSourceSettings').hidden = there;
    $('webTable').hidden = !there;
    $('webPaste').disabled = $('webNew').disabled = busy;
    // Without a table there is nothing else on that screen.
    $('webSwap').hidden = !there;
    $('webSwap').setAttribute('aria-expanded', String(swapping));
    $('webSwapBox').hidden = there && !swapping;
    $('webSwapPaste').hidden = pasting;
  }
  function place() {
    const on = onTable();
    $(on ? 'webSwapHost' : 'webSourceHost').append($('webPasteBox'));
    $(on ? 'webSwapSettings' : 'webSourceSettings').append($('webSettings'));
  }
  function paste(on, back = false) {
    pasting = on;
    changed();
    if (on) {
      $('pasteArea').focus();
      $('webPasteBox').scrollIntoView?.({ block: 'nearest' });
    } else if (back) $(onTable() ? 'webSwapPaste' : 'webPaste').focus();
  }
  $('webPaste').onclick = $('webSwapPaste').onclick = () => paste(true);
  $('webPasteStop').onclick = () => paste(false, true);
  $('webPasteBox').onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    paste(false, true);
  };
  $('webNew').onclick = () => $('createTable').click();
  $('webSwapLoad').onclick = () => $('sourceFile').click();
  $('webSwap').onclick = () => { swapping = !swapping; pasting = false; changed(); };
  // The button goes with the message: the keyboard goes on from a place that stays.
  $('webRetry').onclick = () => { $('webLoad').focus(); retry.run(); };
  $('webRetryTable').onclick = () => { $('webBack').focus(); retry.run(); };
  // Another screen is shown.
  doc.addEventListener('web-table-show', event => {
    pasting = swapping = false;
    place();
    draw();
    if (event.detail !== 'put') return;
    $('summary').focus?.({ preventScroll: true });
    doc.documentElement?.scrollTo?.(0, 0);
  });
  doc.addEventListener('combo-web-show', () => { pasting = swapping = false; place(); draw(); });
  return Object.freeze({
    pasting: () => pasting,
    // state.busy: something of the page is under way, and no table can be put in.
    update(state) {
      const view = table(), now = view?.columns[0] ?? null;
      there = Boolean(view);
      busy = state.busy;
      // The keyboard goes on from the new table, if it was where the way to it is: that is gone, or was locked while a file was read.
      const at = doc.activeElement;
      if (now && now !== known && onTable() && at && (at === doc.body || $('webSwapBox').contains(at))) $('summary').focus({ preventScroll: true });
      if (now !== known || busy) pasting = swapping = false; // Another table is there.
      known = now;
      $('webRetry').hidden = $('webRetryTable').hidden = !retry.possible();
      $('webRetry').disabled = $('webRetryTable').disabled = busy;
      draw();
    },
  });
}
