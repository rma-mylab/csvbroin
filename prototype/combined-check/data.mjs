// The table: its screen and what is done to it. Both panels of the package use this file, the ordinary Web one (onWeb) and
// that of the former demo, which keeps its own words and ways.
// It began as a copy of src/data.mjs with changes. The two are separate now (#138): a change in one does not reach the other.
import {
  limits, DataError, decode, parse, tableFrom, serialize, headerWarning, formulaRisk,
  addRow, addColumn, deleteRow, deleteColumn, setCell, replacement, selectedRecord,
} from './table.mjs';
import { columnLetter, headingLock, mountCellBox, readPaste } from './web-table.mjs';

const $ = id => document.getElementById(id);
const pageRows = 12;
const onWeb = document.body.classList.contains('web-screen');
// Plainer words for errors of table.mjs on the ordinary Web screen (#94). The build reads this line, and checks that table.mjs
// still says them.
const plain = {"4 MiBを超えるファイルです。":"ファイルが大きすぎます（約4MBまで）。","扱えない制御文字または不正な文字があります。":"使えない文字が入っています。","UTF-8 BOMを検出しました。UTF-8を選んでください。":"このファイルはUTF-8です。「読み込みの設定」の文字コードで「UTF-8」を選んでください。","指定した文字コードで読み取れません。":"このファイルはShift_JISでは読めませんでした。"};
let table = null, row = 0, column = 0, dirty = false, requested = false;
let generation = 0, pending = null;
// Only that a row was edited is kept, as a number. The results of a run are told apart by it.
const webRevisions = new Map();
const cellRevisions = new Map();
function webEdited(id, changedColumns) {
  const revision=(webRevisions.get(id) ?? 0)+1;
  webRevisions.set(id,revision);
  for (const col of changedColumns) cellRevisions.set(id+':'+col,revision);
}
// On the ordinary Web screen, loading over a table is decided together with the steps.
let edited = false, webReplace = null, webNote = () => '';
export function setWebNote(note) { webNote = note; }
export function setWebReplace(handler) { webReplace = handler; }
const urls = new Set();
// cellBox: where a cell is rewritten on the ordinary Web screen (#94 4b). What is not settled there never stays behind: not on
// another screen, not under another table, not in a run. ran: whether a row of this table was run.
// An edit opened from a warning must not change where a subsequent run starts.
let returnRow = null, contentVersion = 0;
export function webCheckSource() {
  if (!table) return null;
  const start = Number(table.header), original=table, version=contentVersion, ticket=generation;
  return { generation, contentVersion, length:table.rows.length-start, columns:table.columns.slice(),
    current:()=>table===original && generation===ticket && contentVersion===version,
    read:i=>original.rows[i+start], revision:(id,col)=>cellRevisions.get(id+':'+col) ?? 0 };
}
let cellBox = null, ran = false;
export function webMarkRun() {
  ran = true;
  drawHeading();
}

// Expose only in-memory column metadata; no data rows are read by the planner.
export function scenarioTableView() {
  return table ? { generation, header: table.header, columns: table.columns.slice(),
    rows: table.header ? [{ values: table.rows[0].values.slice() }] : [] } : null;
}

export function selectedDataRow() {
  const selected = selectedRecord(table, row);
  return { number: row + 1 - Number(table.header), columns: table.columns.slice(), values: selected.values.slice() };
}

export function batchDataRows(all) {
  if (!table) throw Error('ROW_INVALID');
  const start = Number(table.header);
  if (all && table.rows.length - start > 20) throw Error('BATCH_LIMIT');
  const indices = all ? table.rows.slice(start).map((_, i) => i + start) : [row];
  if (!indices.length) throw Error('ROW_INVALID');
  const columns = Object.freeze(table.columns.slice());
  return indices.map(index => {
    const source = selectedRecord(table, index);
    return { id: source.id, number: index + 1 - start, columns, values: source.values.slice() };
  });
}

// A Web run locks access to the table independently of a file read.
let webTableLocked = false;
export function setWebTableLocked(on) {
  webTableLocked = on;
  if (!onWeb) for (const id of ['dataTab', 'planTab', 'runTab']) $(id).disabled = on;
}
export function openWebTable() { return switchPane('data'); }

