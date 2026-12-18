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
  let current = {}, initialized = false;
  const view = mountWorkflowUI(root, {
    onPick(kind, id, columnId) {
      return bridge.pick(kind === 'fill' ? 'input' : kind, id, kind === 'fill' ? columnId : undefined);
    },
    onConfirm(steps) { return bridge.review(steps); },
    onCancel() { return bridge.cancelPick(); },
    onPlan,
    onReturnToCell,
  });

  function refresh() {
    const context = readContext?.() ?? {};
    view.render({ ...context, pickingStepId: current.pickingStepId, allowRegister: current.allowRegister,
      columns: workflowColumns(context.table),
      ...(current.target ? { target: current.target } : {}),
      ...(!initialized || current.replaceSteps === true ? { steps: current.steps ?? [] } : {}),
    });
    initialized = true;
    if (current.replaceSteps === true || current.target) current = { ...current, replaceSteps: false, target: null };
  }

  const unsubscribe = bridge.subscribe(next => { current = next; refresh(); });
  return Object.freeze({ refresh, disconnect: unsubscribe });
}
