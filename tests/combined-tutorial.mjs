// The tutorial (#72) in the unpacked ZIP, with no site permission and offline: the practice page,
// the ordinary panel and the guide. The test presses only what the guide points at.
import assert from 'node:assert/strict';
import { fits } from './combined-entry.mjs';
import { look } from './combined-web-rows.mjs';

// The places on the practice page that are chosen by a click there. "received" is only looked at.
const choices = ['practice-name', 'practice-count', 'practice-kind', 'practice-send'];
// A panel height at which the last thing to press is behind the bar unless the guide scrolls well (#111).
const low = Number(process.env.CSVBROIN_LOW) || 500; // 400 is the lowest panel at which the pointed button must still be seen (#94)

export async function verifyCombinedTutorial({ context, viewer, origin, csv, until, shots }) {
  const errors = [], pages = [];
  const open = async () => {
    const page = await context.newPage();
    pages.push(page);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + 'tutorial.html');
    return page;
  };
  const panels = () => viewer.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).map(x => x.documentUrl).filter(url => url.includes('panel-tab.html')));
  const received = page => page.locator('#receivedRows tr').evaluateAll(rows => rows.map(row => [...row.children].map(cell => cell.textContent).join('|')));
  const pointed = page => page.locator('[data-here]').evaluateAll(all => all.map(el => el.dataset.guide));
  try {
    const other = await open(), page = await open();
    const tab = await page.evaluate(async () => (await chrome.tabs.getCurrent()).id), own = async () => (await panels()).find(url => url.includes('?webTab=' + tab + '&'));
    await page.setViewportSize({ width: 360, height: 700 });
    await fits(page, 'the practice page');
    await page.setViewportSize({ width: 900, height: 900 });
    assert.equal(await page.locator('#receivedRows tr').count(), 0);
    // The numbered marks are drawn up to 22px above a field. They must not hide its name.
    assert(await page.locator('.field label').evaluateAll(all => all.every(label => label.getBoundingClientRect().right <= label.control.getBoundingClientRect().left)), 'a mark would hide the name of its field');
    assert(!await own(), 'nothing opens by itself');
    // Another pane is open in this window: the button brings the one for the practice in its place.
    await page.locator('#openPanel').click();
    const panelUrl = await until(own, 'the button on the practice page did not open its panel');
    // op: click what is marked, or load a table.
    const panel = (op, value) => viewer.evaluate(({ url, op, value }) => {
      const [side, more] = chrome.extension.getViews().filter(view => view !== window && view.location.href === url);
      if (!side || more || side.document.readyState !== 'complete') return null;
      const d = side.document, $ = id => d.getElementById(id), marked = [...d.querySelectorAll('.web-guide-here')].filter(el => el.getClientRects().length);
      if (!side.csvbroinErrors) {
        side.csvbroinErrors = [];
        side.addEventListener('error', event => side.csvbroinErrors.push(event.message));
      }
      if (op === 'press') marked[0].click();
      if (op === 'click') $(value).click();
      if (op === 'speed') $('webSpeed').value = value;
      if (op === 'csv') {
        const files = new side.DataTransfer();
        files.items.add(new side.File([value], 'tutorial-data.csv', { type: 'text/csv' }));
        $('sourceFile').files = files.files;
        $('sourceFile').dispatchEvent(new side.Event('change', { bubbles: true }));
      }
      const box = marked[0]?.getBoundingClientRect(), bar = $('webBar').getBoundingClientRect().top, guide = $('webGuide').getBoundingClientRect();
      return { shown: !$('webGuide').hidden && !$('webGuideBody').hidden, at: $('webGuideAt').textContent, title: $('webGuideTitle').textContent, text: $('webGuideText').textContent,
        marked: marked.map(el => el.textContent), badge: marked[0] ? side.getComputedStyle(marked[0], '::after').content : '',
        // On screen: in the guide or the bar, or between them.
        seen: !box || Boolean(marked[0].closest('#webGuide, #webBar')) || (box.top >= guide.bottom - 1 && box.bottom <= bar + 1),
        grant: $('webGrant').getClientRects().length, saved: $('webSaved').getClientRects().length, note: $('webGuideNote').getClientRects().length,
        height: side.innerHeight, status: $('webStatus').textContent, total: $('webTotal').textContent, speed: $('webSpeed').value,
        speeds: [...$('webSpeed').options].map(option => option.text), errors: side.csvbroinErrors,
        kept: Object.keys(side.localStorage).filter(key => key.startsWith('csvbroin.web-plan.')).length };
    }, { url: panelUrl, op, value });
    const first = await until(async () => { const now = await panel(); return now?.shown && now.marked.length && now; }, 'the guide did not appear');
    assert.deepEqual([first.at, first.marked, first.grant, first.saved, first.note], ['練習 1／6', ['CSVを読み込む'], 0, 0, 1]);
    assert.match(first.badge, /ここ/);
    const kept = first.kept, way = [];
    await page.evaluate(() => {
      window.speedRuns = [];
      const current = () => window.speedRuns.at(-1);
      const record = event => current()?.events.push([event.target.id, performance.now()]);
      document.getElementById('practice').addEventListener('input', record, true);
      document.getElementById('practice').addEventListener('click', event => {
        if (event.target.id === 'practice-send') record(event);
      }, true);
      new MutationObserver(changes => {
        for (const change of changes) for (const node of change.addedNodes) {
          const role = node.getAttribute?.('data-csvbroin-active');
          if (role) current()?.marks.push(role);
        }
      }).observe(document.documentElement, { childList: true });
    });
    const captureSpeed = async label => {
      for (const [role, mark, subject] of [['input', 3, '区分の選択後'], ['click', 4, '登録ボタンを押す前']]) {
        await page.locator(`[data-csvbroin-active="${role}"] [data-mark="${mark}"]`).waitFor({ timeout: 15000 });
        const shot = await page.screenshot();
        shots.push({ name: `${label}／${subject}`, width: 900, data: shot.toString('base64') });
      }
    };
    const drawn = name => look({ view: viewer, panelUrl: () => panelUrl, context, origin, shots }, name);
    // The panel is as high as the window allows, and the window follows the page: how much of it the
    // panel gets differs from system to system, so the height is read back from the panel.
    const lower = async () => {
      const height = async () => (await panel()).height;
      const resize = async wanted => {
        const before = await height();
        await page.setViewportSize({ width: 900, height: wanted });
        return until(async () => { const now = await height(); return now !== before && now; }, 'the panel did not follow the window');
      };
      if (await height() === low) return;
      const got = await resize(643);
      if (got !== low) await resize(643 + low - got);
    };
    await drawn('T1-tutorial-start');
    for (let turn = 0; ; turn++) {
      assert(turn < 40, 'the guide goes round in circles: ' + way.join(' > '));
      const now = await until(async () => {
        // The two are read one after the other: a row may end in between. With nothing marked in the
        // panel, only a place that is chosen by a click counts, so "received" alone is read again (#111).
        const state = await panel(), at = await pointed(page);
        if (!state || (!state.marked.length && !at.some(x => choices.includes(x)) && !state.title.includes('おわり'))) return null;
        return { ...state, page: at };
      }, 'the guide points at nothing: ' + JSON.stringify(await panel())), key = now.at.slice(3) + ' ' + (now.marked[0] ?? now.page[0] ?? now.title);
      if (way.at(-1) === key) { // Not taken in yet.
        assert(await until(async () => { const next = await panel(); return next.marked[0] !== now.marked[0] || next.at !== now.at || (await pointed(page)).join() !== now.page.join(); }, 'stuck at ' + key + ': ' + now.status));
        continue;
      }
      way.push(key);
      assert(now.marked.length <= 1 && now.page.length <= 1, key);
      assert(now.seen, 'what to press is not on screen: ' + key);
      assert.deepEqual(await pointed(other), [], 'the other practice tab is not pointed at');
      if (now.title.includes('おわり')) break;
      if (now.marked[0] === '結果をCSVで保存') {
        assert.equal(now.height, low, 'the button to save was looked for on a low panel');
        // Fetched again, the guide scrolls to the button anew; nothing after that may move it back (#111).
        await panel('click', 'webGuideQuit');
        await panel('click', 'webGuideOpen');
        const again = await panel();
        assert.deepEqual([again.marked, again.seen], [now.marked, true], 'the button to save after the guide is opened again');
      }
      if (key.endsWith('登録する') || key.endsWith('practice-count')) {
        await page.screenshot(); // The marks are painted.
      }
      if (now.marked[0] === '連続で選ぶ' || now.marked[0] === '開始' && way.length < 12) await drawn('T' + way.length + '-tutorial');
      if (now.marked[0] === '次の行から続ける') {
        assert.match(now.text, /数量が100を超える/);
        assert.deepEqual(await received(page), ['1|架空一郎|3|新規', '2|架空二郎|10|継続']);
        await drawn('T' + way.length + '-tutorial-needs-a-look');
        const shot = await page.screenshot({ fullPage: true });
        shots.push({ name: 'the practice page', width: 900, data: shot.toString('base64') });
      }
      if (now.marked[0] === '開始') {
        // The last run ends in 6／6, where the bar grows and the button to save is above the list.
        if (way.includes('5／6 次の行から続ける')) await lower();
        const speed = key.startsWith('3') ? 'normal' : 'slow';
        assert.deepEqual([now.speed, now.speeds], ['fast', ['早い', '普通', '遅い']]);
        await panel('speed', speed);
        await page.evaluate(speed => window.speedRuns.push({ speed, events: [], marks: [] }), speed);
        await panel('press');
        if (process.env.CSVBROIN_SHOTS && !way.includes('5／6 次の行から続ける')) await captureSpeed(speed === 'normal' ? '普通' : '遅い');
      } else if (now.marked[0] === 'CSVを読み込む') await panel('csv', csv);
      else if (now.marked.length) await panel('press');
      else {
        // A real click at the place on the page, once the panel waits for it.
        await until(() => page.evaluate(() => [...document.documentElement.children].some(el => el.style?.cursor === 'crosshair')), 'choosing did not start at ' + key);
        const box = await page.locator('[data-here] :is(input, select, button)').boundingBox();
        await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      }
    }
    assert.deepEqual(way, ['1／6 CSVを読み込む', '2／6 連続で選ぶ', '2／6 practice-name', '2／6 practice-count', '2／6 practice-kind', '2／6 ＋追加', '2／6 クリック', '2／6 practice-send',
      '3／6 1行だけ試す', '3／6 開始', '4／6 次へ', '5／6 最後まで実行', '5／6 開始', '5／6 次の行から続ける', '5／6 開始', '6／6 結果をCSVで保存', '6／6 練習はおわりです']);
    await page.setViewportSize({ width: 900, height: 900 }); // Not low any more.
    assert.deepEqual(await received(page), ['1|架空一郎|3|新規', '2|架空二郎|10|継続', '3|架空四郎|1|新規', '4|架空五郎|25|継続'], 'each row once, and the refused one never');
    assert.deepEqual(await received(other), []);
    const runs = await page.evaluate(() => window.speedRuns);
    assert.deepEqual(runs.map(run => run.speed), ['normal', 'slow', 'slow']);
    for (const [run, minimum, rows] of runs.map((run, i) => [run, i === 0 ? 450 : 1450, i === 2 ? 2 : 1])) {
      assert.deepEqual(run.events.slice(0, 4).map(([id]) => id), ['practice-name', 'practice-count', 'practice-kind', 'practice-send']);
      const gaps = run.events.slice(1, 4).map(([, time], i) => Math.round(time - run.events[i][1]));
      assert.deepEqual(run.marks.slice(0, 4), ['input', 'input', 'input', 'click']);
      assert(gaps[0] >= minimum && gaps[1] >= minimum && gaps[2] >= minimum * 2, `${run.speed}: ${gaps}`);
      assert.equal(run.events.filter(([id]) => id === 'practice-send').length, rows);
      console.log(`COMBO_WEB_SPEED_PASS: ${run.speed}, gaps ${gaps.join('/')}ms, ${rows} clicked rows`);
    }
    const end = await panel();
    assert.equal(end.total, '全体：実行済み（未確認）4・要確認1');
    assert.equal(end.kept, kept, 'the steps of the practice are not saved');
    assert.deepEqual(end.errors, [], 'no ResizeObserver or other error in the panel');
    // The guide can be put away and fetched again; starting over empties both sides.
    assert.equal((await panel('click', 'webGuideQuit')).shown, false);
    assert.deepEqual(await pointed(page), []);
    assert.equal((await panel('click', 'webGuideOpen')).shown, true);
    await panel('click', 'webGuideRestart');
    await until(async () => (await panel())?.marked[0] === 'CSVを読み込む' && !(await received(page)).length, 'starting over did not empty the practice');
    // On another page in that tab there is no guide and nothing is pointed at.
    await page.goto('about:blank');
    await until(async () => { const now = await panel(); return now && !now.shown && !now.marked.length; }, 'the guide stays on another page');
    assert.deepEqual(errors, []);
    console.log('COMBO_TUTORIAL_PASS: only what the guide marks was pressed, without permission, offline; each row once, nothing saved, no error logged');
  } finally { for (const page of pages) await page.close(); }
}
