// Several rows in one go, in the unpacked ZIP (#51 B-2a). Each row must be sent exactly once.
import assert from 'node:assert/strict';
import { fits } from './combined-entry.mjs';
import { expectPageMarks, readPageMarks } from './combined-final-ui.mjs';
import { parts, savedAct, tableAct } from './combined-panel-driver.mjs';

function tools({ page, act, choose, until, sendFixture }) {
  const from = sendFixture.posts().length;
  const status = async () => (await act())?.status ?? '';
  const says = text => until(async () => (await status()).includes(text), 'the panel did not say: ' + text, 40000)
    .catch(async error => { throw Error(error.message + ' / ' + await status()); });
  // The names that arrived since this scenario began, in order.
  const names = () => sendFixture.posts().slice(from).map(([path, body]) => path + ' ' + new URLSearchParams(body).get('name'));
  const prepare = async name => {
    await act('press', name);
    await until(async () => (await act()).start, 'the rows did not pass the check: ' + name);
    return (await act()).preview;
  };
  return { status, says, names, prepare,
    run: async name => { const shown = await prepare(name); await act('click', 'webStart'); return shown; },
    // Chooses the button or link that leads back.
    back: async selector => {
      if (!(await act()).back.includes('対象選択を取り消す')) await act('click', 'webReturnPress'); // It goes on after a refusal.
      await until(() => page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')),
        'choosing the way back did not start');
      const box = await page.locator(selector).first().boundingBox();
      assert(box, selector);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
    setup: async () => {
      await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#name', 1);
      await choose(page, { index: 1, kind: 'fill', column: 'B' }, '#kind', 2);
      await choose(page, { index: 2, kind: 'click' }, 'form button', 3); // It has no id.
    } };
}
// Neither the words of a step nor what a screen reader says tell that its target is not on this page.
const allHere = ({ shown, spoken }) => [...shown, ...spoken].every(step => !step.includes('ありません'));
// What is said of the same steps before a table is there: only the columns are open.
const withoutTable = spoken => spoken.map(said => said.replace(/^(\d+：)[A-Z]列 .*? → /, '$1列を選択 → '));
const sent = rows => rows.map(row => '/entry-done ' + row);
const offered = ['ページ内のボタンやリンクで戻る（おすすめ）', '最初のページを開き直す'];
const path = page => new URL(page.url()).pathname;

export async function verifyCombinedRows(scope) {
  const { page, act, until } = scope, { says, names, run, back, setup } = tools(scope);
  await setup();
  const hints = action => scope.view.evaluate(({url,action})=>{
    const side=chrome.extension.getViews().find(v=>v!==window && v.location.href===url);
    const doc=side.document, get=sel=>doc.querySelector(sel);
    if (action==='confirm') get('#webPreview .web-correct').click();
    if (action==='back') get('#webBack').click();
    if (action==='result') get('#webOutcomeMore .web-correct').click();
    if (action==='step' || action==='expand') {
      const step=doc.querySelectorAll('.workflow-step')[1];
      if (!step.querySelector('.web-correct')) step.querySelector('[data-workflow-selected]').click();
      if (action==='step') doc.querySelectorAll('.workflow-step')[1].querySelector('.web-correct').click();
    }
    if (action==='fix' || action==='restore') {
      const input=get('#webCell');
      input.value=action==='fix'?'N':'OUTSIDE';
      input.dispatchEvent(new side.Event('input',{bubbles:true}));
      input.dispatchEvent(new side.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    }
    return {warn:get('.workflow-step .web-hint')?.textContent, bar:get('[data-workflow-bar] .web-hint')?.textContent,
      bad:doc.querySelectorAll('#grid td.web-mismatch').length, row:get('#webRowLabel').textContent,
      editing:!get('#dataPane').hidden && get('#webCell').value};
  },{url:scope.panelUrl(),action});
  await until(async()=> (await hints()).warn?.includes('合わない値 1件'),'missing column warning');
  assert.equal((await hints()).bar,'！ 合わない値がある行　3行目');
  await hints('expand');
  await look(scope,'94-1-hints');
  assert.equal((await hints('step')).editing,'OUTSIDE');
  assert.equal((await hints('fix')).bad,0);
  assert.match((await hints('back')).row,/^1行目/);
  assert.equal((await hints()).warn,undefined);
  await act('click','webTable');
  await scope.view.evaluate(url=>{
    const doc=chrome.extension.getViews().find(v=>v!==window && v.location.href===url).document;
    [...doc.querySelectorAll('#grid td')].filter(td=>td.textContent==='N')[1].querySelector('button').click();
  },scope.panelUrl());
  await hints('restore');
  await hints('back');
  for(let n=0;n<5 && !(await hints()).row.startsWith('1行目');n++) await act('click','webRowPrev');
  await tools(scope).prepare('all');
  await look(scope,'94-2-confirm');
  await hints('confirm');
  await until(async()=> (await hints()).editing==='OUTSIDE','confirmation did not open the rejected cell');
  assert.equal((await hints()).bad,1);
  await hints('back');
  assert.deepEqual(names(),[]);
  console.log('COMBO_WEB_HINTS_PASS: all rows, correction, restored starting row, fresh confirmation, no send');
  assert.match((await act()).spoken[2], /ボタン「登録する」/);
  assert.deepEqual((await act()).back, [], 'nothing is asked before a row was run');
  await run('one');
  await says('次の行へ進みました');
  assert.equal(path(page), '/entry-done');
  await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for');
  await back('.twin'); // Two links with the same words: never a guess.
  await says('1つに決められません');
  assert.equal(path(page), '/entry-done');
  await back('a[href="/entry-menu"]'); // Leads to a page without the form.
  await says('この戻り方は使えませんでした');
  assert.equal(path(page), '/entry-menu');
  assert.deepEqual((await act()).back, offered);
  await act('click', 'webReturnOpen');
  await says('最初の対象が見つかりました');
  assert.equal(path(page), '/entry');
  assert.equal(await page.locator('#name').inputValue(), '', 'trying types nothing');
  assert.deepEqual(names(), sent(['ROW-1']));
  console.log('COMBO_WEB_RETURN_TRY_PASS: button and links without an id; a double is refused; each way back is tried on the spot');

  // Without a way back the run stops after the first row, before anything of the next one.
  await act('click', 'webReturnChange');
  const shown = await run('all');
  assert.match(shown, /実行する行：3件[^]*飛ばす行\n値が欄に合わない行：1件（3行目）/);
  await says('4行目の前で止まりました');
  assert.deepEqual(names(), sent(['ROW-1', 'ROW-2']));
  assert.equal(path(page), '/entry-done');
  await back('a[href="/entry"]');
  await says('最初の対象が見つかりました');
  const rest = await run('all');
  assert.match(rest, /実行する行：2件[^]*次の行への戻り方：リンク「続けて登録」を押す/);
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(1500);
  assert.deepEqual(names(), sent(['ROW-1', 'ROW-2', 'ROW-4', 'ROW-5']), 'each row is sent exactly once, in order');
  assert.match((await act()).result, /全体：実行済み（未確認）4・飛ばした1$/);
  // The way back is marked by a word, not by a number, and only while it is used.
  const marks = async () => (await readPageMarks(page)).map(mark => mark.text).join();
  await until(async () => await marks() === '戻り方', 'the way back is not marked');
  await act('click', 'webReturnChange');
  await until(async () => await marks() === '', 'the mark of a way back that is not used stayed');
  await look(scope,'94-3-result');
  assert.equal((await hints('result')).editing,'OUTSIDE');
  await hints('back');
  assert.deepEqual(names(),sent(['ROW-1','ROW-2','ROW-4','ROW-5']));
  console.log('COMBO_WEB_ROWS_PASS: input, send, result page, back by the link, row after row; each sent once, a bad one passed over');
}

export async function verifyCombinedReopen(scope) {
  const { page, act, until } = scope, { says, names, run, setup } = tools(scope);
  await setup();
  await run('all');
  await says('2行目の前で止まりました');
  // The question stands on the result, and the answer to it leads on from there.
  assert.equal((await act()).screen, 'result');
  await act('click', 'webReturnOpen');
  await says('最初の対象が見つかりました');
  await act('answer', { name: 'goOn', row: 2 });
  await until(async () => (await act()).start, 'the rest did not pass the check');
  await act('click', 'webStart');
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(1500);
  assert.deepEqual(names(), sent(['OPEN-1', 'OPEN-2', 'OPEN-3']));
  // From the result page, with the way back known: the run goes back by itself. The row is stated to be done.
  const again = await tools(scope).prepare('one');
  assert.match(again, /この行は実行済み（未確認）です。[^]*開始すると、先に最初のページへ戻ります/);
  assert.equal(path(page), '/entry-done', 'not before the start');
  await act('press', 'leave');
  await says('手順の画面に戻りました');
  assert.equal(names().length, 3);
  console.log('COMBO_WEB_REOPEN_PASS: the first page is opened again between the rows; each sent once');
}

// The button that leads back and a click step never say the same, also when the page gives the button
// another id each time (#98). A way back that was taken back leaves its button free for a step (#99).
export async function verifyCombinedSameWords(scope) {
  const { page, choose, act, until } = scope, { says, run, back } = tools(scope);
  const sent = () => page.evaluate(() => window.sent);
  const picking = () => page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair'));
  const clickOn = async selector => {
    await until(picking, 'choosing did not start');
    const box = await page.locator(selector).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#item', 1);
  await choose(page, { index: 1, kind: 'click' }, '#next', 2);
  await run('one');
  await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for');
  await back('.send');
  await says('最初の対象が見つかりました');
  assert.deepEqual(await sent(), ['SAME-1']);

  // The way back first: the same button, with another id by now, is not taken as a step.
  await page.locator('#next').click();
  await act('step', { index: 2, kind: 'click' });
  await act('pick');
  await clickOn('.send');
  await says('次の行への戻り方と同じ文字のボタン・リンクは、手順に選べません');
  assert.equal((await act()).count, 2);
  await until(picking, 'choosing did not go on after the refusal');
  await act('press', 'cancelPick');
  // The panel is ready again once the worker has answered.
  await until(async () => (await act()).back.join() === '戻り方を選び直す', 'giving up did not show the way back again');
  assert.deepEqual(await sent(), ['SAME-1'], 'choosing presses nothing');

  // Taken back: the button is free for a step. Then it cannot be the way back.
  await act('click', 'webReturnChange');
  await choose(page, { index: 2, kind: 'click' }, '.send', 3);
  await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for again');
  await act('click', 'webReturnPress');
  await clickOn('.send');
  await says('「クリック」の手順と同じ文字のボタン・リンクは、戻り方に選べません');
  assert.match((await act()).returnText, /^ここは、「クリック」の手順と同じ文字のため使えません。/);
  await until(picking, 'choosing did not go on after the refusal');
  await act('click', 'webReturnCancel');
  await until(async () => (await act()).back.join() === offered.join(), 'giving up did not bring the question back');
  assert.deepEqual(await sent(), ['SAME-1']);

  // As a step alone it sends each of the remaining rows once.
  await page.evaluate(() => entry());
  await run('all');
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(2500);
  assert.deepEqual(await sent(), ['SAME-1', 'SAME-2', 'SAME-3']);
  console.log('COMBO_WEB_SAME_WORDS_PASS: the button back and a click step never share their words, in either order; each row is sent once');
}

// After the targets were removed, the way back is only in the saved steps. The same button chosen as a step
// takes its place, so that the steps that are opened again send each row once (#98).
export async function verifyCombinedForgottenWayBack(scope) {
  const { choose, act, until, reopen } = scope, { says, run, back } = tools(scope);
  let { page } = scope;
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#item', 1);
  await choose(page, { index: 1, kind: 'click' }, '#next', 2);
  await run('one');
  await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for');
  await back('.send');
  await says('最初の対象が見つかりました');
  await act('release');
  await until(async () => (await act()).count === 0, 'the targets were not removed');
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#item', 1);
  await choose(page, { index: 1, kind: 'click' }, '#next', 2);
  await page.locator('#next').click();
  await choose(page, { index: 2, kind: 'click' }, '.send', 3);
  await says('保存していた戻り方を消しました');

  page = await reopen();
  await until(async () => (await act()).count === 3, 'the saved steps did not open');
  // Opening a saved plan locks the data button until the targets were looked for.
  await until(async () => Boolean(await act('csv', '品名\nKEPT-1\nKEPT-2\nKEPT-3\n')), 'the table control stayed locked');
  await until(async () => (await act()).data.includes('表を作成'), 'the table did not load');
  await act('back');
  await run('all');
  await says('最後の行まで終わりました。実行済み（未確認）3件。');
  await page.waitForTimeout(2500);
  assert.deepEqual(await page.evaluate(() => window.sent), ['KEPT-1', 'KEPT-2', 'KEPT-3']);
  console.log('COMBO_WEB_FORGOTTEN_BACK_PASS: a saved way back that the page no longer knows gives way to the step; each row is sent once');
}

// After a stop that got no answer, a step is chosen again and the targets are removed: what was noted at the
// stop does not come back, so the screen never shows one button while another is pressed (#103).
export async function verifyCombinedUnansweredStop(scope) {
  const { page, choose, act, until } = scope, { says, run, back } = tools(scope);
  const sent = () => page.evaluate(() => window.sent);
  const confirming = () => page.evaluate(() => { entry(); document.getElementById('next').click(); });
  const targets = count => until(async () => (await act()).count === count, 'incorrect mapping count after the stop');
  await act('drop-halt-reply');
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#item', 1);
  await choose(page, { index: 1, kind: 'click' }, '#next', 2);
  await page.locator('#next').click();
  await choose(page, { index: 2, kind: 'click' }, '#look', 3);
  await page.evaluate(() => entry());
  await run('one');
  await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for');
  await back('.send');
  await says('最初の対象が見つかりました');
  await tools(scope).prepare('all');
  await act('configure', { webSpeed: 'slow' });
  await act('click', 'webStart');
  await act('click', 'webCancel');
  await says('中止の応答がありません');
  await says('3行目から続けられます');

  await confirming();
  await choose(page, { index: 2, kind: 'click' }, '.send', 1);
  await says('保存していた戻り方を消しました');
  await act('release');
  await targets(0);
  assert.match((await act()).workflowReason, /選び直しが必要な手順：1、2、3。/);
  await assert.rejects(act('press', 'next'), /workflow control unavailable/);
  assert.deepEqual(await sent(), ['LOST-1']);

  // Chosen again, each of the remaining rows is sent once; the row of the stop is left to the user.
  await page.evaluate(() => entry());
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#item', 1);
  await choose(page, { index: 1, kind: 'click' }, '#next', 2);
  await page.locator('#next').click();
  await choose(page, { index: 2, kind: 'click' }, '.send', 3);
  await page.evaluate(() => entry());
  assert.match(await run('next'), /「登録」を押す/);
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(2500);
  assert.deepEqual(await sent(), ['LOST-1', 'LOST-3', 'LOST-4']);
  console.log('COMBO_WEB_STALE_RESUME_PASS: nothing noted at an unanswered stop comes back after a new choice; each row is sent once');
}

// Several buttons of the same words, and the id of a chosen one is another by now: what is left over is never
// pressed in its place. Nor is the other button of a screen that is slow to move on (#97).
export async function verifyCombinedSameButtons(scope) {
  const { choose, act, until, open } = scope;
  let page;
  const pressed = () => page.evaluate(() => window.pressed);
  const status = async () => (await act())?.status ?? '';
  const says = text => until(async () => (await status()).includes(text), 'the panel did not say: ' + text, 40000)
    .catch(async error => { throw Error(error.message + ' / ' + await status()); });
  const click = (index, selector) => choose(page, { index, kind: 'click' }, selector, index + 1);
  const rename = () => page.evaluate(() => { document.querySelector('.x').id = 'i2'; });
  const run = async () => {
    await page.waitForTimeout(700); // The last choice or the opening is taken in.
    await act('press', 'run');
  };
  // The check stops at the first step: nothing can be started, and nothing is pressed.
  const refused = async (how, why = '対象が複数あり、1つに決められません') => {
    await run();
    await says('実行前の確認で不備が見つかりました');
    assert((await act()).problem.includes('手順1：' + why + '。'), how + ' / ' + (await act()).problem);
    assert.equal((await act()).start, false, how);
    await page.waitForTimeout(1000);
    assert.deepEqual(await pressed(), [], how);
  };

  // One button, chosen for a step before and after its id changed.
  page = await open('/twins');
  await click(0, '.x');
  await rename();
  await click(1, '.x');
  await refused('chosen');
  page = await open('/twins', true);
  await says('保存した手順セット「手順1」を開きました');
  await rename();
  await refused('saved');
  const file = (await savedAct(scope, 'export')).text;
  page = await open('/twins');
  await rename();
  await savedAct(scope, 'import', file);
  await until(async () => (await savedAct(scope, 'state')).note.includes('1件の手順セットを読み込みました。'), 'the file was not read');
  await savedAct(scope, 'press', 'savedUse');
  await says('保存した手順セット「手順1」を開きました');
  await says('手順1の対象をこのページでは1つに決められません');
  const ambiguous = state => [state.shown[0], state.spoken[0]].every(text => text.includes('対象を1つに決められません') && !text.includes('このページにはありません'));
  assert(ambiguous(await act()));
  await refused('file');
  // The same marks remain unavailable. The reason alone must refresh the list.
  await page.evaluate(() => document.querySelector('.x').remove());
  await until(async () => (await act()).shown[0].includes('このページにはありません'), 'ambiguity stayed after removal');

  // The chosen button goes, and only the other one of its words is left (#115).
  const gone = () => page.evaluate(() => document.querySelector('.x').remove());
  page = await open('/twins');
  await click(0, '.x');
  await gone();
  await refused('gone', '対象が見つかりません');
  page = await open('/twins', true);
  await says('保存した手順セット「手順1」を開きました');
  await gone();
  await refused('gone, saved', '対象が見つかりません');

  // Two buttons, one step each, then the first one gets another id.
  page = await open('/twins');
  await click(0, '.x');
  await click(1, '.y');
  await rename();
  await refused('one step each');

  // The id of the chosen button and the buttons beside it both change.
  page = await open('/twins');
  await click(0, '.x');
  await rename();
  await page.evaluate(() => document.querySelector('.x').insertAdjacentHTML('afterend', '<button>消去</button>'));
  await click(1, '.x');
  await refused('another button beside it');
  console.log('COMBO_WEB_SAME_BUTTONS_PASS: chosen, saved or from a file, the other button of the same words is not pressed');

  // The next screen is slow: its step waits for it, and no button of this screen is pressed a second time.
  for (const [screen, name] of [['pair', 'top'], ['one', 'entry']]) {
    page = await open('/slow-confirm');
    const show = which => page.evaluate(which => window.show(which), which);
    await show(screen);
    await click(0, '.' + name);
    await show('confirm');
    await click(1, '.confirm');
    await show(screen);
    assert.deepEqual(await pressed(), [], 'choosing presses nothing');
    await run();
    await until(async () => (await act()).start, 'the two clicks did not pass the check: ' + screen);
    if (screen === 'pair') {
      const { preview } = await act();
      assert.match(preview, /対象を1つに決められない手順：手順2。.*戻って修正する.*選び直す/);
      assert(!preview.includes('あとのページの欄：手順2'));
      assert.deepEqual(await pressed(), []);
      console.log('COMBO_WEB_AMBIGUOUS_PASS: restored, missing, and later targets are distinguished');
    }
    await act('click', 'webStart');
    await says('クリックまで実行しました');
    await page.waitForTimeout(2500);
    assert.deepEqual(await pressed(), [name, 'confirm'], screen);
  }
  console.log('COMBO_WEB_SLOW_CONFIRM_PASS: a slow confirm screen is waited for; each screen is sent once');
}

// The same for two fields of one heading and two groups of radio buttons of one name (#107).
export async function verifyCombinedSameFields(scope) {
  const { choose, act, until, open } = scope;
  let page;
  const says = text => until(async () => ((await act())?.status ?? '').includes(text), 'the panel did not say: ' + text, 40000)
    .catch(async error => { throw Error(error.message + ' / ' + (await act())?.status); });
  const fill = (index, selector) => choose(page, { index, kind: 'fill', column: 'ABCD'[index] }, selector + ' >> nth=0', index + 1);
  const rename = () => page.evaluate(() => { const x = document.querySelector('.x'); (x.type === 'radio' ? x.form : x).id = 'i2'; });
  const held = () => page.evaluate(() => [...document.querySelectorAll('input')].filter(x => x.type === 'radio' ? x.checked : x.value).map(x => x.className));
  // The button can be pressed a moment after the last choice, or after the steps were opened.
  const press = () => until(() => act('press', 'one').catch(error => {
    if (!error.message.includes('workflow control unavailable')) throw error;
  }), 'the row cannot be tried');
  // The check stops at the first step: nothing can be started, and nothing is written.
  const refused = async (how, why = '対象が複数あり、1つに決められません') => {
    assert.equal((await act()).problem, '', 'an answer from before: ' + how);
    await press();
    await until(async () => { const { start, problem } = await act(); return start || problem; }, 'no answer of the check: ' + how);
    const { start, problem } = await act();
    assert.equal(start, false, how);
    assert(problem.includes('手順1：' + why + '。'), how + ' / ' + problem);
    assert.deepEqual(await held(), [], how);
  };
  // What was chosen goes. rest: another id for what is left, or none.
  const gone = rest => page.evaluate(rest => {
    const x = document.querySelector('.x'), y = document.querySelector('.y'), radio = x.type === 'radio';
    (radio ? x.form : x.closest('label')).remove();
    if (rest) (radio ? y.form : y).id = rest;
  }, rest);
  for (const [path, seed] of [['/twin-names', 'a,b\nV1,V2\n'], ['/twin-headings', 'a,b\nV1,V2\n'], ['/twin-radios', 'a,b\n乙,甲\n']]) {
    // One field, chosen for a step before and after its id changed.
    page = await open(path, seed);
    await fill(0, '.x');
    await rename();
    await fill(1, '.x');
    await refused(path + ' chosen');
    page = await open(path, seed, true);
    await says('保存した手順セット「手順1」を開きました');
    await rename();
    await refused(path + ' saved');
    const file = (await savedAct(scope, 'export')).text;
    page = await open(path, seed);
    await rename();
    await savedAct(scope, 'import', file);
    await until(async () => (await savedAct(scope, 'state')).note.includes('1件の手順セットを読み込みました。'), 'the file was not read');
    await savedAct(scope, 'press', 'savedUse');
    await says('保存した手順セット「手順1」を開きました');
    await refused(path + ' file');
    // Two fields, one step each; the first one has got another id since.
    await fill(1, '.y');
    await refused(path + ' one step each');
  }
  console.log('COMBO_WEB_SAME_FIELDS_PASS: chosen, saved or from a file, the other field or group that is called the same is not written');

  // The chosen one goes, and only the other one is left, with its id or another one (#115).
  for (const [path, value] of [['/twin-names', 'V1'], ['/twin-headings', 'V1'], ['/twin-radios', '乙']]) for (const [rest, why] of [[null, '対象が見つかりません'], ['o2', undefined]]) {
    const how = path + ' gone ' + rest;
    page = await open(path, 'a\n' + value + '\n');
    await fill(0, '.x');
    await gone(rest);
    await refused(how, why);
    page = await open(path, 'a\n' + value + '\n', true);
    await says('保存した手順セット「手順1」を開きました');
    await gone(rest);
    await refused(how + ' saved', why);
    const file = (await savedAct(scope, 'export')).text;
    page = await open(path, 'a\n' + value + '\n');
    await gone(rest);
    await savedAct(scope, 'import', file);
    await until(async () => (await savedAct(scope, 'state')).note.includes('1件の手順セットを読み込みました。'), 'the file was not read');
    await savedAct(scope, 'press', 'savedUse');
    await says('保存した手順セット「手順1」を開きました');
    await refused(how + ' file', why);
  }
  console.log('COMBO_WEB_LAST_OF_SEVERAL_PASS: once the chosen field or group is gone, the other one is not written');

  // The next screen is slow: its steps wait for it, and nothing goes into the other field or group of this one.
  page = await open('/slow-fields', 'a,b,c,d\nV1,乙,V2,甲\n');
  const show = which => page.evaluate(which => window.show(which), which);
  await fill(0, '.a');
  await fill(1, '.ga');
  await choose(page, { index: 2, kind: 'click' }, '#next', 3);
  await show('second');
  await choose(page, { index: 3, kind: 'fill', column: 'C' }, '.c', 4);
  await choose(page, { index: 4, kind: 'fill', column: 'D' }, '.gc >> nth=0', 5);
  await show('first');
  await press();
  await until(async () => (await act()).start, 'the steps of two screens did not pass the check');
  const { preview } = await act();
  assert.match(preview, /対象を1つに決められない手順：手順4、5。.*戻って修正する.*選び直す.*上書き/);
  assert.doesNotMatch(preview, /あとのページの欄：手順[45]/);
  await act('click', 'webStart');
  await says('最後の行まで終わりました');
  assert.deepEqual(await page.evaluate(() => [window.left, window.held()]), [{ a: 'V1', ga: '乙' }, { c: 'V2', gc: '甲' }]);
  console.log('COMBO_WEB_SLOW_FIELDS_PASS: a slow next screen is waited for; the field and the group that no step means stay as they were');
}

// The next screen is slow, and its button has no id and the same words as that of this one (#108).
export async function verifyCombinedSlowScreens(scope) {
  const { choose, act, until, open } = scope;
  let page;
  const says = text => until(async () => ((await act())?.status ?? '').includes(text), 'the panel did not say: ' + text, 40000)
    .catch(async error => { throw Error(error.message + ' / ' + (await act())?.status); });
  const log = () => page.evaluate(() => (sessionStorage.log ?? '').trim());
  const show = which => page.evaluate(which => window.show(which), which);
  const click = (index, selector) => choose(page, { index, kind: 'click' }, selector, index + 1);
  const fill = (index, column, selector) => choose(page, { index, kind: 'fill', column }, selector, index + 1);
  const begin = async (kind, seed) => {
    page = await open(seed);
    await page.evaluate(kind => { sessionStorage.kind = kind; }, kind);
    await page.reload();
    await until(() => page.evaluate(() => typeof window.show === 'function'), 'the entry screen is missing');
  };
  // Returns what the confirmation says.
  const run = async name => {
    await show('e');
    assert.equal(await log(), '', 'choosing presses nothing');
    await until(() => act('press', name).then(() => true, error => {
      if (!error.message.includes('workflow control unavailable')) throw error;
    }), 'the steps cannot be run');
    await until(async () => (await act()).start, 'the steps did not pass the check');
    const { preview } = await act();
    await act('click', 'webStart');
    return preview;
  };
  const entry = async () => { await fill(0, 'A', '.m'); await click(1, '.t'); await show('k'); await click(2, '.c'); };
  const row = value => 'e.m=' + value + ' e.t k.c';

  // Three rows, with a pause while the confirm screen of the first one is on its way.
  await begin('submit', '備考\nR1\nR2\nR3\n');
  await entry();
  assert(!(await run('all')).includes('続けて押します'), 'the screens can be told apart');
  await says('画面が変わるのを待っています。');
  await act('click', 'webPauseRun');
  await says('一時停止中です。');
  await act('click', 'webResumeRun');
  await says('最後の行まで終わりました');
  assert.equal(await log(), ['R1', 'R2', 'R3'].map(row).join(' '));
  const file = (await savedAct(scope, 'export')).text;
  assert.equal(JSON.parse(file).plans[0].steps.every(step => step.target.screen.length > 1), true);

  // The same steps from a file.
  await begin('submit', '備考\nF1\n');
  await savedAct(scope, 'import', file);
  await until(async () => (await savedAct(scope, 'state')).note.includes('1件の手順セットを読み込みました。'), 'the file was not read');
  await savedAct(scope, 'press', 'savedUse');
  await says('保存した手順セット「手順1」を開きました');
  await run('one');
  await until(async () => await log() === row('F1'), 'the steps of the file did not send both screens', 20000);
  await page.waitForTimeout(1000);
  assert.equal(await log(), row('F1'));

  await begin('button', '備考\nB1\n');
  await entry();
  await run('one');
  await says('最後の行まで終わりました');
  assert.equal(await log(), row('B1'));
  console.log('COMBO_WEB_SLOW_SCREENS_PASS: each screen is sent once: three rows with a pause, from a file, and without a form being sent');

  // The next screen shows another name than when its button was chosen: a step that waits for a text lets the run go on.
  // "said": the entry screen shows the text at once, 1.5 seconds before the next one comes. It is not pressed again.
  for (const [kind, value, text] of [['names', 'N1', '以下の内容で登録します'], ['said', 'S1', '登録しました']]) {
    await begin(kind, '備考\n' + value + '\n');
    await fill(0, 'A', '.m');
    await click(1, '.t');
    await act('wait', { mode: 'appear', text, seconds: 10 });
    await show('k');
    await choose(page, { index: 3, kind: 'click' }, '.c', 3);
    await page.evaluate(() => { sessionStorage.who = '佐藤'; });
    await run('one');
    await says('最後の行まで終わりました');
    assert.equal(await log(), row(value));
  }
  console.log('COMBO_WEB_WAIT_TELLS_PASS: after a text was waited for, a name that is another one does not stop the run, and a former screen with that text is not pressed again');

  // The field of the next screen is chosen first, and only its name is on the entry screen (#115, scene 4).
  await begin('fields', 'a,b\nV1,V2\n');
  await show('k');
  await fill(0, 'A', '.c');
  await show('e');
  await fill(1, 'B', '.a');
  await click(2, '.t');
  for (const index of [0, 1]) await act('down', index); // The order of the run.
  await run('one');
  await says('最後の行まで終わりました');
  assert.equal(await log(), 'e.a=V2 e.t k.c=V1');

  // One button in three steps, on a screen that stays as it is.
  await begin('plus', null);
  for (const index of [0, 1, 2]) await click(index, '.u');
  assert.match(await run('run'), /手順1・2・3は同じ文字のボタンを続けて押します。/);
  await says('クリックまで実行しました');
  assert.equal(await log(), 'e.u e.u e.u');

  // The site shows the entry screen again, as another document: nothing is sent a second time.
  await begin('post', '備考\nP1\n');
  await entry();
  await run('one');
  await says('手順3で止まりました：前の画面のまま変わらないため、押していません。登録が済んでいないか、ページを確認してください。');
  assert.equal(await log(), 'e.m=P1 e.t');
  // What happened and what to look at first are seen; how to mend it is folded in, on the result and on the edit screen (#94).
  const stopped = await act(), [mend] = stopped.mend;
  assert.match(stopped.outcome.text, /理由：前の画面のまま変わらないため、押していません。\n/);
  assert.match(stopped.outcome.title, /登録されたか、ページで確認してください$/, 'what to look at first is the title');
  assert(!stopped.outcome.text.includes('0.9.4以前'), 'the ways to mend it are folded in');
  assert.deepEqual([stopped.mend.length, mend.open, mend.lines.length], [1, false, 3]);
  await act('mend');
  assert.deepEqual((await act()).mend, [{ ...mend, open: true }]);
  if (scope.shots) { await act('mend'); await look(scope, '13-stopped'); await act('mend'); await look(scope, '13b-stopped-with-the-way-to-mend-it'); }
  await act('steps');
  const edit = await act();
  assert.deepEqual([edit.mend, edit.told], [[mend], true], 'once on the edit screen');
  if (scope.shots) await look(scope, '14-the-same-on-the-edit-screen');
  assert.equal(await log(), 'e.m=P1 e.t', 'looking at it runs nothing');
  // After a button with other words, the send button of the entry screen is not pressed in place of the next one (#118).
  await begin('print', '備考\nQ1\n');
  await fill(0, 'A', '.m');
  await click(1, '.p');
  await show('k');
  await click(2, '.c');
  await run('one');
  await says('画面が変わるのを待っています。');
  await says('最後の行まで終わりました');
  assert.equal(await log(), 'e.m=Q1 e.p k.c');

  // Search, result, send, on one screen where the result stays: two rows go through.
  await begin('search', '番号,数量\nS1,5\nS2,6\n');
  await fill(0, 'A', '.m');
  await click(1, '.s');
  await show('k');
  await fill(2, 'B', '.q');
  await click(3, '.c');
  await run('all');
  await says('最後の行まで終わりました');
  assert.equal(await log(), 'e.m=S1 e.s k.q=5 k.c k.m=S2 k.s k.q=6 k.c');
  console.log('COMBO_WEB_LAST_CLICK_PASS: after a button with other words the former send button is not pressed, and a search with its result takes two rows');
  // The confirm screen has the way back too. It is not pressed before the last screen comes, 2.5 seconds after the send
  // button; where nothing comes, it is pressed after some seconds, and the next row goes on (#116).
  for (const [kind, last] of [['back', 'd'], ['stays', 'k']]) {
    await begin(kind, '備考\nW1\nW2\nW3\n');
    await fill(0, 'A', '.m');
    await click(1, '.n');
    await show('k');
    await click(2, '.c');
    const { back } = tools({ ...scope, page }), once = value => 'e.m=' + value + ' e.n k.c';
    await run('one');
    await says('次の行へ進みました');
    await until(async () => await page.evaluate(() => document.querySelector('.w')) !== null && (last === 'k' || await page.evaluate(() => document.querySelector('.c')) === null), 'the last screen did not come');
    await show('k');
    await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for');
    await back('.w');
    await says('最初の対象が見つかりました');
    assert.equal(await log(), once('W1') + ' k.w');
    await page.evaluate(() => { sessionStorage.log = ''; });
    await run('all');
    if (kind === 'stays') await says('画面が変わるのを待っています。');
    await says('最後の行まで終わりました');
    assert.equal(await log(), once('W2') + ' ' + last + '.w ' + once('W3'));
  }
  console.log('COMBO_WEB_WAY_BACK_WAITS_PASS: the way back is pressed once, after the last screen came, or after some seconds where none comes');
  console.log('COMBO_WEB_FORMER_SCREEN_PASS: a field of the entry screen is not written over, one button is pressed three times, and an entry screen that comes back is not sent again');
}

// One screen with a search and its result, and the search is slow from the second row on: the row waits until its own
// value is there, and never sends the thing of the row before (#121).
export async function verifyCombinedValueWait(scope) {
  const { choose, act, until, open } = scope;
  let page;
  const says = text => until(async () => ((await act())?.status ?? '').includes(text), 'the panel did not say: ' + text, 40000)
    .catch(async error => { throw Error(error.message + ' / ' + (await act())?.status); });
  const sent = () => page.evaluate(() => (sessionStorage.sent ?? '').split('|').filter(Boolean));
  const show = code => page.evaluate(code => window.show(code), code);
  const begin = async (seed, column, keep) => {
    page = await open(seed, keep);
    if (keep) return;
    await choose(page, { index: 0, kind: 'fill', column: 'A' }, '.m', 1);
    await choose(page, { index: 1, kind: 'click' }, '.s', 2);
    await act('wait', { mode: 'value', column, seconds: 5 });
    await show('X9');
    await choose(page, { index: 3, kind: 'click' }, '.c', 3);
    await show(null);
  };
  const run = async name => {
    await until(() => act('press', name).then(() => true, error => {
      if (!error.message.includes('workflow control unavailable')) throw error;
    }), 'the steps cannot be run');
    await until(async () => (await act()).start, 'the steps did not pass the check');
    const { preview } = await act();
    await act('click', 'webStart');
    return preview;
  };
  await begin('品番,品名\nP1,ノート A4\nP2,ノート\nP3,鉛筆\n', 'B');
  assert.equal((await act()).spoken[2], '3：B列 品名 の値が出るまで待つ（待機｜B列 品名 の値が出るまで待つ）');
  assert.equal((await act()).shown[2], 'B列 品名 の値が出るまで待つ');
  assert.match(await run('all'), /待機｜\n「ノート A4」が出るまで待つ（最大5秒）/);
  await until(async () => (await act()).wait.startsWith('「ノート」が'), 'the value of the second row is not shown as waited for');
  await says('最後の行まで終わりました');
  assert.deepEqual(await sent(), ['P1:ノート A4', 'P2:ノート', 'P3:鉛筆']);
  const file = (await savedAct(scope, 'export')).text, [plan] = JSON.parse(file).plans;
  assert.equal(plan.version, 3);
  assert.deepEqual(plan.steps[2], { kind: 'wait', mode: 'value', column: 2, header: '品名', seconds: 5 });
  assert(!/ノート|鉛筆/.test(file), 'no value is saved');

  // Opened again with another table: the column is found by its name.
  await begin('品名,品番\nノート,P2\nノート,P2\n', null, true);
  await says('保存した手順セット「手順1」を開きました');
  await until(async () => (await act()).shown[2] === 'A列 品名 の値が出るまで待つ', 'the column was not found by its name');
  assert.equal((await act()).spoken[2], '3：A列 品名 の値が出るまで待つ（待機｜A列 品名 の値が出るまで待つ）');
  await page.evaluate(() => { sessionStorage.sent = ''; });
  await run('all');
  await says('最後の行まで終わりました'); // The same thing twice: it is there already, and right.
  assert.deepEqual(await sent(), ['P2:ノート', 'P2:ノート']);

  // Two things of one name: what is there may be the former one, and the row stops. Their numbers tell them apart.
  await begin('品番,品名\nP2,ノート\nP4,ノート\n', 'B');
  await run('all');
  await says('2行目の手順3で止まりました：「ノート」は検索の前から出ていて');
  assert.deepEqual(await sent(), ['P2:ノート']);
  await begin('品番,品名\nP2,ノート\nP4,ノート\nP7,ない品\n', 'A');
  await run('all');
  await says('3行目の手順3で止まりました：「P7」が、5秒以内に出ませんでした');
  assert.deepEqual(await sent(), ['P2:ノート', 'P4:ノート']);

  // Two columns are often the same, and only the third tells the rows apart. The choices of the second one come late.
  page = await open('区分,種類,品名\n1,1,ノート\n1,1,鉛筆\n1,2,机\n', false, '/find-sorts');
  for (const [index, [column, selector]] of [['A', '#kind'], ['B', '#sort'], ['C', '#name']].entries()) await choose(page, { index, kind: 'fill', column }, selector, index + 1);
  await choose(page, { index: 3, kind: 'click' }, '#find', 4);
  await act('wait', { mode: 'value', column: 'C', seconds: 5 });
  await page.evaluate(() => window.show(['9', '9', '見本']));
  await choose(page, { index: 5, kind: 'click' }, '#send', 5);
  await page.evaluate(() => { window.show(null); document.getElementById('kind').dispatchEvent(new Event('change')); });
  await page.waitForTimeout(1200); // The check looks at the choices that are there.
  await run('all');
  await says('最後の行まで終わりました');
  assert.deepEqual(await sent(), ['1,1,ノート', '1,1,鉛筆', '1,2,机']);
  console.log('COMBO_WEB_VALUE_WAIT_PASS: a slow search is waited for by the value of each row; the thing of the row before is not sent, also with another table, and two of one name stop');
}

// A link that opens another tab: the click counts as done, and only the first tab is used.
export async function verifyCombinedNewTab(scope) {
  const { page, choose, context } = scope, { says, names, run } = tools(scope), before = context.pages();
  await choose(page, { index: 0, kind: 'click' }, '#beside', 1);
  await run('run');
  await says('クリックまで実行しました');
  await page.waitForTimeout(1500);
  assert.equal(path(page), '/entry-done');
  const opened = context.pages().filter(other => !before.includes(other));
  for (const other of opened) {
    assert.equal(await other.evaluate(() => document.querySelectorAll('[data-csvbroin-marks]').length + (document.getElementById('name')?.value ?? '').length), 0);
    await other.close();
  }
  assert.deepEqual(names(), []);
  console.log('COMBO_WEB_NEW_TAB_PASS: the click is done, nothing is written to another tab; tabs opened: ' + opened.length);
}

export async function verifyCombinedManyRows(scope) {
  const { page, act, choose, until, sendFixture, view, panelUrl } = scope, { says, run, prepare } = tools(scope);
  const before = sendFixture.accepted().length, cases = () => sendFixture.accepted().slice(before);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
  await run('all');
  await says('最後の行まで終わりました。実行済み（未確認）25件。');
  await page.waitForTimeout(1000);
  const all = Array.from({ length: 25 }, (_, i) => 'STAY-' + (i + 1));
  assert.deepEqual(cases(), all, 'each of the 25 rows is sent exactly once, in order');
  assert.deepEqual((await act()).back, [], 'a page that stays needs no way back');

  // The real table: the first row is deleted, one is edited, one is added. Only the added one is left to run.
  const table = work => tableAct(scope, work);
  await act('click', 'webTable');
  await table('delete');
  await table('edit');
  assert.match(await table('add'), /25行/);
  await act('back');
  const shown = await prepare('all');
  assert.match(shown, /実行する行：1件（25行目から）\n[^]*実行した後に値を変えた行：1件（1行目）[^]*実行済み（未確認）の行：24件[^]*依頼番号：STAY-26/);
  await act('click', 'webStart');
  await says('最後の行まで終わりました。実行済み（未確認）1件。');
  await until(() => cases().length === 26, 'the added row was not sent');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), [...all, 'STAY-26']);
  console.log('COMBO_WEB_MANY_ROWS_PASS: 25 rows on a page that stays, each sent once; edits of the table never mix up what was run');
}

// ---- The text that tells a success, going on, saving, and a page loaded again (#51 B-2b) ----
// The page stays and writes the same words again for each row, without taking them away first.
const formerRows = /\n注意\n前の表で実行した行が、この表にもないか確認してください。もう一度実行すると、二重に入力・送信されることがあります。\n/;
// A table from Excel, then one row, then the rest: every row is sent once, with its quotes. Another paste asks what a file asks (#94).
export async function verifyCombinedPaste(scope) {
  const { page, act, choose, until, sendFixture } = scope, { says, run } = tools(scope);
  const before = sendFixture.accepted().length, cases = () => sendFixture.accepted().slice(before);
  assert.equal((await act()).screen, 'start');
  await act('paste', '依頼番号\r\nPASTE-1\r\nPASTE-5"\r\n"PASTE" 3\r\n');
  const pasted = await act();
  assert.deepEqual([pasted.table, pasted.data], [true, '3行・1列を貼り付けました。列がずれていないか確認してください。']);
  await act('back');
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
  assert.doesNotMatch(await run('one'), /前の表/);
  await says('次の行へ進みました');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), ['PASTE-1']);
  await run('all');
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), ['PASTE-1', 'PASTE-5"', '"PASTE" 3'], 'each row once, as it was seen in Excel');
  // The results are not saved: the question tells it, and nothing goes before the answer.
  await act('paste', '依頼番号\r\nPASTE-4\r\n');
  assert.equal((await act()).asked.startsWith('保存していない実行結果は消えます。'), true);
  await act('ask', 'reject');
  await act('back');
  assert.match((await act()).result, /実行済み（未確認）3$/);
  // Another heading: the steps stay, and their column is chosen again. Then the same steps run on the new table.
  await act('paste', '番号\r\nPASTE-4\r\n');
  assert.match((await act()).ask, /^保存していない実行結果は消えます。\n列の見出しが前の表と違います。/);
  await act('ask', 'webReplaceKeep');
  assert.equal((await act()).table, true, 'the new table is shown');
  await act('back');
  await says('列を選び直す手順：1。');
  await act('column', { index: 0, column: 'A' });
  assert.match(await run('all'), formerRows, 'the rows of the former table may be in this one'); // #138
  await says('最後の行まで終わりました。実行済み（未確認）1件。');
  await page.waitForTimeout(500);
  assert.deepEqual(cases().slice(3), ['PASTE-4']);
  console.log('COMBO_WEB_PASTE_PASS: pasted, one row, the rest, and another table over the same steps; each row sent once');
}

