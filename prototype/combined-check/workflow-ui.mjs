// Presentation only: no site commands, storage, or Chrome API calls.
const kinds = Object.freeze({ fill: '入力', click: 'クリック', scroll: 'スクロール', register: '登録（別確認）' });
const tabs = Object.freeze({ data: 'データ', plan: '操作設定', run: '実行前確認' });
const maxSteps = 20;
export const requiresColumn = kind => kind === 'fill';
export function stepSummary(step, columns = []) {
  const label = Object.hasOwn(kinds, step.kind) ? kinds[step.kind] : '未設定';
  const target = step.targetLabel || (step.lost ? '選び直しが必要' : step.kind === 'scroll' ? '移動先の要素を選択' : '対象の欄を選択');
  const column = columns.find(item => item.id === step.columnId)?.label || '列を選択';
  return label + '｜' + target + (requiresColumn(step.kind) ? ' ← ' + column : '');
}

export function mountWorkflowUI(root, actions = {}) {
  const doc = root.ownerDocument;
  let model = {};
  let steps = [];
  let selected = null;
  let serial = 0;
  let adding = false;

  function el(tag, text, cls) {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function button(text, callback, disabled = false) {
    const node = el('button', text);
    node.type = 'button';
    node.disabled = Boolean(disabled);
    node.onclick = callback;
    return node;
  }
  function field(text, control) {
    const label = el('label', text);
    label.append(control);
    return label;
  }
  const published = () => steps.map(({ id, kind, columnId }) =>
    ({ id, kind, ...(requiresColumn(kind) ? { columnId } : {}) }));
  // The panel owns the targets. A step keeps its kind, order and column when its target is lost.
  function reconcile() {
    if (!Array.isArray(model.mappings)) return;
    for (const step of steps) {
      const found = model.mappings.find(item => item.id === step.id && item.kind === step.kind &&
        (!requiresColumn(step.kind) || item.columnId === step.columnId));
      if (found) step.lost = false;
      else if (step.targetLabel) step.lost = true;
      step.targetLabel = found?.label ?? '';
    }
  }
  // Why the review cannot be opened yet; empty when it can.
  function blocked(columns) {
    const numbers = test => steps.flatMap((step, index) => test(step) ? [index + 1] : []).join('、');
    if (model.halted) return '一部入力または結果不明で停止しました。対象ページの状態を確認し、同じ行は再入力しないでください。' +
      '確認後に別の行を扱う場合は、パネルを閉じて、対象ページのツールバーから開き直してください。';
    if (model.paused) return '一時停止中です。対象のウィンドウに戻ると続けられます。';
    if (model.pickingStepId != null) return '対象の選択を終えると、実行前確認へ進めます。';
    if (adding) return '追加する操作の種類を選ぶか、追加を取り消してください。';
    if (!steps.length) return '手順を追加してください。';
    if (steps.some(step => step.kind === 'register' && !model.allowRegister)) return 'この画面では登録の手順を使えません。';
    const column = numbers(step => requiresColumn(step.kind) && !columns.some(item => item.id === step.columnId));
    if (column) return 'CSVの転記元の列が未選択の手順：' + column + '。手順を押して列を選んでください。';
    const lost = numbers(step => !step.targetLabel && step.lost);
    if (lost) return '選び直しが必要な手順：' + lost + '。手順を押し、「画面の対象を選ぶ」でもう一度選んでください。';
    const unset = numbers(step => !step.targetLabel);
    return unset ? '対象が未選択の手順：' + unset + '。手順を押し、「画面の対象を選ぶ」で選んでください。' : '';
  }
  function update(focus) {
    paint();
    if (focus) root.querySelector(focus)?.focus();
  }
  function add(kind) {
    if (!Object.hasOwn(kinds, kind) || (kind === 'register' && !model.allowRegister) || steps.length >= maxSteps) return;
    do { selected = 'workflow-' + ++serial; } while (steps.some(step => step.id === selected));
    steps.push({ id: selected, kind });
    adding = false;
    actions.onChange?.(published());
    update('[data-workflow-pick]');
  }
  function paint() {
    const active = Object.hasOwn(tabs, model.active) ? model.active : 'plan';
    const path = el('ol', undefined, 'workflow-path');
    for (const [key, label] of Object.entries(tabs)) {
      const item = el('li', label);
      if (key === active) item.setAttribute('aria-current', 'step');
      path.append(item);
    }
    const body = el('div');
    if (model.paused) {
      const pausedNote = el('p', model.paused, 'workflow-paused');
      pausedNote.setAttribute('role', 'status');
      body.append(pausedNote);
    }
    const columns = model.columns ?? [];
    const shown = step => model.halted ? { ...step, targetLabel: '結果の確認が必要' } : step;
    if (active === 'data') {
      const where = [model.displayRow == null ? '' : model.displayRow + '行目', model.displayColumn].filter(Boolean);
      body.append(el('p', where.length ? '選択中：' + where.join('／') : '表を開き、確認するセルを選んでください。'));
      body.append(el('p', 'セルは現在地、列は転記元、行は試すデータです。'));
      if (actions.onPlan) body.append(button('次へ：操作設定', () => actions.onPlan()));
    }
    if (active === 'plan') {
      const picking = model.pickingStepId != null;
      const count = el('p', '手順 ' + steps.length + ' 件');
      const list = el('ol', undefined, 'workflow-list');
      list.setAttribute('aria-label', '操作手順');
      for (const [index, step] of steps.entries()) {
        const item = el('li');
        const choose = button(stepSummary(shown(step), columns), () => { selected = step.id; adding = false; update('[data-workflow-selected="true"]'); }, picking);
        choose.setAttribute('aria-pressed', String(step.id === selected));
        choose.dataset.workflowSelected = String(step.id === selected);
        choose.title = choose.textContent;
        choose.setAttribute('aria-label', (index + 1) + '：' + choose.textContent);
        item.append(choose);
        list.append(item);
      }
      body.append(count, list);
      body.append(button('＋手順を追加', () => { adding = true; selected = null; update('[data-workflow-kind]'); }, picking || model.halted || steps.length >= maxSteps));
      if (adding) {
        const box = el('div', undefined, 'workflow-detail');
        box.append(el('p', '先に操作の種類を選んでください。'));
        for (const [kind, label] of Object.entries(kinds)) {
          if (kind === 'register' && !model.allowRegister) continue;
          const option = button(label, () => add(kind));
          option.dataset.workflowKind = kind;
          box.append(option);
        }
        box.append(button('追加を取り消す', () => { adding = false; update(); }));
        body.append(box);
      }
      const step = steps.find(item => item.id === selected);
      if (step) {
        const detail = el('section', undefined, 'workflow-detail');
        detail.setAttribute('aria-label', '選択中の手順の設定');
        detail.append(el('h3', kinds[step.kind]), el('p', 'Webの対象：' + (shown(step).targetLabel || (step.lost ? '選び直しが必要' : '未選択'))));
        if (step.targetLabel && !model.halted)
          detail.append(el('p', 'ページ上の同じ番号の印が、選んだ要素です。選んだ後は、透明な覆いがページへのクリックを受け止めます。外すには、ページをクリックして Esc を押します（対象は残ります）。'));
        if (step.lost && !model.halted && !picking)
          detail.append(el('p', '前に選んだ対象は使えなくなりました。手順の種類と順序、CSVの列は残っています。'));
        const feedback = model.pickFeedback?.id === step.id ? model.pickFeedback.text : '';
        if (model.pickingStepId === step.id) {
          detail.append(button('対象選択を取り消す', () => actions.onCancel?.()));
        } else {
          const needsColumn = requiresColumn(step.kind) && !columns.some(column => column.id === step.columnId);
          const pick = button('画面の対象を選ぶ', () => actions.onPick?.(step.kind, step.id, step.columnId),
            picking || model.paused || model.halted || needsColumn);
          pick.dataset.workflowPick = '';
          detail.append(pick);
          if (needsColumn) detail.append(el('p', '先にCSVの転記元の列を選んでください。'));
        }
        const status = el('p', feedback, 'workflow-pick-status');
        status.setAttribute('role', 'status');
        status.dataset.workflowPickStatus = '';
        detail.append(status);
        if (requiresColumn(step.kind)) {
          const sel = el('select');
          const blank = el('option', '転記元の列を選択');
          blank.value = '';
          sel.append(blank);
          for (const [index, column] of columns.entries()) {
            const option = el('option', column.label);
            option.value = String(index);
            option.selected = column.id === step.columnId;
            sel.append(option);
          }
          sel.disabled = picking || !columns.length;
          sel.onchange = () => {
            if (sel.value === '') delete step.columnId;
            else step.columnId = columns[Number(sel.value)].id;
            actions.onChange?.(published());
            update('.workflow-detail select');
          };
          detail.append(field('CSVの転記元', sel));
          if (!columns.length) detail.append(el('p', '入力の手順を使うときは、データ画面で表を開いてください。'));
        }
        if (step.kind === 'scroll') {
          // Choosing the element is the whole setting; there is no distance to enter.
          detail.append(el('p', '移動先：選んだ要素が画面の中央に来るまで移動します。'));
          if (!step.targetLabel && !step.lost) detail.append(el('p', '「画面の対象を選ぶ」を押し、移動先にしたい要素を選んでください。'));
        }
        if (step.kind === 'register') detail.append(el('p', '通常のクリックと別扱いです。開始前に別の確認が必要です。'));
        detail.append(button('この手順を削除', () => {
          steps = steps.filter(item => item.id !== step.id);
          selected = null;
          actions.onChange?.(published());
          update();
        }, picking));
        body.append(detail);
      }
      const reason = blocked(columns);
      const why = el('p', reason || model.reviewNotice || '');
      why.setAttribute('role', 'status');
      why.dataset.workflowNextStatus = '';
      body.append(button('実行前確認へ', () => actions.onConfirm?.(published()), reason), why);
      body.append(el('p', '設定するだけでは対象ページを操作しません。'));
    }
    if (active === 'run') {
      if (model.displayRow != null) body.append(el('p', '対象：' + model.displayRow + '行目のみ'));
      if (model.problem) {
        const column = model.problem.columnId == null ? 0 : columns.findIndex(entry => entry.id === model.problem.columnId) + 1;
        const coord = model.problem.rowNumber != null && column ? model.problem.rowNumber + '行目・' + column + '列目：' : '';
        const alert = el('p', coord + model.problem.message, 'workflow-problem');
        alert.setAttribute('role', 'status');
        body.append(alert);
        if (model.problem.rowNumber != null && model.problem.columnId != null) {
          body.append(button('該当セルへ戻る', () =>
            actions.onReturnToCell?.(model.problem.rowNumber, model.problem.columnId)));
        }
      } else body.append(el('p', '対象と手順を確認してください。この画面表示だけでは実行しません。'));
      if (steps.length) {
        const confirm = el('ol', undefined, 'workflow-list');
        confirm.setAttribute('aria-label', '実行する手順');
        for (const step of steps) confirm.append(el('li', stepSummary(shown(step), columns)));
        body.append(el('p', '実行する手順：'), confirm);
      }
      if (model.locked) body.append(el('p', '照合を始めた後は手順を変更できません。変更する場合は「中止」を押し、対象を選び直してください。'));
      else if (actions.onEdit) body.append(button('操作設定に戻る', () => actions.onEdit()));
    }
    root.replaceChildren(path, body);
  }
  root.classList.add('workflow-ui');
  return Object.freeze({
    render(next) {
      model = next;
      if (Array.isArray(next.steps)) steps = next.steps.map(step => ({ ...step }));
      if (next.target) {
        const step = steps.find(item => item.id === next.target.id);
        if (step) step.targetLabel = next.target.label || '';
      }
      reconcile();
      paint();
    },
  });
}
