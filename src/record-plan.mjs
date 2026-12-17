// Compile only one selected row in the panel. No table, headings, IDs or
// source metadata crosses to the worker or web page; just resolved commands.
import { demoConstants, validateScenario } from './scenario.mjs';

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

export function compileRecord(scenario, selection, routes) {
  const { steps } = validateScenario(scenario);
  if (!selection) throw Error('ROW_INVALID');
  const { columns, values, number } = selection;
  const commands = steps.map(step => {
    if (!step.source) return step;
    let value;
    if (step.source.kind === 'constant') value = demoConstants[step.source.key];
    else {
      const route = routes.get(step.source.slot);
      const at = columns.indexOf(route?.columnId);
      if (route?.reason !== 'READY' || at < 0) throw Error('COLUMN_INVALID');
      value = values[at];
    }
    return { type: step.type, targetKey: step.targetKey, value };
  });
  return Object.freeze({ number, steps: csvbroinRun.plan(commands) });
}

// Display information only, never an execution decision. Check isolated
// resolved inputs; the complete scenario (including ordering) still goes
// through compileRecord before a connection can be opened.
export function inspectRecordCells(scenario, rows, routes) {
  const { steps } = validateScenario(scenario);
  const inputs = steps.filter(step =>
    (step.type === 'fill' || step.type === 'select') && step.source.kind === 'column');
  const issues = new Map();
  for (const { number, columns, values } of rows) {
    for (const { type, targetKey, source } of inputs) {
      const route = routes.get(source.slot);
      const index = columns.indexOf(route?.columnId);
      if (route?.reason !== 'READY' || index < 0) continue;
      try {
        csvbroinRun.plan([{ type, targetKey, value: values[index] }]);
      } catch (error) {
        const code = error.message;
        if (code !== 'VALUE_INVALID' && code !== 'OPTION_INVALID') continue;
        const column = index + 1;
        issues.set(number + ':' + column + ':' + code, { row: number, column, code });
      }
    }
  }
  return [...issues.values()].sort((a, b) => a.row - b.row || a.column - b.column);
}
