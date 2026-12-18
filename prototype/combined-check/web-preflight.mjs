// The Web adapter tracks only safe local table coordinates in this object.
// No field value, column header, selector, DOM identity or URL belongs here.
const codes = new Set(['target','value','blank']);
const positive = n => Number.isSafeInteger(n) && n > 0;
const revision = n => Number.isSafeInteger(n) && n >= 0;

export function locateWebPreflightIssue(message, rows, generation) {
  if (!revision(generation) || !codes.has(message?.code) || !positive(message.position) ||
      !positive(message.columnId) || !Array.isArray(rows) || rows.length > 20) return null;
  const row = rows[message.position - 1];
  if (!positive(row?.number) || !Array.isArray(row.columns) ||
      row.columns.filter(id => id === message.columnId).length !== 1) return null;
  return Object.freeze({
    code: message.code, generation, rowNumber: row.number, columnId: message.columnId,
  });
}

export function webCellReturnPosition(issue, generation, columnIds) {
  if (!issue || !revision(generation) || issue.generation !== generation || !codes.has(issue.code) ||
      !positive(issue.rowNumber) || !positive(issue.columnId) || !Array.isArray(columnIds) ||
      columnIds.filter(id => id === issue.columnId).length !== 1) return null;
  return Object.freeze({ rowNumber: issue.rowNumber, columnNumber: columnIds.indexOf(issue.columnId) + 1 });
}
