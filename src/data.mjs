import {
  limits, DataError, decode, parse, tableFrom, serialize, headerWarning, formulaRisk,
  addRow, addColumn, deleteRow, deleteColumn, setCell, replacement,
} from './table.mjs';
import { selectedRecord } from './record-plan.mjs';

const $ = id => document.getElementById(id);
const pageRows = 12;
let table = null, row = 0, column = 0, dirty = false, requested = false;
let generation = 0, pending = null;
const urls = new Set();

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

const panes = ['data', 'ops', 'plan', 'run'];
function switchPane(next) {
  if ($(next + 'Tab').disabled || $('pick').disabled || $('planPick').disabled || $('dataControls').disabled) return;
  const leavingRun = next !== 'run' && !$('runPane').hidden;
  for (const pane of panes) {
    $(pane + 'Pane').hidden = pane !== next;
    $(pane + 'Tab').setAttribute('aria-pressed', String(pane === next));
  }
  if (leavingRun) document.dispatchEvent(new Event('run-pane-leaving'));
  if (next === 'plan') document.dispatchEvent(new Event('plan-show'));
  return true;
}
for (const pane of panes) $(pane + 'Tab').onclick = () => switchPane(pane);

function message(text, error = false) {
  $('dataStatus').textContent = text;
  $('dataStatus').classList.toggle('error', error);
}
function describe(error) {
  return error instanceof DataError ? error.message : '処理できません。設定とデータを確認してください。';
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
  if (!table || generation !== revision || $('runPane').hidden ||
      !Number.isSafeInteger(rowNumber) || rowNumber < 1 ||
      !Number.isSafeInteger(columnNumber) || columnNumber < 1 ||
      rowNumber > table.rows.length - Number(table.header) || columnNumber > table.columns.length) return false;
  if (!switchPane('data')) return false;
  choose(rowNumber - 1 + Number(table.header), columnNumber - 1);
  $('grid').querySelector('td.current button')?.focus({ preventScroll: true });
  return true;
}
function changed(text) {
  dirty = true;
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
    choose(r ?? row, c ?? column);
    $('grid').querySelector('td.current button').focus({ preventScroll: true });
  };
  cell.append(button);
  tr.append(cell);
}
function rowName(r) {
  return table.header && r === 0 ? '見出し' : (r + 1 - Number(table.header)) + '行';
}
function position(r, c) {
  return rowName(r) + '・' + (c + 1) + '列';
}
function render() {
  const grid = $('grid');
  grid.replaceChildren();
  $('workspace').hidden = !table;
  if (!table) {
    for (const id of ['selection', 'summary', 'warnings', 'range']) $(id).textContent = '';
    return;
  }
  const { rows, columns, header } = table;
  const state = requested ? '保存完了は未確認' : dirty ? '未保存' : '読込済み';
  $('summary').textContent = (rows.length - Number(header)) + '行 × ' + columns.length +
    '列 ｜ 見出し' + (header ? 'あり' : 'なし') + ' ｜ ' + state;
  $('warnings').textContent = headerWarning(table) ? '空欄または重複する見出しがあります。列番号で区別してください。' : '';
  const first = Math.floor(row / pageRows) * pageRows;
  const end = Math.min(first + pageRows, rows.length);
  const top = document.createElement('tr');
  const corner = document.createElement('th');
  corner.textContent = '行 / 列';
  top.append(corner);
  columns.forEach((_, c) => entry(top, 'th', (c + 1) + '列', null, c));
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
  grid.querySelector('td.current').scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
$('previous').onclick = () => choose(Math.max(0, row - pageRows), column);
$('next').onclick = () => choose(Math.min(table.rows.length - 1, row + pageRows), column);

function revoke(url) {
  if (urls.delete(url)) URL.revokeObjectURL(url);
}
function clearData() {
  ++generation;
  for (const url of urls) revoke(url);
  dismiss();
  closeEditor();
  for (const id of ['sourceFile', 'pasteArea', 'find', 'insert']) $(id).value = '';
  $('searchBox').open = false;
  table = null;
  row = column = 0;
  dirty = requested = false;
  $('importBox').open = true;
  $('dataControls').disabled = $('opsTab').disabled = $('planTab').disabled = $('runTab').disabled = false;
  render();
  message('データはありません。');
}
window.addEventListener('pagehide', clearData);
$('discard').onclick = () => confirmAction(
  'パネル内の表と未保存の変更を破棄します。元のファイルは変更しません。', '破棄する', clearData);

function offer(values, header, format, saved) {
  function install() {
    clearData();
    table = tableFrom(values, header);
    row = header && values.length > 1 ? 1 : 0;
    dirty = !saved;
    $('format').value = format;
    $('importBox').open = false;
    render();
    message('表を作成しました。文字化けや列のずれがないか確認してください。');
  }
  if (!table) install();
  else confirmAction('現在の表と未保存の変更を破棄して、別の表に入れ替えますか？', '入れ替える', install);
}
$('createTable').onclick = () => {
  const header = $('hasHeader').checked;
  offer(header ? [['列1', '列2'], ['', '']] : [['', '']], header, 'csv', false);
};
$('sourceFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || $('dataControls').disabled) return;
  const ticket = ++generation;
  const header = $('hasHeader').checked, encoding = $('encoding').value;
  $('dataControls').disabled = $('opsTab').disabled = $('planTab').disabled = $('runTab').disabled = true;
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
    if (ticket === generation) message(describe(error), true);
  } finally {
    if (ticket === generation) $('dataControls').disabled = $('opsTab').disabled = $('planTab').disabled = $('runTab').disabled = false;
  }
};
$('pasteArea').onbeforeinput = $('pasteArea').ondrop = event => event.preventDefault();
$('pasteArea').onpaste = event => {
  event.preventDefault();
  if ($('dataControls').disabled) return;
  attempt(() => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    offer(parse(text, '\t'), $('hasHeader').checked, 'tsv', false);
  });
};

