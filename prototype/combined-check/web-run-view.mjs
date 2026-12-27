export function createRunView({ $, node, planLine, leftAlone, waits, names }) {
  // The row that runs. The list is built once for a row; then only the look of its lines changes.
  let runLines=null;
  const doing = { input:'入力しています', click:'クリックしています', scroll:'移動しています', wait:'待っています' };
  function paintRun(run) {
    $('webRun').hidden=!run;
    if (!run) { runLines=null; return; }
    const put=(node,text)=>{ if (node.textContent!==text) node.textContent=text; };
    const { row, view, key, position }=run;
    const called=row.id===null ? '' : row.number+'行目'+run.rowName, paused=run.stage==='paused-next' || run.pauseState==='paused';
    put($('webRunTitle'),run.stage==='stopping' ? '中止しています' : run.stage==='next' ? '次は'+called :
      paused ? '一時停止中'+(called && '：'+(run.stage==='paused-next' ? '次は' : '')+called) : called ? called+'を実行中' : '実行中');
    const { success, done, skipped, review }=run.sum, over=success+done+skipped+review, all=run.mode==='all';
    $('webRunBar').hidden=!all;
    $('webRunBar').max=run.total;
    $('webRunBar').value=over;
    put($('webRunCount'),!all ? '' : run.total+'件中'+over+'件まで済み'+(over ? '（'+Object.entries(names).filter(([key])=>run.sum[key]).map(([key,text])=>text+run.sum[key]).join('・')+'）' : ''));
    if (runLines?.key!==key || runLines.position!==position) {
      runLines={ key, position, step:null, lines:view.plan.map((op,i)=>{
        const line=planLine(view,op,row,i+1,position,true), how=node('small');
        line.append(how);
        return { line, how, badge:line.children[0] };
      }) };
      $('webRunSteps').replaceChildren(...runLines.lines.map(x=>x.line));
    }
    // Every step before the one the worker told of is done.
    runLines.lines.forEach(({ line, how, badge },i)=>{
      const op=view.plan[i], now=i+1===run.step, over=i+1<run.step, blank=leftAlone(op,row,view.keepBlank);
      line.dataset.run=over ? 'done' : now ? 'now' : 'todo';
      line.setAttribute('aria-current',now ? 'step' : 'false');
      put(badge,!over ? String(i+1) : blank ? '－' : '✓');
      put(how,now && paused ? '一時停止中' : now && ['mark','stale'].includes(run.waiting) ? '登録の結果を待っています' : blank ? '入力なし' :
        now ? (waits[run.waiting] ?? doing[op.kind]).split('。')[0] : '');
    });
    if (runLines.step===run.step) return;
    runLines.step=run.step;
    if (run.step) runLines.lines[run.step-1]?.line.scrollIntoView?.({ block:'nearest' });
  }

  function showWait(box) {
    $('webWait').hidden=!box;
    for (const [id,text] of [['webWaitText',box?.text ?? ''],['webWaitLeft',box?.left ?? '']]) if ($(id).textContent!==text) $(id).textContent=text;
  }
  return { paintRun, showWait };
}
