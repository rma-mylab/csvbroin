// Explicit private workflow. Only document-local mapping IDs, no selectors or script input.
const slot = x => typeof x === 'string' && /^[1-9][0-9]?$/.test(x);
const col = x => Number.isSafeInteger(x) && x > 0;
const fail = code => ({ok:false,code});
export function normalizeWebWorkflow(steps, rows) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 24 ||
      !Array.isArray(rows) || !rows.length || rows.length > 20) return fail('target');
  const cols = new Set(), targets = new Set(), out = [];
  for (const x of steps) {
    if (!x) return fail('target');
    if (x.kind === 'input') {
      if (!col(x.column) || cols.has(x.column)) return fail('target');
      cols.add(x.column); out.push({kind:'input',column:x.column});
    } else if (['click','scroll'].includes(x.kind)) {
      if (!slot(x.target) || targets.has(x.target)) return fail('target');
      targets.add(x.target); out.push({kind:x.kind,target:x.target});
    } else return fail('target');
  }
  if (!cols.size && rows.length!==1) return fail('value');
  const mapped=[];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length!==cols.size) return fail('value');
    const cells=new Map();
    for (const p of row) {
      if (!Array.isArray(p) || p.length!==2 || !cols.has(p[0]) || cells.has(p[0]) || typeof p[1]!=='string') return fail('value');
      cells.set(p[0],p[1]);
    }
    mapped.push([...cells]);
  }
  return {ok:true,steps:out,rows:mapped};
}
