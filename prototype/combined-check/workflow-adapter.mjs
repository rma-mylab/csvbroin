import { mountWorkflowUI } from './workflow-ui.mjs';

export function workflowColumns(table) {
  const headers = table?.header ? table.rows?.[0]?.values : null;
  return (table?.columns ?? []).map((id, i) => {
    let index = i + 1, letter = '';
    while (index > 0) {
      index--;
      letter = String.fromCharCode(65 + index % 26) + letter;
      index = Math.floor(index / 26);
    }
    const title = headers?.[i];
    return { id, label: letter + '列' + (typeof title === 'string' && title.trim() ? '：' + title : '') };
  });
}

// The panel supplies the functions and local state. There is no execution or permission API here.
export function connectWorkflowUI(root, bridge, { readContext, onPlan, onReturnToCell } = {}) {
  let current = {}, initialized = false, reviewing = false;
  const view = mountWorkflowUI(root, {
    onPick(kind, id, columnId) {
      return bridge.pick(kind === 'fill' ? 'input' : kind, id, kind === 'fill' ? columnId : undefined);
    },
    onChange(steps) { bridge.syncSteps?.(steps); },
    onConfirm(steps) {
      if (bridge.review(steps) !== true) return;
      reviewing = true;
      refresh();
    },
    onEdit() { reviewing = false; bridge.dismissProblem?.(); refresh(); },
    onCancel() { return bridge.cancelPick(); },
    onPlan,
    onReturnToCell(rowNumber,columnId) {
      if (!bridge.returnToCell?.(rowNumber,columnId)) return;
      reviewing = false; onReturnToCell?.(rowNumber,columnId); refresh();
    },
  });

  function refresh() {
    const context = readContext?.() ?? {};
    const problem = context.table?.generation === current.problem?.generation ? current.problem : null;
    // From checking to the end of the run, what was checked cannot be edited.
    const locked = ['preflight', 'ready', 'applying', 'next', 'pending-receipt'].includes(current.stage);
    const active = problem || reviewing || locked ? 'run' : context.active;
    view.render({ ...context, active, problem, locked, halted: current.halted, mappings: current.mappings,
      reviewNotice: current.reviewNotice, pickingStepId: current.pickingStepId, allowRegister: current.allowRegister,
      pickFeedback: current.pickFeedback, paused: current.paused,
      columns: workflowColumns(context.table),
      ...(current.target ? { target: current.target } : {}),
      ...(!initialized || current.replaceSteps === true ? { steps: current.steps ?? [] } : {}),
    });
    initialized = true;
    if (current.replaceSteps === true || current.target) current = { ...current, replaceSteps: false, target: null };
  }

  const unsubscribe = bridge.subscribe(next => {
    if ((current.stage && !next.stage) || next.reviewed === false) reviewing = false;
    current = next;
    refresh();
  });
  return Object.freeze({ refresh, disconnect: unsubscribe });
}