// Cells that are rewritten, each settled in another way, then one row, then the rest: every value goes once to its own row and field (#94).
export async function verifyCombinedCells(scope) {
  const { page, act, choose, until, sendFixture } = scope, { says, run, prepare } = tools(scope);
  const before = sendFixture.accepted().length, cases = () => sendFixture.accepted().slice(before);
  await act('paste', '番号\r\nOLD-1\r\nOLD-2\r\nOLD-3\r\nCELL-4\r\nCELL-5\r\n');
  await act('back');
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
  await act('click', 'webTable');
  // With Enter, which goes on to the row below; by another cell; and not at all before 「手順に戻る」.
  assert.deepEqual((await act('cell', { row: 1, column: 0, text: 'CELL-1', enter: true })).editing, { at: '2行目・A列 番号', text: 'OLD-2', error: '' });
  await act('cell', { row: 2, column: 0, text: 'CELL-2' });
  assert.deepEqual((await act('cell', { row: 3, column: 0, text: 'bad\u0007' })).editing, { at: '3行目・A列 番号', text: 'bad\u0007', error: '' });
  await act('click', 'webBack');
  const refused = await act();
  assert.deepEqual([refused.table, refused.focus, refused.editing.error], [true, 'webCell', 'この値は入れられません。使えない文字が入っています。'], 'nothing leaves with a value that cannot be put in');
  await act('click', 'webCellUndo');
  await act('cell', { row: 3, column: 0, text: 'CELL-3' });
  await act('click', 'webBack');
  assert.equal((await act()).table, false);
  // The heading is taken for a row, and back: the steps keep their column.
  await act('click', 'webTable');
  assert.deepEqual((await act('click', 'hasHeader')).heading, { on: false, locked: false, why: '' });
  assert.match((await act()).grid, /1行目番号2行目CELL-13行目CELL-24行目CELL-3/);
  await act('click', 'hasHeader');
  await act('click', 'webBack');
  for (let i = 0; i < 5 && !(await act()).values.startsWith('CELL-1'); i++) await act('click', 'webRowPrev');
  await run('one');
  await says('次の行へ進みました');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), ['CELL-1']);
  // After a run the heading stays. A row that was run and rewritten is told, and not sent again.
  await act('click', 'webTable');
  assert.deepEqual((await act()).heading, { on: true, locked: true, why: '実行した後は切り替えられません。変更するときは、「データを切り替える」で入れ直します。' });
  await act('cell', { row: 1, column: 0, text: 'CELL-1b' });
  await act('cell', { row: 5, column: 0, text: 'CELL-5b' });
  await act('click', 'webBack');
  for (let i = 0; i < 5 && !(await act()).values.startsWith('CELL-1b'); i++) await act('click', 'webRowPrev');
  assert.match(await run('all'), /実行した後に値を変えた行：1件（1行目）/);
  await says('最後の行まで終わりました。実行済み（未確認）4件。');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), ['CELL-1', 'CELL-2', 'CELL-3', 'CELL-4', 'CELL-5b'], 'each row once, with the value that was settled last');
  // The rows that were run are deleted, and their results with them: the table was run all the same.
  await act('click', 'webTable');
  for (let i = 0; i < 4; i++) await tableAct(scope, 'delete');
  assert.match((await act()).heading.why, /^実行した後は/);
  // The table is removed, and what it came from is put in again, with one more row: the first row was run, and that is told (#138).
  await act('click', 'discard');
  await act('ask', 'accept');
  await act('back');
  await act('paste', '番号\r\nCELL-1\r\nCELL-6\r\n');
  await act('back');
  await act('column', { index: 0, column: 'A' });
  assert.match(await prepare('all'), formerRows);
  await act('press', 'leave');
  await act('click', 'webRowNext');
  assert.match(await run('all'), formerRows, 'going back is no start');
  await says('最後の行まで終わりました。実行済み（未確認）1件。');
  await page.waitForTimeout(500);
  assert.deepEqual(cases().slice(5), ['CELL-6']);
  console.log('COMBO_WEB_CELLS_PASS: cells rewritten in four ways, a refused value, the heading switched; each row sent once with its last value; the next table is told of');
}

