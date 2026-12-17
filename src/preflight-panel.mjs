import { focusDataCell } from './data.mjs';
import { describePreparationCells } from './plan.mjs';

const section = document.getElementById('preflightIssues');
const list = section.querySelector('ul');
const reasons = Object.freeze({
  VALUE_INVALID: '文字数・改行・文字種を確認',
  OPTION_INVALID: '選択肢にない値',
});

export function clearPreparationIssues() {
  section.hidden = true;
  list.replaceChildren();
}

export function showPreparationIssues(status, code, all = false) {
  if (code !== 'COLUMN_INVALID' && !Object.hasOwn(reasons, code)) return false;
  let report;
  try { report = describePreparationCells(all); } catch { return false; }
  if (!report?.issues.length) return false;
  const { generation, issues } = report;
  list.replaceChildren(...issues.map(({ row, column, code }) => {
    const item = document.createElement('li');
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.textContent = row + '行目・' + column + '列目：' + reasons[code];
    jump.onclick = () => {
      if (!section.hidden && !focusDataCell(generation, row, column)) clearPreparationIssues();
    };
    item.append(jump);
    return item;
  }));
  status.after(section);
  section.hidden = false;
  return true;
}

document.addEventListener('run-pane-leaving', clearPreparationIssues);
document.getElementById('batchRange').addEventListener('change', clearPreparationIssues);
window.addEventListener('pagehide', clearPreparationIssues);