function closeEditor() {
  $('editor').close();
  $('cell').value = $('editNote').textContent = $('editError').textContent = $('editorTitle').textContent = '';
}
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
    closeEditor();
    changed('セルを変更しました。');
  } catch (error) {
    $('editError').textContent = describe(error);
  }
};

$('addRow').onclick = () => attempt(() => {
  addRow(table);
  row = table.rows.length - 1;
  changed('末尾に行を追加しました。');
});
$('addColumn').onclick = () => attempt(() => {
  addColumn(table);
  column = table.columns.length - 1;
  changed('右端に列を追加しました。');
});
$('delRow').onclick = () => confirmAction(rowName(row) + '目を削除しますか？', '行を削除', () => {
  deleteRow(table, row);
  row = Math.min(row, table.rows.length - 1);
  changed('行を削除しました。');
});
$('delColumn').onclick = () => confirmAction((column + 1) + '列目を削除しますか？', '列を削除', () => {
  deleteColumn(table, column);
  column = Math.min(column, table.columns.length - 1);
  changed('列を削除しました。');
});

$('findNext').onclick = () => {
  const query = $('find').value;
  if (!query) return message('検索語を入力してください。', true);
  if (query.length > limits.cell) return message('検索語が長すぎます。', true);
  const width = table.columns.length, count = table.rows.length * width;
  for (let offset = 1; offset <= count; ++offset) {
    const index = (row * width + column + offset) % count;
    const r = Math.floor(index / width), c = index % width;
    if (table.rows[r].values[c].includes(query)) {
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
  message('保存を依頼しました。閉じる前にダウンロードの完了と内容を確認してください。');
}
$('save').onclick = () => attempt(() => {
  if (formulaRisk(table)) {
    confirmAction('Excelなどで数式と解釈される可能性があります。引用符では防げません。\n文字列として取り込むことを確認のうえ、値を変えずに保存しますか？',
      '値を変えずに保存', download);
  } else download();
});
