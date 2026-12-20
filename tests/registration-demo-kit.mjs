import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const registrationDemo = 'http://127.0.0.1:41731/csvbroin-registration-demo.html';
export const fictionalReceipt = 'http://127.0.0.1:41731/csvbroin-fictional-receipt';
const originalDemo = 'http://127.0.0.1:41731/csvbroin-demo.html';
const sources = new URL('../src/', import.meta.url);
const experiment = new URL('../prototype/registration-demo/', import.meta.url);
function swap(text, before, after) {
  assert.equal(text.split(before).length, 2, 'shared transfer source changed near: ' + before.slice(0, 55));
  return text.replace(before, () => after);
}
function router(text) {
  text = swap(text, "const outcome = code === 'COMPLETE' ? 'done' : s.sent ? 'unknown' : s.checked ? 'partial' : 'not-run';",
    "const outcome = code === 'COMPLETE' ? 'done' : (s.registrationPossible || s.sent) ? 'unknown' : s.checked ? 'partial' : 'not-run';");
  text = swap(text, "      if (s.checked === s.steps.length) return close(s, 'COMPLETE');",
    "      if (s.checked === s.steps.length) {\n" +
    "        if (!s.strategy) return close(s, 'COMPLETE');\n" +
    "        s.phase = 'terminal-ready';\n" +
    "        expire(s, 60000, 'TIME');\n" +
    "        tell(s, { phase: 'input-complete', count: s.checked });\n" +
    "        return;\n" +
    "      }");
  text = swap(text, "      if (msg?.action === 'cancel') return close(s, 'CANCEL');",
    "      if (msg?.action === 'cancel') return close(s, 'CANCEL');\n" +
    "      if (msg?.action === 'authorize') {\n" +
    "        if (!s.strategy || s.phase !== 'terminal-ready' || msg.ordinal !== s.ordinal) return close(s, 'PROTOCOL');\n" +
    "        s.phase = 'terminal-checking';\n" +
    "        if (!await bound(s) || s.phase !== 'terminal-checking' || otherBusy()) return close(s, 'CONTEXT');\n" +
    "        s.phase = 'receipt';\n" +
    "        s.registrationPossible = true;\n" +
    "        s.registrationKey = crypto.randomUUID();\n" +
    "        expire(s, s.strategy === 'auto' ? 10000 : 60000, 'TIME');\n" +
    "        try { s.output.postMessage({ action: 'register-fictional', mode: s.strategy, key: s.registrationKey }); }\n" +
    "        catch { close(s, 'CONNECTION'); }\n" +
    "        return;\n" +
    "      }");
  text = swap(text, "    const ordinal = batching ? msg?.ordinal : undefined;",
    "    const ordinal = batching ? msg?.ordinal : undefined;\n" +
    "    const strategy = batching ? msg?.strategy : undefined;");
  text = swap(text, "    if (batching) batch ??= { input, windowId: msg.windowId, ordinal, blocked: false };",
    "    if (batching && (!['manual', 'auto'].includes(strategy) || (batch && batch.strategy !== strategy))) return failure('INVALID');\n" +
    "    if (batching) batch ??= { input, windowId: msg.windowId, ordinal, strategy, lastReceipt: 0, blocked: false };");
  text = swap(text, "csvbroinRun.shape(msg, 'action', 'windowId', 'steps', ...(batching ? ['ordinal'] : []));",
    "csvbroinRun.shape(msg, 'action', 'windowId', 'steps', ...(batching ? ['ordinal', 'strategy'] : []));");
  text = swap(text, "const state = { input, steps, ordinal, checked:", "const state = { input, steps, ordinal, strategy, checked:");
  text = swap(text, "    try { port.postMessage({ action: 'prepare', steps: s.steps }); }",
    "    try { port.postMessage({ action: 'prepare', steps: s.steps, strategy: s.strategy }); }");
  text = swap(text, "      if (msg?.phase === 'stop') {",
    "      if (msg?.phase === 'receipt') {\n" +
    "        const number = Number(msg.number);\n" +
    "        if (s.phase !== 'receipt' || !s.registrationPossible || msg.key !== s.registrationKey ||\n" +
    "            batch?.input !== s.input || typeof msg.number !== 'string' || !/^[1-9][0-9]{0,5}$/.test(msg.number) ||\n" +
    "            number <= batch.lastReceipt) return close(s, 'PROTOCOL');\n" +
    "        s.phase = 'receipt-checking';\n" +
    "        void bound(s).then(valid => {\n" +
    "          if (!valid || s.phase !== 'receipt-checking' || otherBusy()) return close(s, 'CONTEXT');\n" +
    "          batch.lastReceipt = number;\n" +
    "          close(s, 'COMPLETE');\n" +
    "        }, () => close(s, 'CONTEXT'));\n" +
    "        return;\n" +
    "      }\n" +
    "      if (msg?.phase === 'stop') {");
  text = swap(text, "if (batch?.windowId === windowId && batch.tabId !== undefined && batch.tabId !== tabId)", "if (batch?.windowId === windowId && batch.tabId !== tabId)");
  text = swap(text, "if (current?.windowId === windowId && current.tabId !== undefined && current.tabId !== tabId)", "if (current?.windowId === windowId && current.tabId !== tabId)");
  text = swap(text, "      if (batch?.tabId === tabId) loseBatch();", "      if (batch && (batch.tabId === undefined || batch.tabId === tabId)) loseBatch();");
  return text;
}
function transferContent(text) {
  text = swap(text, "    let plan = null, next = 0, inStep = false, changed = false;",
    "    let plan = null, next = 0, inStep = false, changed = false, terminal = null;");
  text = swap(text, "    function prepare(steps) {", "    function prepare(steps, strategy) {");
  text = swap(text, "      verify();\n      post({ phase: 'ready' });",
    "      verify();\n" +
    "      if (strategy !== undefined) {\n" +
    "        check(['manual', 'auto'].includes(strategy), 'IDENTITY');\n" +
    "        terminal = csvbroinDemoTerminal.bind({ form, plan, targets, verify, lifetime, post, stop: close, check });\n" +
    "      }\n" +
    "      post({ phase: 'ready' });");
  text = swap(text, "        if (msg?.action === 'prepare' && !plan) return prepare(msg.steps);",
    "        if (msg?.action === 'prepare' && !plan) return prepare(msg.steps, msg.strategy);\n" +
    "        if (msg?.action === 'register-fictional') {\n" +
    "          check(terminal && !inStep && next === plan.length, 'IDENTITY');\n" +
    "          return terminal.arm(msg.mode, msg.key);\n" +
    "        }");
  return text;
}
function panel(text) {
  text = swap(text, "const labels = { ...batchResultLabels, preflight: '照合中', 'input-pending-result': '実行中' };",
    "const labels = { ...batchResultLabels, preflight: '照合中', 'input-pending-result': '転記中',\n" +
    "  'awaiting-demo-confirmation': '入力済み・架空登録前', 'demo-pending-result': '架空受付の確認待ち',\n" +
    "  'demo-verified': '今回の架空受付を照合済み' };");
  text = swap(text, "  $('batchResume').disabled = snap.phase !== 'paused' || Boolean(s.active);",
    "  $('batchResume').disabled = snap.phase !== 'paused' || s.manualContinue ||\n" +
    "    (s.active && s.active.phase !== 'terminal-ready');\n" +
    "  $('demoContinue').disabled = !s.manualContinue || s !== live;");
  text = swap(text, "  $('batchStop').disabled = !on;",
    "  $('batchStop').disabled = !on;\n" +
    "  $('demoStrategy').disabled = on || requireReview;\n" +
    "  $('demoConsent').disabled = !on || Boolean(live?.started);\n" +
    "  if (!on) { $('demoStrategy').value = 'manual'; $('demoConsent').checked = false; }");
  text = swap(text, "  for (const id of ['batchStart', 'batchPause', 'batchResume', 'batchRetry']) $(id).disabled = true;",
    "  for (const id of ['batchStart', 'batchPause', 'batchResume', 'batchRetry', 'demoContinue']) $(id).disabled = true;");
  text = swap(text, "  say(s.active.record.number + '行目を照合中（登録なし）。');",
    "  say(s.active.record.number + '行目を転記・照合中です。');");
  text = swap(text, "  send(s, { action: 'prepare', ordinal: row.position, windowId: s.windowId, steps: s.active.record.steps });",
    "  send(s, { action: 'prepare', ordinal: row.position, windowId: s.windowId, strategy: s.strategy, steps: s.active.record.steps });");
  text = swap(text, "function paused(s) {", "function armTerminal(s) {\n" +
    "  const row = s.active;\n" +
    "  if (s !== live || row?.phase !== 'terminal-ready' || !s.machine.beforeDemoConfirmation(row.token)) return;\n" +
    "  row.phase = 'awaiting-receipt';\n" +
    "  paint(s);\n" +
    "  say(row.record.number + '行目は入力済みです。' + (s.strategy === 'manual'\n" +
    "    ? '架空デモ上の登録ボタンを1回押してください。' : '架空受付の新しい返信を確認中です。'));\n" +
    "  send(s, { action: 'authorize', ordinal: row.position });\n" +
    "}\nfunction paused(s) {");
  text = swap(text, "      ' 行目、1行あたり ' + row.record.steps.length + ' 手順。対象と操作設定を確認して開始してください。');",
    "      ' 行目（' + s.rows.length + '件）。同梱架空フォームの' + (s.strategy === 'auto' ? '自動' : '手動') +\n" +
    "      '受付です。対象と件数を確認して開始してください。');");
  text = swap(text, "  if (msg.phase !== 'end' || !Number.isInteger(msg.count) ||",
    "  if (msg.phase === 'input-complete' && row.phase === 'running' &&\n" +
    "      msg.count === row.record.steps.length && msg.count === row.count && s.machine.checkedInput(row.token)) {\n" +
    "    row.phase = 'terminal-ready';\n" +
    "    if (s.machine.snapshot().phase === 'paused') return paused(s);\n" +
    "    return armTerminal(s);\n" +
    "  }\n" +
    "  if (msg.phase !== 'end' || !Number.isInteger(msg.count) ||");
  text = swap(text, "  if (msg.outcome === 'done' && row.phase === 'running' && msg.count === row.record.steps.length &&",
    "  if (msg.outcome === 'done' && row.phase === 'awaiting-receipt' &&\n" +
    "      msg.count === row.record.steps.length && s.machine.checkedDemoResult(row.token)) {\n" +
    "    diagnostic('verify_result', 'COMPLETE', 'verified', row.record.number);\n" +
    "    if (s.machine.snapshot().phase === 'complete') return finish(s, '全行の架空受付を照合しました。');\n" +
    "    if (s.strategy === 'manual') {\n" +
    "      s.manualContinue = true;\n" +
    "      if (s.machine.snapshot().phase === 'running') s.machine.pause();\n" +
    "      paint(s);\n" +
    "      return say('今回の架空受付を照合しました。確認して次の行に進んでください。');\n" +
    "    }\n" +
    "    if (s.machine.snapshot().phase === 'paused') return paused(s);\n" +
    "    paint(s);\n" +
    "    setTimeout(() => next(s), 0);\n" +
    "    return;\n" +
    "  }\n" +
    "  if (msg.outcome === 'done' && row.phase === 'running' && msg.count === row.record.steps.length &&");
  text = swap(text, "    if (s.started && recoverable.has(msg.code)) {", "    if (!s.strategy && s.started && recoverable.has(msg.code)) {");
  text = swap(text, "  const s = { started: false, active: null, port: null, retry: null, pausePending: false };",
    "  const strategy = $('demoStrategy').value;\n" +
    "  if (!['manual', 'auto'].includes(strategy)) return;\n" +
    "  $('demoConsent').checked = false;\n" +
    "  const s = { started: false, active: null, port: null, retry: null, pausePending: false, strategy, manualContinue: false };");
  text = swap(text, "    s.machine = createBatch(s.rows.map(row => row.id));",
    "    s.machine = createBatch(s.rows.map(row => row.id), 'demo-confirmation');");
  text = swap(text, "  live.started = true;", 
    "  if (live.strategy === 'auto' && !$('demoConsent').checked) return say('架空フォームの自動受付と対象件数を確認してください。');\n" +
    "  live.started = true;\n" +
    "  $('demoConsent').disabled = true;");
  text = swap(text, "  if (!live || live.active || !live.machine.resume()) return;",
    "  if (!live || live.manualContinue || (live.active && live.active.phase !== 'terminal-ready') || !live.machine.resume()) return;\n" +
    "  if (live.active) return armTerminal(live);");
  text = swap(text, "$('batchRetry').onclick = () => {",
    "$('demoContinue').onclick = () => {\n" +
    "  if (!live?.manualContinue || live.active || !live.machine.resume()) return;\n" +
    "  live.manualContinue = false;\n" +
    "  paint(live);\n" +
    "  next(live);\n" +
    "};\n$('batchRetry').onclick = () => {");
  return text;
}

