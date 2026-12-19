// Where a check before the run found a problem: the step, and for a value also the
// cell of the local table. Only these numbers and a fixed code are kept. No field
// value, column header, selector, DOM identity or URL belongs here.
const codes = new Set(['target','value']);
// Why a target was not accepted. A fixed word, never page text.
const whys = new Set(['missing','many','changed','blocked']);
const positive = n => Number.isSafeInteger(n) && n > 0;
const revision = n => Number.isSafeInteger(n) && n >= 0;

// steps: the column of each checked step in order, or null for a step without one.
export function locateWebPreflightIssue(message, rows, steps, generation) {
  if (!codes.has(message?.code)) return null;
  const { code, position, columnId } = message;
  const at = positive(columnId) ? steps.indexOf(columnId) + 1 : message.step;
  const stepNumber = positive(at) && at <= steps.length ? at : null;
  const row = rows[position - 1];
  const cell = code === 'value' && revision(generation) && positive(row?.number) && positive(columnId) &&
    row.columns.filter(id => id === columnId).length === 1;
  return Object.freeze({ code, generation, stepNumber, ...(whys.has(message.why) ? { why: message.why } : {}),
    rowNumber: cell ? row.number : null, columnId: cell ? columnId : null });
}

export function webCellReturnPosition(issue, generation, columnIds) {
  if (!issue || !revision(generation) || issue.generation !== generation ||
      !positive(issue.rowNumber) || !positive(issue.columnId) || !Array.isArray(columnIds) ||
      columnIds.filter(id => id === issue.columnId).length !== 1) return null;
  return Object.freeze({ rowNumber: issue.rowNumber, columnNumber: columnIds.indexOf(issue.columnId) + 1 });
}
