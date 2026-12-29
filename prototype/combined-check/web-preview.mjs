const again='もう一度実行すると、二重に入力・送信されることがあります。';
const places = (text, steps) => steps?.length ? text+'手順'+steps.join('、') : '';

// Clicks with the same words, one right after the other, where nothing tells the page that the next screen is
// there (#108): the screens look the same, or an older version chose a step and kept no screen.
function sameScreenClicks(clues) {
  const groups=[];
  let older=false;
  for (let i=1;i<clues.length;i++) {
    const [one,two]=[clues[i-1],clues[i]];
    if (!one || !two?.label || one.label!==two.label || two.dialog!==undefined) continue;
    const known=one.screen && two.screen;
    if (known && one.screen.join()!==two.screen.join()) continue;
    older||=!known;
    if (groups.at(-1)?.at(-1)===i) groups.at(-1).push(i+1); else groups.push([i,i+1]);
  }
  if (!groups.length) return [];
  return ['手順'+groups.map(steps=>steps.join('・')).join('、')+'は同じ文字のボタンを続けて押します。'+(older ? '以前に選んだ手順のため、' : '画面の違いを見分けられないため、')+
    '切り替わりが遅いと前の画面のボタンをもう一度押し、二重に登録することがあります。別の画面のボタンなら、間に「待機」（次の画面だけに出る文字）を追加してください。'+
    (older ? '選び直すと見分けやすくなります。' : '')+'同じ画面で続けて押すだけなら、このままで大丈夫です。'];
}

// Only build detached nodes. The panel decides which rows would run and when to record them.
export function createPreview({ node, planLine, rowList }) {
  function factList(title, facts, cls) {
    if (!facts.length) return [];
    const box=node('div',undefined,cls), list=node('ul');
    list.append(...facts.map(text=>node('li',text)));
    box.append(node('h3',title),list);
    return [box];
  }
  return function preview({ mappings=[], view, at, row, all, count, correction, invalid, emptyWait, success, done, review,
    repeat, previous, overwrite, changed, later, ambiguous, shifted, renamed, placedSteps, guessed, clues,
    practice, origin, shown, away, blocked, mark, markSeconds, home, homeLabel }) {
    const group=(text,rows,why='')=>rows.length ? [text+'：'+rowList(rows)+(why ? '。'+why+'。' : '')] : [];
    const which=!row ? '' : row.id===null ? '1回（表は使いません）' :
      all ? count+'件（'+row.number+'行目から）' : row.number+'行目だけ';
    const plan=node('ol',undefined,'web-plan');
    plan.setAttribute('aria-label','実行する手順');
    plan.append(...view.plan.map((op,i)=>planLine(view,op,row,i+1,at)));
    const undecided = later?.filter(step=>ambiguous?.includes(step));
    const otherPage = later?.filter(step=>!ambiguous?.includes(step));
    const unchecked = '開始前には、すでに値が入っているか調べられません。入っていても上書きします。';
    const details=[
      ...factList('注意',[
        ...(repeat ? ['前の表で実行した行が、この表にもないか確認してください。'+again] : []),
        ...(previous ? ['この行は'+previous+'です。'+again] : []),
        ...(overwrite ? ['すでに値が入っている欄が'+overwrite+'件あります。上書きします。'] : []),
        ...(otherPage?.length ? [places('あとのページの欄：',otherPage)+'。'+unchecked] : []),
        ...(undecided?.length ? [places('このページでは対象を1つに決められない手順：',undecided)+
          '。このページの対象なら「戻って修正する」を押し、該当する手順を開いて「選び直す」を押してください。実行時にも1つに決まらないと、その手順で止まります。'+
          (undecided.some(n=>view.plan[n-1]?.kind==='input') ? unchecked : '')] : []),
        ...group('実行した後に値を変えた行',changed),
        ...(shifted?.length ? [places('このページでは欄がずれている手順：',shifted)+'。このページの欄なら、その手順で止まるので、選び直してください。あとのページの欄なら、そのままで使えます。'] : []),
        ...(renamed?.length ? [places('欄の名前が、選んだ時と違う手順：',renamed)+'。ページの印の場所が正しいか確認し、このページの違う欄なら、選び直してください。あとのページの欄なら、そのままで使えます。'] : []),
        ...(placedSteps?.length ? [places('位置だけで探す対象：',placedSteps)+'。ID・名前・見出しでは決められない欄です。ページの印の場所が正しいか確認してください。欄の数や並びが変わると止まります。'] : []),
        ...(guessed.length ? [places('表の見出し名が合わず、列の番号で合わせました：',guessed)+'。入る値が正しいか確認してください。'] : []),
        ...sameScreenClicks(clues),
        ...(shown ? ['目印の文字は、今のページにも出ています。最後の手順の後に新しく出たときだけ「成功」にします。'] : []),
      ],'web-facts web-facts-warn'),
      ...factList('飛ばす行',[...group('値が欄に合わない行',invalid,'文字数・改行・選択肢・日付や数値の形などが、欄に合いません'),
        ...group('待つ列が空の行',emptyWait,'待つ列の値が空です'),...group('成功の行',success),
        ...group('実行済み（未確認）の行',done),...group('要確認の行',review)],'web-facts'),
    ];
    if (correction && (invalid.length || emptyWait.length)) {
      const box=details.at(-1);
      for (const [rows,reason] of [[invalid,'値が欄に合いません'],[emptyWait,'待つ列が空です']]) {
        for (const item of rows) {
          const button=node('button',item.number+'行目　'+reason+'　表で直す ›','web-correct');
          button.type='button';
          button.onclick=correction(item);
          box.append(button);
        }
      }
    }
    return [node('p','対象のサイト：'+(practice ? '練習ページ（どこにも送信しません）' : origin)),
      which ? node('p','実行する行：'+which,'web-plan-rows') : node('p','実行する行がありません。','web-plan-rows'),
      ...mappings, ...details,
      ...(row && row.id!==null && all ? [node('p',row.number+'行目の手順と、入力する値','web-plan-caption')] : []),plan,
      ...factList('実行の流れ',[
        ...(away ? ['開始すると、先に最初のページへ戻ります（'+homeLabel+'）。'] : []),
        ...(blocked?.length ? [places('まだ操作できない対象（使えるまで待ちます）：',blocked)] : []),
        ...(mark ? ['成功の目印：「'+mark+'」（最後の手順の後、最大'+markSeconds+'秒待ちます）'] : []),
        ...(home && all ? ['次の行への戻り方：'+homeLabel] : []),
      ],'web-facts')];
  };
}