function setReading(on) {
  $('dataControls').disabled = on;
  if (!onWeb) for (const id of ['opsTab', 'planTab', 'runTab', 'webTab']) $(id).disabled = on;
}

const panes = onWeb ? ['data', 'web'] : ['data', 'ops', 'plan', 'run', 'web'];
function switchPane(next, how) {
  if ($('dataControls').disabled) return;
  if (onWeb) {
    if (next === 'data' && webTableLocked) return;
  } else if ($(next + 'Tab').disabled || $('pick').disabled || $('planPick').disabled) return;
  if (cellBox && next !== 'data') {
    if (!cellBox.settle()) return;
    cellBox.close();
    if (returnRow !== null) {
      const id = returnRow;
      returnRow = null;
      if (table) {
        const index = table.rows.findIndex(item=>item.id===id);
        if (index >= Number(table.header)) choose(index,column);
      }
    }
  }
  const leavingRun = !onWeb && next !== 'run' && !$('runPane').hidden;
  for (const pane of panes) {
    $(pane + 'Pane').hidden = pane !== next;
    if (!onWeb) $(pane + 'Tab').setAttribute('aria-pressed', String(pane === next));
  }
  if (leavingRun) document.dispatchEvent(new Event('run-pane-leaving'));
  if (next === 'web') document.dispatchEvent(new Event('combo-web-show'));
  if (next === 'data') document.dispatchEvent(new CustomEvent('web-table-show', { detail: how }));
  if (next === 'plan') document.dispatchEvent(new Event('plan-show'));
  return true;
}
if (onWeb) $('webBack').onclick = () => switchPane('web');
else for (const pane of panes) $(pane + 'Tab').onclick = () => switchPane(pane);

// A file that is not UTF-8 can be read again as Shift_JIS, by a button: never by itself, as a wrong guess may pass unseen.
// Only the file is remembered, until anything else is told.
let webAgain = null;
export const webRetry = Object.freeze({ possible: () => Boolean(webAgain), run() { if (webAgain) void readFile(webAgain, 'shift_jis'); } });
function message(text, error = false, again = null) {
  webAgain = again;
  $('dataStatus').textContent = text;
  $('dataStatus').classList.toggle('error', error);
  // The Web screen follows the table and its messages.
  document.dispatchEvent(new Event('csv-changed'));
}
function describe(error) {
  return error instanceof DataError ? (onWeb && plain[error.message]) || error.message : '処理できません。設定とデータを確認してください。';
}
function attempt(action) {
  try { action(); } catch (error) { message(describe(error), true); }
}

function confirmAction(question, label, action) {
  $('question').textContent = question;
  $('accept').textContent = label;
  pending = action;
  $('confirm').showModal();
}
function dismiss() {
  pending = null;
  $('confirm').close();
  $('question').textContent = '';
}
$('reject').onclick = $('confirm').oncancel = dismiss;
$('accept').onclick = () => {
  const action = pending;
  dismiss();
  if (action) attempt(action);
};

function choose(r, c) {
  row = r;
  column = c;
  render();
}
// Coordinates belong to the current in-memory table, not its file or a DOM selector.
export function focusDataCell(revision, rowNumber, columnNumber) {
  return focusScopedCell('runPane', revision, rowNumber, columnNumber);
}
export function focusWebDataCell(revision, rowNumber, columnNumber, edit = false) {
  return focusScopedCell('webPane', revision, rowNumber, columnNumber, edit);
}
function focusScopedCell(pane, revision, rowNumber, columnNumber, edit) {
  if (!table || generation !== revision || $(pane).hidden ||
      !Number.isSafeInteger(rowNumber) || rowNumber < 1 ||
      !Number.isSafeInteger(columnNumber) || columnNumber < 1 ||
      rowNumber > table.rows.length - Number(table.header) || columnNumber > table.columns.length) return false;
  const start = table.rows[row]?.id;
  if (!switchPane('data')) return false;
  if (edit && onWeb && cellBox) {
    returnRow = start ?? null;
    return cellBox.open(spot(rowNumber-1+Number(table.header), columnNumber-1), true);
  }
  choose(rowNumber - 1 + Number(table.header), columnNumber - 1);
  $('grid').querySelector('td.current button')?.focus({ preventScroll: true });
  return true;
}
function changed(text) {
  ++contentVersion;
  dirty = edited = true;
  requested = false;
  render();
  message(text);
}

