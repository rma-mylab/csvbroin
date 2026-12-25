import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildOfflineRegistrationCheck } from './offline-registration-kit.mjs';

const local = new URL('../prototype/combined-check/', import.meta.url);
const ordinaryWeb = new URL('../prototype/http-check/', import.meta.url);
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
  '<details id="webSaved"><summary id="webSavedTitle">手順セット</summary>' +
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

// One box to paste into and one set of settings, moved to the screen that is shown (web-table.mjs). The demo has its own.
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
  '<label class="web-check"><input id="hasHeader" type="checkbox" autocomplete="off" aria-describedby="webHeaderNote" checked>1行目を見出しにする</label><p id="webHeaderNote" class="web-small"></p><p id="webTableResult" class="note"></p><p id="warnings" class="warning"></p>' +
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
  '<div id="webCellBar"><p id="webCellHint" class="web-small">修正するセルを押すと、ここで書き換えられます。</p><div id="webCellBox" hidden><p id="webCellAt" role="status"></p>' +
  '<div class="web-cell-line"><textarea id="webCell" rows="1" autocomplete="off" aria-labelledby="webCellAt" aria-describedby="webCellError webCellNote"></textarea><button id="webCellSettle">確定</button><button id="webCellUndo">元に戻す</button></div>' +
  '<p id="webCellError" role="alert"></p><p id="webCellNote" class="web-small">Enterで確定して下の行へ進みます。改行は Shift+Enter、やめるときは Esc です。</p></div></div>' +
  '</section></fieldset>\n';

