import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const local = new URL('../prototype/combined-check/', import.meta.url);
const shared = new URL('../src/', import.meta.url);
const readText = async url => (await readFile(url, 'utf8')).replace(/\r\n/g, '\n');
function swap(text, before, after) {
  assert.equal(text.split(before).length, 2, 'combined source changed near ' + before.slice(0, 50));
  return text.replace(before, () => after);
}
// One screen: the data row at the top, the steps in the middle, the buttons in a bar at the bottom.
// The guide of the tutorial (#72), shown only while the tab shows the practice page.
const guide = '<section id="webGuide" aria-label="練習の案内" hidden><div id="webGuideBody">' +
  '<p role="status"><strong id="webGuideAt"></strong><strong id="webGuideTitle"></strong><br><span id="webGuideText"></span></p>' +
  '<div class="web-row"><button id="webGuideNext" hidden>次へ</button> <button id="webGuideRestart">最初からやり直す</button> ' +
  '<button id="webGuideQuit">案内を閉じる</button></div></div><button id="webGuideOpen" hidden>練習の案内を出す</button></section>\n  ';
const web = '<section id="webPane" hidden aria-label="通常Web転記">' +
  // Where the user is (#94). Only told, not pressed.
  '<ol id="webStages" aria-label="段階">' + ['edit 編集', 'confirm 確認', 'run 実行', 'result 結果'].map(x => x.split(' ')).map(([id, name]) =>
    '<li id="webStage-' + id + '">' + name + '</li>').join('') + '</ol>' +
  '<div id="webGrantRow"><p id="webGrantNote" hidden>はじめに、Webページで使う許可が要ります（初回だけ）。</p><button id="webGrant">ChromeでHTTP(S)を許可</button></div>' +
  // Before there is a table (#94): what the work is, or the steps that were opened. The buttons to begin with are those of the edit screen.
  '<section id="webBegin" aria-labelledby="webBeginTitle" hidden><h2 id="webBeginTitle" class="workflow-sr" tabindex="-1">はじめに</h2><ol id="webBeginFlow">' +
  [['表を入れる', '表の1行が、1件の登録になります。'], ['入れる欄を選ぶ', 'ページの欄を順にクリックします。'], ['1行だけ試す', '確認してから、残りの行を実行します。']].map(([what, how]) =>
    '<li><strong>' + what + '</strong><span>' + how + '</span></li>').join('') + '</ol>' +
  '<div id="webBeginSet" hidden><p>手順セットを開きました</p><p><strong id="webBeginName"></strong></p><p id="webBeginText"></p><button id="webBeginAgain" hidden>開き直す</button></div></section>' +
  '<div id="webTop"><h2 id="webEditTitle" class="workflow-sr" tabindex="-1">データと手順</h2><div class="web-row" id="webSource"><button id="webLoad">CSVを読み込む</button> <button id="webPaste">Excelから貼り付ける</button> <button id="webTable" hidden>表を開く</button></div>' +
  '<div id="webSourceHost"></div>' +
  '<div class="web-read"><p id="webCsvStatus" role="status"></p><button id="webRetry" hidden>Shift_JISで読み直す</button></div>' +
  '<div id="webSourceMore" class="web-links"><button id="webNew">新しい表を作る</button> <button id="webSkip" hidden>CSVを使わずに手順を作る</button></div>' +
  '<div id="webSourceSettings"></div>' +
  '<div class="web-row" id="webRowNav" hidden><button id="webRowPrev" aria-label="前の行">◀</button> <strong id="webRowLabel"></strong> ' +
  '<button id="webRowNext" aria-label="次の行">▶</button></div><p id="webRowValues"></p>' +
  // What came of the row in view, and apart from it the numbers of all rows.
  '<div id="webRowResult" hidden><p><strong id="webRowState"></strong> <span id="webRowTime"></span></p><p id="webRowReason"></p><details id="webRowFix" class="web-fix" hidden></details></div>' +
  '<div id="webTotalRow" hidden><p><strong id="webTotal"></strong> <span id="webTotalNote"></span></p><button id="webSeeResult">結果を見る</button></div>' +
  '</div>' +
  // What is about to be written, shown after the check.
  '<section id="webSheet" tabindex="-1" aria-labelledby="webSheetTitle" hidden><h2 id="webSheetTitle">実行する内容</h2><div id="webPreview" hidden></div><p id="webOverwriteNote" class="web-small">入力欄に元の値があっても、入れる値で上書きします。</p>' +
  '<div id="webOptions" role="group" aria-labelledby="webOptionsTitle" aria-describedby="webOptionsNote" hidden><h2 id="webOptionsTitle">実行方法</h2>' +
  '<p id="webOptionsNote" class="web-small">選ばなくても、そのまま「開始」できます。</p>' +
  '<div id="webSpeedRow" class="web-option web-options-line" hidden><label for="webSpeed">実行速度</label>' +
  '<select id="webSpeed"><option value="fast">速い</option><option value="normal">普通</option><option value="slow">遅い</option></select>' +
  '<button id="webMoreToggle" type="button" aria-expanded="false" aria-controls="webMore">ほかの設定</button></div>' +
  '<p id="webSettingsNow" class="web-small"></p>' +
  '<div id="webMore" hidden>' +
  [['webPause', '行ごとに止める', '1行終わるたびに止まり、「次の行へ」を押すと進みます。'],
    ['webBlank', '空のセルは入力しない（元の値を残す）', '空のセルの欄には触れません。選ばなければ、欄を空にします。'],
    ['webOnward', '要確認でも次の行へ進む', '途中で止まった行を「要確認」として残し、次の行へ進みます。3行続いたら止まります。'],
    ['webAgain', '<span id="webAgainText"></span>', 'もう一度実行すると、二重に入力・送信されることがあります。選ばないときは、その行を飛ばします。'],
  ].map(([id, name, note]) => '<div id="' + id + 'Row" class="web-option" hidden><label><input id="' + id + '" type="checkbox" aria-describedby="' +
    id + 'Note"><span>' + name + '</span></label><p id="' + id + 'Note">' + note + '</p></div>').join('') + '</div></div></section>' +
  // The row that runs.
  '<section id="webRun" aria-labelledby="webRunTitle" hidden><h2 id="webRunTitle" tabindex="-1"></h2><progress id="webRunBar" aria-labelledby="webRunCount"></progress>' +
  '<p id="webRunCount" class="web-small"></p><ol id="webRunSteps" class="web-plan" aria-label="実行中の手順"></ol></section>' +
  // What came of the run: what to look at first, then the numbers and the other rows.
  '<section id="webOutcome" aria-labelledby="webOutcomeTitle" hidden><h2 id="webOutcomeTitle" tabindex="-1"></h2><div id="webOutcomeText"></div></section>' +
  // How to come back to the first page for the next row, asked only where it is needed.
  '<div id="webReturn" hidden><p id="webReturnText" role="status"></p><div class="web-row">' +
  '<button id="webReturnPress">ページ内のボタンやリンクで戻る（おすすめ）</button> <button id="webReturnOpen">最初のページを開き直す</button> ' +
  '<button id="webReturnChange">戻り方を選び直す</button> <button id="webReturnCancel" hidden>対象選択を取り消す</button></div></div>' +
  '<div id="webOutcomeMore" hidden></div><div id="webOutcomeSave" hidden>' +
  '<div class="web-row" id="webSaveRow" hidden><button id="webSave">結果をCSVで保存</button> <span id="webSaveNote" role="status"></span></div></div>' +
  // The steps saved for this site (#51 C-2).
  '<p id="webGuideNote" class="note" hidden>練習ページの手順は保存しません。</p>' +
  '<details id="webSaved"><summary><span id="webSavedTitle">手順セット</span><br><span class="web-small">同じ手順セットは1つのタブで編集してください。複数のタブで編集すると、前の変更が上書きされることがあります。</span></summary>' +
  // In a frame of its own: the steps in use, with their name.
  '<div id="webSavedNow" class="web-saved-card" role="group" aria-label="使用中の手順セット" hidden>' +
  '<p><strong class="web-saved-tag">使用中</strong> <span id="webSavedFacts" class="web-saved-facts"></span></p>' +
  '<label>手順セットの名前<input id="webSavedName" type="text" maxlength="60" autocomplete="off"></label>' +
  '<div class="web-row"><button id="webSavedAgain" hidden>開き直す</button> <button id="webSavedDrop" class="web-danger">削除</button></div></div>' +
  '<h3 id="webSavedOthers" hidden></h3><ul id="webSavedList" aria-labelledby="webSavedOthers"></ul>' +
  '<p id="webSavedRest" class="note"></p><p id="webSavedNote" role="status"></p>' +
  '<div class="web-row"><button id="webSavedUndo" hidden>削除を取り消す</button></div>' +
  // What concerns no single one of them, apart from the frames.
  '<div class="web-saved-part"><div class="web-row"><button id="webSavedNew">新しい手順セットを作る</button></div></div>' +
  '<details id="webSavedMore"><summary>その他（控え・すべて削除）</summary><p class="web-small">ほかのパソコンへ移すとき、控えを残すとき（すべての手順セット）</p><div class="web-row"><button id="webSavedExport">JSONに書き出す</button> ' +
  '<button id="webSavedImport">JSONを読み込む</button><input id="webSavedFile" type="file" accept=".json,application/json" aria-label="手順セットのJSON" hidden></div>' +
  '<div class="web-saved-part"><p class="web-small">ほかのサイトの手順セットも、すべて消します</p><div class="web-row"><button id="webSavedClear" class="web-danger">すべて削除</button></div></div></details>' +
  '<p class="web-small">手順セットは、この拡張機能の中だけに保存します。CSVの値は保存しません。</p></details>' +
  '<section data-workflow-root aria-label="手順の編集"></section>' +
  // The text that tells a success. Optional; kept only in this field.
  '<details id="webMarkRow" class="web-mark" hidden><summary id="webMarkSummary">成功の目印：なし</summary>' +
  '<label>最後の手順の後に、ページに出る文字（任意）<input id="webMark" type="text" autocomplete="off"></label>' +
  '<label>待つ秒数<input id="webMarkSeconds" type="number" min="1" max="300" value="30" autocomplete="off"></label></details>' +
  '<div data-workflow-tail></div>' +
  '<details id="webRules"><summary>許可と注意</summary><ul><li>使用を許可された画面だけで使います。</li><li>初めての画面では「1行だけ試す」で1件だけ登録し、業務システムで確認します。</li>' +
  '<li>クリックや入力で、ページが処理を始めることがあります。</li></ul>' +
  '<div class="web-rule"><h3>選んだ対象をすべて外す</h3><p>手順は残ります。ページの欄を選び直すときに使います。</p><button id="webRelease" disabled>すべて外す</button></div>' +
  '<div class="web-rule"><h3>サイトの許可</h3><p id="webPermission" role="status"></p><button id="webRevoke">許可を取り消す</button></div></details>' +
  '<div id="webBar">' +
  // What is being waited for and for how long. Not a live region: read aloud, it would speak every second.
  '<div id="webWait" hidden><p id="webWaitText"></p><p id="webWaitLeft"></p></div>' +
  '<p id="webStatus" role="status">CSVを読み込み、「連続で選ぶ」でページの欄を順にクリックします。</p><details id="webStatusFix" class="web-fix" hidden></details>' +
  '<div id="webBarSave" hidden></div>' +
  // 「開始」 is above 「戻って修正する」, away from where the buttons that lead to it are at the bottom of the other screens.
  '<div class="web-run"><button id="webStart" hidden disabled>開始</button> <button id="webNext" hidden disabled>次の行へ</button> ' +
  '<button id="webPauseRun" hidden disabled>一時停止</button> <button id="webResumeRun" hidden disabled>再開</button> ' +
  '<button id="webCancel" hidden disabled>中止</button></div><div data-workflow-bar></div></div></section>\n';

