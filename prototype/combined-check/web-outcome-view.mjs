import { briefOf, fixOf, homeProblems, reasons } from './web-reasons.mjs';

export const names = Object.freeze({ success:'成功', done:'実行済み（未確認）', skipped:'飛ばした', review:'要確認', pending:'未実行' });
// What the two that are easily taken for each other mean, under their numbers.
const meanings = Object.freeze({ done:'最後まで終わりました。登録できたかは確認していません。', review:'途中で止まったか、目印の文字が出ませんでした。' });
const clock = at => new Date(at).toLocaleTimeString('ja-JP', { hour:'2-digit', minute:'2-digit' });

const ranges = numbers => numbers.reduce((all,n)=>{ if (all.at(-1)?.[1]===n-1) all.at(-1)[1]=n; else all.push([n,n]); return all; },[])
  .map(([from,to])=>from===to ? from : from+'〜'+to).join('、')+'行目';
// The top of the result: what to look at, or what came of the run. reviews: the rows that need a look.
function outcome(r, reviews, rowNumber, shorten) {
  const calm=(title,...lines)=>({ look:'calm', title, lines }), check=(title,...lines)=>({ look:'check', title, lines });
  if (!r) return calm('実行が終わりました。記録を確認してください');
  const at=id=>{ const n=rowNumber(id); return n ? n+'行目' : '前の行'; }, of=(row=r)=>at(row.id)+row.name;
  const ask=(row=r)=>row.id===null ? 'ページで確認してください' : of(row)+'が'+r.words+'されたか、ページで確認してください';
  const told=r.reason && !(r.kind==='still' && r.byUser), asked=r.kind==='review' || (r.check && r.moved),
    // The title asks to look at the page: that is not told twice, unless the reason says more about it.
    why=told ? ['理由：'+(asked && r.reason!==homeProblems['former-back'] && r.reason.what || briefOf(r.reason))+'。'] : [], fix=told ? [fixOf(r.reason)] : [], where=r.where ? ['止まった所：'+r.where] : [];
  const ended=r.mark ? '目印の文字「'+shorten(r.mark)+'」が出ました。' : '手順は最後まで終わりました。'+(r.words==='登録' ? '登録の成功までは確認していません。' : '送信や登録はしていません。');
  const stopped=r.byUser ? '中止しました' : '止まりました', nothing='何も入力していません。';
  const prior=!r.prior ? [] : [r.before && r.byUser ? at(r.id)+'は、前の結果「'+names[r.prior]+'」のまま残ります。' :
    '今回は何も入力していません。前の結果は「'+names[r.prior]+'」のままです。'];
  if (r.kind==='review') return check(ask(),...where,...why,r.pressed,...fix);
  if (r.kind==='still') {
    if (r.id===null) return calm(stopped,nothing,...where,...why);
    const title=(r.before ? at(r.id)+'の前' : of())+'で'+stopped;
    return r.check && r.moved ? check(ask(r.moved),title+'。この行には、'+nothing,...why,...prior,...fix) :
      calm(title,(r.before ? 'この行には、' : '')+nothing,...where,...why,...prior,...fix);
  }
  if (r.kind==='tried' || r.id===null) return r.id===null ? calm('実行しました','ページで確認してください。',ended) :
    calm(of()+'を実行しました',r.words+'されたか、ページで確認してください。',ended);
  if (r.kind==='between') return calm(r.state==='skipped' ? of()+'は、値が欄に合わないため飛ばしました' : at(r.id)+'まで済みました','残りの行は入力していません。');
  if (r.kind==='skipped') return calm(of()+'は、値が欄に合わないため実行しませんでした',...where);
  if (reviews.length) return check(ranges(reviews)+'が'+r.words+'されたか、ページで確認してください','最後の行まで終わりました。');
  return { look:'good', title:'最後の行まで終わりました', lines:r.words==='入力' ? ['送信や登録はしていません。'] : [] };
}

