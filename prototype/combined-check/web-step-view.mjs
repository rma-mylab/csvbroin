import { checkboxAction, fitValue, foldText, switchValue } from './web-values.mjs';

export const kindWords = Object.freeze({ input:'入力', click:'クリック', scroll:'スクロール', wait:'待機' });
// text is what the user typed into the step, value what the row has in the column of the step. Both are shown as text only.
export const waitText = ({ mode, text, seconds }, value='', verb='') => mode==='seconds' ? seconds+'秒待つ' :
  mode==='value' && !value ? '表の値が出るまで'+verb+'（最大'+seconds+'秒）' :
  '「'+(mode==='value' ? value : text)+'」が'+(mode==='vanish' ? '消える' : '出る')+'まで'+verb+'（最大'+seconds+'秒）';
export const cellOf = (op, row) => row?.cells.find(([column])=>column===op?.column)?.[1] ?? '';
export const shorten = text => Array.from(text).length>40 ? Array.from(text).slice(0,39).join('')+'…' : text;

export function createStepView({ node, targetKind, columnName, clueFor }) {
  // What goes into a field of this kind, as { value, note }. worded: a choice of a list that the
  // page found by its words.
  function written(field, text, worded, keepBlank) {
    if (text==='') return { value:'', note:keepBlank ? '（空欄：入力しません。元の値を残します）' : field==='checkbox' ? '（空欄：オフにします）' : '（空欄：欄を空にします）' };
    if (field==='checkbox' && switchValue(text)!==null) return { value:switchValue(text) ? 'オンにする' : 'オフにする', note:'' };
    if (text.trim()==='') return { value:'', note:'（空白だけの値）' };
    if (field==='radio' || (field==='select' && worded)) return { value:foldText(text), note:'（表示文字で選びます）' };
    const value=fitValue(field,text);
    return value===null || value===text ? { value:text, note:'' } : { value, note:'（「'+text+'」を欄の形式に変換します）' };
  }
  // The first earlier click step that looks for the same element, or 0. What the buttons around it
  // say is left out: the page may show other ones by the time it is chosen again.
  function sameClickStep({ plan, entries }, step) {
    const clueAt=i => {
      const op=plan[i], entry=op.kind==='click' ? entries.find(x=>x.target===op.target) : null;
      const clue=entry && clueFor(entry.id);
      return clue ? JSON.stringify([clue.type,clue.id,clue.name,clue.label,clue.dialog]) : null;
    };
    const clue=clueAt(step-1);
    return clue===null ? 0 : plan.findIndex((_,i)=>i<step-1 && clueAt(i)===clue)+1;
  }
  // Result text only: shorten the row value here. row: the one whose value a wait looks for, or null.
  function stepWords(entries, op, row) {
    const entry=entries.find(x=>x.target===op.target), what=entry?.name ? '「'+entry.name+'」' : targetKind(entry?.field,entry?.shape);
    if (op.kind==='wait') return op.mode==='value' && !cellOf(op,row) ? columnName(op)+' の値が出るまで待つ' : waitText(op,shorten(cellOf(op,row)),'待つ');
    return op.kind==='click' ? what+'を押す' : op.kind==='scroll' ? what+'へ移動' : columnName(op)+' → '+(entry?.name || targetKind(entry?.field,entry?.shape));
  }
  // An empty cell that is not entered, as the user chose.
  const leftAlone = (op, row, keepBlank) => op.kind==='input' && keepBlank && cellOf(op,row)==='';
  // running: the line of the run screen, where an empty cell that is left alone is told by its state.
  function planLine(view, op, row, step, at, running=false) {
    const line=node('li',undefined,'web-plan-step'), entry=view.entries.find(x=>x.target===op.target);
    line.dataset.kind=op.kind==='input' ? 'fill' : op.kind;
    const badge=node('span',String(step),'workflow-number');
    badge.setAttribute('aria-hidden','true');
    const text=node('span',undefined,'web-plan-text');
    text.append(node('span',step+'：'+kindWords[op.kind]+'｜','workflow-sr')); // The badge is not read aloud.
    const column=columnName(op);
    const named=entry?.name ? '「'+entry.name+'」' : '';
    if (op.kind==='wait') {
      const value=cellOf(op,row);
      text.append(node('span',op.mode==='value' && !value ? column+' の値が出るまで待つ（最大'+op.seconds+'秒）' : waitText(op,value,'待つ')));
      line.append(badge,text);
      return line;
    }
    const what=named || targetKind(entry?.field,entry?.shape);
    if (op.kind==='click') text.append(node('span',what+'を押す'));
    else if (op.kind==='scroll') text.append(node('span',what+'へ移動'));
    else text.append(node('span',column+' → '+(entry?.name || targetKind(entry?.field,entry?.shape))));
    // Two buttons may be called the same, so a step that clicks an earlier one again says so.
    const same=op.kind==='click' ? sameClickStep(view,step) : 0;
    if (same) text.append(node('span','（手順'+same+'と同じ対象）','web-plan-note'));
    if (op.kind==='input' && row) {
      const raw=cellOf(op,row);
      const { value, note }=op.mapping && !leftAlone(op,row,view.keepBlank) ?
        {value:({choose:op.available?'照合済み':'入力先で確認',on:'オン',off:'オフ',skip:'行を飛ばす',unset:'未選択'})[checkboxAction(op.mapping,raw)],note:'（表：'+(raw||'空欄')+'）'} :
        written(entry.field,raw,view.worded.get(step)?.has(at),view.keepBlank);
      text.append(node('span','：'));
      if (value) text.append(node('span',value,'web-plan-value'));
      if (note && !(running && leftAlone(op,row,view.keepBlank))) text.append(node('span',note,'web-plan-note'));
    }
    line.append(badge,text);
    return line;
  }
  return { planLine, stepWords, leftAlone };
}
