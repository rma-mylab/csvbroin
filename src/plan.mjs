import { scenarioTableView, selectedDataRow, batchDataRows } from './data.mjs';
import { compileRecord, inspectRecordCells } from './record-plan.mjs';
import {
  SCENARIO_VERSION, DEMO_SCOPE, MAX_SCENARIO_BYTES, MAX_SCENARIO_STEPS, ScenarioError,
  demoHeadings, demoConstants, encodeScenario, parseScenario, resolveScenarioColumns, validateScenario,
} from './scenario.mjs';

const $ = id => document.getElementById(id);
const labels = Object.freeze({
  item: '品名', note: 'メモ', region: '地区', enabled: '有効', priority: '優先度', bottom: 'スクロール確認用',
  search: '検索の例', preview: '確認する（登録なし）', register: '登録の例（設計のみ）',
});
const commands = Object.freeze({
  fill: '文字を入力', select: '選択肢を選ぶ', click: 'ボタンを押す',
  scroll: '表示位置へ移動', wait: '条件を待つ', assert: '結果を確認',
});
const conditions = Object.freeze({
  'item-visible': '品名欄が見える', 'demo-search-result': '架空の検索結果が見える',
  'demo-preview-result': '確認結果が見える', 'demo-registration-marker': '登録結果の目印（設計のみ）',
});
const choices = new Map([
  ['region', ['regionNorth', 'regionSouth']], ['enabled', ['enabledOn', 'enabledOff']],
  ['priority', ['priorityNormal', 'priorityUrgent']],
]);
const purposes = Object.freeze({ search: '検索', preview: '確認', register: '登録（実行しない）' });
const reasons = Object.freeze({
  READY: '照合済み', REMAP: '再割当が必要', NO_HEADER: '見出しのある表がありません',
  MISSING: '一致する見出しがありません', AMBIGUOUS: '見出しが重複しています', STALE: '表または列が変更されました',
});
const empty = () => ({ version: SCENARIO_VERSION, scope: DEMO_SCOPE, steps: [], columns: [] });
let scenario = empty(), target = null, editing = -1, pending = null, loadRevision = 0, closed = false;
const manual = new Map(), downloads = new Set();

function status(text, error = false) {
  $('planStatus').textContent = text;
  $('planStatus').classList.toggle('error', error);
}
function options(select, entries, preferred = select.value) {
  select.replaceChildren(...entries.map(([v, text]) => new Option(text, v)));
  if (entries.some(([v]) => v === preferred)) select.value = preferred;
}
function view() {
  const table = scenarioTableView();
  const header = table?.rows[0]?.values ?? [];
  const all = table?.columns.map((id, i) => ({ id, caption: header[i] ?? '', index: i })) ?? [];
  return { table, all };
}
function describeColumn(column) {
  return (column.index + 1) + '列目' + (column.caption ? '：' + column.caption.slice(0, 50) : '');
}
function autoHeading(column, current) {
  const match = Object.entries(demoHeadings).find(([, value]) => value === column.caption);
  if (!match || current.all.filter(c => c.caption.trim() === column.caption).length !== 1) return null;
  return match[0];
}
function selectedColumns(current) {
  const auto = resolveScenarioColumns(scenario, current.table);
  return new Map(auto.map(route => {
    if (!manual.has(route.slot)) return [route.slot, route];
    const m = manual.get(route.slot);
    const matches = current.table?.generation === m.generation
      && current.all.find(c => c.id === m.id && c.caption === m.caption);
    return [route.slot, { slot: route.slot, columnId: matches ? m.id : null, reason: matches ? 'READY' : 'STALE' }];
  }));
}

export function runSnapshot() {
  if (editing >= 0 || pending || $('planPick').disabled) throw Error('EDITING');
  return compileRecord(scenario, selectedDataRow(), selectedColumns(view()));
}

export function batchSnapshot(all) {
  if (editing >= 0 || pending || $('planPick').disabled) throw Error('EDITING');
  const routes = selectedColumns(view());
  return Object.freeze(batchDataRows(all).map(row =>
    Object.freeze({ id: row.id, ...compileRecord(scenario, row, routes) })));
}

// Called only after the unchanged prepare path has stopped before effects.
export function describePreparationCells(all) {
  if (editing >= 0 || pending || $('planPick').disabled) return null;
  const current = view();
  if (!current.table) return null;
  return { generation: current.table.generation,
    issues: inspectRecordCells(scenario, batchDataRows(all), selectedColumns(current)) };
}