// The same table is read again after rows in the middle were run. What the manual says then (4 of くわしい説明.txt): the numbers are
// taken from the saved file, those rows are deleted from the lowest one up, and the rest is run from the first row (#138).
export async function verifyCombinedSameTable(scope) {
  const { page, act, choose, sendFixture } = scope, { says, run } = tools(scope);
  const before = sendFixture.accepted().length, cases = () => sendFixture.accepted().slice(before);
  const table = '番号\r\n' + [1, 2, 3, 4, 5, 6].map(n => 'SAME-' + n + '\r\n').join('');
  const view = async name => { for (let i = 0; i < 6 && (await act()).values !== name; i++) await act('click', 'webRowNext'); assert.equal((await act()).values, name); };
  await act('paste', table);
  await act('back');
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
  for (const name of ['SAME-2', 'SAME-4']) {
    await act('steps');
    await view(name);
    await run('one');
    await says('次の行へ進みました');
  }
  const { bytes } = await tableAct(scope, 'save'), lines = new TextDecoder().decode(new Uint8Array(bytes)).split('\r\n').slice(1, -1).map(line => line.split(','));
  const settled = lines.filter(([, state]) => state !== '未実行').map(([number]) => Number(number));
  assert.deepEqual(settled, [2, 4]);
  await act('paste', table); // Saved, and the same layout: nothing is asked.
  assert.deepEqual([(await act()).ask, (await act()).asked, (await act()).table], ['', '', true]);
  for (const number of settled.toReversed()) {
    await act('cell', { row: number, column: 0 });
    await act('delete-row', number + '行目を削除');
  }
  assert.equal((await act()).grid.match(/SAME-\d/g).join(), 'SAME-1,SAME-3,SAME-5,SAME-6', 'only the rows that were run are gone');
  await act('cell', { row: 1, column: 0 });
  await act('click', 'webBack');
  assert.match(await run('all'), /実行する行：4件（1行目から）\n注意\n前の表で実行した行が、/);
  await says('最後の行まで終わりました。実行済み（未確認）4件。');
  await page.waitForTimeout(500);
  assert.deepEqual(cases(), ['SAME-2', 'SAME-4', 'SAME-1', 'SAME-3', 'SAME-5', 'SAME-6'], 'every row once');
  console.log('COMBO_WEB_SAME_TABLE_PASS: the same table again; the rows that were run are deleted as the manual says, and each row is sent once');
}

