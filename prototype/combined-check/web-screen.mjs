// Which screen the panel shows, and what the result of a run offers next (#94). Pure: it knows no page, sends
// nothing and keeps nothing. The panel decides again every time from where it stands now.

export const screens = Object.freeze({ edit: '編集', confirm: '確認', run: '実行', result: '結果' });
const running = ['applying', 'stopping', 'next', 'paused-next'];
// stage: of the connection, or null for none. showResult: a run was started and nobody went back to the steps since.
// begin: there is no table yet, and nobody asked for the steps. That screen, 'start', is before the four that are named above.
export function screenOf(stage, showResult, begin = false) {
  if (stage === 'ready') return 'confirm';
  if (running.includes(stage)) return 'run';
  return showResult ? 'result' : begin ? 'start' : 'edit';
}

const back = { name: 'edit', text: '手順の画面に戻る', small: true }, correct = { name: 'edit', text: '手順を修正する', small: true };
const only = { ask: '', note: '', actions: [back] };
// What can be done after a run ended. Every action that runs something is checked and confirmed once more.
// report: what happened: { kind, id, mode, words: whether it was entered or registered, name: of the row, halts: a row to
//   go on with was noted, nextId: the row to go on with where none is noted, check: the row before has to be looked at }.
//   kind: 'review' the row needs a look, 'still' nothing was entered, 'between' stopped after a row, 'tried' one row
//   ended, 'skipped' one row did not fit, 'finished' the last row was reached.
// halted: the row to go on with, { id, atNext }, or null once another row was chosen.
// about: { connected: the targets are there or can be connected again, settled(id), nextAfter(id), number(id) }.
// Returns { ask, note, actions: [{ name, text, detail, small, wide, primary, resume | id and mode }] }.
// wide: as large as the answers beside each other, in a line of its own.
export function choicesFor(report, halted, about) {
  if (!report || report.id === null) return only;
  const { settled, nextAfter, number } = about, one = report.mode === 'one';
  if (report.kind === 'finished') return { ask: '', note: '', actions: [back] };
  if (report.kind === 'skipped') return { ask: '', note: '', actions: [{ name: 'edit', text: '手順を修正する' }, { name: 'table', text: '表を開く' }] };
  if (!about.connected) return only;
  const goOn = (id, rest) => ({ ask: '', note: report.kind !== 'review' ? '' :
    number(report.id) + '行目が' + report.words + 'されていなければ、手順の画面でその行を選んで実行します。',
    actions: [{ name: 'continue', text: number(id) + '行目から続ける', primary: report.kind !== 'review' && !report.check, ...rest }, correct] });

  if (report.kind === 'tried') {
    // Told by the row that ran, not by the row in view: that may be one that is done already.
    const next = nextAfter(report.id);
    return next === null ? only : { ask: '', note: '確認したら、次へ進みます。', actions: [
      { name: 'all', text: '最後まで実行（' + number(next) + '行目から）', primary: true, id: next, mode: 'all' },
      { name: 'one', text: '次の1行を試す', id: next, mode: 'one' }, { name: 'edit', text: '手順を修正する' }] };
  }
  if (report.halts) {
    // Another row was chosen: what was asked about the row that stopped is over.
    if (!halted) return only;
    if (halted.atNext) return goOn(halted.id, { resume: 'next' });
    if (report.kind !== 'review') return report.before && settled(halted.id) ?
      { ask: '', note: '', actions: [{ name: 'again', text: 'この行をやり直す', resume: 'again' }, correct] } : goOn(halted.id, { resume: 'again' });
    const next = nextAfter(halted.id), ask = (report.name || number(halted.id) + '行目') + 'は、ページで' + report.words + 'されていましたか';
    const no = { name: 'again', text: report.words + 'されていない', resume: 'again',
      detail: one || next === null ? 'この行をやり直す' : number(halted.id) + '行目からやり直す' };
    if (next === null) return { ask, note: '', actions: [{ name: 'end', text: report.words + 'されていた', detail: '終わる' }, no, correct] };
    return { ask, note: '', actions: [{ name: 'next', text: report.words + 'されていた', detail: one ? '次の1行だけ試す' : '次の行から続ける', resume: 'next' }, no,
      { name: 'pass', text: report.words + 'しないまま、次の行へ進む', detail: 'この行は「要確認」のまま残る', wide: true, resume: 'next' }, correct] };
  }
  // The row may be gone from the table by now.
  return report.nextId == null || !number(report.nextId) || settled(report.nextId) ? only : goOn(report.nextId, { id: report.nextId, mode: report.mode });
}
