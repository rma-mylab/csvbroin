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
function slice(text, start, end) {
  const a = text.indexOf(start), b = text.indexOf(end, a + start.length);
  assert(a >= 0 && b > a);
  return text.slice(a, b);
}
const web = '<section id="webPane" hidden aria-label="通常Web転記"><h2>通常Webの転記・操作</h2>' +
  '<p>許可された練習画面と架空値だけ。クリックや入力でページが処理を行うことがあります。欄が空でない場合は停止します。</p>' +
  '<p><button id="webGrant">ChromeでHTTP(S)を許可</button> <button id="webRevoke">HTTP(S)の許可を取り消す</button></p>' +
  '<p id="webPermission" role="status"></p>' +
  '<section data-workflow-root aria-label="手順の編集"></section>' +
  // Only for a list with a registration step; web-panel.mjs shows and fills it.
  '<section id="webRegisterPane" hidden aria-label="登録の受付照合の設定"><h3>登録の受付照合</h3>' +
  '<p>登録は、登録先が正式に受け付ける試行キーを確定応答へ返す、同一画面内の試験フォームが対象です。次の5つの対象をページで選んでください。</p>' +
  '<p id="webReceiptSummary" role="status"></p><ul id="webReceiptTargets"></ul>' +
  '<label>照合に使う列 <select id="webKeyColumn"></select></label><label>確定時の表示文字 <input id="webFinalText" maxlength="120"></label>' +
  '</section>' +
  // The choices depend on the listed steps; web-panel.mjs fills them.
  '<p id="webModeRow" hidden><label>登録方法 <select id="webRegisterMode"></select></label></p>' +
  '<p id="webModeNote" hidden>「自分で登録」は、受付照合に対応しないサイトで、選択行を入力した後に画面でご自身が登録する場合に選びます。拡張は登録も受付の確認もしません。</p>' +
  '<p id="webRangeRow" hidden><label>範囲 <select id="webRange"><option value="selected">選択行</option><option value="all">全行（20行まで）</option></select></label></p>' +
  '<p><button id="webPrepare" disabled>転記前に照合</button> <button id="webCancel" disabled>中止</button></p>' +
  '<p id="webStatus" role="status">手順を追加し、画面の対象を選んでください。入力の手順には「データ」で開いた表を使います。</p><pre id="webPreview" hidden></pre>' +
  '<p id="webConsentRow" hidden><label><input type="checkbox" id="webRegisterConsent" disabled>対象・件数を確認し、登録を含む実行を承認する</label></p>' +
  '<p><button id="webStart" disabled>この手順を開始</button> <button id="webNext" disabled>空欄を確認して次行へ</button> <button id="webVerifyReceipt" hidden disabled>受付を確認</button></p></section>\n';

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
  manifest.version = '0.1.3'; // Distinguishes this kit in exported diagnostics.
  manifest.name = 'csvbroin | Web転記と架空受付の私的検証';
  manifest.description = '通常Webの転記・操作とチュートリアル（架空デモ）を、練習画面と架空データで試す非配布キット。';
  await write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

  const workerSource = (await readFile(new URL('worker.js', ordinaryWeb), 'utf8')).replace(/\r\n/g, '\n');
  const fieldSource = (await readFile(new URL('surface.js', ordinaryWeb), 'utf8')).replace(/\r\n/g, '\n');
  const scope = slice(workerSource, 'async function active', 'async function same');
  const fields = slice(fieldSource, '  const secret = ', '  function valid(s)');
  for (const [input, output, token, value] of [
    ['web-router.js', 'combo-web-router.js', '/* COMBO_PANEL_SCOPE */', scope],
    ['web-surface.js', 'combo-web-surface.js', '/* COMBO_FIELD_SCOPE */', fields],
  ]) {
    const source = (await readFile(new URL(input, local), 'utf8')).replace(/\r\n/g, '\n');
    // The router and the page script check and describe targets with the same pure module as the panel.
    const pure = (await Promise.all((input==='web-surface.js' ? ['web-receipt.mjs','web-workflow.mjs','web-target-name.mjs'] :
      ['web-target-name.mjs']).map(async name =>
      (await readFile(new URL(name,local),'utf8')).replace(/\r\n/g,'\n').replace(/^export (?=function )/gm,'')))).join('\n');
    // Source checkouts may use CRLF on Windows. Normalize the inlined pure modules too.
    const compiled = swap(source, token, value+'\n'+pure).replace(/\r\n/g, '\n');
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
  html = swap(html, '  <footer>', '  ' + web + '  <footer>');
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
  let webPage = html;
  for (const id of ['opsTab', 'planTab', 'runTab']) webPage = swap(webPage, '<button id="' + id + '" ', '<button id="' + id + '" hidden ');
  webPage = swap(webPage, '  <footer>', '  <p id="tutorialEntry" class="note">' + link +
    '<br>練習用です。開いたデモのページで、Chromeのツールバーのcsvbroinアイコンを押して使います。</p>\n  <footer>');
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
  data = swap(data, "const panes = ['data', 'ops', 'plan', 'run'];", "const panes = ['data', 'ops', 'plan', 'run', 'web'];");
  data = swap(data, "  if (next === 'plan') document.dispatchEvent(new Event('plan-show'));",
    "  if (next === 'web') document.dispatchEvent(new Event('combo-web-show'));\n" +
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
  for (const name of ['workflow-ui.css', 'workflow-ui.mjs', 'workflow-adapter.mjs', 'combo-workflow-entry.mjs', 'web-preflight.mjs', 'web-target-name.mjs']) {
    await write(name, (await readFile(new URL(name, local), 'utf8')).replace(/\r\n/g, '\n'));
  }
  await writeFile(join(root, 'README.txt'), (await readFile(new URL('README.txt', local), 'utf8')).replace(/\r\n/g, '\n'));
  return { root, extension };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  assert(process.argv[2], 'usage: node tests/combined-check-kit.mjs <new staging folder>');
  const root = resolve(process.argv[2]);
  await mkdir(root);
  await buildCombinedCheck(root);
}