export async function verifyCombinedMark(scope) {
  const { page, act, choose, until, sendFixture } = scope, { says, run, prepare } = tools(scope);
  const before = sendFixture.accepted().length, cases = () => sendFixture.accepted().slice(before);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
  await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
  // Two rows below end only when the wait for the text runs out; 5 seconds instead of the initial 30 give
  // the same outcome. A row with the text shows it at once. The checks that follow use the initial value.
  await act('configure', { webMark: '受付', webMarkSeconds: '5' });
  assert.match(await run('all'), /成功の目印：「受付」/);
  await says('3行目の手順2で止まりました：目印の文字は前から出ていたため'); // The site answered, but left the old words.
  assert.deepEqual(cases(), ['M-1', 'M-2', 'OLD-3']);
  assert.match((await act()).result, /全体：成功2・要確認1・未実行3$/);
  console.log('COMBO_WEB_MARK_STAY_PASS: the same words written again count for each row; words that only stayed do not');

  // The next row, and on after a row that needs a look.
  const shown = await prepare('next');
  assert.match(shown, /実行する行：3件（4行目から）\n[^]*NG-4\n/);
  assert.match(shown, /目印の文字は、今のページにも出ています/);
  await act('configure', { webOnward: true });
  await act('click', 'webStart');
  await says('最後の行まで終わりました。成功2件・要確認1件。要確認の行：1件（4行目）。');
  await page.waitForTimeout(1000);
  assert.deepEqual(cases(), ['M-1', 'M-2', 'OLD-3', 'NG-4', 'M-5', 'M-6'], 'each row is sent exactly once, in order');
  console.log('COMBO_WEB_ONWARD_PASS: on with the next row after a stop, and past a row without the text; nothing sent twice');

  const { bytes, note } = await tableAct(scope, 'save'), text = new TextDecoder().decode(new Uint8Array(bytes));
  assert.deepEqual(bytes.slice(0, 3), [0xef, 0xbb, 0xbf]);
  const rows = text.split('\r\n');
  assert.equal(rows[0], '行番号,結果,止まった手順,理由,時刻');
  assert.deepEqual(rows.slice(1, -1).map(row => row.split(',').slice(0, 3).join()), ['1,成功,', '2,成功,', '3,要確認,2', '4,要確認,2', '5,成功,', '6,成功,']);
  assert(rows.slice(1, -1).every(row => /,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row)));
  assert.doesNotMatch(text, /M-|OLD-|NG-|依頼番号|「|http|invalid/);
  assert.match(note, /ダウンロードを始めました/);
  await act('click', 'webTable');
  const table = await tableAct(scope, 'states');
  assert.deepEqual(table.states, ['', '成功', '成功', '要確認', '要確認', '成功', '成功']);
  assert.equal(table.sum, '全体：成功4・要確認2');
  await act('back');
  console.log('COMBO_WEB_RESULT_FILE_PASS: the file holds row, result, step, reason and time only; the table shows the results in words');
}

// The page moves on two seconds after the press; until then the old form can still be typed into.
export async function verifyCombinedMarkMoves(scope) {
  const { page, act, how } = scope, { says, names, run, back, setup } = tools(scope);
  await setup();
  await act('configure', { webMark: '受付しました' });
  await run('one');
  await says('目印の文字を確認しました');
  assert.equal(path(page), '/slow-done');
  if (how === 'open') await act('click', 'webReturnOpen');
  else await back('a');
  await says('最初の対象が見つかりました');
  await run('all');
  await says('最後の行まで終わりました。成功2件。');
  await page.waitForTimeout(2500);
  assert.deepEqual(names(), ['SLOW-1', 'SLOW-2', 'SLOW-3'].map(row => '/slow-done ' + row), 'the way back must not take a send back');
  assert.match((await act()).result, /全体：成功3$/);
  console.log('COMBO_WEB_MARK_MOVE_PASS (' + how + '): a page that moves on late; the way back waits for the text, each row sent once');
}