export async function buildRegistrationCheck(parent) {
  const extension = join(parent, 'extension');
  await mkdir(extension);
  await cp(new URL('icons/', sources), join(extension, 'icons'), { recursive: true });
  for (const name of await readdir(sources)) {
    if (name === 'icons') continue;
    let text = (await readFile(new URL(name, sources), 'utf8')).replace(/\r\n/g, '\n');
    text = text.replaceAll(originalDemo, registrationDemo);
    if (name === 'manifest.json') {
      const manifest = JSON.parse(text);
      assert.deepEqual(manifest.permissions, ['sidePanel']);
      assert(!manifest.host_permissions && !manifest.optional_host_permissions);
      const [rule] = manifest.content_scripts;
      assert.deepEqual(rule.js, ['content.js', 'record-contract.js', 'run-content.js']);
      assert.equal(rule.all_frames, false);
      assert.deepEqual(rule.matches, ['http://127.0.0.1/csvbroin-demo.html']);
      rule.matches = ['http://127.0.0.1/csvbroin-registration-demo.html'];
      assert.deepEqual(rule.include_globs, [registrationDemo]);
      rule.js.splice(2, 0, 'terminal-content.js');
      manifest.name = 'csvbroin | 開発用の架空受付検証';
      manifest.description = '同梱の架空受付だけを使う非配布の開発試験。実業務で使用しないでください。';
      text = JSON.stringify(manifest, null, 2) + '\n';
    } else if (name === 'run-worker.js') text = router(text);
    else if (name === 'run-content.js') text = transferContent(text);
    else if (name === 'batch-panel.mjs') text = panel(text);
    else if (name === 'panel.html') {
      text = swap(text, '<h2>架空フォームの連続入力</h2>',
        '<h2>同梱デモだけの架空受付検証</h2>');
      text = swap(text, '<p class="note">登録なし。選択行または全データ行（最大20行）を順に試します。</p>',
        '<p class="note">実データや実サイトは使用不可。架空の受付応答を確認できない場合は再送しません。</p>' +
        '<label>架空受付の方式 <select id="demoStrategy"><option value="manual">利用者が手動（既定）</option>' +
        '<option value="auto">試験版が自動</option></select></label>' +
        '<label><input type="checkbox" id="demoConsent" disabled>表示の同梱フォーム・件数の自動架空受付を確認しました</label>');
      text = swap(text, '確認して連続入力（登録なし）', '確認して架空受付試験を開始');
      text = swap(text, '<button id="batchResume" disabled>残りを再開</button>',
        '<button id="batchResume" disabled>残りを再開</button>' +
        '<button id="demoContinue" disabled>受付を確認して次の行へ</button>');
    }
    await writeFile(join(extension, name), text);
  }
  await copyFile(new URL('terminal-content.js', experiment), join(extension, 'terminal-content.js'));
  let html = (await readFile(new URL('./csvbroin-demo.html', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  // Only the generated, controlled test page can fetch its one fixed
  // receiver and load the fixture client. The extension CSP stays intact.
  html = swap(html, "script-src 'unsafe-inline'; form-action 'none'",
    "script-src 'unsafe-inline' http://127.0.0.1:41731/csvbroin-fictional-client.js; " +
    "connect-src http://127.0.0.1:41731/csvbroin-fictional-receipt; form-action 'none'");

  html = swap(html, '<form id="demo" data-csvbroin="issue-3" autocomplete="off">',
    '<form id="demo" data-csvbroin="issue-3" data-registration-fixture="issue-7-fictional" autocomplete="off" ' +
    'action="/csvbroin-fictional-receipt" method="post">');
  html = swap(html, '<details id="planDemo">', '<details id="planDemo" open>');
  html = swap(html, '<button id="demoRegister" type="button" data-plan-key="register" data-action="demo-register">登録の例（設計のみ）</button>',
    '<button id="demoRegister" type="submit" data-plan-key="register" data-action="demo-register" disabled>架空受付へ登録</button>' +
    '<output id="demoReceipt" data-receipt="0">まだ受付していません</output>');
  html = swap(html, '</body>', '<script src="/csvbroin-fictional-client.js"></script>\n</body>');
  const client = await readFile(new URL('fixture-client.js', experiment), 'utf8');
  return { extension, html, client };
}
