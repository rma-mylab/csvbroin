import assert from 'node:assert/strict';
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildRegistrationCheck, registrationDemo, fictionalReceipt } from './registration-demo-kit.mjs';
const source = new URL('../prototype/registration-demo/', import.meta.url);

function swap(text, before, after) {
  assert.equal(text.split(before).length, 2, 'registration source changed near ' + before.slice(0, 55));
  return text.replace(before, () => after);
}

export async function readRegistrationFixtures() {
  const columns = ['item', 'note', 'region'].map((headingKey, i) => ({ slot: 'c' + (i + 1), headingKey }));
  const steps = columns.map(({ slot, headingKey }) => ({
    type: headingKey === 'region' ? 'select' : 'fill', targetKey: headingKey, source: { kind: 'column', slot },
  }));
  const plan = JSON.stringify({ version: 1, scope: 'issue-3-demo', columns, steps }, null, 2) + '\n';
  const csv = (await readFile(new URL('./fixtures/run/valid.csv', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  return { csv, plan };
}

export async function buildOfflineRegistrationCheck(root, { includeTrialFiles = true } = {}) {
  const { extension, html, client } = await buildRegistrationCheck(root);
  const read = async name => (await readFile(join(extension, name), 'utf8')).replace(/\r\n/g, '\n');
  const write = (name, text) => writeFile(join(extension, name), text);
  const manifest = JSON.parse(await read('manifest.json'));
  assert.deepEqual(manifest.permissions, ['sidePanel']);
  assert(!manifest.host_permissions && !manifest.optional_host_permissions && !manifest.optional_permissions);
  delete manifest.content_scripts; // Explicit scripts on the owned demo, no target-site injection.
  manifest.name = 'csvbroin | サーバー不要の架空受付確認';
  manifest.description = '拡張自身の同梱画面に限定した、非公開の架空受付の確認専用です。';
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.match(manifest.content_security_policy.extension_pages, /form-action 'none'/);
  await write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  await rm(join(extension, 'content.js')); // The ordinary picker is not part of this kit.

  let worker = await read('worker.js');
  worker = swap(worker, "const DEMO = '" + registrationDemo + "';", "const DEMO = chrome.runtime.getURL('offline-demo.html');");
  const start = worker.indexOf("  if (port.name.startsWith('demo:'))");
  const end = worker.indexOf('\n});', start);
  assert(start >= 0 && end > start && worker.slice(start, end).includes("port.name !== 'panel'"));
  worker = worker.slice(0, start) + '  port.disconnect();' + worker.slice(end);
  await write('worker.js', worker);

  let router = await read('run-worker.js');
  router = swap(router,
    "      const target = batch?.input === input && batch.pageId ? { documentId: batch.pageId } : { frameId: 0 };\n" +
    "      const ready = await chrome.tabs.sendMessage(state.tabId, { action: 'bindRun', nonce: state.nonce }, target);",
    "      const views = await chrome.runtime.getContexts({ contextTypes: ['TAB'], tabIds: [state.tabId],\n" +
    "        documentUrls: [demo], frameIds: [0] });\n" +
    "      if (!await bound(state) || views.length !== 1 || !views[0].documentId || views[0].documentUrl !== demo ||\n" +
    "          (batch?.input === input && batch.pageId && batch.pageId !== views[0].documentId)) return close(state, 'CONTEXT');\n" +
    "      state.targetDocumentId = views[0].documentId;\n" +
    "      const ready = await chrome.runtime.sendMessage({ action: 'bindRun', nonce: state.nonce,\n" +
    "        targetTabId: state.tabId, targetDocumentId: state.targetDocumentId });");
  router = swap(router, "sender?.frameId !== 0 || !sender.documentId || sender.tab?.id !== s.tabId ||",
    "sender?.frameId !== 0 || !sender.documentId || sender.documentId !== s.targetDocumentId || sender.tab?.id !== s.tabId ||");
  await write('run-worker.js', router);
  let run = await read('run-content.js');
  run = swap(run, "  const demo = '" + registrationDemo + "';", "  const demo = chrome.runtime.getURL('offline-demo.html');");
  run = swap(run, "    if (sender.id !== chrome.runtime.id || sender.tab || msg?.action !== 'bindRun' ||",
    "    if (!csvbroinOfflineContext || msg?.targetTabId !== csvbroinOfflineContext.tabId ||\n" +
    "        msg.targetDocumentId !== csvbroinOfflineContext.documentId || sender.id !== chrome.runtime.id ||\n" +
    "        sender.tab || msg?.action !== 'bindRun' ||");
  await write('run-content.js', run);
  let terminal = await read('terminal-content.js');
  terminal = swap(terminal, "  const page = '" + registrationDemo + "';", "  const page = chrome.runtime.getURL('offline-demo.html');");
  terminal = swap(terminal, "  const endpoint = '" + fictionalReceipt + "';", "  const endpoint = chrome.runtime.getURL('offline-fictional-receipt');");
  await write('terminal-content.js', terminal);

  const style = html.match(/<style>([\s\S]*?)<\/style>/);
  const inline = html.match(/<script>([\s\S]*?)<\/script>/);
  assert(style && inline);
  await write('offline-demo.css', style[1]);
  await write('offline-demo-ui.js', inline[1]);
  let page = swap(html, style[0], '<link rel="stylesheet" href="offline-demo.css">');
  page = swap(page, '<body>', '<body spellcheck="false" translate="no">');
  page = swap(page, inline[0], '<script src="offline-demo-ui.js"></script>');
  page = swap(page, page.match(/  <meta http-equiv="Content-Security-Policy"[^>]*>\n/)?.[0], '');
  page = swap(page, page.match(/    <iframe title="埋め込み例"[^\n]*\n/)?.[0], '');
  page = swap(page, 'action="/csvbroin-fictional-receipt"', 'action="offline-fictional-receipt"');
  page = swap(page, '<h1>架空の物品確認</h1>',
    '<h1>閉域確認用の架空受付</h1><p id="offlineReady" role="status">試験タブを確認中です。</p>' +
    '<p>受付はこのページ内の模擬処理です。実登録や通信は行いません。</p>' +
    '<label><input id="withholdReceipt" type="checkbox">試験用：受付応答を表示しない</label>');
  page = swap(page, '<script src="/csvbroin-fictional-client.js"></script>',
    ['record-contract.js', 'offline-context.js', 'terminal-content.js', 'run-content.js',
      'offline-receiver.js', 'offline-fixture-client.js'].map(name => '<script src="' + name + '"></script>').join('\n  '));
  assert(!/<script>|<style>|<iframe\b/.test(page));
  await write('offline-demo.html', page);
  const transport = "      const response = await fetch('/csvbroin-fictional-receipt', {\n" +
    "        method: 'POST', headers: { 'Content-Type': 'application/json' },\n" +
    "        redirect: 'error', body: JSON.stringify(data),\n" +
    "      });\n      if (!response.ok) throw Error();\n      const answer = await response.json();";
  const offlineClient = swap(client.replace(/\r\n/g, '\n'), transport, "      const answer = await csvbroinOfflineReceipt.receive(data,\n" +
    "        document.getElementById('withholdReceipt').checked);\n" +
    "      if (!answer) throw Error();");
  assert(!/\bfetch\s*\(|\bXMLHttpRequest\b/.test(offlineClient));
  await write('offline-fixture-client.js', offlineClient);
  for (const name of ['offline-context.js', 'offline-receiver.js']) await copyFile(new URL(name, source), join(extension, name));

  let panel = await read('panel.html');
  panel = swap(panel, '</head>', '<link rel="stylesheet" href="offline-panel.css"></head>');
  panel = swap(panel, '<body spellcheck="false" translate="no">', '<body spellcheck="false" translate="no"><p><a id="openOfflineDemo" href="offline-demo.html" target="_blank" ' +
    'rel="noopener">架空デモを開く</a>（同梱画面だけで試験）</p>');
  panel = swap(panel, '<p>最新版・使い方：<a href="https://github.com/rma-mylab/csvbroin" target="_blank" rel="noopener noreferrer">GitHub（外部サイト）</a></p>',
    '<p>確認手順は同梱の README.txt をお読みください。この版に外部リンクはありません。</p>');
  await write('panel.html', panel);
  await write('offline-panel.css', '#opsTab, #planPick, #planUseTarget { display: none !important; }\n');
  if (includeTrialFiles) {
    const { csv, plan } = await readRegistrationFixtures();
    await writeFile(join(root, 'trial-plan.json'), plan);
    await writeFile(join(root, 'demo-data.csv'), csv);
  }
  await copyFile(new URL('OFFLINE-README.txt', source), join(root, 'README.txt'));
  await copyFile(new URL('../LICENSE', import.meta.url), join(root, 'LICENSE'));
  // Stable package bytes regardless of checkout line endings.
  const { readdir } = await import('node:fs/promises');
  for (const directory of [root, extension]) {
    for (const file of await readdir(directory, { withFileTypes: true })) {
      if (!file.isFile()) continue;
      const path = join(directory, file.name);
      await writeFile(path, (await readFile(path, 'utf8')).replace(/\r\n/g, '\n'));
    }
  }
  return { root, extension };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  assert(process.argv[2], 'usage: node tests/offline-registration-kit.mjs <new staging folder>');
  const root = resolve(process.argv[2]);
  const { mkdir } = await import('node:fs/promises');
  await mkdir(root);
  await buildOfflineRegistrationCheck(root);
}
