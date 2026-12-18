// Explicit private workflow. Only document-local mapping IDs, no selectors or script input.
const slot = x => typeof x === 'string' && /^[1-9][0-9]?$/.test(x);
const col = x => Number.isSafeInteger(x) && x > 0;
const key = x => typeof x === 'string' && x.length <= 120 && x.trim() !== '';
const fail = code => ({ok:false,code});
export function normalizeWebWorkflow(steps, rows, registration = null) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 24 ||
      !Array.isArray(rows) || !rows.length || rows.length > 20) return fail('target');
  const cols = new Set(), targets = new Set(), out = [];
  let submitted = false;
  for (const x of steps) {
    if (!x || submitted) return fail('target');
    if (x.kind === 'input') {
      if (!col(x.column) || cols.has(x.column)) return fail('target');
      cols.add(x.column); out.push({kind:'input',column:x.column});
    } else if (['click','scroll','register'].includes(x.kind)) {
      if (!slot(x.target) || targets.has(x.target)) return fail('target');
      targets.add(x.target); out.push({kind:x.kind,target:x.target}); submitted=x.kind==='register';
    } else return fail('target');
  }
  if (!cols.size && rows.length!==1) return fail('value');
  let cfg = null;
  if (submitted) {
    if (!registration || !['manual','auto'].includes(registration.mode) ||
        !cols.has(registration.keyColumn) || !key(registration.finalText)) return fail('receipt');
    cfg={mode:registration.mode,keyColumn:registration.keyColumn,finalText:registration.finalText};
    for (const k of ['keyTarget','receiptTarget','stateTarget','nonceTarget','echoTarget']) {
      const v=registration[k];
      if (!slot(v) || targets.has(v)) return fail('receipt');
      targets.add(v); cfg[k]=v;
    }
  } else if (registration!==null) return fail('target');
  const observed=new Set(), mapped=[];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length!==cols.size) return fail('value');
    const cells=new Map();
    for (const p of row) {
      if (!Array.isArray(p) || p.length!==2 || !cols.has(p[0]) || cells.has(p[0]) ||
          typeof p[1]!=='string' || p[1].length>120) return fail('value');
      cells.set(p[0],p[1]);
    }
    if (cfg) {
      const v=cells.get(cfg.keyColumn);
      if (!key(v) || observed.has(v)) return fail('receipt');
      observed.add(v);
    }
    mapped.push([...cells]);
  }
  return {ok:true,steps:out,rows:mapped,registration:cfg};
}