function entry(tr, type, label, r, c) {
  const cell = document.createElement(type);
  const button = document.createElement('button');
  button.textContent = label || '\u00a0';
  if (r !== null) cell.dataset.row = table.rows[r].id;
  if (c !== null) cell.dataset.column = table.columns[c];
  if (r !== null && c !== null) button.setAttribute('aria-label', position(r, c) + ' ' + label);
  if ((r === null || row === r) && (c === null || column === c)) cell.className = 'current';
  button.onclick = () => {
    if (onWeb && r !== null && c !== null) return cellBox.open(spot(r, c), true);
    cellBox?.close();
    choose(r ?? row, c ?? column);
    $('grid').querySelector('td.current button').focus({ preventScroll: true });
  };
  cell.append(button);
  tr.append(cell);
}
// How the table screen of the ordinary Web panel names rows and columns, and what it says (#94). The demo keeps its words.
function rowName(r) {
  return table.header && r === 0 ? '見出し' : (r + 1 - Number(table.header)) + (onWeb ? '行目' : '行');
}
function columnName(c) {
  return onWeb ? columnLetter(c + 1) + '列' : (c + 1) + '列';
}
function position(r, c) {
  return rowName(r) + '・' + columnName(c);
}
function drawHeading() {
  if (!onWeb || !table) return;
  const lock = headingLock({ rows: table.rows.length, ran });
  $('hasHeader').checked = table.header;
  $('hasHeader').disabled = Boolean(lock);
  $('webHeaderNote').textContent = lock;
}
function render() {
  const grid = $('grid');
  grid.replaceChildren();
  drawHeading();
  $('workspace').hidden = !table;
  if (!table) {
    for (const id of ['selection', 'summary', 'warnings', 'range']) $(id).textContent = '';
    return;
  }
  const { rows, columns, header } = table;
  const state = requested ? '保存完了は未確認' : dirty ? '未保存' : '読込済み';
  $('summary').textContent = (onWeb ? '表：' + (rows.length - Number(header)) + '行・' + columns.length + '列' + (header ? '' : '（見出しなし）') : (rows.length - Number(header)) + '行 × ' + columns.length +
    '列 ｜ 見出し' + (header ? 'あり' : 'なし') + ' ｜ ' + state);
  $('warnings').textContent = headerWarning(table) ? (onWeb ? '空欄か、同じ見出しの列があります。「A列」などで区別してください。' : '空欄または重複する見出しがあります。列番号で区別してください。') : '';
  const first = Math.floor(row / pageRows) * pageRows;
  const end = Math.min(first + pageRows, rows.length);
  const top = document.createElement('tr');
  const corner = document.createElement('th');
  corner.textContent = (onWeb ? '行' : '行 / 列');
  top.append(corner);
  columns.forEach((_, c) => entry(top, 'th', columnName(c), null, c));
  grid.append(top);
  for (let r = first; r < end; ++r) {
    const tr = document.createElement('tr');
    if (r === row) tr.className = 'chosen';
    entry(tr, 'th', rowName(r), r, null);
    rows[r].values.forEach((value, c) => {
      const preview = value.slice(0, 100).replace(/\r\n?|\n/g, '↵').replaceAll('\t', '⇥');
      entry(tr, 'td', preview + (value.length > 100 ? '…' : ''), r, c);
    });
    grid.append(tr);
  }
  $('selection').textContent = '選択：' + position(row, column) + '（全文は編集で確認）';
  $('range').textContent = (first + 1) + '–' + end + ' / ' + rows.length;
  $('previous').disabled = first === 0;
  $('next').disabled = end === rows.length;
  $('delRow').disabled = row < Number(header) || rows.length === 1;
  $('delColumn').disabled = columns.length === 1;
  if (onWeb) {
    $('delRow').textContent = rowName(row) + 'を削除';
    $('delColumn').textContent = columnName(column) + 'を削除';
    $('webPages').hidden = rows.length <= pageRows;
  }
  grid.querySelector('td.current').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  cellBox?.refresh();
  document.dispatchEvent(new Event('csv-changed'));
}
$('previous').onclick = () => { cellBox?.close(); choose(Math.max(0, row - pageRows), column); };
$('next').onclick = () => { cellBox?.close(); choose(Math.min(table.rows.length - 1, row + pageRows), column); };

