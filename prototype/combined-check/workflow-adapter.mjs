import { mountWorkflowUI } from './workflow-ui.mjs';

// record: the values of the data row in view, in column order.
export function workflowColumns(table, record) {
  const headers = table?.header ? table.rows?.[0]?.values : null;
  return (table?.columns ?? []).map((id, i) => {
    let index = i + 1, letter = '';
    while (index > 0) {
      index--;
      letter = String.fromCharCode(65 + index % 26) + letter;
      index = Math.floor(index / 26);
    }
    const title = headers?.[i];
    const value = record?.values?.[i];
    return { id, label: letter + '列' + (typeof title === 'string' && title.trim() ? ' ' + title : ''),
      ...(typeof value === 'string' ? { value } : {}) };
  });
}

// The panel supplies the functions and local state. There is no execution or permission API here.
export function connectWorkflowUI(root, bridge, { readContext, onReturnToCell, bar, tail } = {}) {
  let current = {}, initialized = false;
  const view = mountWorkflowUI(root, {
    onPick(kind, id, columnId) {
      return bridge.pick(kind === 'fill' ? 'input' : kind, id, kind === 'fill' ? columnId : undefined);
    },
    onChange(steps) { bridge.syncSteps?.(steps); },
    onConfirm(steps, mode) { bridge.review(steps, mode); },
    onResume(steps, which) { bridge.resume(steps, which); },
    onAnswer(steps, name) { bridge.answer(steps, name); },
    onEdit() { bridge.edit(); },
    onCancel() { return bridge.cancelPick(); },
    onReturnToCell(rowNumber,columnId) {
      if (!bridge.returnToCell?.(rowNumber,columnId)) return;
      onReturnToCell?.(rowNumber,columnId); refresh();
    },
  }, bar, tail);

  function refresh() {
    const context = readContext?.() ?? {};
    const problem = context.table?.generation === current.problem?.generation ? current.problem : null;
    const first = !initialized || current.replaceSteps === true;
    initialized = true;
    const steps = current.steps ?? [];
    const { remap, clearSteps, replaceSteps } = current;
    current = { ...current, replaceSteps: false, remap: undefined, clearSteps: false };
    // Last: the view may start the next selection, which calls back into this function.
    view.render({ problem, stage: current.stage, screen: current.screen, outcome: current.outcome, halted: current.halted, mappings: current.mappings,
      reviewNotice: current.reviewNotice, settingProblem: current.settingProblem, pickingStepId: current.pickingStepId,
      pickFeedback: current.pickFeedback, remap, clearSteps, replaceSteps,
      columns: workflowColumns(context.table, context.record),
      ...(first ? { steps } : {}),
    });
  }

  const unsubscribe = bridge.subscribe(next => {
    current = next;
    refresh();
  });
  return Object.freeze({ refresh, disconnect: unsubscribe });
}
