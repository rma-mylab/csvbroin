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
  '<label>操作 <select id="webKind"><option value="input">入力</option><option value="click">クリック</option><option value="scroll">スクロール</option><option value="register">登録</option><option value="key">受付の行キーを指定</option><option value="receipt">受付番号を指定</option><option value="state">確定状態の表示欄を指定</option><option value="nonce">正式な試行キーを書き込む入力欄</option><option value="echo">確定応答の試行キー表示欄</option></select></label>' +
  '<details><summary>登録を含む場合の照合設定</summary><p>登録は、登録先が正式に受け付ける試行キーを確定応答へ返す、同一画面内の試験フォームが対象です。非対応サイトでは「自分で登録」を選び、入力だけの手順にしてください。拡張は登録成功を判定しません。</p>' +
  '<label>照合に使う列 <select id="webKeyColumn"></select></label><label>確定時の表示文字 <input id="webFinalText" maxlength="120"></label>' +
  '<label>登録方法 <select id="webRegisterMode"><option value="manual">手動・受付照合あり</option><option value="auto">自動・受付照合あり</option><option value="handoff">自分で登録（結果は未確認）</option></select></label></details>' +
  '<label>データの列 <select id="webColumn"></select></label> <button id="webPick" disabled>対応する欄を指定</button>' +
  '<ul id="webMappings"></ul><label>範囲 <select id="webRange"><option value="selected">選択行</option><option value="all">全行（20行まで）</option></select></label>' +
  '<p><button id="webPrepare" disabled>転記前に照合</button> <button id="webCancel" disabled>中止</button></p>' +
  '<p id="webStatus" role="status">データを読み込み、対象欄を割り当ててください。</p><pre id="webPreview" hidden></pre>' +
  '<p><label><input type="checkbox" id="webRegisterConsent" disabled>対象・件数を確認し、登録を含む実行を承認する</label></p>' +
  '<p><button id="webStart" disabled>この手順を開始</button> <button id="webNext" disabled>空欄を確認して次行へ</button> <button id="webVerifyReceipt" disabled>受付を確認</button></p></section>\n';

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
  manifest.version = '0.1.1'; // Distinguishes this kit in exported diagnostics.
  manifest.name = 'csvbroin | Web転記と架空受付の私的検証';
  manifest.description = '通常Webの転記・操作と同梱架空受付を、練習画面と架空データで試す非配布キット。';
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
    '<button id="runTab" aria-controls="runPane" aria-pressed="false">同梱架空受付</button>' +
    '<button id="webTab" aria-controls="webPane" aria-pressed="false">通常Web転記</button>');
  html = swap(html, '</head>', '<link rel="stylesheet" href="workflow-ui.css"><script type="module" src="combo-workflow-entry.mjs"></script></head>');
  html = swap(html, '  <footer>', '  ' + web + '  <footer>');
  await write('panel.html', swap(html,
    '<button id="webTab" aria-controls="webPane" aria-pressed="false">通常Web転記</button>',
    '<button id="webTab" aria-controls="webPane" aria-pressed="false" hidden>通常Web転記</button>' +
    '<p class="note">通常Webは対象ページを表示し、Chromeのツールバーからcsvbroinを開いてください。</p>'));
  await write('panel-tab.html', html);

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
  for (const file of ['run-panel.mjs', 'batch-panel.mjs']) {
    const source = await read(file);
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
