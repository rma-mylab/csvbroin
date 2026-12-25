// The guide of the tutorial (#72): what to do next on the practice page, told in the ordinary panel.
// It only reads how far the user has come and points at a place. It never presses anything, and it
// is there only while the panel's own tab shows the practice page that comes with the extension.
export const practiceFields = Object.freeze({ 氏名: 'practice-name', 数量: 'practice-count', 区分: 'practice-kind' });
const send = 'practice-send', stages = 6;

// facts: { table: headers or null, away: the table is open, screen: which one is shown, stage, adding, sequence, steps: [{ kind, header, target }],
// picking: { kind, header } or null, results: { pending, done, unsaved } or null, halted: { next, code } or null, seen,
// offered: the buttons of the result by their marks }.
// steps: target is the id of what was chosen, '' for one without an id, null for none.
// Returns { at, title, text, mark: a place in the panel, page: a place on the practice page, next }.
export function guideFor(f) {
  const say = (at, title, text, rest) => ({ at, title, text, mark: null, page: null, next: false, ...rest });
  const ready = Boolean(f.table) && Object.keys(practiceFields).every(name => f.table.includes(name));
  const loading = 'CSVを読み込む';
  if (f.away) return say(ready ? 2 : 1, '表を見ています', '見終わったら「手順に戻る」を押します。', { mark: 'webBack' });
  if (!f.table) return say(1, loading, '「CSVを読み込む」を押し、ZIPを展開したフォルダーの「tutorial-data.csv」を選びます。', { mark: 'webLoad' });
  if (!ready) return say(1, loading, 'この表は練習用ではありません。「CSVを読み込む」を押し、「tutorial-data.csv」を選び直します。', { mark: 'webLoad' });

  // While something is under way, whatever the part of the tutorial is.
  // Which part a run belongs to is told by what is run, not by the results so far: the first row
  // is entered before its stage ends, and "5／6" must not flash up for it (#94).
  const part = !f.results || f.mode === 'one' ? 3 : f.mode === 'all' ? 5 : f.results.pending || f.halted ? 5 : 6;
  const oneRow = '1行だけ試す', otherRows = '残りの行を実行する', trying = part === 3 ? oneRow : otherRows;
  if (f.stage === 'ready') return say(part, trying, '入れる欄と値を確認します。操作を目で追うには、実行速度を「普通」か「遅い」にして「開始」を押します。', { mark: 'webStart' });
  if (f.stage === 'next') return say(part, trying, '1行終わりました。続けるときは「次の行へ」を押します。', { mark: 'webNext' });
  if (['preflight', 'applying', 'stopping', 'resetting', 'returning'].includes(f.stage))
    return say(part, trying, f.stage === 'applying' ? '実行しています。やめるときは「中止」を押します。' : '確認しています。');

  const choosing = '欄とボタンを選ぶ';
  if (f.stage === 'binding' || f.stage === 'selecting') {
    const at = f.picking?.kind === 'fill' ? practiceFields[f.picking.header] : f.picking?.kind === 'click' ? send : null;
    const what = at === send ? '「登録する」ボタン' : at ? '「' + f.picking.header + '」の欄' : '対象';
    return say(2, choosing, '練習ページで、' + what + 'をクリックします。', { page: at });
  }
  // On the result screen the way to the steps comes first.
  const onResult = f.screen === 'result', steps = (text, mark) => onResult ?
    say(2, choosing, '手順を修正します。「手順を修正する」か「手順の画面に戻る」を押します。', { mark: 'edit' }) : say(2, choosing, text, { mark });
  const expected = step => step.kind === 'fill' ? practiceFields[step.header] : step.kind === 'click' ? send : undefined;
  const off = f.steps.findIndex(step => expected(step) && step.target !== null && step.target !== expected(step));
  if (off >= 0) return steps('手順' + (off + 1) + 'の対象が、' + (f.steps[off].kind === 'click' ? '「登録する」ボタン' : '「' + f.steps[off].header + '」の欄') +
    'ではありません。その手順を押して開き、「選び直す」を押します。', 'pick:' + off);
  const empty = f.steps.findIndex(step => expected(step) && step.target === null);
  if (empty >= 0) return steps('手順' + (empty + 1) + 'の対象がまだありません。その手順の「選ぶ」を押します。', 'pick:' + empty);
  if (Object.keys(practiceFields).some(name => !f.steps.some(step => step.kind === 'fill' && step.header === name)))
    return steps('「連続で選ぶ」を押します。表の列の順に、入れる欄を練習ページでクリックしていきます。', 'sequence');
  if (!f.steps.some(step => step.kind === 'click')) return f.adding ?
    steps('「クリック」を押します。', 'click') : steps('3つの欄を選びました。次は登録のボタンです。「＋追加」を押します。', 'add');

  if (!f.results) return say(3, oneRow, '手順ができました。「1行だけ試す」を押します。先に確認画面が出ます。登録するのは、「開始」を押した後です。', { mark: 'one' });
  if (!f.seen && f.results.done === 1 && !f.halted) return say(4, '届いたかを確認する',
    '練習ページの「届いた登録」に、1行目が1件あることを確認します。実際の業務でも、最初の1件は業務システムの側で確認します。', { page: 'received', next: true });
  const saving = '結果を保存する';
  // Stopped with a row to go on with, whether one was noted or not.
  const offers = name => onResult && Boolean(f.offered?.includes(name));
  const goOn = offers('continue') ? say(5, otherRows, '途中で止まりました。「届いた登録」を確認してから、「…行目から続ける」を押します。', { page: 'received', mark: 'continue' }) : null;
  if (f.halted && onResult) {
    const { next, code } = f.halted, look = '「届いた登録」で、この行が届いたかを確認してから、';
    // The row that the practice stops at on purpose: it was not registered, and is left out.
    if (code === 'reverted' && next && offers('pass')) return say(5, otherRows, '「要確認」で止まりました。この練習ページは、数量が100を超えると欄を空にします。「届いた登録」に、この行がないことを確認します。' +
      'やり直しても同じ所で止まるので、ここでは「登録しないまま、次の行へ進む」を押します。', { page: 'received', mark: 'pass' });
    if (goOn) return goOn;
    if (next) return say(5, otherRows, '途中で止まりました。' + look + '下の、あてはまるボタンを押します。', { page: 'received' });
    if (f.results.unsaved) return say(6, saving, '途中で止まりました。' + look + '「結果をCSVで保存」を押します。', { page: 'received', mark: 'webSave' });
  } else if (f.halted) {
    const planned = f.halted.code === 'reverted';
    const why = planned ? '「要確認」で止まりました。この練習ページは、数量が100を超えると欄を空にするためです。「届いた登録」にこの行がないことを確認してから、' :
      '途中で止まりました。「届いた登録」で、この行が届いたかを確認してから、';
    return say(5, otherRows, why + (f.halted.next ? '「次の行から続ける」を押します。' : '結果へ進みます。「◀」を押すと、前の行を見られます。'),
      { page: 'received', mark: f.halted.next ? 'next' : 'webRowPrev' });
  }
  if (goOn) return goOn;
  if (f.results.pending && onResult && !offers('all')) return say(5, otherRows, 'まだ済んでいない行があります。「手順の画面に戻る」か「手順を修正する」を押します。', { mark: 'edit' });
  if (f.results.pending) return say(5, otherRows, '残りの行をまとめて登録します。「最後まで実行」を押します。', { mark: 'all' });
  if (f.results.unsaved) return onResult ? say(6, saving, '最後の行まで終わりました。「結果をCSVで保存」を押します。', { mark: 'webSave' }) :
    say(6, saving, '最後の行まで終わりました。「結果を見る」を押し、「結果をCSVで保存」を押します。', { mark: 'webSeeResult' });
  return say(6, '練習はおわりです', '実際のWebページを表示し、Chromeのツールバーのcsvbroinアイコンを押すと、同じ画面で使えます。そこで作った手順は自動で保存され、次にそのページでパネルを開くと出てきます。');
}