// One box to paste into and one set of settings, moved to the screen that is shown (web-table.mjs).
const pasteBox = '<div id="webPasteBox" hidden><textarea id="pasteArea" rows="3" autocomplete="off" aria-label="Excelの範囲を貼り付ける所" aria-describedby="webPasteNote" ' +
  'placeholder="Excelで範囲をコピーし、&#10;ここで Ctrl+V を押します"></textarea><p id="webPasteNote" class="web-small">Excelの画面に見えている文字のまま入ります。日付や、「####」と出ているセルに注意してください。</p>' +
  '<p class="web-links"><button id="webPasteStop">貼り付けをやめる</button></p></div>';
const readSettings = '<details id="webSettings"><summary>読み込みの設定</summary>' +
  '<label>CSVの文字コード<select id="encoding" autocomplete="off"><option value="utf-8">UTF-8</option><option value="shift_jis">Shift_JIS</option></select></label></details>';
// The table: how it can be replaced, what was read, the table, and what is seldom used, folded in.
const tableScreen = '<fieldset id="dataControls"><div id="webSwapBox" hidden><button id="webSwapLoad">CSVを読み込む</button> <button id="webSwapPaste">Excelから貼り付ける</button>' +
  '<div id="webSwapHost"></div><p class="web-links"><button id="createTable">新しい表を作る</button></p><div id="webSwapSettings"></div></div>' +
  '<input id="sourceFile" type="file" accept=".csv,.tsv" autocomplete="off" aria-label="CSV・TSVファイル" hidden>' +
  '<div class="web-read"><p id="dataStatus" role="status">CSVかExcelの表を入れます。</p><button id="webRetryTable" hidden>Shift_JISで読み直す</button></div>' +
  '<section id="workspace" hidden aria-label="表の編集と保存"><h2 id="summary" tabindex="-1"></h2>' +
  '<label class="web-check"><input id="hasHeader" type="checkbox" autocomplete="off" aria-describedby="webHeaderNote" checked>1行目を見出しにする</label><p id="webHeaderNote" class="web-small"></p><p id="webLegend" class="web-hint"></p><p id="webTableResult" class="note"></p><p id="warnings" class="warning"></p>' +
  '<div class="grid"><table aria-label="文字列の表" id="grid"></table></div>' +
  '<div class="row tools" id="webPages"><button id="previous">前へ</button><span id="range"></span><button id="next">次へ</button></div><small id="selection" hidden></small>' +
  '<div class="row tools"><button id="addRow">＋行</button><button id="addColumn">＋列</button></div>' +
  '<details id="searchBox"><summary>検索・置換</summary><p class="web-small">見出しも含めて、すべてのセルを探します。</p><label class="stack">探す文字<input id="find" autocomplete="off"></label>' +
  '<label class="stack">置き換える文字<input id="insert" autocomplete="off"></label><div class="row"><button id="findNext">次を探す</button><button id="replaceAll">すべて置き換える</button></div></details>' +
  '<details id="webTableMore"><summary>その他（保存・削除）</summary><p class="web-small">表は、このパネルの中だけにあります。元のファイルは変わりません。残すときは、ファイルに保存します。</p>' +
  '<div class="web-save-as"><select id="format" aria-label="保存形式" autocomplete="off"><option value="csv">CSV</option><option value="tsv">TSV</option></select>' +
  '<select id="outputEncoding" aria-label="保存文字コード" autocomplete="off"><option value="bom">UTF-8（BOMあり）</option><option value="plain">UTF-8（BOMなし）</option></select>' +
  '<button id="save">ファイルに保存</button></div><p class="web-small">Excelで直接開くと、先頭のゼロや日付が変わることがあります。すべて文字列として取り込んでください。</p>' +
  '<div class="web-saved-part web-row"><button id="delRow" class="web-danger"></button> <button id="delColumn" class="web-danger"></button> <button id="discard" class="web-danger">表を消す</button></div></details>' +
  // The cell that is rewritten, at the bottom of the screen.
  '<div id="webCellBar"><p id="webCellHint" class="web-small">修正するセルを押すと、ここで書き換えられます。</p><div id="webCellBox" hidden><p id="webCellReason" role="status"></p><p id="webCellAt" role="status"></p>' +
  '<div class="web-cell-line"><textarea id="webCell" rows="1" autocomplete="off" aria-labelledby="webCellAt" aria-describedby="webCellError webCellNote webCellReason"></textarea><button id="webCellSettle">確定</button><button id="webCellUndo">元に戻す</button></div>' +
  '<p id="webCellError" role="alert"></p><p id="webCellNote" class="web-small">Enterで確定して下の行へ進みます。改行は Shift+Enter、やめるときは Esc です。</p></div></div>' +
  '</section></fieldset>\n';

