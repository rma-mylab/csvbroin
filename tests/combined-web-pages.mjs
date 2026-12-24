// One row over several pages of a fictional site, in the unpacked ZIP (#51 B-1).
import assert from 'node:assert/strict';
import { expectPageMarks, readPageMarks } from './combined-final-ui.mjs';

export async function verifyCombinedPages({ page, act, choose, until, sendFixture, sites }) {
  // From HTTP to HTTPS: the other way round Chrome puts its own warning in place of the page.
  const [site, other] = sites, status = async () => (await act())?.status ?? '';
  const says = text => until(async () => (await status()).includes(text), 'the panel did not say: ' + text, 30000)
    .catch(async error => { throw Error(error.message + ' / ' + await status()); });
  const posts = () => sendFixture.posts();
  const press = name => act('press', name);

  // Setting up while walking through the pages. Nothing chosen earlier is lost.
  await choose(page, { index: 0, kind: 'fill', column: 'A' }, '#name', 1);
  await choose(page, { index: 1, kind: 'click' }, '#go', 2);
  await page.goto(site + '/wizard-2');
  await expectPageMarks(page, until, {}, 'targets of the first page were marked on the second');
  await until(async () => (await act()).shown.slice(0, 2).every(step => step.includes('このページにはありません')), 'the missing targets are not told');
  const { shown, spoken } = await act();
  assert(spoken.slice(0, 2).every(step => /｜.*このページにはありません/.test(step)), 'nor said: ' + spoken);
  assert([...shown, ...spoken].every(step => !step.includes('選び直し')));
  await act('wait', { mode: 'vanish', text: '読 込中' });
  await choose(page, { index: 3, kind: 'fill', column: 'B' }, '#memo', 3);
  await choose(page, { index: 4, kind: 'fill', column: 'C' }, '#code', 4);
  await act('wait', { mode: 'seconds', seconds: 1 });
  await choose(page, { index: 6, kind: 'click' }, '#go', 5);
  await act('wait', { mode: 'appear', text: '受付しました' });
  await page.goto(site + '/wizard-1');
  await expectPageMarks(page, until, { '#name': '1', '#go': '2' }, 'the first targets were not found again');
  assert.deepEqual(posts(), [], 'setting up sends nothing');

  // The confirm dialog of the page: the panel says what it waits for, and goes on after the answer.
  const dialogs = [];
  page.on('dialog', async dialog => {
    dialogs.push(dialog.message());
    if (dialogs.length === 1) await says('Chrome の確認への応答を待っています').catch(error => dialogs.push(error.message));
    await dialog.accept();
  });
  const start = async () => {
    await press('one');
    await until(async () => (await act()).start, 'the first page did not pass the check');
    await act('click', 'webStart');
  };
  await press('one');
  await until(async () => (await act()).start, 'the first page did not pass the check');
  assert.match((await act()).preview, /あとのページの欄：手順4、5、7/);
  await act('click', 'webStart');
  await says('次の行へ進みました');
  assert.deepEqual(dialogs, ['送信しますか'], 'the send button must be pressed once');
  assert.deepEqual(posts(), [['/wizard-2', 'name=SAMPLE-101'], ['/wizard-done', 'memo=memo-1&code=code-1']]);
  assert.equal(new URL(page.url()).pathname, '/wizard-done');
  console.log('COMBO_WEB_PAGES_PASS: one row over three pages; late and rebuilt fields, three kinds of waiting, a confirm, one send');

  // Back on the first page the next row runs without choosing anything again.
  await page.goto(site + '/wizard-1');
  await expectPageMarks(page, until, { '#name': '1', '#go': '2' }, 'the targets were lost after the run');
  await start();
  await says('次の行へ進みました');
  assert.deepEqual(posts().slice(2), [['/wizard-2', 'name=SAMPLE-102'], ['/wizard-done', 'memo=memo-2&code=code-2']]);
  assert.equal(dialogs.length, 2);
  console.log('COMBO_WEB_PAGES_AGAIN_PASS: the next row runs with the same targets');

  // The site leads to another one. A field with the same name is there; it stays empty.
  await page.goto(site + '/wizard-1');
  await page.evaluate(url => { document.querySelector('form').action = url; }, other + '/wizard-away');
  await start();
  await says('別のサイトへ移動しました');
  assert.equal(page.url(), other + '/wizard-away');
  assert(await page.locator('#memo').isVisible(), 'the page of the other site did not open');
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('#memo').inputValue(), '');
  assert.deepEqual(await page.evaluate(() => window.seen), [], 'the other site was operated');
  assert.deepEqual(await readPageMarks(page), []);
  assert.deepEqual(posts().slice(4), [['/wizard-away', 'name=SAMPLE-103']]);
  assert.equal((await act()).count, 5, 'the targets must stay');
  assert.match((await act()).values, /SAMPLE-103/);
  await page.goto(site + '/wizard-1');
  await expectPageMarks(page, until, { '#name': '1', '#go': '2' }, 'the targets do not work again on the first site');
  assert.equal(posts().length, 5);
  console.log('COMBO_WEB_OTHER_SITE_PASS: nothing is written on another site; the targets stay and work again');
}
