// Explicit private workflow. Target slots identify steps, while columns supply row values.
const slot = x => typeof x === 'string' && /^[1-9][0-9]?$/.test(x);
const col = x => Number.isSafeInteger(x) && x > 0;
const fail = code => ({ok:false,code});
const waitModes = ['appear','vanish','seconds'];
// Differences of white space never matter when a text is looked for.
export function bareText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g,'') : '';
}
// What is still missing in a wait step: 'text', 'seconds' or null.
export function waitProblem({mode,text,seconds}) {
  if (!waitModes.includes(mode)) return 'text';
  if (mode !== 'seconds' && !bareText(text)) return 'text';
  return Number.isSafeInteger(seconds) && seconds >= 1 && seconds <= 300 ? null : 'seconds';
}
export function normalizeWebWorkflow(steps, rows) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 24 ||
      !Array.isArray(rows) || !rows.length || rows.length > 2000) return fail('target');
  const cols = new Set(), inputs = new Set(), targets = new Set(), out = [];
  for (const x of steps) {
    if (!x) return fail('target');
    if (x.kind === 'input') {
      if (!col(x.column) || !col(x.target) || x.target > 99 || inputs.has(x.target)) return fail('target');
      inputs.add(x.target);
      cols.add(x.column);
      out.push({kind:'input',target:x.target,column:x.column});
    } else if (['click','scroll'].includes(x.kind)) {
      if (!slot(x.target) || targets.has(x.target)) return fail('target');
      targets.add(x.target); out.push({kind:x.kind,target:x.target});
    } else if (x.kind === 'wait') {
      if (waitProblem(x)) return fail('target');
      out.push({kind:'wait',mode:x.mode,seconds:x.seconds,...(x.mode==='seconds'?{}:{text:bareText(x.text)})});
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