export async function buildCombinedCheck(root) {
  const { extension } = await buildOfflineRegistrationCheck(root);
  const read = async name => (await readFile(join(extension, name), 'utf8')).replace(/\r\n/g, '\n');
  const write = (name, text) => writeFile(join(extension, name), text);
  const manifest = JSON.parse(await read('manifest.json'));
  const fixed = JSON.parse(await readFile(new URL('manifest.json', ordinaryWeb), 'utf8'));
  assert.deepEqual(manifest.permissions, ['sidePanel']);
  assert(!manifest.host_permissions && !manifest.optional_host_permissions && !manifest.content_scripts);
  assert.deepEqual(fixed.permissions, ['sidePanel', 'scripting']);
  assert.deepEqual(fixed.optional_host_permissions, ['http://*/*', 'https://*/*']);
  manifest.permissions = fixed.permissions;
  manifest.optional_host_permissions = fixed.optional_host_permissions;
  manifest.version = '0.12.1'; // Distinguishes this kit in exported diagnostics.
  // A fixed public key: the same extension, whatever folder it is loaded from, so that the saved
  // steps are still there with the next version. Nobody holds the private one; nothing is signed.
  manifest.key = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAyEmq81MIBcmN4l2fI3lMaFQBg2lYVIN/SXR1Y5PfjrcbRx79RmhfJ4AHVPk9RTZSpYQ/gUYNwYucBVN/W1Lr3pX5JWxKyuJ5xToxEmNDYIrSjLOSbRPZ2/7bGI+otPkjE5WS7bcT7JEY2uwM2MklxXl0JNSZr/bWaNu24SYlfkecq305/D42Hnfsm01NOdBD8fWROWL4MmKX1q1Z2MUmqJGvvmrI3/BMDA+RjZk0Ku2hjqz95Im5ltsurof++6eTMtE7sEZ61uFILtK3j9LhjdWyFsuWGkwD+yg7PG5rObJhsbaIzCdhQRHlTnVRCs2PxbHtyp5BFwmnZdVkwD6KKwIDAQAB';
  manifest.name = 'csvbroin';
  // No panel for tabs where none was opened. The default one was that of the former demo, which then
  // appeared on any other tab, the practice page included (#72). Only the tests still open it.
  assert.equal(manifest.side_panel.default_path, 'panel.html');
  delete manifest.side_panel;
  manifest.description = '表のデータを、通常のWebページの欄へ入れる閉域向けの道具。練習ページ付き。';
  await write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

  for (const [input, output] of [['web-router.js', 'combo-web-router.js'], ['web-surface.js', 'combo-web-surface.js']]) {
    const source = (await readFile(new URL(input, local), 'utf8')).replace(/\r\n/g, '\n');
    // The router and the page script check and describe targets with the same pure module as the panel.
    const pure = (await Promise.all(['web-workflow.mjs','web-target-name.mjs','web-values.mjs',
      ...(input==='web-router.js' ? ['web-steps.mjs','web-plans.mjs'] : ['web-headings.mjs'])].map(async name =>
      (await readFile(new URL(name,local),'utf8')).replace(/\r\n/g,'\n').replace(/^export (?=function )/gm,'').replace(/^import .*\n/gm,'')))).join('\n');
    // Source checkouts may use CRLF on Windows. Normalize the inlined pure modules too.
    const compiled = swap(source, '/* COMBO_PURE_MODULES */', pure).replace(/\r\n/g, '\n');
    // Validate the generated classic script, not just the source template.
    assert.doesNotThrow(() => new Function(compiled), output + ' must parse');
    await write(output, compiled);
  }
  const panelScope = (await readFile(new URL('panel-scope.js', local), 'utf8')).replace(/\r\n/g, '\n');
  assert.doesNotThrow(() => new Function(panelScope), 'combo-panel-scope.js must parse');
  await write('combo-panel-scope.js', panelScope);
  let worker = await read('worker.js');
  worker = swap(worker, "importScripts('record-contract.js', 'run-worker.js');",
    "importScripts('record-contract.js', 'run-worker.js', 'combo-panel-scope.js', 'combo-web-router.js');");
  worker = swap(worker, "  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });",
    "  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});");
  // The default pane only drives this extension's own demo page. Its live Port
  // already identifies the document, and activeTab plus the demo URL check
  // identify the target, so other windows or panes need not stop it.
  worker = swap(worker, "  if (sender.tab && !sender.documentId) return fail('PANEL_DOCUMENT_MISSING');",
    "  if (!sender.tab) {\n" +
    "    const host = await chrome.windows.get(id).catch(() => null);\n" +
    "    return host?.type === 'normal' ? { id: sender.documentId || 'side-panel-port' } : fail('PANEL_WINDOW_INVALID');\n" +
    "  }\n" +
    "  if (!sender.documentId) return fail('PANEL_DOCUMENT_MISSING');");
  worker = swap(worker, 'const diagnostic =',
    'const panelScope = createComboPanelScope({ browser: chrome, demoUrl: DEMO });\n' +
    'panelScope.install();\n' +
    'const webRouter = createComboWebRouter({ panelScope,\n' +
    '  isDemoBusy: () => runner.active() || sessions.size > 0 });\nconst diagnostic =');
  worker = swap(worker, '  if (runner.connect(port)) return;',
    '  if (webRouter.connect(port)) return;\n  if (webRouter.active()) { port.disconnect(); return; }\n  if (runner.connect(port)) return;');
  await write('worker.js', worker);

  let html = await read('panel.html');
  html = swap(html, '<button id="runTab" aria-controls="runPane" aria-pressed="false">試験実行</button>',
    '<button id="runTab" aria-controls="runPane" aria-pressed="false">デモの受付</button>' +
    '<button id="webTab" aria-controls="webPane" aria-pressed="false">通常Web転記</button>');
  html = swap(html, '</head>', '<link rel="stylesheet" href="workflow-ui.css"><script type="module" src="combo-workflow-entry.mjs"></script></head>');
  html = swap(html, '  <footer>', '  ' + guide + web + '  <footer>');
  html = swap(html, '<h1>csvbroin <small>技術検証</small></h1>', '<h1>csvbroin</h1>');
  // The name of the extension, the mark of its author from the package (no request leaves it), and where to read more.
  const about = '<p><strong>csvbroin</strong><br>バージョン <span id="aboutVersion">不明</span><br>\n        <span id="aboutCopyright">© 2026 R.Matsu (MIT License)</span></p>\n' +
    '      <p>確認手順は同梱の README.txt をお読みください。この版に外部リンクはありません。</p>';
  html = swap(html, about, '<img id="aboutIcon" src="author-icon.webp" width="48" height="48" alt="">\n      ' +
    '<p><strong>csvbroin</strong><br>バージョン <span id="aboutVersion">不明</span><br>\n        <span id="aboutCopyright">© 2026 R.Matsu (MIT License)</span></p>\n' +
    '      <p>使い方：同梱の README.txt と くわしい説明.txt<br>最新版：github.com/rma-mylab/csvbroin</p>');
  // Only the tutorial (bundled demo) pane shows these names, so they cannot be taken for Web controls.
  html = swap(html, 'aria-pressed="false">操作設定</button>', 'aria-pressed="false">デモの操作設定</button>');
  html = swap(html, '<section id="planPane" aria-label="操作設定" hidden>',
    '<section id="planPane" aria-label="デモの操作設定" hidden>');
  html = swap(html, '操作設定で手順を用意してください。', 'デモの操作設定で手順を用意してください。');
  html = swap(html, '<summary>試験実行の診断ログ</summary>', '<summary>デモの受付の診断ログ</summary>');
  const demoLink = '<a id="openOfflineDemo" href="offline-demo.html" target="_blank" rel="noopener">';
  html = swap(html, '<p>' + demoLink + '架空デモを開く</a>（同梱画面だけで試験）</p>', '');
  const link = demoLink + 'チュートリアル（架空デモ）を開く</a>';

  let tutorial = swap(html, '<title>csvbroin | データと操作の確認</title>',
    '<title>csvbroin | チュートリアル（架空デモ）</title>');
  tutorial = swap(tutorial, '</h1>', '</h1>\n  <section id="tutorialBanner" aria-label="チュートリアル（架空デモ）">' +
    '<p><strong>チュートリアル（架空デモ）</strong></p>' +
    '<p class="note">ここでの操作は通常のWebページには作用しません。通常のWebページで使うときは、' +
    'そのページを表示して、Chromeのツールバーのcsvbroinアイコンを押してください。</p>' +
    '<p class="note">' + link + '</p></section>');
  await write('panel.html', swap(tutorial, '<button id="webTab" aria-controls="webPane" aria-pressed="false">',
    '<button id="webTab" aria-controls="webPane" aria-pressed="false" hidden>'));

  // The ordinary Web pane keeps the demo elements, which shared scripts look up, but never shows them.
  // `hidden` also takes them out of the keyboard order and the accessibility tree.
  let webPage = swap(html, 'このパネル内でのみ保持します。閉じる前に保存してください。Web画面には送信しません。',
    '表はこのパネルの中だけに保持します。必要なら、閉じる前に保存してください。転記を実行するまで、Web画面には入力しません。');
  // Real data may be used here (#8, 2026-12-19). The tutorial pane keeps its own sentence.
  webPage = swap(webPage, '<p class="note">架空データ専用です。実データは使わないでください。</p>\n', '');
  for (const id of ['opsTab', 'planTab', 'runTab']) webPage = swap(webPage, '<button id="' + id + '" ', '<button id="' + id + '" hidden ');
  webPage = swap(webPage, '  <footer>', '  <p id="tutorialEntry" class="note">' +
    '<a id="openTutorial" href="tutorial.html" target="_blank" rel="noopener">チュートリアル（練習ページ）を開く</a>' +
    '<br>架空のデータで、この画面の使い方を練習できます。どこにも送信しません。</p>\n  <footer>');
  // The ordinary Web page is one screen. The table is opened from it and closed back to it.
  webPage = swap(webPage, '<body spellcheck="false" translate="no">', '<body class="web-screen" spellcheck="false" translate="no">');
  webPage = swap(webPage, '<nav ', '<nav hidden ');
  webPage = swap(webPage, '<section id="dataPane" aria-label="表データ">',
    '<section id="dataPane" aria-label="表データ" hidden><div class="web-row web-table-top"><button id="webBack" class="primary">手順に戻る</button> <button id="webSwap" aria-expanded="false" aria-controls="webSwapBox">データを切り替える</button></div>');
  // What the demo has in there is laid out anew, with the same parts (#94): data.mjs finds them by their names.
  const controls = /<p class="note">表はこのパネルの中だけに保持します[\s\S]*?<\/fieldset>\n/.exec(webPage)?.[0];
  assert(controls, 'the data screen changed');
  webPage = swap(webPage, controls, tableScreen);
  webPage = swap(webPage, '<div id="webSourceHost">', '<div id="webSourceHost">' + pasteBox);
  webPage = swap(webPage, '<div id="webSourceSettings">', '<div id="webSourceSettings">' + readSettings);
  webPage = swap(webPage, '<section id="webPane" hidden ', '<section id="webPane" ');
  // The question before replacing a table must show on either screen.
  const confirm = /<dialog id="confirm"[\s\S]*?<\/dialog>/.exec(webPage)?.[0];
  assert(confirm, 'the confirm dialog of the data screen changed');
  webPage = swap(webPage, confirm, '');
  // A cell is rewritten below the table, not in a window of its own (#94).
  const editor = /<dialog id="editor"[\s\S]*?<\/dialog>/.exec(webPage)?.[0];
  assert(editor, 'the editor of the data screen changed');
  webPage = swap(webPage, editor, '');
  webPage = swap(webPage, '  <footer>', '  ' + confirm + '\n  <footer>');
  // Asked when another kind of table is loaded while there are steps.
  webPage = swap(webPage, '  <footer>', '  <dialog id="webReplace" aria-labelledby="webReplaceText"><p id="webReplaceText"></p>' +
    '<div class="web-answers"><button id="webReplaceKeep">残す</button> <button id="webReplaceClear">すべて消す</button> ' +
    '<button id="webReplaceCancel" autofocus>読み込みをやめる</button></div></dialog>\n  <footer>');
  await write('panel-tab.html', webPage);
  await write('offline-panel.css', await read('offline-panel.css') +
    '#tutorialBanner { margin: 8px 0; padding: 0 10px; border: 2px solid var(--accent); border-radius: var(--radius); ' +
    'background: var(--accent-weak); }\n#tutorialEntry { margin-top: 20px; }\n');

  let demo = await read('offline-demo.html');
  demo = swap(demo, '<title>架空フォーム | csvbroin</title>', '<title>チュートリアル（架空デモ） | csvbroin</title>');
  demo = swap(demo, '<h1>閉域確認用の架空受付</h1>', '<h1>チュートリアル（架空デモ）の架空受付</h1>' +
    '<p>練習用のページです。通常のWebページには作用しません。パネルは、このページを表示して' +
    'Chromeのツールバーのcsvbroinアイコンを押すと使えます。</p>');
  await write('offline-demo.html', demo);

  let data = await read('data.mjs');
  // Plainer words on the ordinary Web screen (#94). The demo shares this file and keeps its own.
  const plain = {
    '4 MiBを超えるファイルです。': 'ファイルが大きすぎます（約4MBまで）。',
    '扱えない制御文字または不正な文字があります。': '使えない文字が入っています。',
    'UTF-8 BOMを検出しました。UTF-8を選んでください。': 'このファイルはUTF-8です。「読み込みの設定」の文字コードで「UTF-8」を選んでください。',
    '指定した文字コードで読み取れません。': 'このファイルはShift_JISでは読めませんでした。',
  };
  const tableText = await read('table.mjs');
  for (const text of Object.keys(plain)) assert(tableText.includes("'" + text + "'"), 'table.mjs says something else than ' + text);
  data = swap(data, "const pageRows = 12;\n", "const pageRows = 12;\nconst onWeb = document.body.classList.contains('web-screen');\n" +
    "const plain = " + JSON.stringify(plain) + ";\n");
  data = swap(data, "error instanceof DataError ? error.message :", "error instanceof DataError ? (onWeb && plain[error.message]) || error.message :");
  data = swap(data, "message('保存を依頼しました。閉じる前にダウンロードの完了と内容を確認してください。');",
    "message(onWeb ? 'ダウンロードを始めました。終わったか確認してください。' : '保存を依頼しました。閉じる前にダウンロードの完了と内容を確認してください。');");
  data = swap(data, "confirmAction('Excelなどで数式と解釈される", "confirmAction(onWeb ? '「=」などで始まる値があり、Excelで開くと数式として扱われることがあります。このまま保存しますか？' : 'Excelなどで数式と解釈される");
  // How the table screen of the ordinary Web panel names rows and columns, and what it says (#94). The demo keeps its words.
  const reword = (before, there) => { data = swap(data, before, '(onWeb ? ' + there + ' : ' + before + ')'); };
  data = swap(data, "import { selectedRecord } from './record-plan.mjs';\n", "import { selectedRecord } from './record-plan.mjs';\nimport { columnLetter, headingLock, mountCellBox, readPaste } from './web-table.mjs';\n");
  data = swap(data, "  return table.header && r === 0 ? '見出し' : (r + 1 - Number(table.header)) + '行';", "  return table.header && r === 0 ? '見出し' : (r + 1 - Number(table.header)) + (onWeb ? '行目' : '行');");
  data = swap(data, "  return rowName(r) + '・' + (c + 1) + '列';", "  return rowName(r) + '・' + columnName(c);");
  data = swap(data, "function position(r, c) {", "function columnName(c) {\n  return onWeb ? columnLetter(c + 1) + '列' : (c + 1) + '列';\n}\nfunction position(r, c) {");
  data = swap(data, "entry(top, 'th', (c + 1) + '列', null, c)", "entry(top, 'th', columnName(c), null, c)");
  reword("'行 / 列'", "'行'");
  reword("(rows.length - Number(header)) + '行 × ' + columns.length +\n    '列 ｜ 見出し' + (header ? 'あり' : 'なし') + ' ｜ ' + state",
    "'表：' + (rows.length - Number(header)) + '行・' + columns.length + '列' + (header ? '' : '（見出しなし）')");
  reword("'空欄または重複する見出しがあります。列番号で区別してください。'", "'空欄か、同じ見出しの列があります。「A列」などで区別してください。'");
  data = swap(data, "  $('delColumn').disabled = columns.length === 1;\n", "  $('delColumn').disabled = columns.length === 1;\n" +
    "  if (onWeb) {\n    $('delRow').textContent = rowName(row) + 'を削除';\n    $('delColumn').textContent = columnName(column) + 'を削除';\n" +
    "    $('webPages').hidden = rows.length <= pageRows;\n  }\n");
  reword("rowName(row) + '目を削除しますか？'", "rowName(row) + 'を削除しますか？'");
  reword("(column + 1) + '列目を削除しますか？'", "columnName(column) + 'を削除しますか？'");
  reword("'パネル内の表と未保存の変更を破棄します。元のファイルは変更しません。'", "'パネルの中の表と、保存していない変更を消します。元のファイルは変わりません。'");
  reword("'破棄する'", "'表を消す'");
  reword("'データはありません。'", "'表はありません。'");
  data = swap(data, "message('検索語を入力してください。', true)", "message(onWeb ? '探す文字を入れてください。' : '検索語を入力してください。', true)");
  // The box of the demo to put a table in is not there.
  data = swap(data, "  $('importBox').open = true;\n", "  if (!onWeb) $('importBox').open = true;\n");
  data = swap(data, "    $('importBox').open = false;\n", "    if (!onWeb) $('importBox').open = false;\n");
  // from: 'paste' or 'new' leads to the table screen, with what was read. A file is told as before, and the screen stays.
  data = swap(data, "function offer(values, header, format, saved) {", "function offer(values, header, format, saved, from) {");
  data = swap(data, "    message('表を作成しました。文字化けや列のずれがないか確認してください。');\n",
    "    const many = values.length - Number(header);\n" +
    "    message(!onWeb || !from ? '表を作成しました。文字化けや列のずれがないか確認してください。' : from === 'new' ? '新しい表を作りました。セルを押すと、下の欄で値を入れられます。' :\n" +
    "      many ? many + '行・' + values[0].length + '列を貼り付けました。列がずれていないか確認してください。' :\n" +
    "      '貼り付けたのは1行だけなので、見出しとして扱いました。見出しと登録する行を合わせて、2行以上を貼り付けてください。');\n" +
    "    if (onWeb && from) switchPane('data', 'put');\n");
  data = swap(data, "function switchPane(next) {", "function switchPane(next, how) {");
  data = swap(data, "header, 'csv', false);\n};", "header, 'csv', false, 'new');\n};");
  data = swap(data, "    offer(parse(text, '\\t'), $('hasHeader').checked, 'tsv', false);",
    "    offer(onWeb ? readPaste(text, parse, () => new DataError('「\"」の入ったセルを、1通りに読み取れませんでした。CSVで保存して、「CSVを読み込む」を使ってください。')) : parse(text, '\\t'),\n" +
    "      headingNow(), 'tsv', false, 'paste');");
  // A file that is not UTF-8 can be read again as Shift_JIS, by a button: never by itself, as a wrong guess may pass unseen.
  // Only the file is remembered, until anything else is told.
  data = swap(data, "function message(text, error = false) {\n", "let webAgain = null;\nexport const webRetry = Object.freeze({ possible: () => Boolean(webAgain), run() { if (webAgain) void readFile(webAgain, 'shift_jis'); } });\n" +
    "function message(text, error = false, again = null) {\n  webAgain = again;\n");
  data = swap(data, "$('sourceFile').onchange = async event => {\n  const file = event.target.files[0];\n  event.target.value = '';\n",
    "$('sourceFile').onchange = event => {\n  const file = event.target.files[0];\n  event.target.value = '';\n  return readFile(file);\n};\nasync function readFile(file, known) {\n  if (cellBox && !cellBox.settle()) return;\n");
  data = swap(data, "encoding = $('encoding').value;", "encoding = known ?? $('encoding').value;");
  const unread = "    if (ticket === generation) message(describe(error), true);\n  } finally {\n    if (ticket === generation) $('dataControls').disabled = $('opsTab').disabled = $('planTab').disabled = $('runTab').disabled = false;\n  }\n};";
  data = swap(data, unread, "    const other = onWeb && encoding === 'utf-8' && error instanceof DataError && error.message === '指定した文字コードで読み取れません。';\n" +
    "    if (ticket === generation) message(other ? 'このファイルはUTF-8では読めませんでした。Excelで保存したCSVなら、Shift_JISのことがあります。' : describe(error), true, other ? file : null);\n" +
    unread.slice(unread.indexOf('  } finally')).replace(/\};$/, '}'));
  // Whether the first row is the heading is chosen on the table screen, once the table is there (#94 4b). A table is read with
  // a heading, unless the one it replaces has none: then its steps would lose their columns. That is told.
  data = swap(data, "function offer(", "function headingNow() {\n  return onWeb ? table?.header ?? true : $('hasHeader').checked;\n}\nfunction offer(");
  data = swap(data, "  const header = $('hasHeader').checked;\n", "  const header = headingNow();\n");
  data = swap(data, "  const header = $('hasHeader').checked, encoding", "  const header = headingNow(), encoding");
  data = swap(data, "    if (onWeb && from) switchPane('data', 'put');\n", "    if (onWeb && !header && from !== 'new') message($('dataStatus').textContent + '前の表と同じく、見出しなしで読み込みました。');\n" +
    "    if (onWeb && from) switchPane('data', 'put');\n");
  // Only the mark goes: values, rows, columns and their ids stay, and with them what the steps use. ran: whether a row of this table was run.
  data = swap(data, "const urls = new Set();\n", "const urls = new Set();\nlet cellBox = null, ran = false;\nexport function webMarkRun() {\n  ran = true;\n  drawHeading();\n}\n");
  data = swap(data, "  grid.replaceChildren();\n", "  grid.replaceChildren();\n  drawHeading();\n");
  data = swap(data, "function render() {\n", "function drawHeading() {\n  if (!onWeb || !table) return;\n  const lock = headingLock({ rows: table.rows.length, ran });\n" +
    "  $('hasHeader').checked = table.header;\n  $('hasHeader').disabled = Boolean(lock);\n  $('webHeaderNote').textContent = lock;\n}\nfunction render() {\n");
  // The cell that is rewritten. It is found by its ids, so that it can never be another one.
  const window = /\$\('closeCell'\)\.onclick = [\s\S]*?(?=\$\('addRow'\)\.onclick = )/.exec(data)?.[0];
  assert(window?.includes("$('commitCell').onclick"), 'the editor of the demo changed');
  data = swap(data, window, "if (!onWeb) {\n" + window + "} else {\n" +
    "  const place = at => {\n    const r = table ? table.rows.findIndex(item => item.id === at.row) : -1, c = table ? table.columns.indexOf(at.column) : -1;\n    return r < 0 || c < 0 ? null : [r, c];\n  };\n" +
    "  cellBox = mountCellBox(document, {\n" +
    "    read(at) { const found = place(at); return found ? table.rows[found[0]].values[found[1]] : undefined; },\n" +
    "    write(at, value) {\n      const found = place(at);\n      if (!found) throw Error('CELL_GONE');\n      setCell(table, ...found, value);\n      webEdited(at.row);\n      changed('');\n    },\n" +
    "    name(at) {\n      const [r, c] = place(at), title = table.header && r > 0 ? table.rows[0].values[c].trim() : '';\n      return position(r, c) + (title && ' ' + title);\n    },\n" +
    "    below(at) { const [r, c] = place(at); return r + 1 < table.rows.length ? spot(r + 1, c) : null; },\n" +
    "    show(at, pressed) {\n      const found = place(at);\n      if (!found) return;\n      if (pressed && $('dataStatus').textContent) message('');\n      choose(...found);\n    },\n" +
    "    why: describe,\n  });\n" +
    "  $('hasHeader').onchange = () => {\n    if (!table || headingLock({ rows: table.rows.length, ran })) return render();\n    const first = row === Number(table.header);\n    cellBox.close(); // Settled by the press. The row in view may be another one now: the box never stays at a cell that is not marked.\n" +
    "    table.header = !table.header;\n    if (first || row < Number(table.header)) row = Number(table.header); // The first row to run stays the one in view.\n" +
    "    ++generation; // A place that was told by its number is another one now.\n    render();\n" +
    "    message(table.header ? '1行目を見出しにしました。' : '1行目も、登録する行にしました。');\n  };\n}\n" +
    "function spot(r = row, c = column) {\n  return { row: table.rows[r].id, column: table.columns[c] };\n}\n\n");
  data = swap(data, "function closeEditor() {\n", "function closeEditor() {\n  if (onWeb) return cellBox.close();\n");
  data = swap(data, "  button.onclick = () => {\n    choose(r ?? row, c ?? column);\n", "  button.onclick = () => {\n    if (onWeb && r !== null && c !== null) return cellBox.open(spot(r, c), true);\n    cellBox?.close();\n    choose(r ?? row, c ?? column);\n");
  for (const by of ["choose(Math.max(0, row - pageRows), column)", "choose(Math.min(table.rows.length - 1, row + pageRows), column)"])
    data = swap(data, "= () => " + by + ";", "= () => { cellBox?.close(); " + by + "; };");
  for (const said of ['末尾に行を追加しました。', '右端に列を追加しました。']) data = swap(data, "  changed('" + said + "');\n", "  changed('" + said + "');\n  if (onWeb) cellBox.open(spot());\n");
  data = swap(data, "      choose(r, c);\n      return message(", "      if (onWeb) {\n        message('');\n        return cellBox.open(spot(r, c));\n      }\n      choose(r, c);\n      return message(");
  data = swap(data, "  deleteRow(table, row);\n", "  deleteRow(table, row);\n  if (onWeb) ++generation; // The rows below have other numbers now.\n");
  // What is not settled never stays behind: not on another screen, not under another table, not in a run.
  data = swap(data, "  const leavingRun = ", "  if (cellBox && next !== 'data') {\n    if (!cellBox.settle()) return;\n    cellBox.close();\n  }\n  const leavingRun = ");
  data = swap(data, "  function install() {\n", "  if (cellBox && !cellBox.settle()) return;\n  function install() {\n");
  // On the ordinary Web screen, loading over a table is decided together with the steps.
  data = swap(data, "let generation = 0, pending = null;\n",
    "let generation = 0, pending = null;\nlet edited = false, webReplace = null, webNote = () => '';\n" +
    "export function setWebNote(note) { webNote = note; }\n" +
    "export function setWebReplace(handler) { webReplace = handler; }\n");
  // Only that a row was edited is kept, as a number. The results of a run are told apart by it.
  data = swap(data, "let generation = 0, pending = null;\n", "let generation = 0, pending = null;\nconst webRevisions = new Map();\n" +
    "const webEdited = id => webRevisions.set(id, (webRevisions.get(id) ?? 0) + 1);\n");
  data = swap(data, "    setCell(table, row, column, value);\n", "    setCell(table, row, column, value);\n    webEdited(table.rows[row].id);\n");
  data = swap(data, "    table.rows = rows;\n", "    rows.forEach(({ id, values }, i) => { if (values.some((text, c) => text !== table.rows[i].values[c])) webEdited(id); });\n    table.rows = rows;\n");
  data = swap(data, "function changed(text) {\n  dirty = true;\n", "function changed(text) {\n  dirty = edited = true;\n");
  data = swap(data, "function clearData() {\n  ++generation;\n", "function clearData() {\n  ++generation;\n  edited = ran = false;\n  webRevisions.clear();\n");
  data = swap(data, "  if (!table) install();\n  else confirmAction('現在の表と未保存の変更を破棄して、別の表に入れ替えますか？', '入れ替える', install);\n",
    "  const ask = action => confirmAction(webNote() + (onWeb ? '今の表と、保存していない変更を消して、別の表に入れ替えますか？' : '現在の表と未保存の変更を破棄して、別の表に入れ替えますか？'), '入れ替える', action);\n" +
    "  if (!table) install();\n" +
    "  else if (webReplace && document.body.classList.contains('web-screen')) webReplace({ values, header, edited, install, ask });\n" +
    "  else ask(install);\n");
  data = swap(data, "$('discard').onclick = () => confirmAction(\n  (onWeb ?", "$('discard').onclick = () => confirmAction(webNote() +\n  (onWeb ?");
  // The Web screen follows the table and its messages, and moves between rows.
  data = swap(data, "  $('dataStatus').classList.toggle('error', error);\n",
    "  $('dataStatus').classList.toggle('error', error);\n  document.dispatchEvent(new Event('csv-changed'));\n");
  data = swap(data, "  grid.querySelector('td.current').scrollIntoView({ block: 'nearest', inline: 'nearest' });\n",
    "  grid.querySelector('td.current').scrollIntoView({ block: 'nearest', inline: 'nearest' });\n" +
    "  cellBox?.refresh();\n  document.dispatchEvent(new Event('csv-changed'));\n");
  data += "\nexport function webRowInfo() {\n  if (!table) return null;\n  const start = Number(table.header);\n" +
    "  return { id: table.rows[row].id, row: row - start + 1, rows: table.rows.length - start, values: table.rows[row].values.slice() };\n}\n" +
    // The rows to run: the one in view, or from there to the last. revision counts the edits of a row.
    "export function webRunRows(all) {\n  if (!table || cellBox?.pending()) throw Error('ROW_INVALID');\n  const start = Number(table.header);\n" +
    "  if (!all) selectedRecord(table, row);\n  const columns = Object.freeze(table.columns.slice()), from = Math.max(row, start);\n" +
    "  const rows = table.rows.slice(from, all ? undefined : from + 1);\n  if (!rows.length) throw Error('ROW_INVALID');\n" +
    "  return rows.map(({ id, values }, i) => ({ id, number: from + i + 1 - start, revision: webRevisions.get(id) ?? 0, columns, values: values.slice() }));\n}\n" +
    "export function webRowIds() {\n  return table ? table.rows.slice(Number(table.header)).map(item => item.id) : [];\n}\n" +
    "export function webShowRow(id) {\n  const at = table ? table.rows.findIndex(item => item.id === id) : -1;\n" +
    "  if (at < 0 || at < Number(table.header)) return false;\n  if (at !== row) choose(at, column);\n  return true;\n}\n" +
    "export function webMoveRow(by) {\n  const next = row + by;\n" +
    "  if (!table || $('dataControls').disabled || next < Number(table.header) || next >= table.rows.length) return false;\n" +
    "  choose(next, column);\n  return true;\n}\n" +
    "if ($('webBack')) $('webBack').onclick = () => $('webTab').onclick();\n";
  data = swap(data, "const panes = ['data', 'ops', 'plan', 'run'];", "const panes = ['data', 'ops', 'plan', 'run', 'web'];");
  data = swap(data, "  if (next === 'plan') document.dispatchEvent(new Event('plan-show'));",
    "  if (next === 'web') document.dispatchEvent(new Event('combo-web-show'));\n" +
    "  if (next === 'data') document.dispatchEvent(new CustomEvent('web-table-show', { detail: how }));\n" +
    "  if (next === 'plan') document.dispatchEvent(new Event('plan-show'));");
  assert(data.split("$('planTab').disabled = $('runTab').disabled = ").length >= 3);
  data = data.replaceAll("$('planTab').disabled = $('runTab').disabled = ",
    "$('planTab').disabled = $('runTab').disabled = $('webTab').disabled = ");
  data = swap(data, "export function focusDataCell(revision, rowNumber, columnNumber) {\n" +
    "  if (!table || generation !== revision || $('runPane').hidden ||",
    "export function focusDataCell(revision, rowNumber, columnNumber) {\n" +
    "  return focusScopedCell('runPane', revision, rowNumber, columnNumber);\n}\n" +
    "export function focusWebDataCell(revision, rowNumber, columnNumber) {\n" +
    "  return focusScopedCell('webPane', revision, rowNumber, columnNumber);\n}\n" +
    "function focusScopedCell(pane, revision, rowNumber, columnNumber) {\n" +
    "  if (!table || generation !== revision || $(pane).hidden ||");
  await write('data.mjs', data);
  for (const [file, mentions] of [['run-panel.mjs', 3], ['batch-panel.mjs', 1]]) {
    let source = await read(file);
    // Their messages name the demo's setup screen.
    assert.equal(source.split('操作設定で').length + source.split('操作設定の').length - 2, mentions, file);
    source = source.replaceAll('操作設定で', 'デモの操作設定で').replaceAll('操作設定の', 'デモの操作設定の');
    await write(file, swap(source, "['dataTab', 'opsTab', 'planTab', 'runTab'].map($)",
      "['dataTab', 'opsTab', 'planTab', 'runTab', 'webTab'].map($)"));
  }
  await write('combo-web-panel.mjs', (await readFile(new URL('web-panel.mjs', local), 'utf8')).replace(/\r\n/g, '\n'));
  for (const name of ['workflow-ui.css', 'workflow-ui.mjs', 'workflow-adapter.mjs', 'combo-workflow-entry.mjs', 'web-preflight.mjs', 'web-target-name.mjs', 'web-reload.mjs', 'web-workflow.mjs', 'web-results.mjs', 'web-reasons.mjs', 'web-values.mjs', 'web-plans.mjs', 'web-store.mjs', 'web-saved.mjs', 'web-screen.mjs', 'web-table.mjs', 'web-tutorial.mjs',
    'tutorial.html', 'tutorial.js', 'tutorial.css']) {
    await write(name, (await readFile(new URL(name, local), 'utf8')).replace(/\r\n/g, '\n'));
  }
  await copyFile(new URL('author-icon.webp', local), join(extension, 'author-icon.webp')); // Not a text.
  await writeFile(join(root, 'tutorial-data.csv'), (await readFile(new URL('tutorial-data.csv', local), 'utf8')).replace(/\r\n/g, '\n'));
  for (const name of ['README.txt', 'くわしい説明.txt'])
    await writeFile(join(root, name), (await readFile(new URL(name, local), 'utf8')).replace(/\r\n/g, '\n'));
  return { root, extension };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  assert(process.argv[2], 'usage: node tests/combined-check-kit.mjs <new staging folder>');
  const root = resolve(process.argv[2]);
  await mkdir(root);
  await buildCombinedCheck(root);
}
