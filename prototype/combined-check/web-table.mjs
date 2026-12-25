// Putting a table in on the ordinary Web screen (#94): what a paste from Excel says, and the places for it.
// The table itself is kept by data.mjs alone. Nothing here is saved or logged.

// 1 is A, 27 is AA.
export function columnLetter(number) {
  let letter = '';
  for (let index = number; index > 0; index = Math.floor((index - 1) / 26)) letter = String.fromCharCode(65 + (index - 1) % 26) + letter;
  return letter;
}

// Excel puts a cell between quotes only if there is a line break or a tab in it (seen with Excel 16.0, 2026-12-25). Any
// other cell comes as it is seen, quotes included: 5" or "A". So a cell counts as quoted only if its closing quote is
// where the cell ends and it holds what has to be quoted. holds: what that is.
function cellsOf(text, holds) {
  const rows = [[]];
  let at = 0;
  for (;;) {
    let value = null, end = at;
    if (text[at] === '"') {
      let close = at + 1;
      while (close < text.length && (text[close] !== '"' || text[close + 1] === '"')) close += text[close] === '"' ? 2 : 1;
      const inner = text.slice(at + 1, close);
      if (close < text.length && [undefined, '\t', '\r', '\n'].includes(text[close + 1]) && holds(inner)) {
        value = inner.replaceAll('""', '"');
        end = close + 1;
      }
    }
    if (value === null) {
      while (end < text.length && !'\t\r\n'.includes(text[end])) ++end;
      value = text.slice(at, end);
    }
    rows.at(-1).push(value);
    if (end >= text.length) return rows;
    at = end + (text.startsWith('\r\n', end) ? 2 : 1);
    if (text[end] === '\t') continue;
    if (at >= text.length) return rows; // The last row ends with a line break too.
    rows.push([]);
  }
}
const quoted = rows => rows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join('\t')).join('\r\n') + '\r\n';

// parse: the strict reader of table.mjs, with its limits. Two readings are made: one takes for a quoted cell whatever
// could be one, the other only what cannot be cells or rows of their own. Where both are tables and not the same, nothing is guessed.
export function readPaste(text, parse, ambiguous) {
  if (!text.length) return parse(text, '\t');
  const rowsEnd = text.includes('\r\n'), read = holds => {
    try { return { rows: parse(quoted(cellsOf(text, holds)), '\t') }; } catch (error) { return { error }; }
  };
  const wide = read(inner => /[\t\r\n]/.test(inner)), narrow = read(inner => rowsEnd && inner.includes('\n') && !/[\t\r]/.test(inner));
  if (wide.rows && narrow.rows && JSON.stringify(wide.rows) !== JSON.stringify(narrow.rows)) throw ambiguous();
  if (!wide.rows && !narrow.rows) throw narrow.error;
  return wide.rows ?? narrow.rows;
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
  $('pasteArea').onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    paste(false, true);
  };
  $('webNew').onclick = () => $('createTable').click();
  $('webSwapLoad').onclick = () => $('sourceFile').click();
  $('webSwap').onclick = () => { swapping = !swapping; pasting = false; changed(); };
  $('webRetry').onclick = $('webRetryTable').onclick = () => retry.run();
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
      if (now !== known || busy) pasting = swapping = false; // Another table is there.
      known = now;
      $('webRetry').hidden = $('webRetryTable').hidden = !retry.possible();
      $('webRetry').disabled = $('webRetryTable').disabled = busy;
      draw();
    },
  });
}