export async function buildCombinedCheck(root) {
  const extension = join(root, 'extension');
  await mkdir(extension);
  const write = (name, text) => writeFile(join(extension, name), text);
  await writeFile(join(root, 'LICENSE'), await readText(new URL('../LICENSE', import.meta.url)));
  await mkdir(join(extension, 'icons'));
  for (const size of [16, 24, 32, 48, 128]) {
    const path = 'icons/icon-' + size + '.png';
    await copyFile(new URL(path, shared), join(extension, path));
  }
  const tableText = await readText(new URL('table.mjs', shared));
  await write('table.mjs', tableText);
  await write('panel.css', await readText(new URL('panel.css', shared)));
  await write('manifest.json', await readText(new URL('manifest.json', local)));

  for (const [input, output] of [['web-router.js', 'combo-web-router.js'], ['web-surface.js', 'combo-web-surface.js']]) {
    const source = await readText(new URL(input, local));
    // The router and the page script check and describe targets with the same pure module as the panel.
    const pure = (await Promise.all(['web-workflow.mjs','web-target-name.mjs','web-values.mjs',
      ...(input==='web-router.js' ? ['web-steps.mjs','web-plans.mjs'] : ['web-headings.mjs'])].map(async name =>
      (await readText(new URL(name, local))).replace(/^export (?=function )/gm,'').replace(/^import .*\n/gm,'')))).join('\n');
    // Source checkouts may use CRLF on Windows. Normalize the inlined pure modules too.
    const compiled = swap(source, '/* COMBO_PURE_MODULES */', pure).replace(/\r\n/g, '\n');
    // Validate the generated classic script, not just the source template.
    assert.doesNotThrow(() => new Function(compiled), output + ' must parse');
    await write(output, compiled);
  }
  const panelScope = await readText(new URL('panel-scope.js', local));
  assert.doesNotThrow(() => new Function(panelScope), 'combo-panel-scope.js must parse');
  await write('combo-panel-scope.js', panelScope);
  const worker = await readText(new URL('web-worker.js', local));
  assert.doesNotThrow(() => new Function(worker), 'worker.js must parse');
  await write('worker.js', worker);

  const template = await readText(new URL('panel-tab.html', local));
  let workflow = swap(web, '<section id="webPane" hidden ', '<section id="webPane" ');
  workflow = swap(workflow, '<div id="webSourceHost">', '<div id="webSourceHost">' + pasteBox);
  workflow = swap(workflow, '<div id="webSourceSettings">', '<div id="webSourceSettings">' + readSettings);
  const webPage = swap(template, '<!-- table -->', tableScreen.trimEnd());
  await write('panel-tab.html', swap(webPage, '<!-- guide and workflow -->', guide + workflow.trimEnd()));

  // Keep the clearer table error messages in sync with the shared module.
  const plain = /^const plain = (\{.*\});$/m.exec(await readText(new URL('data.mjs', local)))?.[1];
  assert(plain, 'the plainer words of data.mjs changed');
  for (const text of Object.keys(JSON.parse(plain))) assert(tableText.includes("'" + text + "'"), 'table.mjs says something else than ' + text);
  await write('combo-web-panel.mjs', await readText(new URL('web-panel.mjs', local)));
  for (const name of ['workflow-ui.css', 'workflow-ui.mjs', 'workflow-adapter.mjs', 'combo-workflow-entry.mjs', 'data.mjs', 'web-preflight.mjs', 'web-preview.mjs', 'web-target-name.mjs', 'web-reload.mjs', 'web-workflow.mjs', 'web-outcome-view.mjs', 'web-results.mjs', 'web-run-view.mjs', 'web-reasons.mjs', 'web-values.mjs', 'web-plan-columns.mjs', 'web-plans.mjs', 'web-store.mjs', 'web-saved.mjs', 'web-screen.mjs', 'web-step-view.mjs', 'web-table.mjs', 'web-tutorial.mjs',
    'tutorial.html', 'tutorial.js', 'tutorial.css']) {
    await write(name, await readText(new URL(name, local)));
  }
  await copyFile(new URL('author-icon.webp', local), join(extension, 'author-icon.webp')); // Not a text.
  await writeFile(join(root, 'tutorial-data.csv'), await readText(new URL('tutorial-data.csv', local)));
  for (const name of ['README.txt', 'くわしい説明.txt'])
    await writeFile(join(root, name), await readText(new URL(name, local)));
  const manual = new URL('../docs/guide/', import.meta.url);
  let html = await readText(new URL('README.html', manual));
  for (const name of ['start', 'lesson', 'pick', 'radio', 'confirm', 'run', 'result', 'review']) {
    const png = await readFile(new URL(name + '.png', manual));
    html = swap(html, 'src="' + name + '.png"', 'src="data:image/png;base64,' + png.toString('base64') + '"');
  }
  await writeFile(join(root, 'README.html'), swap(html, "img-src data: 'self'", 'img-src data:'));
  return { root, extension };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  assert(process.argv[2], 'usage: node tests/combined-check-kit.mjs <new staging folder>');
  const root = resolve(process.argv[2]);
  await mkdir(root);
  await buildCombinedCheck(root);
}
