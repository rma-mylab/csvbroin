// Strings only. IDs describe this in-memory table, never the contents of a file.
export const limits = Object.freeze({
  bytes: 4 * 1024 * 1024, rows: 2000, columns: 100, cells: 50000,
  units: 1000000, cell: 32768,
});
export class DataError extends Error {}
const fail = message => { throw new DataError(message); };

function checkSize(rows, columns) {
  if (rows > limits.rows || columns > limits.columns || rows * columns > limits.cells) {
    fail('上限は見出し込みで2,000行、100列、計50,000セルです。');
  }
}

function checkCell(value) {
  if (value.length > limits.cell) fail('1セルの上限は32,768文字です。');
  // Reject unsupported controls and unpaired surrogates before Blob can replace them.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value)) {
    fail('扱えない制御文字または不正な文字があります。');
  }
}

function checkTotal(units) {
  if (units > limits.units) fail('セル内容の合計は100万文字までです。');
}

export function decode(bytes, encoding) {
  if (bytes.byteLength > limits.bytes) fail('4 MiBを超えるファイルです。');
  if (encoding !== 'utf-8' && encoding !== 'shift_jis') fail('文字コードを選択してください。');
  if (encoding === 'shift_jis' && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) {
    fail('UTF-8 BOMを検出しました。UTF-8を選んでください。');
  }
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    fail('指定した文字コードで読み取れません。');
  }
}

// Strict, single-pass CSV/TSV. One final record separator is not an extra row.
export function parse(text, separator) {
  if (separator !== ',' && separator !== '\t') fail('区切りが不明です。');
  if (!text.length) fail('データが空です。');
  if (text.length > limits.bytes) fail('取り込むテキストが大きすぎます。');
  const rows = [];
  let row = [], value = '', quoted = false, closed = false, total = 0;
  function endCell() {
    checkCell(value);
    checkTotal(total += value.length);
    row.push(value);
    value = '';
    closed = false;
    checkSize(rows.length + 1, row.length);
  }
  function endRow() {
    endCell();
    if (rows.length && row.length !== rows[0].length) {
      fail((rows.length + 1) + '行目の列数が一致しません。');
    }
    rows.push(row);
    row = [];
  }
  for (let i = 0; i < text.length; ++i) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') { value += '"'; ++i; }
      else { quoted = false; closed = true; }
    } else if (ch === separator) {
      endCell();
    } else if (ch === '\r' || ch === '\n') {
      endRow();
      if (ch === '\r' && text[i + 1] === '\n') ++i;
    } else if (closed || (ch === '"' && value.length)) {
      fail((rows.length + 1) + '行目の引用符が不正です。');
    } else if (ch === '"') {
      quoted = true;
    } else {
      value += ch;
    }
    if (value.length > limits.cell) checkCell(value);
  }
  if (quoted) fail('閉じていない引用符があります。');
  if (row.length || closed || value.length) endRow();
  return rows;
}

let nextId = 1;
const makeRow = values => ({ id: nextId++, values });

// The optional header is stored verbatim as the first row. No automatic names
// are serialized; even a one-cell blank record is quoted on output.
export function tableFrom(values, header) {
  return { header, columns: values[0].map(() => nextId++), rows: values.map(makeRow) };
}

export function selectedRecord(table, index) {
  const row = table?.rows?.[index];
  if (!Number.isSafeInteger(index) || index < 0 || typeof table?.header !== 'boolean' ||
    (index === 0 && table.header) || !Number.isSafeInteger(row?.id) || row.id <= 0 ||
    table.rows.filter(r => r?.id === row.id).length !== 1 ||
    !Array.isArray(table.columns) || table.columns.length === 0 || new Set(table.columns).size !== table.columns.length ||
    !table.columns.every(id => Number.isSafeInteger(id) && id > 0) ||
    !Array.isArray(row.values) || row.values.length !== table.columns.length ||
    !Array.from(row.values).every(value => typeof value === 'string')) throw Error('ROW_INVALID');
  return row;
}

export function serialize(table, separator, bom) {
  if (separator !== ',' && separator !== '\t') fail('出力形式が不正です。');
  const quote = value => '"' + value.replaceAll('"', '""') + '"';
  return (bom ? '\ufeff' : '') +
    table.rows.map(row => row.values.map(quote).join(separator)).join('\r\n') + '\r\n';
}

export function headerWarning(table) {
  if (!table.header) return false;
  const names = table.rows[0].values.map(name => name.trim());
  return names.includes('') || names.length !== new Set(names).size;
}

export function formulaRisk(table) {
  // Include header, tabs/line breaks, full-width variants and invisible prefixes.
  const prefix = /^[\p{Z}\p{Cf}]*[=+\-@＝＋－＠−\t\r\n]/u;
  return table.rows.some(row => row.values.some(value => prefix.test(value)));
}

export function addRow(table) {
  checkSize(table.rows.length + 1, table.columns.length);
  table.rows.push(makeRow(table.columns.map(() => '')));
}
export function addColumn(table) {
  checkSize(table.rows.length, table.columns.length + 1);
  table.columns.push(nextId++);
  for (const row of table.rows) row.values.push('');
}
export function deleteRow(table, index) {
  if (index < Number(table.header) || !table.rows[index] || table.rows.length === 1) {
    fail('この行は削除できません。');
  }
  table.rows.splice(index, 1);
}
export function deleteColumn(table, index) {
  if (table.columns.length === 1 || !table.columns[index]) fail('この列は削除できません。');
  table.columns.splice(index, 1);
  for (const row of table.rows) row.values.splice(index, 1);
}

export function setCell(table, row, column, value) {
  checkCell(value);
  let total = value.length - table.rows[row].values[column].length;
  for (const record of table.rows) for (const text of record.values) total += text.length;
  checkTotal(total);
  table.rows[row].values[column] = value;
}

// Build a bounded candidate first: even very large literal replacements cannot
// partially modify a table. Never interpret the replacement as a pattern.
export function replacement(table, find, insert) {
  if (!find) fail('検索語を入力してください。');
  checkCell(find);
  checkCell(insert);
  let count = 0, total = 0;
  const rows = table.rows.map(row => {
    const values = row.values.map(value => {
      let hits = 0;
      for (let i = value.indexOf(find); i >= 0; i = value.indexOf(find, i + find.length)) ++hits;
      const size = value.length + hits * (insert.length - find.length);
      if (size > limits.cell) fail('置換後のセルが上限を超えます。');
      checkTotal(total += size);
      count += hits;
      return hits ? value.replaceAll(find, () => insert) : value;
    });
    return { id: row.id, values };
  });
  return { rows, count };
}