function form() {
  const type = $('planType').value;
  const withSource = type === 'fill' || type === 'select';
  const columns = $('planSourceType').value === 'column';
  const withCondition = type === 'wait' || type === 'assert';
  $('planTarget').hidden = withCondition;
  $('planTarget').textContent = target ? '対象：' + labels[target] : '要素未選択';
  $('planSource').hidden = !withSource;
  $('planColumnLabel').hidden = !columns;
  $('planConstantLabel').hidden = columns;
  $('planConditionLabel').hidden = !withCondition;
  $('planTimeoutLabel').hidden = type !== 'wait';
  const keys = type === 'select' ? (choices.get(target) ?? []) : ['itemExample', 'noteExample'];
  options($('planConstant'), keys.map(k => [k, demoConstants[k]]));
  const current = view();
  options($('planColumn'), [['', '列を選択'], ...current.all.map(c => [String(c.id), describeColumn(c)])]);
  $('planAdd').textContent = editing < 0 ? '手順を追加' : '手順を更新';
  $('planEditCancel').hidden = editing < 0;
}

function routeText(step) {
  let text = commands[step.type];
  if (step.targetKey) text += '：' + labels[step.targetKey];
  if (step.purpose) text += ' / ' + purposes[step.purpose];
  if (step.conditionKey) text += '：' + conditions[step.conditionKey];
  if (step.timeoutMs) text += ' / ' + step.timeoutMs + ' ms';
  if (step.source) text += step.source.kind === 'constant'
    ? ' ← ' + demoConstants[step.source.key] : ' ← 列 ' + step.source.slot;
  return text;
}
function button(text, action, disabled = false) {
  const control = document.createElement('button');
  control.textContent = text;
  control.disabled = disabled;
  control.onclick = action;
  return control;
}
function removeUnused(model) {
  const used = new Set(model.steps.filter(s => s.source?.kind === 'column').map(s => s.source.slot));
  model.columns = model.columns.filter(c => used.has(c.slot));
}
function accept(model) {
  removeUnused(model);
  scenario = validateScenario(model);
  for (const key of manual.keys()) if (!scenario.columns.some(c => c.slot === key)) manual.delete(key);
}
function resetEdit() {
  editing = -1;
  $('planColumn').value = '';
}
function editStep(index) {
  const step = scenario.steps[index];
  target = step.targetKey ?? null;
  editing = index;
  $('planType').value = step.type;
  if (step.conditionKey) $('planCondition').value = step.conditionKey;
  if (step.timeoutMs) $('planTimeout').value = String(step.timeoutMs);
  if (step.source) $('planSourceType').value = step.source.kind;
  form();
  if (step.source?.kind === 'constant') $('planConstant').value = step.source.key;
  if (step.source?.kind === 'column') {
    const value = selectedColumns(view()).get(step.source.slot)?.columnId;
    $('planColumn').value = value === null || value === undefined ? '' : String(value);
  }
  $('planType').focus();
}
function move(index, delta) {
  const copy = structuredClone(scenario);
  [copy.steps[index], copy.steps[index + delta]] = [copy.steps[index + delta], copy.steps[index]];
  accept(copy);
  resetEdit();
  render();
  $('planSteps').children[index + delta]?.querySelector('button')?.focus();
}
function render() {
  if ($('planPane').hidden) return;
  form();
  const current = view();
  const routes = selectedColumns(current);
  $('planSteps').replaceChildren(...scenario.steps.map((step, index) => {
    const li = document.createElement('li');
    const description = document.createElement('div');
    description.textContent = routeText(step);
    const actions = document.createElement('div');
    actions.className = 'row';
    actions.append(button('編集', () => editStep(index)),
      button('上へ', () => move(index, -1), index === 0),
      button('下へ', () => move(index, 1), index === scenario.steps.length - 1),
      button('削除', () => {
        const copy = structuredClone(scenario);
        copy.steps.splice(index, 1);
        accept(copy);
        resetEdit();
        render();
      }));
    li.append(description, actions);
    return li;
  }));
  $('planLinks').replaceChildren(...scenario.columns.map(ref => {
    const route = routes.get(ref.slot);
    const found = current.all.find(c => c.id === route.columnId);
    const li = document.createElement('li');
    const detail = document.createElement('p');
    detail.textContent = '列 ' + ref.slot + '：' + reasons[route.reason] + (found ? ' / ' + describeColumn(found) : '');
    const choice = document.createElement('select');
    choice.setAttribute('aria-label', '列 ' + ref.slot + ' を再割当');
    options(choice, [['', '列を選択'], ...current.all.map(c => [String(c.id), describeColumn(c)])],
      found ? String(found.id) : '');
    li.append(detail, choice, button('この列に対応', () => {
      const updated = view();
      const found = updated.all.find(c => String(c.id) === choice.value);
      if (!found || updated.table.generation !== current.table?.generation) {
        return status('表がありません、または変更されました。選び直してください。', true);
      }
      const copy = structuredClone(scenario);
      copy.columns.find(c => c.slot === ref.slot).headingKey = autoHeading(found, updated);
      accept(copy);
      manual.set(ref.slot, { id: found.id, caption: found.caption, generation: updated.table.generation });
      status('列の対応を設定しました。');
      render();
    }, !current.all.length));
    return li;
  }));
}