// One instance per panel. Only the panel records results and decides which actions are allowed.
export function createOutcomeView({ $, node, get, count, size, rowNumber, stepName, shorten, openWebTable, resultCell }) {
  // How to mend what stopped a row, folded in. Built anew only when it says something else: opened, it stays open.
  const fixTitle='修正方法を見る', fixes=new Map();
  const fixList = fix => { const list=node('ul'); list.append(...fix.map(text=>node('li',text+'。'))); return list; };
  function fixBox(fix) {
    const box=node('details',undefined,'web-fix');
    box.append(node('summary',fixTitle),fixList(fix));
    return box;
  }
  function showFix(id, fix) {
    const box=$(id), text=fix.join('\n');
    box.hidden=!fix.length;
    if ((fixes.get(id) ?? '')===text) return;
    fixes.set(id,text);
    box.open=false;
    box.replaceChildren(node('summary',fixTitle),fixList(fix));
  }
  // ids is empty until there are results to display.
  function showResults(id, ids, hasReport, unsaved) {
    const own=size() && id!=null ? get(id) : null, sum=size() ? count(ids) : null;
    const total=sum ? '全体：'+Object.entries(names).filter(([key])=>sum[key]).map(([key,text])=>text+sum[key]).join('・') : '';
    $('webRowResult').hidden=!own;
    $('webRowResult').dataset.state=own?.state ?? '';
    $('webRowState').textContent=own ? 'この行：'+names[own.state] : '';
    $('webRowTime').textContent=own ? clock(own.at) : '';
    $('webRowReason').textContent=own && (own.step || own.code) ? [own.step ? stepName(own.step) : '', briefOf(reasons[own.code] ?? '')].filter(Boolean).join('：')+'。' : '';
    showFix('webRowFix',own ? fixOf(reasons[own.code]) : []);
    $('webTotal').textContent=total;
    $('webTotalRow').hidden=!total && !hasReport;
    $('webTotalNote').textContent=total && unsaved ? 'まだ保存していません' : '';
    if ($('webTableResult')) $('webTableResult').textContent=total; // Not in the panel of the demo.
  }
  // The rows of the table that are on screen, each with its result in words. No more than one
  // page of them exists at a time, whatever the length of the table.
  function paintRows(ids) {
    const shown=size() ? new Set(ids) : null;
    for (const cell of $('grid').querySelectorAll('th[data-row]')) {
      const id=Number(cell.dataset.row), state=shown?.has(id) ? get(id)?.state ?? 'pending' : null;
      let badge=cell.querySelector('.web-state');
      if (!state) { badge?.remove(); continue; }
      if (!badge) {
        badge=document.createElement('span');
        badge.className='web-state';
        cell.append(badge);
      }
      badge.dataset.state=state;
      badge.textContent=names[state];
    }
  }
  let outcomeShown='';
  function showOutcome(report, ids, generation, columns) {
    const table=report?.id!==null && size()>0, stateOf=id=>get(id)?.state;
    const inState=state=>table ? ids.flatMap((id,i)=>stateOf(id)===state ? [i+1] : []) : [];
    const { look, title, lines }=outcome(report, inState('review'), rowNumber, shorten), sum=table ? count(ids) : null;
    // The rows to look at besides the one that is told at the top.
    const top=['review','skipped'].includes(report?.kind) ? report.id : report?.check ? report.moved?.id : null;
    const also=table ? ids.filter(id=>id!==top && ['review','skipped'].includes(stateOf(id))) : [];
    const line=id=>{
      const { state, step, code }=get(id), why=code==='value' ? 'の値が欄に合いません' : code ? '：'+briefOf(reasons[code] ?? reasons.unknown).split('。')[0] : '';
      return [rowNumber(id)+'行目',names[state]+(step ? '：'+stepName(step)+why : '')]; // The first sentence is enough here.
    };
    const done=['success','done'].map(state=>[state,inState(state)]).filter(([,rows])=>rows.length);
    const others=also.slice(0,5).map(line), more=also.length-others.length, skipped=also.every(id=>stateOf(id)==='skipped');
    const fix=report?.kind==='finished' && also.some(id=>stateOf(id)==='skipped');
    // Built anew only when it says something else: a part that was opened stays open.
    const text=JSON.stringify([look,title,lines,report?.notes,sum,others,more,fix,done,generation,columns,
      sum?.skipped ? ids.filter(id=>stateOf(id)==='skipped').map(id=>[id,get(id).columnId,get(id).at]) : []]);
    if (text===outcomeShown) return;
    outcomeShown=text;
    $('webOutcome').dataset.look=look;
    $('webOutcomeTitle').textContent=(look==='good' ? '✓ ' : '')+title; // The sign of 'check' comes from the style.
    $('webOutcomeText').replaceChildren(...[...lines,...(report?.notes ?? [])].filter(line=>line?.length).map(line=>Array.isArray(line) ? fixBox(line) : node('p',line)));
    const parts=[];
    if (sum) {
      const tiles=node('ul',undefined,'web-counts');
      tiles.setAttribute('aria-label','全体の件数');
      for (const [key,name] of Object.entries(names)) if (sum[key]) {
        const tile=node('li');
        tile.dataset.state=key;
        tile.append(node('b',String(sum[key])),node('span',name));
        tiles.append(tile);
      }
      parts.push(tiles);
      for (const [key,text] of Object.entries(meanings)) if (sum[key]) parts.push(node('p',names[key]+'：'+text,'web-small'));
    }
    if (also.length) {
      const see=node('section',undefined,'web-also');
      see.dataset.strong=String(fix);
      see.append(node('h3',(fix ? '！ ' : '')+(skipped ? '飛ばした行' : 'ほかに見ておく行')+'（'+also.length+'件）'));
      for (const [row,what] of others) {
        const item=node('p');
        item.append(node('b',row),node('span','　'+what));
        see.append(item);
      }
      if (more) see.append(node('p','ほか'+more+'件は、表で見られます。','web-small'));
      if (more) {
        const open=node('button','表を開く');
        open.type='button';
        open.onclick=openWebTable;
        see.append(open);
      }
      parts.push(see);
    }
    if (sum?.skipped && resultCell) {
      const links=[];
      for (const [i,id] of ids.entries()) {
        if (stateOf(id)!=='skipped') continue;
        const open=resultCell(id);
        if (!open) continue;
        const link=node('button',['unset','skip','reselect'].includes(get(id).code) ? (i+1)+'行目の対応を見直す ›' : '表の'+(i+1)+'行目を開く ›','web-correct');
        link.type='button';
        link.onclick=open;
        links.push(link);
        if (links.length===5) break;
      }
      if (links.length) {
        const section=node('section',undefined,'web-also');
        section.append(node('h3','次の実行に向けて'),
          node('p','表を編集しても前回の結果は変わりません。自動で再実行されることもありません。実行する前に開始行を確認してください。'),...links);
        if (sum.skipped>links.length) {
          const all=node('button','表でほかの行を見る');
          all.type='button';
          all.onclick=openWebTable;
          section.append(all);
        }
        parts.push(section);
      }
    }
    for (const [state,rows] of done) {
      const box=node('details',undefined,'web-done');
      box.append(node('summary',(state==='success' ? '成功した行' : names[state]+'の行')+'（'+rows.length+'件）'),node('p',ranges(rows)));
      parts.push(box);
    }
    $('webOutcomeMore').replaceChildren(...parts);
  }
  function showStatusFix(fix, editing) {
    showFix('webStatusFix',editing && fixes.get('webRowFix')===fix.join('\n') ? [] : fix);
  }
  return { showResults, paintRows, showOutcome, showStatusFix };
}
