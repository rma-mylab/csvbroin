// Development-only kit. No build step or file access in the ordinary src/ extension.
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const original = 'http://127.0.0.1:41731/csvbroin-demo.html';
export const demoName = 'csvbroin-local-check-demo.html';
export const demoMatch = 'file:///*/' + demoName;
const inputs = [
  'batch-panel.mjs', 'batch-results.mjs', 'batch-state.mjs', 'content.js', 'data.mjs', 'diagnostics-panel.mjs',
  'diagnostics.mjs', 'manifest.json', 'panel.css', 'panel.html', 'panel.js', 'plan.mjs', 'preflight-panel.mjs',
  'record-contract.js', 'record-plan.mjs', 'run-content.js', 'run-panel.mjs', 'run-worker.js',
  'scenario.mjs', 'table.mjs', 'worker.js',
];
function swap(text, before, after) {
  assert.equal(text.split(before).length, 2, 'source changed; review the local kit');
  return text.replace(before, () => after);
}

// Produce a standalone kit. The file name is fixed, not the extraction folder.
export async function buildKit(parent) {
  const root = join(parent, 'csvbroin-check-local');
  const ext = join(root, 'extension');
  const demo = join(root, demoName);
  assert.deepEqual((await readdir(new URL('../src/', import.meta.url))).sort(), [...inputs, 'icons'].sort());
  await mkdir(root);
  await mkdir(ext);
  await cp(new URL('../src/icons/', import.meta.url), join(ext, 'icons'), { recursive: true });
  const html = await readFile(new URL('csvbroin-demo.html', import.meta.url), 'utf8');
  await writeFile(demo, html);
  await writeFile(join(root, 'LICENSE'), await readFile(new URL('../LICENSE', import.meta.url)));

  // The browser filter is only a candidate filter. Use the same canonical
  // Windows file URL check in the worker and the top-frame isolated world.
  await writeFile(join(ext, 'local-scope.js'), [
    "'use strict';",
    'function csvbroinLocalUrl(href) {',
    '  if (typeof href !== "string" || !/^file:\\/\\/\\/[A-Za-z]:\\//.test(href) || /[?#]/.test(href) ||',
    '      !href.endsWith(' + JSON.stringify('/' + demoName) + ')) return false;',
    '  try { const url = new URL(href); return url.href === href && !url.hostname; } catch { return false; }',
    '}', '',
  ].join('\n'));

  // Compare the whole initial DOM with the bundled fixture, then keep the
  // original form object and full URL. This is not a file signature.
  await writeFile(join(ext, 'local-fixture.js'), [
    "'use strict';",
    'const csvbroinLocalFixture = (() => {',
    '  const url = location.href;',
    '  if (window !== top || !csvbroinLocalUrl(url)) return null;',
    '  const expected = new DOMParser().parseFromString(' + JSON.stringify(html) + ', "text/html");',
    '  if (!document.documentElement.isEqualNode(expected.documentElement)) return null;',
    '  const form = document.getElementById("demo");',
    '  return form ? { url, form } : null;',
    '})();', '',
  ].join('\n'));
  for (const name of inputs) {
    let source = await readFile(new URL('../src/' + name, import.meta.url), 'utf8');
    assert(!source.includes('node:'), 'test dependency in target');
    if (name === 'manifest.json') {
      const manifest = JSON.parse(source);
      assert.deepEqual(manifest.permissions, ['sidePanel']);
      assert(!manifest.host_permissions && !manifest.optional_host_permissions && !manifest.optional_permissions);
      assert.equal(manifest.content_scripts.length, 1);
      const [rule] = manifest.content_scripts;
      assert.deepEqual(rule.js, ['content.js', 'record-contract.js', 'run-content.js']);
      assert(!rule.all_frames && !rule.match_about_blank && !rule.match_origin_as_fallback && !rule.world);
      manifest.name = 'csvbroin | ローカル架空デモ検証専用';
      manifest.description = '同梱の架空デモだけを対象とする検証版。展開場所は自由。実データ・業務利用・登録不可。';
      manifest.version = '0.1.1';
      manifest.action.default_title = 'csvbroin ローカル検証版';
      rule.matches = [demoMatch];
      rule.include_globs = [demoMatch];
      rule.run_at = 'document_end';
      rule.js.unshift('local-scope.js', 'local-fixture.js');
      source = JSON.stringify(manifest, null, 2) + '\n';
    } else if (name === 'worker.js') {
      source = swap(source, "importScripts('record-contract.js'", "importScripts('local-scope.js', 'record-contract.js'");
      source = swap(source, "'" + original + "'", 'csvbroinLocalUrl');
      source = swap(source, 'sender?.url !== DEMO', '!DEMO(sender?.url)');
      source = swap(source, "port.postMessage({ action: 'start', intent: s.intent })",
        "port.postMessage({ action: 'start', intent: s.intent, url: sender.url })");
    } else if (name === 'run-worker.js') {
      source = swap(source, 'sender?.url !== demo', '!demo(sender?.url)');
      source = swap(source, 'batch.pageId !== sender.documentId', '(batch.pageId !== sender.documentId || batch.pageUrl !== sender.url)');
      source = swap(source, 'batch.pageId = sender.documentId;', 'batch.pageId = sender.documentId;\n      batch.pageUrl = sender.url;');
      source = swap(source, "{ action: 'prepare', steps: s.steps }", "{ action: 'prepare', steps: s.steps, url: sender.url }");
      // If another tab activates before the first tab lookup returns, do not
      // silently bind it, even if it is another eligible copy of the demo.
      source = swap(source, 'batch.tabId !== undefined && batch.tabId !== tabId', 'batch.tabId !== tabId');
      source = swap(source, 'current.tabId !== undefined && current.tabId !== tabId', 'current.tabId !== tabId');
    } else if (name === 'content.js' || name === 'run-content.js') {
      const manual = name === 'content.js';
      const from = manual ? 'DEMO' : 'demo';
      source = swap(source, "'" + original + "'", 'csvbroinLocalFixture?.url');
      source = swap(source, 'if (window !== top || location.href !== ' + from + ') return;',
        'if (!' + from + ' || window !== top || location.href !== ' + from + ') return;');
      source = swap(source, 'function formHere() {',
        "function formHere() {\n    " + (manual
          ? "expect(document.getElementById('demo') === csvbroinLocalFixture.form);"
          : "check(document.getElementById('demo') === csvbroinLocalFixture.form, 'CONTEXT');"));
      source = manual
        ? swap(source, "message?.action === 'start') {", "message?.action === 'start') {\n          expect(message.url === DEMO);")
        : swap(source, "if (msg?.action === 'prepare' && !plan) return prepare(msg.steps);",
          "if (msg?.action === 'prepare' && !plan) {\n          check(msg.url === demo, 'CONTEXT');\n          return prepare(msg.steps);\n        }");
    } else if (name === 'panel.html') {
      source = swap(source, '<small>技術検証</small>', '<small>ローカル検証専用</small>');
      source = swap(source, '<nav aria-label=', '<p id="localNotice" class="note">対象：同梱の ' + demoName + ' だけ。展開場所は自由です。</p>\n  <nav aria-label=');
    } else if (name === 'panel.js') {
      source = swap(source, '127.0.0.1:41731/csvbroin-demo.html', 'ローカル検証用 ' + demoName);
      source += "\nchrome.extension.isAllowedFileSchemeAccess(allowed => {\n" +
        "  if (!allowed) byId('localNotice').textContent = 'ファイルへのアクセスが無効です。許可された環境に限り、この検証版の詳細で「ファイルの URL へのアクセスを許可」をオンにしてデモを開き直してください。';\n});\n";
    }
    assert(!source.includes('127.0.0.1:41731'));
    await writeFile(join(ext, name), source);
  }
  await writeFile(join(root, 'README.txt'), [
    'csvbroin ローカル検証専用 / Windows / 架空データ専用。正式配布物ではありません。',
    '通常版の本体・権限は変更していません。同梱の未改変デモだけを使用し、別のHTMLを置かないでください。',
    '実機のChrome 158、組織の管理設定、実機でのウィンドウ照合は未確認です。',
    '1. ZIPを好きなローカルフォルダーに展開。フォルダー名は自由、' + demoName + ' の名前は変えない。',
    '   ネットワークドライブ、共有フォルダー、URLにクエリや # を足した状態は対象外。管理者権限・組織の設定は変えない。',
    '2. 以前の検証版は作業内容を退避後にオフ。chrome://extensions で「extension」フォルダーを読み込む。',
    '3. このローカル検証版だけの詳細を確認。利用が許可されている場合のみ「ファイルの URL へのアクセスを許可」をオン。',
    '   Chromeのスイッチ自体は拡張単位。この版は固有名を候補とし、同梱デモとの照合に合格したときだけ操作する。実データを使わない。',
    '4. ' + demoName + ' をChromeで開き、拡張の「操作確認」→「要素を選択」→「品名」→試験値を「反映」。',
    '   通常ウィンドウ1つで試す。ページや選択対象を変えた場合はいったん停止するので、必要に応じて選び直す。',
    '5. 終了後は検証専用拡張のファイルアクセスをオフにして拡張を無効化。Node.js、サーバー起動は不要。',
  ].join('\r\n') + '\r\n');
  return { root, ext, demo };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await buildKit(resolve(process.argv[2] || '.'));
}