document.addEventListener('plan-show', render);
document.addEventListener('plan-target', event => {
  if ($('planPane').hidden || typeof event.detail !== 'string' || !Object.hasOwn(labels, event.detail)) return;
  target = event.detail;
  const t = $('planType');
  if (target in purposes) t.value = 'click';
  else if (t.value !== 'scroll') t.value = choices.has(target) ? 'select' : 'fill';
  form();
});
options($('planCondition'), Object.entries(conditions));
$('planType').onchange = $('planSourceType').onchange = form;
$('planEditCancel').onclick = () => { resetEdit(); render(); };

$('planAdd').onclick = () => {
  const type = $('planType').value;
  const step = { type };
  const copy = structuredClone(scenario);
  if (editing < 0 && copy.steps.length === MAX_SCENARIO_STEPS) {
    return status('登録できる手順は24件までです。', true);
  }
  let mapping;
  if (type === 'wait' || type === 'assert') {
    step.conditionKey = $('planCondition').value;
    if (type === 'wait') step.timeoutMs = $('planTimeout').valueAsNumber;
  } else {
    if (!target) return status('画面から対象の要素を選んでください。', true);
    step.targetKey = target;
    if (type === 'click') step.purpose = target;
    if (type === 'fill' || type === 'select') {
      if ($('planSourceType').value === 'constant') step.source = { kind: 'constant', key: $('planConstant').value };
      else {
        const current = view();
        const c = current.all.find(c => String(c.id) === $('planColumn').value);
        if (!c) return status('データタブで表を用意し、使用する列を選んでください。', true);
        const existing = [...selectedColumns(current).values()].find(route => route.columnId === c.id);
        const unused = Array.from({ length: 8 }, (_, i) => 'c' + (i + 1))
          .find(slot => !copy.columns.some(ref => ref.slot === slot));
        const slot = existing?.slot ?? unused;
        if (!slot) return status('異なる列の対応は8件までです。先に不要な手順を削除してください。', true);
        if (!existing) copy.columns.push({ slot, headingKey: autoHeading(c, current) });
        step.source = { kind: 'column', slot };
        mapping = [slot, { id: c.id, caption: c.caption, generation: current.table.generation }];
      }
    }
  }
  if (editing < 0) copy.steps.push(step);
  else copy.steps[editing] = step;
  try {
    accept(copy);
    if (mapping) manual.set(...mapping);
    status('手順を保存前の一覧に反映しました。ページの操作は行っていません。');
    resetEdit();
    render();
  } catch {
    status('操作の種類、対象、固定値または待ち時間の組み合わせを確認してください。', true);
  }
};

function revoke(url) {
  if (downloads.delete(url)) URL.revokeObjectURL(url);
}
$('planSave').onclick = () => {
  if (!scenario.steps.length) return status('保存する手順がありません。', true);
  try {
    const data = encodeScenario(scenario);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    downloads.add(url);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'csvbroin-scenario.json';
    a.click();
    setTimeout(() => revoke(url), 30000);
    status('手順のダウンロードを要求しました。');
  } catch {
    status('手順を保存できませんでした。', true);
  }
};
function dismiss() {
  pending = null;
  $('planLoad').close();
}
$('planLoadCancel').onclick = $('planLoad').oncancel = dismiss;
$('planFile').onchange = async event => {
  const file = event.target.files[0], seq = ++loadRevision;
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > MAX_SCENARIO_BYTES) throw new ScenarioError('BYTE_LIMIT');
    const data = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    const imported = parseScenario(data);
    if (closed || seq !== loadRevision || $('planPane').hidden) return;
    pending = imported;
    $('planLoadText').textContent = imported.steps.length + '件の手順で一覧を置き換えます。動作の実行は行いません。';
    $('planLoad').showModal();
  } catch (error) {
    if (seq === loadRevision && !closed) status('手順JSONを読み込めません（' +
      (error instanceof ScenarioError ? error.code : 'ENCODING') + '）。現在の手順は変更していません。', true);
  }
};
$('planLoadCommit').onclick = () => {
  if (!pending) return;
  scenario = pending;
  dismiss();
  manual.clear();
  target = null;
  resetEdit();
  render();
  status('手順を読み込みました。列の照合結果を確認してください。動作は実行していません。');
};
window.addEventListener('pagehide', () => {
  closed = true;
  loadRevision++;
  for (const url of downloads) revoke(url);
  manual.clear();
  scenario = empty();
  pending = null;
  target = null;
});