// ---- How the screen looks in its main states (#51, the screens after B) ----
// The content of the real side panel, drawn at a narrow width with the same styles, checked and kept as a picture.
export async function look({ view, panelUrl, context, origin, shots }, name) {
  const bars = {};
  const { html, screen } = await view.evaluate(url => {
    const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url);
    const body = side.document.body.cloneNode(true), live = side.document.body.querySelectorAll('input, option');
    body.querySelectorAll('input, option').forEach((el, i) => {
      if (el.type === 'checkbox') el.toggleAttribute('checked', live[i].checked);
      else if (el.tagName === 'OPTION') el.toggleAttribute('selected', live[i].selected);
      else if (el.type !== 'file') el.setAttribute('value', live[i].value);
    });
    return { html: body.innerHTML, screen: side.document.body.dataset.screen ?? '' };
  }, panelUrl());
  const page = await context.newPage();
  try {
    for (const width of [280, 360]) {
      await page.setViewportSize({ width, height: 760 });
      await page.goto(origin + 'panel-tab.html');
      await page.evaluate(({ html, screen }) => {
        document.body.innerHTML = html; // Scripts in it do not run.
        // Which screen it is (the confirmation hides the list) is a mark on the body itself.
        if (screen) document.body.dataset.screen = screen; else delete document.body.dataset.screen;
        document.documentElement.style.setProperty('--web-bar', document.getElementById('webBar').offsetHeight + 'px');
      }, { html, screen });
      await fits(page, name + ' at ' + width);
      // Where the buttons at the bottom are, from the lower edge up, which is where the panel holds them.
      bars[width] = await page.evaluate(() => [...document.querySelectorAll('#webBar button')].filter(node => node.getClientRects().length).map(node => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return { text: (node.querySelector('b') ?? node).textContent, left, right, top: innerHeight - bottom, bottom: innerHeight - top };
      }));
      // The name is above the panel already, so that the heading is only read aloud. An open step stands out from the rest.
      const { heading, opened } = await page.evaluate(parts => {
        const light = color => color.match(/[\d.]+/g).slice(0, 3).map(x => x / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
          .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0.05);
        const h1 = document.querySelector('h1'), { width, height } = h1.getBoundingClientRect(), under = light(getComputedStyle(document.body).backgroundColor);
        return { heading: [h1.textContent, width <= 1 && height <= 1, getComputedStyle(h1).display !== 'none'],
          opened: [...document.querySelectorAll(parts.row + ' ' + parts.name + '[aria-expanded=true]')].filter(name => name.getClientRects().length)
            .map(name => under / light(getComputedStyle(name).backgroundColor)) };
      }, parts);
      assert.deepEqual(heading, ['csvbroin', true, true]);
      assert(opened.every(ratio => ratio >= 1.25), 'an open step is hard to see: ' + opened);
      // The kind of a step is told by the shape of its number, in the list and on the confirmation screen alike (#94).
      const shapes = await page.evaluate(parts => [...document.querySelectorAll([parts.row, parts.plan, parts.running].join())].filter(item => item.getClientRects().length).map(item => {
        const style = getComputedStyle(item.querySelector(parts.number));
        return [item.matches(parts.row) ? 'list' : 'plan', item.dataset.kind, style.borderRadius, style.clipPath];
      }), parts);
      const wanted = { fill: ['50%', 'none'], click: ['5px', 'none'], wait: ['0px', 'polygon'], scroll: ['0px', 'polygon'] };
      for (const [where, kind, radius, clip] of shapes) {
        assert(wanted[kind], where + ': unknown kind ' + kind);
        assert(radius.startsWith(wanted[kind][0]) && clip.startsWith(wanted[kind][1]), where + ' ' + kind + ' has the wrong shape: ' + [radius, clip]);
      }
      const clips = Object.fromEntries(shapes.filter(([, kind]) => kind === 'wait' || kind === 'scroll').map(([, kind, , clip]) => [kind, clip]));
      if (clips.wait && clips.scroll) assert.notEqual(clips.wait, clips.scroll, 'waiting and scrolling look the same');
      // The number of each step is a badge at the left edge of its line, counting up from 1.
      const numbers = await page.evaluate(parts => [...document.querySelectorAll(parts.plan)].filter(item => item.getClientRects().length).map((item, i) => {
        const badge = item.querySelector(parts.number);
        return [badge?.textContent === String(i + 1), badge ? Math.round(badge.getBoundingClientRect().left - item.getBoundingClientRect().left) : -1];
      }), parts);
      assert(numbers.every(([counted, left]) => counted && left === numbers[0][1]), 'the numbers of the steps are out of line: ' + numbers);
      // As high as its content, so that the bar is at the end and hides nothing in the picture.
      await page.setViewportSize({ width, height: await page.evaluate(() => document.documentElement.scrollHeight) });
      shots.push({ name: name + ' / ' + width + 'px', width, data: (await page.screenshot()).toString('base64') });
    }
  } finally { await page.close(); }
  return bars;
}
// All pictures side by side in one file, so that it can be opened as it is.
export async function keepCombinedShots({ context, shots }, file) {
  const page = await context.newPage();
  try {
    // In several lines: Chrome draws no picture wider than 16384 pixels.
    await page.setViewportSize({ width: Math.min(6000, shots.reduce((sum, { width }) => sum + width + 24, 24)), height: 800 });
    await page.setContent('<body style="margin:12px;background:#888;display:flex;flex-wrap:wrap;align-items:flex-start;font:bold 14px sans-serif;color:#fff">' +
      shots.map(({ name, width, data }) => '<div style="margin:12px;width:' + width + 'px">' + name + '<br><img src="data:image/png;base64,' + data + '"></div>').join('') + '</body>');
    await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())));
    await page.screenshot({ path: file, fullPage: true });
  } finally { await page.close(); }
}
// A second press at the same place, once the confirmation is there, must not land on 「開始」. Both as look() returns them.
function apart(starts, before, text) {
  for (const [width, places] of Object.entries(before)) {
    const start = starts[width].find(x => x.text === '開始'), again = places.find(x => x.text === text);
    assert(again.right <= start.left || start.right <= again.left || again.bottom <= start.top || start.bottom <= again.top,
      '「開始」 lies where 「' + again.text + '」 was at ' + width + ': ' + JSON.stringify([start, again]));
  }
}
export async function verifyCombinedLook(scope) {
  const { page, act, choose, until } = scope, { says, names, run, prepare } = tools(scope);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#name', 1);
  await act('step', { index: 1, kind: 'fill', column: 'B' });
  await until(async () => (await act()).pickStatus.includes('青い枠'), 'choosing did not start');
  assert.deepEqual((await act()).tools, ['対象選択を取り消す', '↑上', '↓下', '後に追加', '削除']);
  await look(scope, '1-choosing');
  await choose(page, { index: 1, kind: 'fill', column: 'B' }, '#kind', 2);
  await act('wait', { mode: 'seconds', seconds: 1 });
  await choose(page, { index: 3, kind: 'click' }, 'form button', 3);
  await act('configure', { webMark: '受付しました' });
  // The list says each step in the words the user reads: input, input, seconds to wait, click.
  assert.deepEqual((await act()).shown, ['A列 name → 氏名', 'B列 kind → 区分', '1秒待つ', '「登録する」を押す']);
  // Each step of the plan is a number, the kind said for the screen reader, then the line itself.
  assert.match(await prepare('one'), new RegExp('実行する行：1行目だけ\\n1\\n1：入力｜\\nA列 name → 氏名：LOOK-1\\n2\\n2：入力｜\\nB列 kind → 区分：N\\n3\\n3：待機｜\\n1秒待つ\\n4\\n4：クリック｜\\n「登録する」を押す\\n'));
  assert.deepEqual([(await act()).boxes, (await act()).focus], [[], 'webSheet']);
  const starts = await look(scope, '2-confirm-one-row');
  await act('click', 'webStart');
  await says('目印の文字を確認しました');
  await until(async () => (await act()).back.join() === offered.join(), 'the way back was not asked for');
  assert((await act()).seen.includes('webReturn'), 'the question is not on screen: ' + (await act()).size);
  await look(scope, '3-way-back');
  await act('click', 'webReturnPress');
  await until(() => page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')), 'choosing the way back did not start');
  const { returnText, back } = await act();
  assert.match(returnText, /^Webページの中の「続けて登録」「一覧へ戻る」などを、クリックしてください。/);
  assert.deepEqual(back, ['対象選択を取り消す']);
  await look(scope, '4-way-back-choosing');
  await act('click', 'webReturnCancel');
  await until(async () => (await act()).back.join() === offered.join(), 'giving up did not bring the question back');
  await act('click', 'webReturnOpen');
  await says('最初の対象が見つかりました');
  // The button is gone: the row ends on the way.
  await page.evaluate(() => document.querySelector('form button').remove());
  await run('one');
  await says('2行目の手順4で止まりました：対象が見つかりません');
  assert((await act()).seen.includes('webOutcome'), 'the result is not on screen: ' + (await act()).size);
  await act('steps');
  assert.match((await act()).result, /^この行：要確認 \d+:\d+\n+手順4：対象が見つかりません。\n+全体：成功1・要確認1・未実行2$/);
  assert((await act()).seen.includes('webRowResult'), 'the row is not on screen: ' + (await act()).size);
  const answers = await look(scope, '5b-edit-with-a-result');
  await act('click', 'webSeeResult');
  apart(starts, answers, 'この行をやり直す');
  apart(starts, await look(scope, '5-needs-a-look'), '登録されていない');
  await act('click', 'webRowPrev');
  await page.reload();
  await until(async () => allHere(await act()), 'the targets were not found again');
  // All four boxes, each off, and nothing that must be chosen.
  const shown = await prepare('all'), state = await act();
  assert.match(shown, /実行する行：1件（3行目から）\n飛ばす行\n値が欄に合わない行：1件（4行目）。[^\n]*\n成功の行：1件（1行目）\n要確認の行：1件（2行目）\n[^]*A列 name → 氏名：（空欄：欄を空にします）/);
  assert.deepEqual([state.boxes, state.start], [['webPause', 'webBlank', 'webOnward', 'webAgain'], true]);
  await look(scope, '6-confirm-all-rows');
  await act('configure', { webBlank: true, webAgain: true });
  assert.match((await act()).preview, /実行する行：3件（1行目から）/);
  await act('press', 'leave');
  await says('手順の画面に戻りました');
  assert.deepEqual(names(), sent(['LOOK-1']));
  console.log('COMBO_WEB_LOOK_PASS: steps with their values, the result, the boxes and the way back; nothing runs over at 280 and 360 px');
}

// What the result of a run asks and offers (#94): every way on runs the right row, and each row is sent once.
export async function verifyCombinedAnswers(scope) {
  const { act, choose, until, open, view, panelUrl, sendFixture } = scope;
  // Rows named BAD- are refused by the page while it is told to: it empties the field, and nothing is sent.
  const begin = async rows => {
    const from = sendFixture.accepted().length, page = await open('依頼番号\n' + rows.join('\n') + '\n');
    await page.evaluate(() => {
      window.refuse = true;
      document.getElementById('case').addEventListener('input', event => { if (window.refuse && event.target.value.startsWith('BAD-')) event.target.value = ''; });
    });
    await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#case', 1);
    await choose(page, { index: 1, kind: 'click' }, '#submit', 2);
    return { page, received: () => sendFixture.accepted().slice(from), ...tools({ ...scope, page }) };
  };
  const answer = async (name, row) => {
    await act('answer', { name, row });
    await until(async () => (await act()).start, 'the row did not pass the check: ' + name);
    return (await act()).preview;
  };
  const rests = async ({ page, received }, rows) => {
    await page.waitForTimeout(800);
    assert.deepEqual(received(), rows);
  };

  // Stopped before the button: not registered. Done again, or left out.
  for (const [name, preview, rows] of [['unregistered', '実行する行：3件（2行目から）', ['A-1', 'BAD-2', 'A-3', 'A-4']], ['pass', '実行する行：2件（3行目から）', ['A-1', 'A-3', 'A-4']]]) {
    const at = await begin(['A-1', 'BAD-2', 'A-3', 'A-4']);
    await at.run('all');
    await at.says('2行目の手順1で止まりました');
    const { outcome, told } = await act();
    assert.deepEqual([outcome.title, outcome.ask, told], ['2行目「BAD-2」が登録されたか、ページで確認してください', '「BAD-2」は、ページで登録されていましたか', true]);
    assert.match(outcome.text, /「架空登録」は、まだ押していません。/);
    assert.deepEqual(outcome.answers, ['登録されていた／次の行から続ける', '登録されていない／2行目からやり直す', '登録しないまま、次の行へ進む／この行は「要確認」のまま残る', '手順を修正する']);
    if (name === 'pass') await look(scope, '14-result-asks');
    await at.page.evaluate(() => { window.refuse = false; });
    assert((await answer(name)).includes(preview));
    await rests(at, ['A-1']); // The confirmation sends nothing.
    // The second press of a double click does not start it.
    const press = detail => view.evaluate(({ url, detail }) => {
      const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url);
      side.document.getElementById('webStart').dispatchEvent(new side.MouseEvent('click', { bubbles: true, detail }));
    }, { url: panelUrl(), detail });
    await press(2);
    await rests(at, ['A-1']);
    assert.equal((await act()).screen, 'confirm');
    await press(1);
    await at.says('最後の行まで終わりました');
    await rests(at, rows);
  }

  // The button was pressed and the text of a success did not come: it was registered.
  const sentOnce = await begin(['A-1', 'NG-2', 'A-3']);
  await act('configure', { webMark: '受付', webMarkSeconds: '3' });
  await sentOnce.run('all');
  await until(async () => (await act()).run?.steps[1] === 'now：登録の結果を待っています', 'the wait is not told at the step');
  assert.deepEqual([(await act()).run.steps[0], (await act()).run.title], ['done', '2行目「NG-2」を実行中']);
  await look(scope, '15-run-waiting');
  await sentOnce.says('2行目の手順2で止まりました：目印の文字が出ませんでした');
  assert.match((await act()).outcome.text, /「架空登録」は、押しました。/);
  await answer('registered');
  await act('click', 'webStart');
  await sentOnce.says('最後の行まで終わりました');
  await rests(sentOnce, ['A-1', 'NG-2', 'A-3']);
  assert.equal((await act()).outcome.title, '2行目が登録されたか、ページで確認してください', 'the answer is not kept as a result');

  // One row after another, the second first. The next one is never the row in view that is done.
  const one = await begin(['A-1', 'A-2', 'A-3', 'A-4']);
  await act('click', 'webRowNext');
  await one.run('one');
  await one.says('次の行へ進みました');
  await until(async () => (await act()).outcome.answers.length, 'nothing is offered');
  await act('click', 'webRowPrev');
  await act('click', 'webRowPrev');
  await one.run('one');
  await one.says('次の行へ進みました');
  await until(async () => (await act()).outcome.answers.length, 'nothing is offered');
  const tried = (await act()).outcome;
  assert.deepEqual([tried.title, tried.answers], ['1行目「A-1」を実行しました', ['最後まで実行（3行目から）', '次の1行を試す', '手順を修正する']]);
  await look(scope, '16-result-one-row');
  assert((await answer('another')).includes('実行する行：3行目だけ'));
  await act('click', 'webStart');
  await one.says('次の行へ進みました');
  await until(async () => (await act()).outcome.answers.length, 'nothing is offered');
  assert((await answer('rest', 4)).includes('実行する行：1件（4行目から）'));
  await act('click', 'webStart');
  await one.says('最後の行まで終わりました');
  await rests(one, ['A-2', 'A-1', 'A-3', 'A-4']);
  await look(scope, '17-result-end');

  // Nothing was entered: the row is not left out by going on. Then the last row, with nothing after it.
  const last = await begin(['A-1', 'BAD-2']);
  await last.page.evaluate(() => document.getElementById('practice').addEventListener('submit', () => { document.getElementById('case').disabled = true; }, { once: true }));
  await last.run('all');
  await last.says('2行目の'); // 10 seconds without the field.
  assert.match((await act()).outcome.text, /何も入力していません。/);
  assert.deepEqual((await act()).outcome.answers, ['2行目から続ける', '手順を修正する']);
  await look(scope, '18-result-nothing-entered');
  await last.page.evaluate(() => { document.getElementById('case').disabled = false; });
  assert((await answer('goOn', 2)).includes('実行する行：1件（2行目から）'));
  const starts = await look(scope, '20-confirm-last-row');
  await act('click', 'webStart');
  await last.says('2行目の手順1で止まりました');
  assert.deepEqual((await act()).outcome.answers, ['登録されていた／終わる', '登録されていない／この行をやり直す', '手順を修正する']);
  apart(starts, await look(scope, '21-result-last-row'), '登録されていない');
  await act('answer', { name: 'registered' });
  assert.equal((await act()).screen, 'edit');
  await rests(last, ['A-1']);
  console.log('COMBO_WEB_ANSWERS_PASS: each answer and each way on runs its own row after the check; no row is sent twice, none is left out silently');
}

// Choosing in the list sends the form to the same page at once.
export async function verifyCombinedSelfReload(scope) {
  const { page, act, until, sendFixture, site } = scope, { says, names, run, setup } = tools(scope);
  await setup();
  await run('one');
  await says('次の行へ進みました');
  assert.equal(path(page), '/entry-done');
  assert.deepEqual(names(), ['/depend LOAD-1', '/entry-done LOAD-1']);
  assert.match(sendFixture.posts().at(-1)[1], /kind=N/);
  // This one forgets the name.
  await page.goto(site + '/depend-lost');
  await until(async () => allHere(await act()), 'the targets were not found again');
  await run('one');
  await says('2行目の手順2で止まりました：ページが読み込み直され、入力した値が残っていません');
  await page.waitForTimeout(1000);
  assert.deepEqual(names().slice(2), ['/depend-lost LOAD-2'], 'nothing is typed again and nothing is sent');
  assert.equal(await page.locator('#name').inputValue(), '');
  assert.match((await act()).result, /全体：実行済み（未確認）1・要確認1$/);
  console.log('COMBO_WEB_SELF_RELOAD_PASS: goes on where the page kept the values, stops where it did not');
}

// The longest table, 2000 rows with its header; nearly all rows are passed over at once.
export async function verifyCombinedLongTable(scope) {
  const { page, act, choose, until } = scope, { says, run } = tools(scope);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#kind', 1);
  await run('all');
  await says('最後の行まで終わりました。実行済み（未確認）2件・飛ばした1997件。');
  await act('click', 'webTable');
  const last = await tableAct(scope, 'states');
  assert.equal(last.states.at(-1), '実行済み（未確認）');
  assert.match(last.unsaved, /まだ保存していません/);
  const { ms, states } = await tableAct(scope, 'pages', 100);
  assert.deepEqual(states.filter(state => state !== '飛ばした'), []);
  assert(ms < 5000, 'the table is slow with 2000 results: ' + ms);
  // Another table: the results that were not saved are told in the question that is there already.
  await act('csv', 'kind\nN\n');
  await until(async () => (await tableAct(scope, 'states')).question.startsWith('保存していない実行結果は消えます。'), 'the loss was not told');
  await act('back');
  assert.match((await act()).result, /飛ばした1997$/, 'nothing changes before the answer');
  console.log('COMBO_WEB_LONG_TABLE_PASS: 1999 rows and a header, with a result each; 100 pages of the table in ' + Math.round(ms) + ' ms');
}

// Empty cells keep what the fields hold, also in the first step.
export async function verifyCombinedBlankCells(scope) {
  const { page, act, until, sendFixture } = scope, { says, prepare, setup } = tools(scope), from = sendFixture.posts().length;
  await setup();
  assert.match(await prepare('all'), /実行する行：1件（2行目から）\n[^]*値が欄に合わない行：1件（1行目）/);
  await act('configure', { webBlank: true });
  assert.match((await act()).preview, /実行する行：2件（1行目から）\n[^]*：（空欄：入力しません。元の値を残します）/);
  await act('configure', { webSpeed: 'normal' }); // Slow enough to be seen.
  await act('click', 'webStart');
  await until(async () => { const { run } = await act(); return run?.title.startsWith('2行目') && run.steps[0] === 'done：入力なし' && run.steps[1].startsWith('now'); }, 'an empty cell that is left alone is not told at its step');
  await says('最後の行まで終わりました。実行済み（未確認）2件。');
  await page.waitForTimeout(1000);
  assert.deepEqual(sendFixture.posts().slice(from), [['/edit', 'name=EDIT-1&kind=S'], ['/edit', 'name=FORMER&kind=N']]);
  console.log('COMBO_WEB_BLANK_PASS: the fields of empty cells keep their values and are sent with them');
}

// Every kind of field in one form, sent row after row (#51 C-1a). The page logs each change it hears of.
export const fieldsCsv = 'メール,電話,数量,希望日,検索語,参考URL,同意,連絡,便,地域,部署\n' +
  'one@example.invalid,03-0000-0001,"1,000",2026/1/5,りんご,https://one.example.invalid/a,1,はい,急ぎ,東日本,営業\n' +
  'two@example.invalid,03-0000-0002,２５,2026年12月19日,みかん,https://two.example.invalid/,0,いいえ,標準,西日本,20\n' +
  'bad@example.invalid,03-0000-0003,3,1/5/2026,なし,https://bad.example.invalid/,1,はい,標準,東日本,営業\n' +
  'last@example.invalid,,,,,,○,,急ぎ,西日本,総務\n';
