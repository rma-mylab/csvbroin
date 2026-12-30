// Presentation only: no site commands, storage, or Chrome API calls.
// One screen: the list of steps, with every control of a step in its own row, and a
// bar of buttons at the bottom.
import { waitProblem, waitsTooSoon } from './web-workflow.mjs';
import { columnLetter } from './web-table.mjs';

const kinds = Object.freeze({ fill: '入力', click: 'クリック', scroll: 'スクロール', wait: '待機' });
const waitModes = Object.freeze({ appear: 'この文字が出るまで', vanish: 'この文字が消えるまで', value: '表の値が出るまで', seconds: '○秒待つ' });
// A text has a longest wait, the other kind a length. Each keeps its own number.
const waitOf = ({ mode, text, limit, seconds, columnId }) => mode === 'seconds' ? { mode, seconds } :
  mode === 'value' ? { mode, columnId, seconds: limit } : { mode, text, seconds: limit };
const problemOf = step => waitProblem({ ...waitOf(step), column: step.columnId });
const maxSteps = 20;
export const requiresColumn = kind => kind === 'fill';
// Input steps write a column, and a wait may look for one (#121).
const usesColumn = step => requiresColumn(step.kind) || (step.kind === 'wait' && step.mode === 'value');
// What a step does, on one line, without the value of any row: "A列 氏名 → 氏名".
const unavailable = step => step.ambiguous ? '（対象を1つに決められません）' : step.absent ? '（このページにはありません）' : '';
const targetName = step => step.targetName || (step.targetLabel ?? '');
export function stepSummary(step, columns = []) {
  const column = columns.find(item => item.id === step.columnId)?.label;
  if (step.kind === 'wait') {
    if (step.mode === 'seconds') return step.seconds + '秒待つ';
    if (step.mode === 'value') return column ? column + ' の値が出るまで待つ' : '表の値が出るまで待つ（列を選択）';
    return '「' + step.text + '」が' + (step.mode === 'appear' ? '出る' : '消える') + 'まで待つ';
  }
  if (!Object.hasOwn(kinds, step.kind)) return '未設定';
  const name = targetName(step), label = step.targetName ? '「' + step.targetName + '」' : name;
  const target = name ? name : step.lost ? '選び直しが必要' : '対象は未選択';
  const place = unavailable(step) || (step.placed ? '（位置で探します）' : '');
  if (step.kind === 'click') return name ? label + 'を押す' + place : kinds.click + '：' + target;
  if (step.kind === 'scroll') return name ? label + 'へ移動' + place : kinds.scroll + '：' + target;
  return (column ?? '列を選択') + ' → ' + target + place;
}
// A table column as offered in a row: its name and the value of the row in view.
const optionText = column => column.value === undefined ? column.label :
  column.label + '（' + (Array.from(column.value.replace(/\s+/g, ' ')).slice(0, 20).join('') || '空欄') + '）';

