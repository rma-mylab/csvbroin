// Why a row stopped, in fixed words (#94). Pure: it knows no page and no value.
// A long reason is kept in three parts: what happened, what to look at first, and how to mend it. The screen and the
// messages tell the first two, and the ways to mend it are folded in under 「修正方法を見る」. The file of the results
// holds the whole. No part ends with 「。」, and none holds a comma, a quote or a line break: the file is a CSV.
const long = (what, check, ...fix) => Object.freeze({ what, check, fix: Object.freeze(fix) });
const lastClick = done => long('直前のクリックをした画面のまま変わらないと判断したため、' + done + 'いません', '登録などが済んでいないか、ページを確認してください',
  '前の行と同じ人などで、検索しても画面が変わらない行なら、選び直さず、その行だけ手作業で処理してください',
  'ほかの場合は、直前のクリックとこの手順を、どちらも実行の時と同じ状態の画面（「お知らせ」、検索の結果、明細の行などの出方が同じ画面）で選び直してください');

// Why a row stopped at a step. The targets stay.
export const reasons = Object.freeze({
  missing: '対象が見つかりません',
  many: '対象が複数あり、1つに決められません',
  changed: '対象の種類かボタンの文字が、選んだときと違います',
  shifted: '欄の名前が選んだときと違い、選んだときの名前の欄がほかにあります。ページの欄が増えたり、並びが変わったりしていないか確認してください',
  'pace-changed': '間を置いている間に操作対象が変わりました',
  'page-changed': '確認したページが変わりました。対象を確認してから実行してください',
  'choice-changed': 'プルダウンの選択肢が確認したときと変わりました',
  blocked: '対象が表示されていないか、操作できません',
  reselect: 'ラジオボタンの選択肢を選び直してください',
  unset: '対応が未選択です',
  skip: '対応で「行を飛ばす」を選択しました',
  value: '値の文字数・改行・選択肢・日付や数値の形などが、対象の欄に合いません',
  reverted: 'ページ側で入力欄、入力条件、または入力済みの値が変わりました',
  elsewhere: '別のサイトへ移動しました。元のサイトへ戻ると続けて使えます',
  loading: 'ページの読み込みが60秒以内に終わりませんでした',
  text: '待っていた文字が出ないか、消えませんでした',
  mark: '目印の文字が出ませんでした',
  stale: '目印の文字は前から出ていたため、この行で出たものか見分けられません',
  reload: 'ページが読み込み直され、入力した値が残っていません',
  'confirm-dismissed': 'Chrome の確認でキャンセルされました',
  'former-click': long('前の画面のまま変わらないため、押していません', '登録が済んでいないか、ページを確認してください',
    '同じ画面で2回押す手順なら、どちらも同じ状態の画面で選び直してください',
    '画面が変わっているのに止まるときは、2つのクリックの間に「待機」（次の画面だけに出る文字）を追加してください',
    '0.9.4以前に選んだ手順は待機では解決しないので、両方を選び直してください'),
  'former-input': long('前の画面のまま変わらないため、入力していません', '登録が済んでいないか、ページを確認してください',
    '画面が変わっているのに止まるときは、画面を移るクリックの後に「待機」（次の画面だけに出る文字）を追加してください',
    '0.9.4以前に選んだ手順は待機では解決しないので、両方の欄を選び直してください'),
  'former-last-click': lastClick('押して'),
  'former-last-input': lastClick('入力して'),
  same: long('待つ列の値は検索の前から出ていて、この行の検索結果か見分けられません。次の手順はしていません', 'ページを確認してください',
    '前の結果を消すか、ページを開き直して、この行をやり直してください',
    '同じ名前の別のものが続くときは、番号など1件ごとに違う列を待ってください'),
  gone: '待っていた列の値が画面から消えたか、別の表示に変わったため、この手順はしていません。ページを確認してください',
  empty: '待つ列が空のため、実行していません',
  unknown: '入力の途中で応答が途切れました',
  context: 'タブ・パネル・接続が変わりました',
  cancel: '中止しました',
});
// Why the next row could not begin. Nothing of it was done.
export const homeProblems = Object.freeze({
  lost: '次の行の最初の対象が見つかりません',
  back: 'ページ内の戻るボタンかリンクが、見つからないか、押せません',
  'former-back': long('最後のクリック（「登録」など）の後も画面が変わらないため、戻らずに止まりました', '登録できていないおそれがあるので、ページで登録を確認してください',
    '登録できていれば、戻り方に「最初のページを開き直す」を選ぶか、手順の最後に「待機」（登録した後の画面だけに出る文字）を追加してください',
    'どちらも使えず、いつも画面が変わらないサイトなら、最後のクリックの手順、次に戻り方の順に、どちらもいま出ている画面で選び直してください'),
});
// The last screen of the former row stayed (#108): no step lies between, so that a wait goes to the end.
export const formerRow = long('前の行の最後の画面のまま変わらないため、次の行を始めていません', '前の行の登録が済んでいるか、ページを確認してください',
  '画面が変わっているのに止まるときは、手順の最後に「待機」（変わった後の画面だけに出る文字）を追加してください',
  '0.9.4以前に選んだ手順は待機では解決しないので、選び直してください');

// What the screen and the messages tell, the ways to mend it (none for a short reason), and all of it.
export const briefOf = reason => typeof reason === 'string' ? reason : reason.what + '。' + reason.check;
export const fixOf = reason => reason?.fix ?? [];
export const wholeOf = reason => typeof reason === 'string' ? reason : [reason.what, reason.check, ...reason.fix].join('。');
// With the value a wait looked for in place of the fixed word. Only for the eye, never for the file.
export const reasonWith = (reason, from, to) => Object.freeze({ ...reason, what: reason.what.replace(from, () => to) });
export const reasonTexts = Object.freeze(Object.fromEntries(Object.entries(reasons).map(([code, reason]) => [code, wholeOf(reason)])));
