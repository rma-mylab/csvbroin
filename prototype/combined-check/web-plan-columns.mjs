import { matchColumns } from './web-plans.mjs';

// Input steps write a column, and a wait may look for one (#121).
export const usesColumn = step => step.kind==='fill' || (step.kind==='wait' && step.mode==='value');
export const pendingFrom=1e12;

// Work on a copy. The panel applies the column updates even if the plan cannot be saved.
export function savedSteps(listedSteps, table, { columns:previous, guessed, target }) {
  const columns=new Map(previous), names=table?.names;
  const assigned=new Set(), unassigned=[];
  const steps=listedSteps.map(step=>{
    if (step.kind==='wait' && !usesColumn(step)) return { kind:'wait', mode:step.mode, text:step.text, seconds:step.seconds };
    if (!usesColumn(step)) return { kind:step.kind, target:target(step.id) };
    const at=table ? table.columns.indexOf(step.columnId) : -1;
    const former=columns.get(step.id);
    if (at>=0) {
      // The position can move while the original heading is still awaiting confirmation.
      const header=(guessed.get(step.id)===step.columnId ? former?.header : names?.[at]) ?? null;
      columns.set(step.id,{ column:at+1, header });
      assigned.add(at+1);
    } else if (step.columnId===undefined) columns.delete(step.id);
    const saved={ column:null, header:null, ...columns.get(step.id),
      ...(step.kind==='fill' ? { kind:'fill', target:target(step.id) } : { kind:'wait', mode:step.mode, seconds:step.seconds }) };
    if (table && at<0 && step.columnId!==undefined && former) unassigned.push({ id:step.id, pending:step.columnId>pendingFrom, saved });
    return saved;
  });
  // With a table loaded, an obsolete column ID is unassigned. A pending
  // saved step may keep its position only if no active step uses it.
  for (const {id,pending,saved} of unassigned) if (!pending || assigned.has(saved.column)) {
    saved.column=null;
    if (names?.includes(saved.header)) saved.header=null;
    columns.set(id,{ column:null, header:saved.header });
  }
  return { steps, columns };
}

// Return null without a table or pending steps. An empty mapping means none matched.
export function columnMatches(listedSteps, table, columns) {
  if (!table) return null;
  const pending=kind=>listedSteps.filter(step=>step.kind===kind && usesColumn(step) && step.columnId>pendingFrom);
  const fills=pending('fill'), reads=pending('wait'), waiting=[...fills,...reads];
  if (!waiting.length) return null;
  const taken=listedSteps.filter(step=>step.kind==='fill').map(step=>table.columns.indexOf(step.columnId)).filter(at=>at>=0);
  const match=(steps,used)=>matchColumns(steps.map(step=>columns.get(step.id) ?? { column:null, header:null }),table,used);
  // A wait only reads, so that no column is taken from a field by it. Its number alone tells too little: to wait for
  // the value of another column would let the wrong row pass (#121). Then the user chooses the column.
  const found=[...match(fills,taken),...match(reads,[]).map(x=>x?.sure ? x : null)];
  const moved=waiting.flatMap((step,i)=>found[i] ? [[step.columnId,table.columns[found[i].at]]] : []);
  const guesses=waiting.flatMap((step,i)=>found[i] && !found[i].sure ? [[step.id,table.columns[found[i].at]]] : []);
  return { moved, guesses };
}