export function mountWorkflowUI(root, actions = {}, bar = null, tail = null) {
  const doc = root.ownerDocument;
  let model = {};
  let steps = [];
  let open = null;    // Step whose less frequent controls are shown.
  let serial = 0;
  let adding = null; // Index where the next operation goes.
  let sequence = null; // Choosing fields one after another, columns from the left.
  let notice = '';
  const barHost = bar ?? doc.createElement('div');
  const tailHost = tail ?? doc.createElement('div');

  function el(tag, text, cls) {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function button(text, callback, disabled = false, cls) {
    const node = el('button', text, cls);
    node.type = 'button';
    node.disabled = Boolean(disabled);
    node.onclick = callback;
    return node;
  }
  const columns = () => model.columns ?? [];
  const idle = () => model.stage == null || model.stage === 'mapping';
  const picking = () => model.pickingStepId != null;
  const published = () => steps.map(step => ({ id: step.id, kind: step.kind,
    ...(requiresColumn(step.kind) ? { columnId: step.columnId } : step.kind === 'wait' ? waitOf(step) : {}) }));
  const changed = () => actions.onChange?.(published());
  // The panel owns the targets. A step keeps its kind, order and column when its target is lost.
  function reconcile() {
    if (!Array.isArray(model.mappings)) return;
    for (const step of steps.filter(step => step.kind !== 'wait')) {
      const found = model.mappings.find(item => item.id === step.id && item.kind === step.kind);
      if (found) step.lost = false;
      else if (step.targetLabel) step.lost = true;
      step.targetLabel = found?.label ?? '';
      step.targetName = found?.name ?? '';
      step.seen = Boolean(found?.seen);
      step.absent = Boolean(found?.absent);
      step.ambiguous = Boolean(found?.ambiguous);
      step.placed = Boolean(found?.placed);
    }
  }
  // Why the steps cannot be run yet; empty when they can.
  function blocked() {
    const numbers = test => steps.flatMap((step, index) => test(step) ? [index + 1] : []).join('、');
    if (picking()) return '対象の選択を終えると、実行できます。';
    if (!steps.length) return '手順がありません。「連続で選ぶ」か「追加」で作ります。';
    const column = numbers(step => usesColumn(step) && !columns().some(item => item.id === step.columnId));
    if (column && !columns().length) return '表を読み込むと、実行できます。';
    if (column) return '表の列が未選択の手順：' + column + '。';
    const lost = numbers(step => !step.targetLabel && step.lost);
    if (lost) return '選び直しが必要な手順：' + lost + '。その行の「選ぶ」を押してください。';
    const unset = numbers(step => step.kind !== 'wait' && !step.targetLabel);
    if (unset) return '対象が未選択の手順：' + unset + '。その行の「選ぶ」を押してください。';
    const wait = problem => numbers(step => step.kind === 'wait' && problemOf(step) === problem);
    const soon = steps.flatMap((step, index) => waitsTooSoon(steps, index) ? [index + 1] : []).join('、');
    if (soon) return '「表の値が出るまで」の前に、検索などの入力かクリックの手順が必要です。手順：' + soon + '。';
    if (wait('text')) return '待つ文字が未入力の手順：' + wait('text') + '。';
    return wait('seconds') ? '待つ秒数を1〜300にする手順：' + wait('seconds') + '。' : model.settingProblem ?? '';
  }
  const unusedColumn = skipped => columns().find(column => !skipped?.has(column.id) &&
    !steps.some(step => requiresColumn(step.kind) && step.columnId === column.id));
  function createStep(kind, columnId, index = steps.length) {
    let id;
    do { id = 'workflow-' + ++serial; } while (steps.some(step => step.id === id));
    const step = { id, kind, ...(columnId === undefined ? {} : { columnId }),
      ...(kind === 'wait' ? { mode: 'appear', text: '', limit: 30, seconds: 3 } : {}) };
    steps.splice(index, 0, step);
    changed();
    return step;
  }
  const pick = step => actions.onPick?.(step.kind, step.id, step.columnId);
  function update(focus) {
    paint();
    if (focus) root.querySelector(focus)?.focus();
  }
  function add(kind) {
    if (adding === null || !idle() || picking() || !Object.hasOwn(kinds, kind) ||
        steps.length >= maxSteps) return;
    const index = adding;
    adding = null;
    notice = '';
    const step = createStep(kind, requiresColumn(kind) ? unusedColumn()?.id : undefined, index);
    if (kind === 'wait') { open = step.id; return update('[data-workflow-wait="' + step.id + '"]'); }
    update();
    if (!requiresColumn(kind) || step.columnId !== undefined) pick(step);
  }
  function remove(id) {
    steps = steps.filter(item => item.id !== id);
    if (open === id) open = null;
    adding = null;
    changed();
    update();
  }
  function move(index, by) {
    adding = null;
    [steps[index], steps[index + by]] = [steps[index + by], steps[index]];
    changed();
    update();
  }
  function setColumn(step, columnId) {
    if (columnId === undefined) delete step.columnId;
    else step.columnId = columnId;
    changed();
    update();
  }

  // ---- Choosing one field after another ----
  // The panel reports every change at once, also while the next step is being set up.
  // Those reports must not move the sequence on a second time.
  let working = false;
  function once(work) {
    if (working) return;
    working = true;
    try { work(); } finally { working = false; }
  }
  function startSequence() {
    if (!idle() || picking() || !columns().length) return;
    once(() => {
      sequence = { history: [], skipped: new Set(), current: null, command: null, note: '' };
      adding = null;
      notice = '';
      pickNext();
    });
  }
  function pickNext() {
    const column = unusedColumn(sequence.skipped);
    if (!column || steps.length >= maxSteps) {
      sequence = null;
      notice = column ? '手順は20件までです。' : '表の列は、すべて割り当てました。';
      return update();
    }
    sequence.current = null;
    const step = createStep('fill', column.id);
    sequence.current = step.id;
    update();
    selectFor(step);
  }
  // A refusal comes back at once, before the report of it could be acted on.
  function selectFor(step) {
    Promise.resolve(pick(step)).then(started => { if (started === false) advance(); });
  }
  // Runs one of the guide's buttons once no selection is waiting for the page.
  function command(name) {
    if (!sequence) return;
    sequence.command = name;
    sequence.note = '';
    paint();
    if (picking()) actions.onCancel?.();
    else advance();
  }
  function advance() {
    once(proceed);
  }
  function proceed() {
    if (!sequence) return;
    if (!idle() && !picking()) {
      // Stopped by something else: what was chosen stays.
      sequence = null;
      return update();
    }
    if (picking()) return;
    const current = steps.find(step => step.id === sequence.current);
    const chosen = Boolean(current?.targetLabel);
    const run = sequence.command;
    if (run) {
      sequence.command = null;
      if (current && !chosen) steps = steps.filter(step => step !== current);
      else if (chosen) sequence.history.push({ id: current.id });
      sequence.current = null;
      if (run === 'skip') {
        const columnId = current?.columnId;
        if (columnId !== undefined) { sequence.skipped.add(columnId); sequence.history.push({ columnId }); }
      } else if (run === 'undo') {
        const last = sequence.history.pop();
        if (last?.id !== undefined) steps = steps.filter(step => step.id !== last.id);
        else if (last) sequence.skipped.delete(last.columnId);
      }
      changed();
      if (run === 'finish') { sequence = null; return update(); }
      return pickNext();
    }
    if (chosen) {
      sequence.history.push({ id: current.id });
      sequence.note = '';
      return pickNext();
    }
    const feedback = model.pickFeedback?.id === sequence.current ? model.pickFeedback : null;
    if (!current || !feedback) return; // The selection has not started yet.
    if (feedback.code?.startsWith('rejected')) {
      sequence.note = feedback.text;
      return selectFor(current);
    }
    if (feedback.code === 'selecting' || feedback.code === 'checking') return;
    // Escape on the page, or a selection that could not start.
    sequence = null;
    notice = feedback.text;
    steps = steps.filter(step => step !== current);
    changed();
    update();
  }

  function guide() {
    if (sequence) {
      const box = el('div', undefined, 'workflow-guide');
      const step = steps.find(item => item.id === sequence.current);
      const column = columns().find(item => item.id === step?.columnId);
      const text = el('p', '次は「' + (column ? optionText(column) : '') + '」。入れる欄を、ページでクリックしてください。');
      text.setAttribute('role', 'status');
      box.append(text);
      if (sequence.note) box.append(el('p', sequence.note));
      box.append(el('p', '終わるときは「選び終わる」か Esc を押します。選んだ対象は残ります。', 'workflow-note'));
      const row = el('div', undefined, 'workflow-buttons');
      row.append(button('この列を飛ばす', () => command('skip'), sequence.command),
        button('1つ戻す', () => command('undo'), sequence.command || !sequence.history.length),
        button('選び終わる', () => command('finish'), sequence.command, 'primary'));
      box.append(row);
      return box;
    }
    if (!notice) return null;
    const box = el('p', notice, 'workflow-guide');
    box.setAttribute('role', 'status');
    return box;
  }
  // While one of these is being typed in, the list is not built anew (see render).
  function columnSelect(step, index, locked, text) {
    const select = el('select');
    select.setAttribute('aria-label', (index + 1) + '：' + text);
    const blank = el('option', columns().length ? '列を選択' : '先に表を読み込んでください');
    blank.value = '';
    select.append(blank);
    for (const [position, column] of columns().entries()) {
      const option = el('option', optionText(column));
      option.value = String(position);
      option.selected = column.id === step.columnId;
      select.append(option);
    }
    select.disabled = locked || !columns().length;
    select.onchange = () => setColumn(step, select.value === '' ? undefined : columns()[Number(select.value)].id);
    return select;
  }
  function waitFields(step, index, locked) {
    const box = el('div', undefined, 'workflow-wait');
    const name = text => (index + 1) + '：' + text;
    const select = el('select');
    select.setAttribute('aria-label', name('待機の種類'));
    for (const [mode, text] of Object.entries(waitModes)) {
      const option = el('option', text);
      option.value = mode;
      option.selected = mode === step.mode;
      select.append(option);
    }
    select.disabled = locked;
    select.onchange = () => { step.mode = select.value; changed(); update(); };
    box.append(select);
    const field = (type, key, text) => {
      const label = el('label', text), input = el('input');
      input.type = type;
      input.value = String(step[key]);
      input.disabled = locked;
      input.setAttribute('aria-label', name(text));
      input.dataset.workflowTyping = '';
      if (type === 'number') Object.assign(input, { min: 1, max: 300 });
      input.oninput = () => {
        step[key] = type === 'number' ? Number(input.value) : input.value;
        changed();
        stale = true; // The row's own heading follows when the typing ends.
        paintBar();
      };
      label.append(input);
      box.append(label);
      return input;
    };
    if (step.mode === 'seconds') field('number', 'seconds', '待つ秒数');
    else if (step.mode === 'value') {
      const label = el('label', '待つ列'), choice = columnSelect(step, index, locked, '待つ列');
      choice.dataset.workflowWaitColumn = '';
      label.append(choice);
      box.append(label);
      field('number', 'limit', '最大（秒）');
      box.append(el('p', '検索の結果にだけ出る列を選びます。番号など、1件ごとに違う列が確実です。検索の後、欄への入力か「登録」のすぐ前に置きます。間に「詳細」「編集」などを押すときは、検索と、そのクリックそれぞれのすぐ後に置き、そこで開く画面にだけ出る列を選びます。', 'workflow-note'));
    } else {
      field('text', 'text', '待つ文字').dataset.workflowWait = step.id;
      field('number', 'limit', '最大（秒）');
    }
    return box;
  }
  // A step that cannot be run yet is shown open: what it lacks is right there.
  function needsAction(step) {
    if (step.kind !== 'wait' && !step.targetLabel) return true;
    if (usesColumn(step) && !columns().some(item => item.id === step.columnId)) return true;
    return step.kind === 'wait' && Boolean(problemOf(step));
  }
  let wordFocus;
  function wordEditor(step,config,item,locked,isOpen) {
    const {radio,request}=config;
    const fields=[];
    const {choices,box,words,keep,change}=config;
    const area=el('div',undefined,'word-editor');
    const focus=model.focusWord?.id===step.id ? model.focusWord.key : null;
    function toggle(label,on,work) {
      const line=el('label',undefined,'web-check'), input=el('input');
      input.type='checkbox';
      input.checked=on;
      input.disabled=locked;
      input.onchange=()=>work(input);
      line.append(input,el('span',label));
      area.append(line);
      return input;
    }
    function blank() {
      const input=toggle('空のセルは入力しない',keep,x=>change('blank',x.checked));
      if (focus==='blank') wordFocus=input;
      area.append(el('small','今回だけ・すべての手順に共通'));
    }
    if (box) {
      const input=toggle('表の言葉ごとに指定する',!!choices,x=>{
        if (choices && !doc.defaultView.confirm('対応 '+choices.size+'件を削除して、従来の判定に戻しますか？')) {
          x.checked=true;
          return;
        }
        step.wordLimit=10;
        step.onlyUnset=false;
        if (radio && !choices) {
          input.disabled=true;
          request(area,list=>change('enable',new Set(list?.map(x=>x.key))));
        } else change(choices?'disable':'enable');
      });
      if (typeof focus==='string' && focus!=='blank') wordFocus=input;
    }
    if (!choices) {
      if (words.some(w=>w.text==='')) blank();
      return area;
    }
    const left=w=>keep && w.text==='';
    const unset=words.filter(w=>!left(w) && (w.ambiguous || !choices.has(w.source)));
    if (unset.length) item.append(el('p','！ 未選択 '+unset.length+'種類・'+unset.reduce((n,w)=>n+w.count,0)+'行','web-hint'));
    const absent=choices.size-new Set(words.filter(w=>choices.has(w.source)).map(w=>w.source)).size;
    if (absent) area.append(button('今の表にない対応 '+absent+'種類を削除',()=>change('clean'),locked));
    if (words.length+absent>100) area.append(el('p','種類が多いため、列の選び間違いがないか確認してください。対応は100種類までです。','web-hint'));
    if (typeof focus==='number' || focus==='blank') {
      const index=words.findIndex(w=>focus==='blank' ? w.text==='' : w.source===focus);
      if (focus==='blank' || !unset.includes(words[index])) step.onlyUnset=false;
      if (!step.onlyUnset) step.wordLimit=Math.max(step.wordLimit||10,10*Math.ceil((index+1)/10));
    }
    if (words.length<=10) step.onlyUnset=false;
    // A filtered list must still let the user restore the shared blank setting.
    if (step.onlyUnset && words.some(w=>w.text==='' && !unset.includes(w)))
      area.append(button('空欄の設定を表示',()=>{step.onlyUnset=false;step.wordLimit=words.length;update();},locked));
    if (words.length>10) toggle('未選択だけ表示',!!step.onlyUnset,x=>{ step.onlyUnset=x.checked; step.wordLimit=10; update(); });
    const list=step.onlyUnset ? unset : words, limit=step.wordLimit||10;
    for (const w of list.slice(0,limit)) {
      const name=w.text===''?'（空欄）':w.text.trim()?w.text:'（空白のみ）';
      const line=el('div',undefined,'word-pair'), label=el('div'), select=el('select');
      const choice=!w.ambiguous && choices.get(w.source);
      label.append(el('strong',name),el('small',w.count+'件・'+(left(w)?'今回のみ':choice?.origin||'未選択')));
      select.setAttribute('aria-label',name+'の対応');
      if (radio && !left(w)) fields.push({line,select,choice});
      else for (const [value,text] of left(w)?[['','入力しない']]:[['','未選択'],['on','オン'],['off','オフ'],['skip','行を飛ばす']]) {
        const option=el('option',text);
        option.value=value;
        option.selected=value===(left(w)?'':choice?.action||'');
        select.append(option);
      }
      select.disabled=locked || left(w) || w.ambiguous || (!choice && choices.size>=100);
      select.onchange=()=>change(w.source,select.value);
      if (focus===w.source) wordFocus=select;
      line.append(label,select);
      area.append(line);
      if (w.ambiguous) area.append(el('p','同じ番号の言葉が複数あるため、適用できません。','web-hint'));
      if (w.text==='') blank();
    }
    if (radio && isOpen && fields.length && !locked) {
      const note=el('p','選択肢を確認中…','web-unchecked');
      area.append(note);
      request(area,options=>{
        note.textContent=options===null?'入力先が表示されたら再確認します。':
          options.length?'同じ名前が複数ある候補や無効な候補は選べません。':'選べる候補がありません。';
        for (const {line,select,choice} of fields) {
          const picked=options?.find(x=>x.key===choice?.option);
          const missing=choice?.action==='choose' && !picked;
          const label=options===null?'未確認':'選び直し';
          const group=el('optgroup');
          group.label='入力先の候補';
          const add=(value,title,selected,disabled=false,parent=select)=>{
            const option=el('option',title);
            option.value=value;
            option.selected=selected;
            option.disabled=disabled;
            parent.append(option);
          };
          if (missing) add('missing',label,true,true);
          add('','未選択',!choice);
          if (options?.length) select.append(group);
          for (const opt of options??[]) add(String(opt.key),'候補：'+opt.text,opt===picked,false,group);
          add('skip','行を飛ばす',choice?.action==='skip');
          if (missing || picked) line.after(el('small',missing?label:'選択先：'+picked.text,missing?'web-hint':'workflow-note'));
        }
      });
    }
    if (list.length>limit) area.append(button('さらに表示（残り'+(list.length-limit)+'種類）',()=>{ step.wordLimit=limit+10; update(); },locked));
    return area;
  }
  function row(step, index) {
    const item = el('li', undefined, 'workflow-step');
    item.dataset.kind = step.kind;
    const locked = !idle() || picking() || Boolean(sequence);
    const attention = needsAction(step) && !sequence;
    const isOpen = open === step.id || (attention && idle() && (columns().length > 0 || step.kind !== 'fill')) ||
      (model.pickingStepId === step.id && !sequence);
    item.dataset.attention = String(attention);
    const head = el('div', undefined, 'workflow-step-head');
    const summary = stepSummary(step, columns());
    const name = button(summary, () => { open = open === step.id ? null : step.id; update(); }, false, 'workflow-step-name');
    name.dataset.workflowSelected = String(open === step.id);
    name.setAttribute('aria-expanded', String(isOpen));
    // The name holds what is seen, and the kind and the target of the page besides.
    const fullTarget = step.kind === 'wait' ? summary : step.targetLabel ? step.targetLabel + (step.placed ? '（位置で探します）' : '') +
      unavailable(step) : step.lost ? '選び直しが必要' : '対象は未選択';
    name.setAttribute('aria-label', (index + 1) + '：' + summary + '（' + kinds[step.kind] + '｜' + fullTarget + '）');
    const badge = el('span', String(index + 1), 'workflow-number');
    badge.setAttribute('aria-hidden', 'true');
    head.append(badge, name);
    item.append(head);
    const hint = !model.hints?.pending && model.hints?.steps.get(step.id);
    if (hint?.count) item.append(el('p', '！ ' + (hint.wait ? '待つ列が空 ' : '合わない値 ') + hint.count + '件', 'web-hint'));
    if (hint?.unknown) {
      const field = hint.name ? '「' + hint.name + '」' : 'この入力欄';
      const what = hint.choices ? '選択肢' : '文字数の上限';
      item.append(el('p', '？ ' + field + 'の' + what + 'は未確認。転記先に' + field +
        'が表示されたら、表の値と照らし合わせます。', 'web-unchecked'));
    }
    if (attention) {
      const warn = el('p', '！ ' + (step.kind !== 'wait' && !step.targetLabel ? (step.lost ? '対象を選び直してください' : '対象を選んでください') :
        usesColumn(step) && !columns().some(entry => entry.id === step.columnId) ? '表の列を選んでください' : '待つ内容を入れてください'), 'workflow-step-warn');
      item.append(warn);
    }
    // That a target was chosen shows in the row itself; the words are only for the screen reader.
    const feedback = !sequence && model.pickFeedback?.id === step.id ? model.pickFeedback : null;
    if (feedback?.text) {
      const status = el('p', feedback.text, 'workflow-pick-status' + (feedback.code === 'selected' ? ' workflow-sr' : ''));
      status.setAttribute('role', 'status');
      status.dataset.workflowPickStatus = '';
      item.append(status);
    }
    const config=model.wordOptions?.get(step.id);
    const editor=config && wordEditor(step,config,item,locked,isOpen);
    if (config?.box && !config.choices && hint?.count) item.append(button('対応を設定する',()=>{
      open=step.id;
      if (config.radio) update(); else config.change('enable');
    },locked));
    if (!isOpen) return item;
    const body = el('div', undefined, 'workflow-step-body');
    if (hint?.count) {
      if (!hint.wait && hint.count === hint.total)
        body.append(el('p','すべての行が合いません。列か欄の選び間違いかもしれません。列を確認するか「選び直す」を押してください。','web-hint'));
      else {
        for (const issue of hint.examples.slice(0,3)) {
          const link=button(issue.number+'行目「'+(issue.value || '空欄')+'」',issue.open,locked,'web-correct');
          link.append(el('span',issue.reason),el('b','表で直す ›'));
          body.append(link);
        }
        if (hint.count>3) body.append(button('ほか'+(hint.count-3)+'件を表で見る',hint.examples[3].open,locked));
      }
    }
    if (requiresColumn(step.kind)) {
      const select = columnSelect(step, index, locked, '表の列');
      select.dataset.workflowColumn = '';
      body.append(select);
      if (editor) body.append(editor);
    }
    if (step.kind === 'wait') body.append(waitFields(step, index, locked));
    if (model.pickingStepId === step.id && !sequence)
      body.append(el('p', 'やめるときは「対象選択を取り消す」か Esc。', 'workflow-note'));
    if (step.kind === 'scroll')
      body.append(el('p', '移動先：選んだ場所が画面の中央に来るまで移動します。' +
        (step.targetLabel ? '' : '移動先にしたい場所を選んでください。'), 'workflow-note'));
    if (step.kind !== 'wait' && step.targetLabel && step.seen)
      body.append(el('p', 'ページの「印' + (index + 1) + '」が、選んだ対象です。' +
        (picking() ? '' : 'ページは、そのまま操作できます。'), 'workflow-note'));
    // One row of four, also at 280px; the deletion apart, on the right.
    const tools = el('div', undefined, 'workflow-tools');
    if (model.pickingStepId === step.id && !sequence) {
      tools.append(button('対象選択を取り消す', () => actions.onCancel?.()));
    } else if (step.kind !== 'wait') {
      const choose = button(step.targetLabel ? '選び直す' : '選ぶ', () => { notice = ''; pick(step); },
        locked || requiresColumn(step.kind) && !columns().some(column => column.id === step.columnId));
      choose.dataset.workflowPick = '';
      choose.setAttribute('aria-label', (index + 1) + '：画面の対象を' + choose.textContent);
      tools.append(choose);
    }
    tools.append(button('↑上', () => move(index, -1), locked || index === 0),
      button('↓下', () => move(index, 1), locked || index === steps.length - 1),
      button('後に追加', () => { adding = index + 1; notice = ''; update('[data-workflow-kind]'); },
        locked || steps.length >= maxSteps));
    tools.children[tools.children.length - 3].setAttribute('aria-label', (index + 1) + '：1つ上へ');
    tools.children[tools.children.length - 2].setAttribute('aria-label', (index + 1) + '：1つ下へ');
    tools.children[tools.children.length - 1].setAttribute('aria-label', (index + 1) + '：この後に追加');
    body.append(tools);
    const drop = button('削除', () => remove(step.id), locked, 'workflow-delete');
    drop.dataset.workflowDelete = '';
    drop.setAttribute('aria-label', (index + 1) + '：この手順を削除');
    const last = el('div', undefined, 'workflow-tools-last');
    last.append(drop);
    body.append(last);
    item.append(body);
    return item;
  }
  // The guide of the practice finds a button by this, not by its words.
  const called = (node, name) => { node.dataset.action = name; return node; };
  // What the result of a run offers next. The steps must be fit to run as on the edit screen.
  function paintAnswers({ ask, note, actions: offered }) {
    const runs = offered.some(item => !['edit', 'end', 'table'].includes(item.name)), reason = runs ? blocked() : '';
    if (ask) barHost.append(el('p', ask, 'workflow-ask'));
    const why = el('p', reason || model.reviewNotice || note, 'workflow-reason');
    why.setAttribute('role', 'status');
    barHost.append(why);
    // With one line only below it, a button that does a row again would lie where 「開始」 is on the next screen.
    const low = offered.some(item => item.name === 'again') && offered.filter(item => item.small || item.wide).length === 1;
    const rows = [], place = item => {
      const last = rows.at(-1), single = Boolean(item.primary || item.small || item.wide);
      if (single || !last || last.single) {
        rows.push({ node: el('div', undefined, 'workflow-buttons' + (item.small ? ' workflow-more' : '') + (item.small && low ? ' workflow-apart' : '')), single });
      }
      return rows.at(-1).node;
    };
    for (const item of offered) {
      const run = !['edit', 'end', 'table'].includes(item.name);
      const node = button(item.detail ? undefined : item.text, () => { notice = ''; actions.onAnswer?.(published(), item.name); }, run && reason,
        item.primary && !reason ? 'primary' : undefined);
      if (item.detail) node.append(el('b', item.text), el('small', item.detail));
      place(item).append(called(node, item.name));
    }
    barHost.append(...rows.map(row => row.node));
  }
  function paintBar() {
    barHost.replaceChildren();
    barHost.className = 'workflow-ui workflow-actions';
    if (model.stage === 'ready') {
      if (actions.onEdit) barHost.append(button('戻って修正する', () => actions.onEdit()));
      return;
    }
    if (!idle()) return; // Selecting, checking or running: only stop.
    if (model.screen === 'start') return; // Nothing to run yet: what comes first is above.
    if (model.screen === 'result') return paintAnswers(model.outcome);
    const locked = !idle() || picking() || Boolean(sequence);
    const reason = blocked();
    const why = el('p', reason || model.reviewNotice || '', 'workflow-reason');
    why.setAttribute('role', 'status');
    why.dataset.workflowNextStatus = '';
    const make = el('div', undefined, 'workflow-buttons');
    make.append(called(button('＋追加', () => { adding = adding === steps.length ? null : steps.length; notice = ''; update('[data-workflow-kind]'); },
      locked || steps.length >= maxSteps), 'add'));
    const run = el('div', undefined, 'workflow-buttons');
    const runButton = (name, text, work, primary) => called(button(text, () => { notice = ''; work(published()); }, reason || sequence,
      primary && !reason ? 'primary' : undefined), name);
    // Until another row is chosen, a row that ended on the way decides what is offered.
    if (model.halted) {
      // Neither is the one to press before the page was looked at.
      if (model.halted.next) run.append(runButton('next', '次の行から続ける', steps => actions.onResume?.(steps, 'next'), model.halted.fill));
      if (model.halted.again !== false) run.append(runButton('again', 'この行をやり直す', steps => actions.onResume?.(steps, 'again')));
    } else if (steps.length && !steps.some(usesColumn))
      run.append(runButton('run', '実行', steps => actions.onConfirm?.(steps, 'one'), true)); // No table is used.
    else run.append(runButton('one', '1行だけ試す', steps => actions.onConfirm?.(steps, 'one')),
      runButton('all', '最後まで実行', steps => actions.onConfirm?.(steps, 'all'), true));
    barHost.append(why, make);
    const hints=model.hints;
    if (hints?.pending || hints?.rows.size) {
      const rows=[...hints.rows];
      const problems=[...hints.steps.values()].filter(t=>t.count);
      const label=problems.every(t=>!t.wait) ? '合わない値がある行' :
        problems.every(t=>t.wait) ? '待つ列が空の行' : '値が合わない行・待つ列が空の行';
      const note=el('p',hints.pending ? '表の値を確認中…' :
        '！ '+label+'　'+rows.slice(0,3).join('、')+'行目'+(rows.length>3?' ほか'+(rows.length-3)+'件':''),'web-hint');
      note.setAttribute('role','status');
      barHost.append(note);
    }
    barHost.append(run);
  }
  let stale = false;
  const typing = () => doc.activeElement?.dataset?.workflowTyping !== undefined;
  function paint() {
    wordFocus=null;
    stale = false;
    const body = el('div');
    if (model.problem) {
      const column = model.problem.columnId == null ? 0 : columns().findIndex(entry => entry.id === model.problem.columnId) + 1;
      const coord = model.problem.rowNumber != null && column ? model.problem.rowNumber + '行目・' + columnLetter(column) + '列：' : '';
      const which = model.problem.stepNumber == null ? '' : '手順' + model.problem.stepNumber + '：';
      const alert = el('div', undefined, 'workflow-problem');
      const text = el('p', coord + which + model.problem.message);
      text.setAttribute('role', 'status');
      alert.append(text);
      if (model.problem.rowNumber != null && model.problem.columnId != null)
        alert.append(button('該当セルへ戻る', () =>
          actions.onReturnToCell?.(model.problem.rowNumber, model.problem.columnId)));
      body.append(alert);
    }
    const top = guide();
    if (top) body.append(top);
    if (adding !== null && idle() && !picking()) {
      const box = el('div', undefined, 'workflow-guide');
      const head = el('div', undefined, 'workflow-guide-head');
      const close = button('×', () => { adding = null; update(); }, false, 'workflow-close');
      close.setAttribute('aria-label', '追加を取り消す');
      head.append(el('p', adding === steps.length ? '追加する操作を選んでください。' :
        '手順' + adding + 'の後に追加する操作を選んでください。'), close);
      box.append(head);
      const buttons = el('div', undefined, 'workflow-buttons');
      for (const [kind, label] of Object.entries(kinds)) {
        const option = button(label, () => add(kind));
        option.dataset.workflowKind = kind;
        buttons.append(option);
      }
      box.append(buttons);
      body.append(box);
    }
    const list = el('ol', undefined, 'workflow-list');
    list.setAttribute('aria-label', '操作手順');
    for (const [index, step] of steps.entries()) list.append(row(step, index));
    body.append(list);
    root.replaceChildren(body);
    // Under the list: the columns no step uses, by name, and the way to give them targets one
    // after another. Only information: it never stops a run.
    const unused = columns().filter(column => !steps.some(step => usesColumn(step) && step.columnId === column.id));
    const rest = el('div', undefined, 'workflow-rest');
    if (steps.length && unused.length) {
      const text = el('p', 'まだ割り当てていない列：' + unused.map(column => column.label).join('、'), 'workflow-note');
      text.dataset.workflowUnassigned = '';
      rest.append(text);
    }
    const locked = !idle() || picking() || Boolean(sequence);
    rest.append(called(button('連続で選ぶ', startSequence, locked || !columns().length, steps.length ? undefined : 'primary'), 'sequence'));
    tailHost.className = 'workflow-ui workflow-tail';
    tailHost.replaceChildren(rest);
    paintBar();
    if (!bar) root.append(barHost);
    if (!tail) root.append(tailHost);
  }
  // Not at once: the click that ended the typing must still find its button.
  root.addEventListener?.('focusout', () => setTimeout(() => { if (stale && !typing()) paint(); }, 400));
  root.classList.add('workflow-ui');
  return Object.freeze({
    render(next) {
      const wasIdle = idle() && !picking();
      model = next;
      wordFocus=null;
      if (next.focusWord) open=next.focusWord.id;
      if (Array.isArray(next.steps)) steps = next.steps.map(step => ({ ...step }));
      // Another table was loaded: the steps move to its columns, or all go.
      if (next.clearSteps || next.replaceSteps) {
        if (next.clearSteps) steps = [];
        open = sequence = null;
        adding = null;
        notice = '';
      }
      if (next.remap) {
        const moved = new Map(next.remap);
        for (const step of steps) if (moved.has(step.columnId)) step.columnId = moved.get(step.columnId);
      }
      reconcile();
      // Building the list anew would take the field away while the user types in it.
      if (wasIdle && idle() && !picking() && !next.clearSteps && !next.replaceSteps && !next.remap && typing()) {
        stale = true;
        paintBar();
        return;
      }
      paint();
      wordFocus?.focus?.();
      wordFocus?.scrollIntoView?.({block:'center'});
      advance();
    },
  });
}
