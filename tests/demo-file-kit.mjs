// Development-only kit. No build step or file access in the ordinary src/ extension.
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const original = 'http://127.0.0.1:41731/csvbroin-demo.html';
export const windowsTarget = 'file:///C:/csvbroin-check-local/demo.html';
const inputs = [
  'batch-panel.mjs', 'batch-state.mjs', 'content.js', 'data.mjs', 'diagnostics-panel.mjs',
  'diagnostics.mjs', 'manifest.json', 'panel.css', 'panel.html', 'panel.js', 'plan.mjs',
  'record-contract.js', 'record-plan.mjs', 'run-content.js', 'run-panel.mjs', 'run-worker.js',
  'scenario.mjs', 'table.mjs', 'worker.js',
];
function swap(text, before, after) {
  assert.equal(text.split(before).length, 2, 'source changed; review the local kit');
  return text.replace(before, () => after);
}

// Build exclusively into a fresh directory. Linux CI substitutes its own exact
// temporary file, not a wildcard. Never accept a user-supplied target URL.
export async function buildKit(parent, forWindows = true) {
  const root = join(parent, 'csvbroin-check-local');
  const ext = join(root, 'extension');
  const demo = join(root, 'demo.html');
  const target = forWindows ? windowsTarget : pathToFileURL(demo).href;
  assert.match(target, /^file:\/\/\/[a-zA-Z0-9_./:-]+\/csvbroin-check-local\/demo\.html$/);
  assert.deepEqual((await readdir(new URL('../src/', import.meta.url))).sort(), inputs.slice().sort());
  await mkdir(root);
  await mkdir(ext);
  const html = await readFile(new URL('csvbroin-demo.html', import.meta.url), 'utf8');
  await writeFile(demo, html);
  await writeFile(join(root, 'LICENSE'), await readFile(new URL('../LICENSE', import.meta.url)));

  // Do not trust a basename or an arbitrary form carrying the demo marker.
  // Require a matching initial DOM before accepting either bind. Keep the same
  // form reference throughout. This is a fixture check, not a signature.
  await writeFile(join(ext, 'local-fixture.js'), [
    "'use strict';",
    'const csvbroinLocalForm = (() => {',
    '  if (window !== top || location.href !== ' + JSON.stringify(target) + ') return null;',
    '  const expected = new DOMParser().parseFromString(' + JSON.stringify(html) + ', "text/html");',
    '  if (!document.documentElement.isEqualNode(expected.documentElement)) return null;',
    '  return document.getElementById("demo");',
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
      manifest.description = '同梱の固定デモだけを対象とする検証版。実データ・業務利用・登録不可。';
      manifest.action.default_title = 'csvbroin ローカル検証版';
      rule.matches = [target];
      rule.include_globs = [target];
      rule.run_at = 'document_end';
      rule.js.unshift('local-fixture.js');
      source = JSON.stringify(manifest, null, 2) + '\n';
    } else if (['worker.js', 'content.js', 'run-content.js'].includes(name)) {
      source = swap(source, original, target);
      if (name !== 'worker.js') {
        source = swap(source, 'function formHere() {',
          "function formHere() {\n    if (!csvbroinLocalForm || document.getElementById('demo') !== csvbroinLocalForm) throw Error('local fixture');");
      }
    } else if (name === 'panel.html') {
      source = swap(source, '<small>技術検証</small>', '<small>ローカル検証専用</small>');
      source = swap(source, '<nav aria-label=', '<p id="localNotice" class="note">対象：同梱の demo.html だけ。</p>\n  <nav aria-label=');
    } else if (name === 'panel.js') {
      source = swap(source, '127.0.0.1:41731/csvbroin-demo.html', 'ローカル検証用 demo.html');
      source += "\nchrome.extension.isAllowedFileSchemeAccess(allowed => {\n" +
        "  if (!allowed) byId('localNotice').textContent = 'ファイルへのアクセスが無効です。許可された環境に限り、この検証版の詳細で「ファイルの URL へのアクセスを許可」をオンにしてデモを開き直してください。';\n});\n";
    }
    assert(!source.includes('127.0.0.1:41731'));
    await writeFile(join(ext, name), source);
  }
  await writeFile(join(root, 'README.txt'), [
    'csvbroin ローカル検証専用 / Windows / 架空データ専用。正式配布物ではありません。',
    '1. C:\\csvbroin-check-local\\demo.html になるよう、このフォルダーを新規に配置。上書きしない。',
    '   指定の場所に書けない場合は中止。管理者権限を使ったり、組織の管理設定を変えたりしないこと。',
    '2. 以前の検証版は作業内容を退避後にオフ。chrome://extensions で「extension」フォルダーを読み込む。',
    '3. このローカル検証版だけの詳細を確認。利用が許可されている場合のみ「ファイルの URL へのアクセスを許可」をオン。',
    '   Chromeのスイッチは拡張単位。この版の自動注入先は上の固定URL一つ。実データを使わない。',
    '4. demo.html をChromeで開き、拡張の「操作確認」→「要素を選択」→「品名」→試験値を「反映」。',
    '   通常ウィンドウ1つで試す。別ページ、名前や場所の変更、所属が曖昧な場合は操作せず中止。',
    '5. 終了後は検証専用拡張のファイルアクセスをオフにして拡張を無効化。Node.js、サーバー起動は不要。',
  ].join('\r\n') + '\r\n');
  return { root, ext, demo, target };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await buildKit(resolve(process.argv[2] || '.'));
}