// panel: { facts(), restart() }. tab: the number of the panel's own tab.
export function mountTutorial(doc, tab, panel) {
  const $ = id => doc.getElementById(id);
  let on = false, off = false, seen = false, channel = null, told, marked = null, shown = '';
  // By the marks in the list and the bar, never by the words of a button.
  const actions = ['sequence', 'add', 'one', 'all', 'next', 'pass', 'continue', 'edit'];
  function placeOf(mark) {
    // A step that has its target is closed: until it is opened, its line is pointed at.
    const at = !mark ? null : mark.startsWith('pick:') ? (step => step?.querySelector('[data-workflow-pick]') ?? step?.querySelector('.workflow-step-name'))(doc.querySelectorAll('.workflow-step')[Number(mark.slice(5))]) :
      mark === 'click' ? doc.querySelector('[data-workflow-kind="click"]') :
      actions.includes(mark) ? doc.querySelector('[data-action="' + mark + '"]') : $(mark);
    return at && !at.disabled && at.getClientRects().length ? at : null;
  }
  const tell = (message, always) => {
    const text = JSON.stringify(message);
    if (!always && text === told) return;
    told = text;
    channel?.postMessage({ to: 'page', tab, ...message });
  };
  function point(mark) {
    const at = placeOf(mark);
    if (at === marked && (!at || at.classList.contains('web-guide-here'))) return;
    marked?.classList.remove('web-guide-here');
    marked = at;
    at?.classList.add('web-guide-here');
  }
  function draw() {
    const active = on && !off;
    $('webGuide').hidden = !on;
    $('webGuideBody').hidden = !active;
    $('webGuideOpen').hidden = active;
    if (!active) { shown = ''; point(null); return tell({ at: null }); }
    const now = guideFor({ ...panel.facts(), seen, adding: Boolean(doc.querySelector('[data-workflow-kind]')) });
    // Set only when it changed: it is read aloud.
    for (const [id, text] of [['webGuideAt', '練習 ' + now.at + '／' + stages], ['webGuideTitle', now.title], ['webGuideText', now.text]])
      if ($(id).textContent !== text) $(id).textContent = text;
    $('webGuideNext').hidden = !now.next;
    $('webGuideNext').classList.toggle('web-guide-here', now.next);
    point(now.mark);
    tell({ at: now.page });
    // Something new to press is brought into view, once.
    const key = now.at + (now.mark ?? '') + now.text;
    if (key !== shown) {
      // Scrolling keeps clear of the bar and the guide by these two heights. The panel writes them a
      // frame late, so they are taken as they are now; else the place may end up behind the bar (#111).
      for (const [name, id] of [['--web-bar', 'webBar'], ['--web-guide', 'webGuide']])
        doc.documentElement.style.setProperty(name, $(id).offsetHeight + 'px');
      marked?.scrollIntoView({ block: 'nearest' });
    }
    shown = key;
  }
  $('webGuideNext').onclick = () => { seen = true; draw(); };
  $('webGuideQuit').onclick = () => { off = true; draw(); $('webGuideOpen').focus(); };
  $('webGuideOpen').onclick = () => { off = false; draw(); $('webGuideQuit').focus({ preventScroll: true }); }; // Stays where draw() scrolled to.
  $('webGuideRestart').onclick = () => { tell({ at: null, reset: true }, true); panel.restart(); };
  // Both start once, with the practice page. The list and the bar are built anew at every change.
  function start() {
    channel = new BroadcastChannel('csvbroin-tutorial');
    channel.onmessage = ({ data }) => { if (on && data?.to === 'panel' && data.tab === tab) { told = undefined; draw(); } };
    new MutationObserver(draw).observe($('webPane'), { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'disabled'] });
  }
  return Object.freeze({
    draw: () => { if (on) draw(); },
    // Whether the tab shows the practice page now.
    show(value) {
      if (on === value) return;
      on = value;
      if (on && !channel) start();
      draw();
    },
  });
}