export async function verifyRadioWords(scope) {
  const {page,choose,act,view,panelUrl,sendFixture,until}=scope;
  const from=sendFixture.posts().length;
  await choose(page,{index:0,kind:'fill',column:'A'},'#word',1);
  await choose(page,{index:1,kind:'fill',column:'B'},'label.card:nth-of-type(2)',2);
  const panel=mode=>view.evaluate(([url,mode])=>{
    const side=chrome.extension.getViews().find(x=>x!==window && x.location.href===url);
    const doc=side.document, editor=()=>doc.querySelector('.word-editor');
    if (mode==='enable') {
      if (!editor()) doc.querySelectorAll('[data-workflow-selected]')[1].click();
      editor().querySelector('input').click();
    }
    if (mode==='map') {
      const select=editor().querySelector('[aria-label="Fの対応"]');
      select.value=[...select.options].find(x=>x.textContent==='候補：急ぎ').value;
      select.dispatchEvent(new side.Event('change',{bubbles:true}));
    }
    if (mode==='close') doc.querySelectorAll('[data-workflow-selected]')[1].click();
    if (mode==='show'||mode==='hide') {
      const d=doc.querySelector('#webPreview details');
      d.open=true;
      d.querySelector('details').open=mode==='show';
    }
    if (mode==='preview') return doc.querySelector('#webPreview').textContent;
    return [...doc.querySelectorAll('.word-editor select')].map(x=>x.selectedOptions[0]?.textContent);
  },[panelUrl(),mode]);
  await panel('enable');
  await until(async()=>(await panel())[1]==='候補：標準','missing radio options');
  assert.deepEqual(await panel(),['未選択','候補：標準','未選択']);
  await panel('map');
  await until(async()=>(await panel())[2]==='候補：急ぎ','manual radio');
  await look(scope,'122-radio');
  assert.deepEqual(await panel('close'),[]);
  const [saved]=await savedPlans(scope);
  assert.equal(saved.steps[1].mapping.kind,'radio');
  assert(!/急ぎ|標準|不明/.test(JSON.stringify(saved)));
  await choose(page,{index:2,kind:'click'},'#send',3);
  await act('configure',{webMark:'受付番号'});
  const {prepare,says}=tools(scope);
  assert(!(await prepare('all')).includes('急ぎ'));
  await panel('show');
  await until(async()=>(await panel('preview')).includes('急ぎ'),'reopen option');
  await panel('hide');
  await until(async()=>!(await panel('preview')).includes('急ぎ'),'clear option');
  await act('click','webStart');
  await says('最後の行まで終わりました。成功2件・飛ばした1件。');
  assert.deepEqual(sendFixture.posts().slice(from).map(([,body])=>{
    const {word,plan}=Object.fromEntries(new URLSearchParams(body));
    return [word,plan];
  }),[['B','normal'],['C','fast']]);
  console.log('COMBO_RADIO_MAPPING_PASS');
}
export async function verifyCheckboxWords(scope) {
  const {page,choose,act,view,panelUrl,sendFixture,until}=scope;
  const from=sendFixture.posts().length;
  await choose(page,{index:0,kind:'fill',column:'A'},'#word',1);
  await choose(page,{index:1,kind:'fill',column:'B'},'#agree',2);
  const set=mode=>view.evaluate(([url,mode])=>{
    const side=chrome.extension.getViews().find(x=>x!==window && x.location.href===url);
    const doc=side.document, editor=()=>doc.querySelector('.word-editor');
    if (!editor()) doc.querySelectorAll('[data-workflow-selected]')[1].click();
    if (mode==='enable') editor().querySelector('input').click();
    const blank=()=>editor().querySelectorAll('input')[1];
    if (mode==='blank') blank().click();
    if (mode==='skip') {
      const select=editor().querySelector('[aria-label="除外の対応"]');
      select.value='skip';
      select.dispatchEvent(new side.Event('change',{bubbles:true}));
    }
    return [...editor().querySelectorAll('select')].map(x=>x.selectedOptions[0].textContent);
  },[panelUrl(),mode]);
  assert.deepEqual(await set('enable'),['未選択','オン','未選択','オフ','オフ']);
  assert.equal((await set('blank')).at(-1),'入力しない');
  assert.equal((await set('blank')).at(-1),'オフ');
  assert.equal((await set('skip'))[2],'行を飛ばす');
  const [saved]=await savedPlans(scope);
  assert.equal(saved.version,4);
  assert(!/あり|なし|除外|不明/.test(JSON.stringify(saved.steps[1].mapping)));
  await look(scope,'122-words');
  await choose(page,{index:2,kind:'click'},'#send',3);
  await act('configure',{webMark:'受付番号'});
  const {prepare,says}=tools(scope);
  const preview=await prepare('all');
  for (const label of ['未選択','行を飛ばす','対応を見直す','空欄の扱い','オン（表：あり）']) assert(preview.includes(label),preview);
  assert(!(await act()).boxes.includes('webBlank'));
  await view.evaluate(url=>{
    const doc=chrome.extension.getViews().find(x=>x!==window && x.location.href===url).document;
    [...doc.querySelectorAll('#webPreview button')].find(x=>x.textContent==='手順に戻る').click();
  },panelUrl());
  await until(()=>view.evaluate(url=>{
    const doc=chrome.extension.getViews().find(x=>x!==window && x.location.href===url).document;
    return doc.activeElement===doc.querySelectorAll('.word-editor input')[1];
  },panelUrl()),'blank setting did not regain focus');
  await prepare('all');
  await act('click','webStart');
  await says('最後の行まで終わりました。成功3件・飛ばした2件。');
  assert.deepEqual(sendFixture.posts().slice(from).map(([,body])=>{
    const {word,agree}=Object.fromEntries(new URLSearchParams(body));
    return [word,agree];
  }),[['B','1'],['D','0'],['E','0']]);
  await until(async()=>/対応を見直す/.test((await act()).outcome?.more),'missing correction');
  console.log('COMBO_CHECKBOX_MAPPING_PASS');
}
export async function verifyCombinedFields(scope) {
  const { page, act, choose, until, sendFixture } = scope, { says, prepare } = tools(scope), from = sendFixture.posts().length;
  const targets = ['#mail', '#tel', '[name=count]', '#day', '#word', '#site', '#agree', 'label.switch', 'label.card:nth-of-type(2)', '#west', '#dept'];
  for (const [index, selector] of targets.entries()) {
    if (selector === '#west') {
      // Another button of the group that was chosen for the step before: not for a second step.
      await act('step', { index, kind: 'fill', column: 'J' });
      await act('pick');
      await until(() => page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')), 'choosing did not start');
      const box = await page.locator('label.card').first().boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await says('もう選んであります');
    }
    await choose(page, { index, kind: 'fill', column: String.fromCharCode(65 + index) }, selector, index + 1, selector === 'label.switch');
  }
  await choose(page, { index: 11, kind: 'click' }, '#send', 12);
  const untouched = await page.evaluate(() => [window.changes, [...document.querySelectorAll('input:checked')].map(el => el.id)]);
  assert.deepEqual(untouched, [[], ['normal']], 'choosing must not press anything');
  const list = (await act()).spoken.join('\n');
  for (const name of ['メール欄「メール」', '電話番号欄「電話」', '数値欄「数量」', '日付欄「希望日」', '検索欄「検索語」', 'URL欄「参考URL」', 'チェックボックス「同意する」',
    'チェックボックス「連絡を受け取る」', 'ラジオボタン「配送」', 'ラジオボタン「地域」', '選択肢「部署」']) assert(list.includes(name), name + ' / ' + list);
  await act('configure', { webMark: '受付番号', webMarkSeconds: '20' });
  const shown = await prepare('all');
  for (const line of ['数量：1000（「1,000」を欄の形式に変換します）', '希望日：2026-01-05（「2026/1/5」を欄の形式に変換します）', '同意する：オンにする', '配送：急ぎ（表示文字で選びます）',
    '部署：営業（表示文字で選びます）', '最大20秒待ちます', '値が欄に合わない行：1件（3行目）']) assert(shown.includes(line), line + ' / ' + shown);
  await look(scope, '7-confirm-fields');
  await act('click', 'webStart');
  await until(async () => /^登録の結果を待っています。「受付番号」が出れば次へ進みます。あと最大\d+秒$/.test((await act()).wait), 'the wait was not shown');
  await look(scope, '8-waiting-for-the-text');
  await says('最後の行まで終わりました。成功3件・飛ばした1件。');
  await until(async () => (await act()).outcome?.answers.length, 'the result did not follow the run');
  assert.match((await act()).outcome.more, /！ 飛ばした行（1件）\n+3行目　飛ばした：手順4の値が欄に合いません\n+次の実行に向けて\n+[^]*表の3行目を開く ›\n+成功した行（3件）/);
  await look(scope, '19-result-end-skipped');
  assert.equal((await act()).wait, '');
  await page.waitForTimeout(1000);
  const posts = sendFixture.posts().slice(from);
  const row = (mail, tel, count, day, word, site, agree, news, plan, area, dept, changes) => ({ mail, tel, count, day, word, site, agree, news, plan, area, dept, changes });
  assert.deepEqual(posts.map(([path, body]) => [path, Object.fromEntries(new URLSearchParams(body))]), [
    row('one@example.invalid', '03-0000-0001', '1000', '2026-01-05', 'りんご', 'https://one.example.invalid/a', '1', 'on', 'fast', 'e', '10',
      'mail tel count day word site agree news fast east dept'),
    row('two@example.invalid', '03-0000-0002', '25', '2026-12-19', 'みかん', 'https://two.example.invalid/', '0', undefined, 'normal', 'w', '20',
      'mail tel count day word site west dept'),
    row('last@example.invalid', '', '', '', '', '', '1', undefined, 'fast', 'w', '20', 'mail tel count day word site agree fast west dept'),
  ].map(sent => ['/fields', JSON.parse(JSON.stringify(sent))]), 'each row is sent exactly once, with every change made once');
  console.log('COMBO_WEB_FIELDS_PASS: eleven kinds of fields, hidden boxes behind their labels, four rows; each sent once, the bad one passed over');
}

// Fields without an id or name in an old table layout, and ids that change with every load (#51 C-1b).
export const oldCsv = '氏名,区分,電話1,電話2,メール,郵便,配送,備考\nOLD-1,N,03,0001,TRUE,FALSE,急ぎ,memo-1\n' +
  'OLD-2,南,06,0002,false,True,標準,memo-2\nOLD-3,S,052,0003,1,はい,急ぎ,\nOLD-4,N,011,0004,0,0,標準,memo-4\n';
export async function verifyCombinedOldForm(scope) {
  const { page, act, choose, until, sendFixture } = scope, { says, prepare, run } = tools(scope), from = sendFixture.posts().length;
  const posts = () => sendFixture.posts().slice(from).map(([path, body]) => path + ' ' + new URLSearchParams(body).get('all'));
  for (const [index, name] of [...'abcdefgi'].entries()) await choose(page, { index, kind: 'fill', column: String.fromCharCode(65 + index) }, '.main .' + name, index + 1);
  await choose(page, { index: 8, kind: 'click' }, '.main [type=submit]', 9);
  const { shown: seen, spoken: list } = await act();
  for (const [at, text] of [[0, '入力欄「氏名※」'], [1, '選択肢「区分」'], [4, 'チェックボックス「メール」'], [5, 'チェックボックス「郵便」'], [7, '複数行入力欄「備考」']]) assert(list[at].includes(text), text + ' / ' + list[at]);
  for (const [words, said] of [[seen, /（位置で探します）$/], [list, /｜.*（位置で探します）/]])
    assert.deepEqual(words.map((step, i) => said.test(step) ? i + 1 : 0).filter(Boolean), [3, 4], 'only the two parts of the phone number');
  const shown = await prepare('one');
  assert.match(shown, /注意\n[^]*位置だけで探す対象：手順3、4。/);
  assert.match(shown, /ラジオボタン：急ぎ（表示文字で選びます）/);
  await look(scope, '9-confirm-by-place');
  await act('click', 'webStart');
  await says('次の行へ進みました');
  await run('all');
  await says('最後の行まで終わりました。実行済み（未確認）3件。');
  await page.waitForTimeout(1000);
  assert.deepEqual(posts(), ['OLD-1|N|03|0001|1|0|0|1|memo-1', 'OLD-2|S|06|0002|0|1|1|0|memo-2', 'OLD-3|S|052|0003|1|1|0|1|', 'OLD-4|N|011|0004|0|0|1|0|memo-4'].map(x => '/old ' + x),
    'each row is sent exactly once, every value in its own field');
  console.log('COMBO_WEB_OLD_FORM_PASS: a form in tables without ids and names; four rows, each sent once with the values in the right fields');

  // While the row is filled the page adds a field. The fields that only their place tells are not written.
  await page.evaluate(() => document.querySelector('.main .a').addEventListener('change', () => {
    document.querySelector('.main tr:nth-child(3)').insertAdjacentHTML('beforebegin', '<tr><td>携帯</td><td colspan="3"><input class="new"></td></tr>');
  }));
  await prepare('one');
  await act('click', 'webStart');
  await says('4行目の手順3で止まりました：対象が見つかりません');
  assert.deepEqual(await page.evaluate(() => ['a', 'b', 'new', 'c', 'd', 'i'].map(name => document.querySelector('.main .' + name).value)), ['OLD-4', 'N', '', '', '', '']);
  assert.equal(await page.locator('[name=q]').inputValue(), '');
  assert.equal(posts().length, 4, 'nothing is sent');
  assert.match((await act()).result, /^この行：要確認/);
  await until(async () => (await act()).shown[2].includes('このページにはありません'), 'the list does not tell that the place is gone');
  assert.match((await act()).spoken[2], /｜.*このページにはありません/);
  console.log('COMBO_WEB_PLACE_PASS: a field that comes up while the row runs stops it; nothing is written to a moved place and nothing is sent');

  // Thousands of fields: how long the page is held up while a target is looked for in it.
  await page.reload();
  await page.evaluate(() => {
    const rows = Array.from({ length: 3000 }, (_, i) => '<tr><td>明細' + i + '</td><td><input></td><td>数量' + i + '</td><td><input></td></tr>').join('');
    document.body.insertAdjacentHTML('beforeend', '<form><table>' + rows + '</table></form>');
    window.held = [];
    new PerformanceObserver(list => window.held.push(...list.getEntries().map(x => x.duration))).observe({ type: 'longtask' });
  });
  await page.waitForTimeout(1500); // Laid out.
  // Chosen again here, so that the whole page is compared for its place: that takes the longest.
  await page.evaluate(() => { window.held = []; });
  await act('step', { index: 2, kind: 'fill', column: 'C' });
  await act('pick');
  await until(() => page.evaluate(() => [...document.documentElement.children].some(node => node.style?.cursor === 'crosshair')), 'choosing did not start');
  const box = await page.locator('.main .c').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until(async () => { const { shown, spoken } = await act(); return !(shown[2] + spoken[2]).includes('このページにはありません'); }, 'the target was not chosen again');
  await page.waitForTimeout(3000); // Looks by itself twice a second.
  const held = await page.evaluate(() => window.held.map(Math.round));
  console.log('COMBO_WEB_MANY_FIELDS: 6009 fields; the page was held up for (ms, where over 50): ' + held.join(' '));
  assert(held.every(ms => ms < 1000), 'looking for the targets holds up the page: ' + held);
}

export const shiftCsv = '氏名,番号,東,西,配送\nSHIFT-1,A1,TRUE,FALSE,急ぎ\nSHIFT-2,A2,,1,標準\nSHIFT-3,A3,○,○,急ぎ\n';
export async function verifyCombinedShiftingIds(scope) {
  const { page, act, choose, sendFixture } = scope, { says, run } = tools(scope), from = sendFixture.posts().length;
  for (const [index, selector] of ['[name=name]', '.b', '[value=east]', '[value=west]', '[name=way][value="2"]'].entries())
    await choose(page, { index, kind: 'fill', column: String.fromCharCode(65 + index) }, selector, index + 1);
  await choose(page, { index: 5, kind: 'click' }, '.main button', 6);
  const id = await page.locator('.b').getAttribute('id');
  await page.reload();
  assert.notEqual(await page.locator('.b').getAttribute('id'), id);
  assert.doesNotMatch(await run('all'), /位置だけで/);
  await says('最後の行まで終わりました。実行済み（未確認）3件。');
  await page.waitForTimeout(1000);
  assert.deepEqual(sendFixture.posts().slice(from).map(([path, body]) => [path, [...new URLSearchParams(body)].map(x => x.join('=')).join('&')]), [
    'name=SHIFT-1&opt=east&way=2&code=A1', 'name=SHIFT-2&opt=west&way=1&code=A2', 'name=SHIFT-3&opt=east&opt=west&way=2&code=A3'].map(x => ['/shift', x]), 'each row exactly once');
  console.log('COMBO_WEB_SHIFTING_IDS_PASS: every id is new with each load; three rows, each sent once with the right values');
}

// Ids that are numbers, and a field more before the chosen ones (#138): what is typed goes into no other field.
export async function verifyCombinedPassedOnIds(scope) {
  const { page, act, choose } = scope, { says, run } = tools(scope);
  const show = names => page.evaluate(names => {
    document.getElementById('numbered')?.remove();
    const form = document.body.appendChild(document.createElement('form'));
    form.id = 'numbered';
    for (const [at, name] of names.entries()) {
      const line = form.appendChild(document.createElement('p')), label = line.appendChild(document.createElement('label')), field = line.appendChild(document.createElement('input'));
      [label.textContent, label.htmlFor, field.id] = [name, 'f' + (at + 1), 'f' + (at + 1)];
    }
    document.getElementById('f1').scrollIntoView({ block: 'center' });
  }, names);
  const typed = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#numbered p')].map(line => [line.firstChild.textContent, line.lastChild.value])));
  await show(['氏名', '住所']);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#f1', 1);
  await choose(page, { index: 1, kind: 'fill', column: 'B' }, '#f2', 2);
  // Other words only: it is told, and typed into the same fields.
  await show(['氏名（必須）', '住所']);
  assert.match(await run('one'), /欄の名前が、選んだ時と違う手順：手順1。/);
  await says('次の行へ進みました');
  assert.deepEqual(await typed(), { '氏名（必須）': 'NAME-1', 住所: 'PLACE-1' });
  // Only the later one is another field now: the row stops at it.
  await show(['氏名', '電話', '住所']);
  assert.match(await run('one'), /このページでは欄がずれている手順：手順2。/);
  await says('手順2で止まりました：欄の名前が選んだときと違い');
  assert.deepEqual(await typed(), { 氏名: 'NAME-2', 電話: '', 住所: '' });
  // The first one too: refused before anything is typed.
  await show(['会員番号', '氏名', '住所']);
  await act('press', 'again');
  await says('不備が見つかりました');
  assert.match((await act()).problem, /欄の名前が選んだときと違い、選んだときの名前の欄がほかにあります/);
  assert.deepEqual(await typed(), { 会員番号: '', 氏名: '', 住所: '' });
  // Each step is chosen again, from the first one on.
  await choose(page, { index: 0 }, '#f2', 2);
  await choose(page, { index: 1 }, '#f3', 2);
  await run('again');
  await says('次の行へ進みました');
  const values = await typed();
  assert.equal(values.会員番号, '');
  assert.match([values.氏名, values.住所].join(), /^NAME-(\d),PLACE-\1$/);
  // A table where the name of the article comes once its code is typed: the next row is not taken for the one that was chosen.
  await page.evaluate(() => {
    document.getElementById('numbered').innerHTML = '<table><tr><td>コード</td><td>商品名</td><td>数量</td></tr>' + [1, 2].map(n =>
      '<tr><td><input id="c' + n + '" name="c' + n + '"></td><td></td><td><input id="q' + n + '" name="q' + n + '"></td></tr>').join('') + '</table>';
    document.getElementById('c1').addEventListener('change', event => { event.target.closest('tr').cells[1].textContent = '架空の品'; });
  });
  await choose(page, { index: 0 }, '#c1', 2);
  await choose(page, { index: 1 }, '#q1', 2);
  await run('one');
  await says('最後の行まで終わりました');
  const cells = await page.evaluate(() => [...document.querySelectorAll('#numbered td')].slice(3).map(cell => cell.querySelector('input')?.value ?? cell.textContent));
  assert.match(cells.join(), /^NAME-(\d),架空の品,PLACE-\1,,,$/);
  console.log('COMBO_WEB_PASSED_ON_IDS_PASS: other words are told, a field that got the id of a chosen one is never typed into, the steps can be chosen again, and a row whose words come while it is filled goes on');
}

// Saved steps (#51 C-2): they open with the panel, with another order of the columns, and from a file.
const savedPlans = ({ view }) => view.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('csvbroin.web-plan.')).map(key => JSON.parse(localStorage.getItem(key)).plan));
export async function verifyCombinedSharedColumns(scope) {
  const { act, choose, reopen, until, view, site } = scope, { prepare, says } = tools(scope);
  const csv = '品名,メモ,担当,共通\nSAMPLE-A,SAMPLE-B,SAMPLE-C,SAMPLE-D\n';
  let page = await reopen(csv);
  const reopenSaved = async (seed = csv) => {
    // Opening a saved plan locks the data button until target lookup completes.
    page = await reopen(null, true);
    await says('対象はすべて見つかりました');
    await act('csv', seed);
    await until(async () => (await act()).data.includes('表を作成'), 'the shared-column CSV did not load');
    await act('back');
  };
  const keepOnTable = async seed => {
    await act('csv', seed);
    await until(async () => Boolean((await act()).ask), 'keeping the assignments was not offered');
    await act('click', 'webReplaceKeep');
    await until(async () => (await act()).data.includes('表を作成'), 'the replacement CSV did not load');
    await act('back');
  };
  const importSaved = async file => {
    await savedAct(scope, 'import', file);
    await until(async () => (await savedAct(scope, 'state')).note.includes('1件の手順セットを読み込みました。'), 'saved JSON was not read');
    await savedAct(scope, 'press', 'savedUse');
    await says('対象はすべて見つかりました');
  };
  const seedSaved = plan => view.evaluate(plan => {
    localStorage.clear();
    localStorage.setItem('csvbroin.web-plan.legacy', JSON.stringify({ used: 1, plan }));
  }, plan);
  const pick = (index, selector, count, kind = 'fill') => choose(page, { index, kind }, selector, count);
  for (const [index, id] of ['item', 'note', 'owner', 'copy'].entries()) await pick(index, '#' + id, index + 1);
  await act('column', { index: 1, column: 'D' });
  await act('insert', { after: 2, kind: 'scroll' });
  await pick(2, '#view-point', 5, 'scroll');
  const assertSaved = async (ids, columns) => {
    const [plan] = await savedPlans(scope);
    assert.deepEqual(plan.steps.map(step => step.target.id), ids);
    assert.deepEqual(plan.steps.map(step => step.column), columns);
  };
  const ids = ['item', 'note', 'view-point', 'owner', 'copy'];
  await assertSaved(ids, [1, 4, undefined, 3, 4]);
  const checkSharedPreview = text => {
    assert.match(text, /メモ：SAMPLE-D/);
    assert.match(text, /控え：SAMPLE-D/);
    assert(text.indexOf('メモ：') < text.indexOf('へ移動') && text.indexOf('へ移動') < text.indexOf('控え：'));
  };
  checkSharedPreview(await prepare('one'));
  await act('click', 'webStart');
  await says('指定した操作が終了しました');
  const inputs = () => page.evaluate(() => window.comboEvents.filter(([kind]) => kind === 'input').map(([, id]) => id));
  assert.deepEqual(await inputs(), ['item', 'note', 'owner', 'copy']);
  assert.deepEqual(await page.locator('#fictional input:not([type=password]), #note').evaluateAll(elements => elements.map(el => el.value)),
    ['SAMPLE-A', 'SAMPLE-D', 'SAMPLE-C', 'SAMPLE-D', '']);

  await reopenSaved();
  checkSharedPreview(await prepare('one'));
  await act('press', 'leave');
  await says('手順の画面に戻りました');
  const file = (await savedAct(scope, 'export')).text;
  await act('column', { index: 4, column: 'B' });
  await assertSaved(ids, [1, 4, undefined, 3, 2]);
  await pick(4, '#spare', 5);
  await until(async () => (await savedPlans(scope))[0].steps[4].target.id === 'spare', 'the replacement target was not saved');
  await assertSaved([...ids.slice(0, 4), 'spare'], [1, 4, undefined, 3, 2]);
  await act('column', { index: 4, column: 'D' });
  await assertSaved([...ids.slice(0, 4), 'spare'], [1, 4, undefined, 3, 4]);
  await act('delete');
  await assertSaved(ids.slice(0, 4), [1, 4, undefined, 3]);
  assert.match(await prepare('one'), /メモ：SAMPLE-D/);
  await act('press', 'leave');
  await says('手順の画面に戻りました');

  await savedAct(scope, 'press', 'savedDrop');
  await importSaved(file);
  await assertSaved(ids, [1, 4, undefined, 3, 4]);
  checkSharedPreview(await prepare('one'));
  await act('press', 'leave');
  await says('手順の画面に戻りました');

  await page.locator('#copy').evaluate(el => el.after(el.cloneNode()));
  await act('press', 'one');
  await until(async () => (await act()).problem.includes('手順5：対象が複数'), 'ambiguous target did not stop step 5');
  assert.equal((await act()).start, false);
  assert.deepEqual(await inputs(), []);
  await page.locator('#copy').last().evaluate(el => el.remove());
  await page.locator('#copy').evaluate(el => el.remove());
  const missing = await prepare('one');
  assert.match(missing, /あとで探す|あとのページ/);
  await act('click', 'webStart');
  await says('手順5で止まりました');
  assert.deepEqual(await inputs(), ['item', 'note', 'owner']);
  assert.deepEqual(await page.locator('#spare').inputValue(), '');

  // Version 1 could only save a distinct column per step. Seed that shape
  // directly to exercise compatibility independently of the current writer.
  const plan = { format: 'csvbroin-web-plan', version: 1, name: '従来の手順', origin: site, path: '/shared-fields',
    steps: [{ kind: 'fill', column: 2, header: 'メモ',
      target: { role: 'input', type: 'textarea', id: 'note', name: '', label: 0 } },
    { kind: 'fill', column: 1, header: '品名', target: { role: 'input', type: 'text', id: 'item', name: '', label: 0 } }],
    success: null, home: null };
  await seedSaved(plan);
  await reopenSaved();
  await assertSaved(['note', 'item'], [2, 1]);
  await savedAct(scope, 'press', 'savedDrop');
  const jsonOf = plan => JSON.stringify({ format: 'csvbroin-web-plans', version: 1, plans: [plan] });
  await importSaved(jsonOf(plan));
  await assertSaved(['note', 'item'], [2, 1]);
  const legacy = await prepare('one');
  assert.match(legacy, /メモ：SAMPLE-B[\s\S]*品名：SAMPLE-A/);
  await act('click', 'webStart');
  await says('指定した各行を転記');
  assert.deepEqual(await inputs(), ['note', 'item']);
  console.log('COMBO_WEB_SHARED_COLUMNS_PASS: insert in place, shared preview and writes, independent edit and deletion, save and JSON, missing and ambiguous targets, legacy storage and JSON');

  const renamed = '品名,追加見出し\nSAMPLE-A,SAMPLE-B\n';
  await reopenSaved(renamed);
  await act('column', { index: 1, column: 'B' });
  const checkFallback = async (column = 2) => {
    const shown = await prepare('one');
    assert.match(shown, /メモ：SAMPLE-B[\s\S]*品名：SAMPLE-B/);
    assert.match(shown, /列の番号で合わせました：手順1、2。/);
    assert.deepEqual((await savedPlans(scope))[0].steps.map(step=>[step.column,step.header]), [[column, 'メモ'], [column, 'メモ']]);
    await act('press', 'leave');
    await says('手順の画面に戻りました');
  };
  await checkFallback();
  const fallbackFile = (await savedAct(scope, 'export')).text;
  await reopenSaved(renamed);
  await checkFallback();
  await savedAct(scope, 'press', 'savedDrop');
  await importSaved(fallbackFile);
  await checkFallback();
  const swapped = '追加見出し,品名\nSAMPLE-B,SAMPLE-A\n';
  await keepOnTable(swapped);
  await checkFallback(1);
  await reopenSaved(swapped);
  await checkFallback(1);
  await reopenSaved('品名,追加見出し,メモ\nSAMPLE-A,SAMPLE-B,SAMPLE-MEMO\n');
  assert.match(await prepare('one'), /メモ：SAMPLE-MEMO[\s\S]*品名：SAMPLE-MEMO/);
  await act('press', 'leave');
  await says('手順の画面に戻りました');
  console.log('COMBO_WEB_SHARED_SAVED_FALLBACK_PASS: saved plan and JSON keep the shared source and show both fallback warnings until confirmed');

  const legacyUnassigned = { ...plan, name: '従来の未割り当て', steps: [
    { ...plan.steps[0], column: 2, header: 'A' }, { ...plan.steps[1], column: 4, header: 'C' },
    ...['owner', 'copy'].map(id => ({ ...plan.steps[1], column: null, header: 'B', target: { ...plan.steps[1].target, id } })),
  ] };
  const assertUnassigned = async () => {
    await assertSaved(['note', 'item', 'owner', 'copy'], [2, 4, null, null]);
    const state = await act();
    assert.match(state.workflowReason, /表の列が未選択の手順：3、4。/);
    assert.equal(state.count, 4);
    assert.equal(state.start, false);
    assert.deepEqual(await inputs(), []);
  };
  await seedSaved(legacyUnassigned);
  await reopenSaved('X,A,B,C\nSAMPLE-X,SAMPLE-A,SAMPLE-B,SAMPLE-C\n');
  await assertUnassigned();
  await savedAct(scope, 'press', 'savedDrop');
  await importSaved(jsonOf(legacyUnassigned));
  await assertUnassigned();
  console.log('COMBO_WEB_LEGACY_UNASSIGNED_PASS: old storage and JSON leave same-header steps unassigned, with their targets retained');

  for (const headers of [['共通', '共通'], ['旧メモ', '旧品名']]) {
    await seedSaved({ ...plan, name: '別々の列',
      steps: plan.steps.map((step, index) => ({ ...step, column: index + 1, header: headers[index] })) });
    await reopenSaved('一,二\nSAMPLE-A,SAMPLE-B\n');
    const conflicting = '二,三\nSAMPLE-B,SAMPLE-C\n';
    await keepOnTable(conflicting);
    const assertDistinct = async () => {
      await assertSaved(['note', 'item'], [null, 1]);
      assert.match((await act()).workflowReason, /表の列が未選択の手順：1。/);
    };
    await assertDistinct();
    const distinctFile = (await savedAct(scope, 'export')).text;
    await reopenSaved(conflicting);
    await assertDistinct();
    await savedAct(scope, 'press', 'savedDrop');
    await importSaved(distinctFile);
    await assertDistinct();
  }
  console.log('COMBO_WEB_FALLBACK_COLLISION_PASS: carrying a guessed column cannot restore a displaced step to that position');
}

