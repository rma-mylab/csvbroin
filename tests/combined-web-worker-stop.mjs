// The service worker is stopped for real while the panel is connected (#8, #138). The panel then hears only that
// its connection is gone. The row that was under way may have been registered: it must need a look, and neither the
// page nor the next run of all rows may send it again.
import assert from 'node:assert/strict';

// Stops the worker of this one extension, as the developer tools do, and waits until Chrome says that it is stopped.
// It starts again by itself when the panel connects the next time.
async function stopWorker({ context, view, until }) {
  const cdp = await context.newCDPSession(view), own = new URL('/', view.url()).href;
  const running = new Set(), stopped = new Set();
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const { versionId, scriptURL, runningStatus } of versions) {
      if (!scriptURL.startsWith(own)) continue;
      if (runningStatus === 'running') running.add(versionId); else running.delete(versionId);
      if (runningStatus === 'stopped') stopped.add(versionId);
    }
  });
  try {
    await cdp.send('ServiceWorker.enable');
    await until(() => running.size === 1, 'the running worker of the extension was not found');
    const [versionId] = running;
    stopped.clear();
    await cdp.send('ServiceWorker.stopWorker', { versionId });
    await until(() => stopped.has(versionId), 'the worker was not stopped');
  } finally { await cdp.detach(); }
}

export async function verifyCombinedWorkerStop(kit) {
  await verifyWorkerStop(kit, 'LOST');
  const tutorial = await kit.context.newPage();
  try {
    // The packaged practice page receives extension-wide connections too. Leave it open
    // under this same extension ID until the entire stop and recovery scenario is checked.
    await tutorial.goto(new URL('tutorial.html', kit.view.url()).href);
    assert(await tutorial.evaluate(() => chrome.runtime.onConnect.hasListeners()));
    await verifyWorkerStop(kit, 'OPEN-TUTORIAL');
    assert(!tutorial.isClosed());
    console.log('COMBO_WEB_WORKER_STOP_OPEN_TUTORIAL_PASS: same extension practice tab stayed open; the stopped row was not resent');
  } finally { await tutorial.close(); }
}

async function verifyWorkerStop({ context, view, until, act, choose, waitStatus, newScope, sendFixture, site }, prefix) {
  const from = sendFixture.accepted().length, received = () => sendFixture.accepted().slice(from);
  const ids = [1, 2, 3].map(i => prefix + '-' + i);
  const page = await newScope(null, site + '/fictional-demo', '依頼番号,照合番号\n' + ids.map((id, i) => id + ',CHECK-' + (i + 1)).join('\n') + '\n');
  // Again after each stop: the targets are gone with the connection, the steps stay.
  const targets = async (first = false) => {
    await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
    await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
    if (first) await act('wait', { mode: 'appear', text: '続行の合図', seconds: 30 });
    await choose(page, { index: 3, kind: 'fill', column: 'B' }, '#attempt', 3);
  };
  const ready = async () => {
    await act('press', 'all');
    await until(async () => (await act()).start, 'the rows did not pass the check');
  };

  // Before the start: nothing was done, and no row gets a result.
  await targets(true);
  await ready();
  await stopWorker({ context, view, until });
  await waitStatus('接続が変わったため');
  let now = await act();
  assert.deepEqual([now.start, now.count, now.result, received()], [false, 0, '', []], now.status);

  // In a row: it was sent, and its last step was still to come.
  await targets();
  await ready();
  await act('click', 'webStart');
  await waitStatus('（待機）：');
  await until(() => received().length === 1, 'the first row did not reach the fictional form');
  await stopWorker({ context, view, until });
  await waitStatus('入力結果を確認できないため停止しました');
  now = await act();
  assert.match(now.result, /要確認1・未実行2/);
  assert.equal(now.outcome.title, '1行目「' + ids[0] + '」が登録されたか、ページで確認してください');
  await page.evaluate(() => document.body.append('続行の合図')); // What still waited for it would go on now.

  // All rows once more from the first one, through a worker that was started again: that row stays out.
  await targets();
  assert.deepEqual([await page.locator('#attempt').inputValue(), received()], ['', [ids[0]]], 'nothing went on after the stop');
  await act('click', 'webRowNext'); // While the row that stopped is in view, other buttons are offered.
  await act('click', 'webRowPrev');
  await ready();
  now = await act();
  assert.match(now.preview, /実行する行：2件（2行目から）/);
  assert.match(now.preview, /要確認の行：1件（1行目）/);
  await act('click', 'webStart');
  await waitStatus('最後の行まで終わりました');
  assert.deepEqual(received(), ids);
  assert.match((await act()).result, /実行済み（未確認）2・要確認1/);
  await page.close();
  console.log('COMBO_WEB_WORKER_STOP_PASS: before the start nothing changed; the row under way is kept for review; each row received once');
}