function revoke(url) {
  if (urls.delete(url)) URL.revokeObjectURL(url);
}
function clearData() {
  ++generation;
  edited = ran = false;
  webRevisions.clear(); cellRevisions.clear();
  for (const url of urls) revoke(url);
  dismiss();
  closeEditor();
  for (const id of ['sourceFile', 'pasteArea', 'find', 'insert']) $(id).value = '';
  $('searchBox').open = false;
  table = null;
  row = column = 0;
  dirty = requested = false;
  // The box of the demo to put a table in is not there on the ordinary Web screen.
  if (!onWeb) $('importBox').open = true;
  setReading(false);
  render();
  message((onWeb ? '表はありません。' : 'データはありません。'));
}
window.addEventListener('pagehide', clearData);
$('discard').onclick = () => confirmAction(webNote() +
  (onWeb ? 'パネルの中の表と、保存していない変更を消します。元のファイルは変わりません。' : 'パネル内の表と未保存の変更を破棄します。元のファイルは変更しません。'), (onWeb ? '表を消す' : '破棄する'), clearData);

// Whether the first row is the heading is chosen on the table screen, once the table is there (#94 4b). A table is read with
// a heading, unless the one it replaces has none: then its steps would lose their columns. That is told.
function headingNow() {
  return onWeb ? table?.header ?? true : $('hasHeader').checked;
}
// from: 'paste' or 'new' leads to the table screen, with what was read. A file is told as before, and the screen stays.
function offer(values, header, format, saved, from) {
  if (cellBox && !cellBox.settle()) return;
  function install() {
    clearData();
    table = tableFrom(values, header);
    row = header && values.length > 1 ? 1 : 0;
    dirty = !saved;
    $('format').value = format;
    if (!onWeb) $('importBox').open = false;
    render();
    const many = values.length - Number(header);
    message(!onWeb || !from ? '表を作成しました。文字化けや列のずれがないか確認してください。' : from === 'new' ? '新しい表を作りました。セルを押すと、下の欄で値を入れられます。' :
      many ? many + '行・' + values[0].length + '列を貼り付けました。列がずれていないか確認してください。' :
      '貼り付けたのは1行だけなので、見出しとして扱いました。見出しと登録する行を合わせて、2行以上を貼り付けてください。');
    if (onWeb && !header && from !== 'new') message($('dataStatus').textContent + '前の表と同じく、見出しなしで読み込みました。');
    if (onWeb && from) switchPane('data', 'put');
  }
  const ask = action => confirmAction(webNote() + (onWeb ? '今の表と、保存していない変更を消して、別の表に入れ替えますか？' : '現在の表と未保存の変更を破棄して、別の表に入れ替えますか？'), '入れ替える', action);
  if (!table) install();
  else if (webReplace && document.body.classList.contains('web-screen')) webReplace({ values, header, edited, install, ask });
  else ask(install);
}
$('createTable').onclick = () => {
  const header = headingNow();
  offer(header ? [['列1', '列2'], ['', '']] : [['', '']], header, 'csv', false, 'new');
};
$('sourceFile').onchange = event => {
  const file = event.target.files[0];
  event.target.value = '';
  return readFile(file);
};
async function readFile(file, known) {
  if (cellBox && !cellBox.settle()) return;
  if (!file || $('dataControls').disabled) return;
  const ticket = ++generation;
  const header = headingNow(), encoding = known ?? $('encoding').value;
  setReading(true);
  message('読み込み中…');
  try {
    if (!/\.(csv|tsv)$/i.test(file.name)) throw new DataError('CSVまたはTSVを選んでください。');
    if (file.size > limits.bytes) throw new DataError('4 MiBを超えるファイルです。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (ticket !== generation) return;
    const tsv = /\.tsv$/i.test(file.name);
    const values = parse(decode(bytes, encoding), tsv ? '\t' : ',');
    message('読み込み完了。現在の表はまだ変更していません。');
    offer(values, header, tsv ? 'tsv' : 'csv', true);
  } catch (error) {
    const other = onWeb && encoding === 'utf-8' && error instanceof DataError && error.message === '指定した文字コードで読み取れません。';
    if (ticket === generation) message(other ? 'このファイルはUTF-8では読めませんでした。Excelで保存したCSVなら、Shift_JISのことがあります。' : describe(error), true, other ? file : null);
  } finally {
    if (ticket === generation) setReading(false);
  }
}
$('pasteArea').onbeforeinput = $('pasteArea').ondrop = event => event.preventDefault();
$('pasteArea').onpaste = event => {
  event.preventDefault();
  if ($('dataControls').disabled) return;
  attempt(() => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    offer(onWeb ? readPaste(text, parse, () => new DataError('「"」の入ったセルを、1通りに読み取れませんでした。CSVで保存して、「CSVを読み込む」を使ってください。')) : parse(text, '\t'),
      headingNow(), 'tsv', false, 'paste');
  });
};