// The marks on the page have the numbers of the steps, whatever is moved, added or deleted (#94). What is done goes by
// the steps: the right value into the right field, and the right button.
export async function verifyCombinedNumbers(scope) {
  const { choose, act, until, reopen } = scope, { run, prepare, says } = tools(scope);
  let { page } = scope;
  const log = () => page.evaluate(() => window.log), clear = () => page.evaluate(() => { window.log = []; document.querySelectorAll('input').forEach(el => { el.value = ''; }); });
  const marks = (expected, what) => expectPageMarks(page, until, expected, what);
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#a', 1);
  await choose(page, { index: 1, kind: 'fill', column: 'B' }, '#b', 2);
  await choose(page, { index: 2, kind: 'click' }, '#p', 3);
  await choose(page, { index: 3, kind: 'click' }, '#q', 4);
  await choose(page, { index: 4, kind: 'click' }, '#p', 5);
  await marks({ '#a': '1', '#b': '2', '#p': '3,5', '#q': '4' }, 'the numbers as chosen');
  await act('up', 1);
  await marks({ '#a': '2', '#b': '1', '#p': '3,5', '#q': '4' }, 'the numbers after moving a step up');
  await act('down', 2);
  await marks({ '#a': '2', '#b': '1', '#p': '4,5', '#q': '3' }, 'the numbers after moving a step down');
  await act('wait', { after: 2, mode: 'seconds', seconds: 1 });
  await marks({ '#a': '2', '#b': '1', '#p': '5,6', '#q': '4' }, 'the numbers after a wait was put in');
  await act('select', 4);
  assert.match((await act('open')).detail, /ページの「印5」が、選んだ対象です。/);
  await look(scope, '15-numbers');
  await page.reload();
  await marks({ '#a': '2', '#b': '1', '#p': '5,6', '#q': '4' }, 'the numbers after the page was loaded again');
  assert.doesNotMatch(await prepare('one'), /印/, 'the confirmation has the numbers of the steps only');
  await look(scope, '16-numbers-check');
  await act('click', 'webStart');
  await says('次の行へ進みました');
  assert.deepEqual(await log(), ['b=B-1', 'a=A-1', 'q', 'p', 'p']);
  await marks({ '#a': '2', '#b': '1', '#p': '5,6', '#q': '4' }, 'the numbers after a run');

  // Delete the first one, and choose another field for the one that is first now.
  await clear();
  await act('select', 0);
  await act('delete');
  await marks({ '#a': '1', '#p': '4,5', '#q': '3' }, 'the mark of a deleted step goes at once, the others move up');
  await choose(page, { index: 0, kind: 'fill' }, '#c', 4);
  await marks({ '#c': '1', '#p': '4,5', '#q': '3' }, 'the field chosen again has the number of its step');
  await run('one');
  await says('次の行へ進みました');
  assert.deepEqual(await log(), ['c=A-2', 'q', 'p', 'p']);
  console.log('COMBO_WEB_NUMBERS_PASS: moved, put in, deleted and chosen again: the marks have the numbers of the steps, each value and press goes where its step says');

  page = await reopen();
  await says('対象はすべて見つかりました。表を読み込むと、実行できます。');
  await marks({ '#c': '1', '#p': '4,5', '#q': '3' }, 'the numbers of the saved steps');
  await act('csv', 'a,b\nA-3,B-3\n');
  await until(async () => (await act()).data.includes('表を作成'), 'the table did not load');
  await act('back');
  await run('one');
  await says('最後の行まで終わりました');
  assert.deepEqual(await log(), ['c=A-3', 'q', 'p', 'p']);
  console.log('COMBO_WEB_NUMBERS_SAVED_PASS: saved steps are numbered by their order when they are opened again');
}