function closeEditor() {
  if (onWeb) return cellBox.close();
  $('editor').close();
  $('cell').value = $('editNote').textContent = $('editError').textContent = $('editorTitle').textContent = '';
}
if (!onWeb) {
$('closeCell').onclick = $('editor').oncancel = closeEditor;
$('edit').onclick = () => {
  const value = table.rows[row].values[column];
  $('editorTitle').textContent = position(row, column);
  $('cell').value = value;
  $('editNote').textContent = value.includes('\r') ? 'この値を書き換えると、セル内の改行は LF になります。' : '';
  $('editor').showModal();
  $('cell').focus();
};
$('commitCell').onclick = () => {
  const value = $('cell').value;
  // textarea normalizes newlines. Do not touch an unchanged cell.
  if (value === table.rows[row].values[column].replace(/\r\n?/g, '\n')) return closeEditor();
  try {
    setCell(table, row, column, value);
    webEdited(table.rows[row].id,[table.columns[column]]);
    closeEditor();
    changed('セルを変更しました。');
  } catch (error) {
    $('editError').textContent = describe(error);
  }
};

} else {
  // The cell that is rewritten. It is found by its ids, so that it can never be another one.
  const place = at => {
    const r = table ? table.rows.findIndex(item => item.id === at.row) : -1, c = table ? table.columns.indexOf(at.column) : -1;
    return r < 0 || c < 0 ? null : [r, c];
  };
  cellBox = mountCellBox(document, {
    read(at) { const found = place(at); return found ? table.rows[found[0]].values[found[1]] : undefined; },
    write(at, value) {
      const found = place(at);
      if (!found) throw Error('CELL_GONE');
      setCell(table, ...found, value);
      webEdited(at.row,[at.column]);
      changed('');
    },
    name(at) {
      const [r, c] = place(at), title = table.header && r > 0 ? table.rows[0].values[c].trim() : '';
      return position(r, c) + (title && ' ' + title);
    },
    below(at) { const [r, c] = place(at); return r + 1 < table.rows.length ? spot(r + 1, c) : null; },
    show(at, pressed) {
      const found = place(at);
      if (!found) return;
      if (pressed && $('dataStatus').textContent) message('');
      choose(...found);
    },
    why: describe,
  });
  // Only the mark goes: values, rows, columns and their ids stay, and with them what the steps use.
  $('hasHeader').onchange = () => {
    if (!table || headingLock({ rows: table.rows.length, ran })) return render();
    const first = row === Number(table.header);
    cellBox.close(); // Settled by the press. The row in view may be another one now: the box never stays at a cell that is not marked.
    table.header = !table.header;
    if (first || row < Number(table.header)) row = Number(table.header); // The first row to run stays the one in view.
    ++generation; // A place that was told by its number is another one now.
    render();
    message(table.header ? '1行目を見出しにしました。' : '1行目も、登録する行にしました。');
  };
}
function spot(r = row, c = column) {
  return { row: table.rows[r].id, column: table.columns[c] };
}

$('addRow').onclick = () => attempt(() => {
  addRow(table);
  row = table.rows.length - 1;
  changed('末尾に行を追加しました。');
  if (onWeb) cellBox.open(spot());
});
$('addColumn').onclick = () => attempt(() => {
  addColumn(table);
  column = table.columns.length - 1;
  changed('右端に列を追加しました。');
  if (onWeb) cellBox.open(spot());
});
$('delRow').onclick = () => confirmAction((onWeb ? rowName(row) + 'を削除しますか？' : rowName(row) + '目を削除しますか？'), '行を削除', () => {
  deleteRow(table, row);
  if (onWeb) ++generation; // The rows below have other numbers now.
  row = Math.min(row, table.rows.length - 1);
  changed('行を削除しました。');
});
$('delColumn').onclick = () => confirmAction((onWeb ? columnName(column) + 'を削除しますか？' : (column + 1) + '列目を削除しますか？'), '列を削除', () => {
  deleteColumn(table, column);
  column = Math.min(column, table.columns.length - 1);
  changed('列を削除しました。');
});

$('findNext').onclick = () => {
  const query = $('find').value;
  if (!query) return message(onWeb ? '探す文字を入れてください。' : '検索語を入力してください。', true);
  if (query.length > limits.cell) return message('検索語が長すぎます。', true);
  const width = table.columns.length, count = table.rows.length * width;
  for (let offset = 1; offset <= count; ++offset) {
    const index = (row * width + column + offset) % count;
    const r = Math.floor(index / width), c = index % width;
    if (table.rows[r].values[c].includes(query)) {
      if (onWeb) {
        message('');
        return cellBox.open(spot(r, c));
      }
      choose(r, c);
      return message('一致：' + position(r, c));
    }
  }
  message('一致するセルはありません。');
};
$('replaceAll').onclick = () => attempt(() => {
  const { rows, count } = replacement(table, $('find').value, $('insert').value);
  if (!count) return message('一致するセルはありません。');
  confirmAction('見出しを含む全セルで ' + count + 'か所を置換しますか？', '置換する', () => {
    rows.forEach(({ id, values }, i) => {
      const changed=table.columns.filter((_,c)=>values[c]!==table.rows[i].values[c]);
      if (changed.length) webEdited(id,changed);
    });
    table.rows = rows;
    changed(count + 'か所を置換しました。');
  });
});

function download() {
  const format = $('format').value;
  const text = serialize(table, format === 'csv' ? ',' : '\t', $('outputEncoding').value === 'bom');
  const blob = new Blob([text], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/tab-separated-values;charset=utf-8' });
  const link = document.createElement('a');
  link.download = 'csvbroin.' + format;
  link.href = URL.createObjectURL(blob);
  urls.add(link.href);
  try { link.click(); }
  finally { setTimeout(() => revoke(link.href), 30000); }
  requested = true;
  render();
  message(onWeb ? 'ダウンロードを始めました。終わったか確認してください。' : '保存を依頼しました。閉じる前にダウンロードの完了と内容を確認してください。');
}
$('save').onclick = () => attempt(() => {
  if (formulaRisk(table)) {
    confirmAction(onWeb ? '「=」などで始まる値があり、Excelで開くと数式として扱われることがあります。このまま保存しますか？' : 'Excelなどで数式と解釈される可能性があります。引用符では防げません。\n文字列として取り込むことを確認のうえ、値を変えずに保存しますか？',
      '値を変えずに保存', download);
  } else download();
});

// The Web screen reads the row in view here, and moves between rows.
export function webRowInfo() {
  if (!table) return null;
  const start = Number(table.header);
  return { id: table.rows[row].id, row: row - start + 1, rows: table.rows.length - start, values: table.rows[row].values.slice() };
}
// The rows to run: the one in view, or from there to the last. revision counts the edits of a row.
export function webRunRows(all) {
  if (!table || cellBox?.pending()) throw Error('ROW_INVALID');
  const start = Number(table.header);
  if (!all) selectedRecord(table, row);
  const columns = Object.freeze(table.columns.slice()), from = Math.max(row, start);
  const rows = table.rows.slice(from, all ? undefined : from + 1);
  if (!rows.length) throw Error('ROW_INVALID');
  return rows.map(({ id, values }, i) => ({ id, number: from + i + 1 - start, revision: webRevisions.get(id) ?? 0, columns, values: values.slice() }));
}
export function webRowIds() {
  return table ? table.rows.slice(Number(table.header)).map(item => item.id) : [];
}
export function webShowRow(id) {
  const at = table ? table.rows.findIndex(item => item.id === id) : -1;
  if (at < 0 || at < Number(table.header)) return false;
  if (at !== row) choose(at, column);
  return true;
}
export function webMoveRow(by) {
  const next = row + by;
  if (!table || $('dataControls').disabled || next < Number(table.header) || next >= table.rows.length) return false;
  choose(next, column);
  return true;
}