// One button in several click steps, with a field and a wait between them (#92).
export async function verifyCombinedRepeatedClicks(scope) {
  const { choose, act, until, reopen, view, panelUrl, shots } = scope, { run, prepare, says } = tools(scope);
  const csv = '品名\nREPEAT-1\nREPEAT-2\n';
  let { page } = scope;
  const added = () => page.evaluate(() => window.added);
  const marks = async () => (await readPageMarks(page)).map(mark => mark.mark + ' ' + mark.text).sort();
  await choose(page, { index: 0, kind: 'click' }, '#add', 1);
  await choose(page, { index: 1, kind: 'fill', column: 'A' }, '#item', 2);
  await choose(page, { index: 2, kind: 'click' }, '#add', 3);
  await act('wait', { mode: 'seconds', seconds: 1 });
  await choose(page, { index: 4, kind: 'click' }, '#add', 4);
  const both = ['1,3,5 印1・3・5', '2 印2'];
  await until(async () => (await marks()).join() === both.join(), 'one mark for the button with all its numbers');
  assert.deepEqual(await added(), [], 'choosing the same button again presses nothing');
  const list = (await act()).spoken;

  // The mark of the button lies over the field above it. What is typed there shows through.
  await page.locator('#item').fill('架空の長い品名が欄の右の端まで続く場合の見え方を確認する値');
  // The picking layer stays a moment after a choice.
  await until(() => page.evaluate(() => {
    const r = document.getElementById('item').getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id === 'item';
  }), 'the picking layer did not close');
  const over = await page.evaluate(() => {
    const field = document.getElementById('item'), f = field.getBoundingClientRect(), b = document.getElementById('add').getBoundingClientRect();
    const host = [...document.documentElement.children].find(node => node.hasAttribute('data-csvbroin-marks'));
    const badge = [...host.shadowRoot.querySelectorAll('[data-mark]')].find(box => box.dataset.mark === '1,3,5').firstChild;
    const r = badge.getBoundingClientRect();
    return { overlaps: r.bottom > f.top && r.top < f.bottom && r.right > f.left && r.left < f.right,
      rightHalf: r.left > f.left + f.width / 2, atEnd: Math.abs(r.right - b.right) <= 2,
      background: getComputedStyle(badge).backgroundColor, under: document.elementFromPoint(r.left + r.width / 2, f.top + f.height / 2) === field,
      clip: { x: 0, y: 0, width: Math.ceil(f.right) + 20, height: Math.ceil(b.bottom) + 20 } };
  });
  const { clip, ...seen } = over;
  assert.deepEqual(seen, { overlaps: true, rightHalf: true, atEnd: true, background: 'rgba(203, 233, 238, 0.4)', under: true });
  shots.push({ name: '12-mark-over-a-field', width: clip.width, data: (await page.screenshot({ clip })).toString('base64') });
  await page.locator('#item').fill('');

  assert.match(await run('all'), /1\n1：クリック｜\n「行を追加」を押す\n2\n2：入力｜\nA列 [^\n]*→ 品名：REPEAT-1\n3\n3：クリック｜\n「行を追加」を押す（手順1と同じ対象）\n4\n4：待機｜\n1秒待つ\n5\n5：クリック｜\n「行を追加」を押す（手順1と同じ対象）/);
  await says('最後の行まで終わりました');
  // What the field held at each press shows the order.
  assert.deepEqual(await added(), ['', 'REPEAT-1', 'REPEAT-1', 'REPEAT-1', 'REPEAT-2', 'REPEAT-2']);
  console.log('COMBO_WEB_REPEAT_PASS: one button in three steps is pressed in the set order, three times for each of two rows');

  // Another tab and panel: the saved steps open with the same order and number.
  page = await reopen();
  await says('対象はすべて見つかりました。表を読み込むと、実行できます。');
  assert.deepEqual((await act()).spoken, withoutTable(list));
  await act('csv', csv);
  await until(async () => (await act()).data.includes('表を作成'), 'the table did not load');
  await act('back');
  await until(async () => (await marks()).join() === both.join(), 'the marks of the saved steps');
  await run('one');
  await says('次の行へ進みました');
  assert.deepEqual(await added(), ['', 'REPEAT-1', 'REPEAT-1']);
  console.log('COMBO_WEB_REPEAT_SAVED_PASS: saved, opened again, the same order and number of presses');

  // A second such button appears after the first press: the next step stops, and nothing is pressed again.
  await page.evaluate(() => document.getElementById('add').addEventListener('click', event => event.target.after(event.target.cloneNode(true)), { once: true }));
  await run('one');
  await says('複数');
  await page.waitForTimeout(1500);
  assert.deepEqual(await added(), ['', 'REPEAT-1', 'REPEAT-1', 'REPEAT-1']); // Row 2 pressed once, before it typed.
  assert.match((await act()).result, /要確認1/);
  // And before the start: with two such buttons, or none, nothing is pressed at all.
  for (const change of ['two', 'none']) {
    if (change === 'none') await page.evaluate(() => document.querySelectorAll('#add').forEach(button => button.remove()));
    await act('press', 'again');
    await says('不備が見つかりました');
    assert.equal((await added()).length, 4, change);
  }
  console.log('COMBO_WEB_REPEAT_STOP_PASS: a second or missing button stops the run; no press is repeated');

  // The version, as the user sees it in the panel of an ordinary page.
  const about = await view.evaluate(url => {
    const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url);
    const $ = id => side.document.getElementById(id);
    $('about').querySelector('summary').click();
    return { title: $('about').querySelector('summary').textContent, shown: $('aboutVersion').getClientRects().length > 0,
      version: $('aboutVersion').textContent, manifest: side.chrome.runtime.getManifest().version,
      // The mark of the author is a file of the package, shown at 48px; the guide is plain text, and no word of a trial remains.
      icon: [$('aboutIcon').getAttribute('src'), $('aboutIcon').getBoundingClientRect().width, $('aboutIcon').naturalWidth],
      guide: $('about').textContent.includes('使い方：同梱の README.txt と くわしい説明.txt') && $('about').textContent.includes('最新版：github.com/rma-mylab/csvbroin') && !$('about').querySelector('a'),
      trial: /検証版|技術検証|正式版ではありません/.test(side.document.body.textContent) };
  }, panelUrl());
  assert.deepEqual(about, { title: 'このアプリについて', shown: true, version: '0.15.0', manifest: '0.15.0',
    icon: ['author-icon.webp', 48, 96], guide: true, trial: false });
  await look(scope, '13-about-version');
  console.log('COMBO_WEB_VERSION_PASS: このアプリについて shows 0.15.0 in the ordinary Web panel');
}

export async function verifyCombinedSaved(scope) {
  const { choose, act, until, sendFixture, reopen } = scope, { run, prepare, says } = tools(scope), from = sendFixture.posts().length;
  for (const [index, name] of [...'abcdefgi'].entries()) await choose(scope.page, { index, kind: 'fill', column: String.fromCharCode(65 + index) }, '.main .' + name, index + 1);
  await choose(scope.page, { index: 8, kind: 'click' }, '.main [type=submit]', 9);
  const [plan, ...others] = await savedPlans(scope);
  assert.deepEqual([others.length, plan.name, plan.path, plan.steps.length], [0, '手順1', '/old', 9]);
  const kept = JSON.stringify(plan);
  for (const word of ['OLD-1', 'memo-1', '急ぎ', '氏名※', '登録する', '架空']) assert(!kept.includes(word), 'saved although it must not be: ' + word);
  const list = (await act()).spoken;

  // Another tab, another panel, and no table yet.
  let page = await reopen('/old', null);
  await says('対象はすべて見つかりました。表を読み込むと、実行できます。');
  const begin = await act();
  assert.deepEqual(begin.spoken, withoutTable(list), 'the same steps with the same names and marks');
  assert.deepEqual([begin.screen, begin.told, begin.begin.filled, begin.begin.buttons.at(-1)], ['start', true, ['CSVを読み込む'], '手順を確認・修正する']);
  assert.match(begin.begin.text, /手順1（9手順）\s+対象はすべて見つかりました。表を読み込むと、実行できます。/);
  await look({ ...scope, page }, '10a-begin-with-saved-steps');
  await page.waitForTimeout(1000);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.main [class]')].map(el => ['checkbox', 'radio'].includes(el.type) ? el.checked : el.value)),
    ['', '', '', '', false, false, false, false, ''], 'opening writes nothing');
  assert.equal(sendFixture.posts().length, from, 'and sends nothing');
  const saved = { ...scope, page };
  // Two more of this site, so that the picture shows the frames of the others as well.
  await scope.view.evaluate(() => {
    const [key, text] = Object.entries(localStorage).find(([key]) => key.startsWith('csvbroin.web-plan.')), { plan } = JSON.parse(text);
    for (const [i, name] of ['架空の住所の変更', 'とても長い名前の架空の手順でも枠からはみ出さないことを確認する'].entries())
      localStorage.setItem(key + i, JSON.stringify({ used: i + 1, plan: { ...plan, name, path: '/other' } }));
  });
  await savedAct(saved, 'press', 'savedExport');
  const shown2 = await savedAct(saved, 'state');
  assert.deepEqual([shown2.rows, shown2.used], [2, true]);
  for (const name of ['削除', '切り替える', 'JSONに書き出す']) assert(shown2.buttons.includes(name), name + ' / ' + shown2.buttons);
  await look(saved, '10-saved-steps');
  const rules = open => scope.view.evaluate(({ url, open }) => { const side = chrome.extension.getViews().find(entry => entry !== window && entry.location.href === url), $ = id => side.document.getElementById(id);
    $('webRules').open = open; $('webSaved').open = $('webSavedMore').open = !open; return $('webPermission').textContent; }, { url: scope.panelUrl(), open });
  assert.match(await rules(true), /^(有効です。取り消すと、選んだ対象も外れます。|まだ許可していません。)/); // The browser of this test allows its two sites alone.
  await look(saved, '10b-rules');
  await rules(false);
  await scope.view.evaluate(() => { for (const key of Object.keys(localStorage)) if (/^csvbroin\.web-plan\..*/.test(key) && JSON.parse(localStorage.getItem(key)).plan.path === '/other') localStorage.removeItem(key); });
  // The columns come in another order, and one has another name.
  const rows = oldCsv.trim().split('\n').map(line => line.split(',').reverse());
  rows[0][rows[0].indexOf('郵便')] = '郵便での連絡';
  // Its number was 6; that place is now free for it only if no other name is there.
  const at = rows[0].indexOf('郵便での連絡'), to = 5;
  for (const row of rows) row.splice(to, 0, ...row.splice(at, 1));
  await act('csv', rows.map(row => row.join(',')).join('\n') + '\n');
  await until(async () => (await act()).data.includes('表を作成'), 'the table did not load');
  await act('back');
  const shown = await prepare('all');
  assert.match(shown, /列の番号で合わせました：手順6。/);
  assert.match(shown, /氏名※：OLD-1/);
  await act('click', 'webStart');
  await says('最後の行まで終わりました。実行済み（未確認）4件。');
  await page.waitForTimeout(1000);
  assert.deepEqual(sendFixture.posts().slice(from).map(([path, body]) => path + ' ' + new URLSearchParams(body).get('all')),
    ['OLD-1|N|03|0001|1|0|0|1|memo-1', 'OLD-2|S|06|0002|0|1|1|0|memo-2', 'OLD-3|S|052|0003|1|1|0|1|', 'OLD-4|N|011|0004|0|0|1|0|memo-4'].map(x => '/old ' + x));
  await look(saved, '11-numbers-of-all-rows');
  console.log('COMBO_WEB_SAVED_PASS: saved steps open with the panel, write nothing by themselves, and send four rows of a table with other columns, each once');

  // Out to a file, deleted, and in again. The page has one field more: only what is found by its place is missing.
  const file = (await savedAct(saved, 'export')).text;
  assert.deepEqual(JSON.parse(file), { format: 'csvbroin-web-plans', version: 1, plans: await savedPlans(scope) });
  await savedAct(saved, 'press', 'savedDrop');
  assert.deepEqual([(await savedPlans(scope)).length, (await act()).shown.length], [0, 0]);
  page = await reopen('/old', oldCsv);
  await page.waitForTimeout(500);
  assert.equal((await act()).shown.length, 0, 'nothing is left to open');
  await page.evaluate(() => document.querySelector('.main tr:nth-child(3)').insertAdjacentHTML('beforebegin', '<tr><td>携帯</td><td colspan="3"><input class="new"></td></tr>'));
  await savedAct({ ...scope, page }, 'import', file);
  await until(async () => (await savedAct(scope, 'state')).note.includes('1件の手順セットを読み込みました。'), 'the file was not read');
  assert.equal((await act()).shown.length, 0, 'reading a file opens nothing');
  await savedAct(scope, 'press', 'savedUse');
  await says('手順3、4の対象は、このページにありません');
  assert.equal((await act()).start, false);
  for (const [index, name] of [[2, 'c'], [3, 'd']]) await choose(page, { index, kind: 'fill' }, '.main .' + name, 9);
  await until(async () => allHere(await act()), 'choosing the two again was not enough');
  assert.match(await prepare('one'), /電話1 → 入力欄：03/);
  await act('press', 'leave');
  await says('手順の画面に戻りました');
  assert.equal(sendFixture.posts().length, from + 4);

  // Another page with the panel open: only told after a change, and followed by steps that were just opened.
  await scope.view.evaluate(() => {
    const [key, text] = Object.entries(localStorage).find(([key]) => key.startsWith('csvbroin.web-plan.')), { plan } = JSON.parse(text);
    localStorage.setItem(key + 'x', JSON.stringify({ used: 1, plan: { ...plan, name: '別のページの手順', path: '/fields',
      steps: [{ kind: 'fill', column: 1, header: '氏名', target: { role: 'input', type: 'text', id: 'nowhere', name: '', label: 0 } }] } }));
  });
  const go = path => page.goto(new URL(path, page.url()).href);
  await go('/fields');
  await says('このページには、保存した手順セット「別のページの手順」があります');
  page = await reopen('/old', null);
  await says('保存した手順セット「手順1」を開きました');
  await go('/fields');
  await says('保存した手順セット「別のページの手順」を開きました');
  await go('/old');
  await says('保存した手順セット「手順1」を開きました');
  assert.equal(sendFixture.posts().length, from + 4, 'nothing is sent by it');
  console.log('COMBO_WEB_SAVED_FOLLOW_PASS: with the panel open, the steps of the page take over only where nothing was changed');
  console.log('COMBO_WEB_SAVED_FILE_PASS: out to a file, deleted, in again; only the steps that were not found are chosen again');
}
