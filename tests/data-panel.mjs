import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Drive panel.html as the visible extension tab. Downloads must be real bytes,
// not just the serializer result. All inputs are synthetic; no Excel process.
export async function verifyData(panel) {
  const at = id => panel.locator('#' + id);
  const click = id => at(id).click();
  const status = () => at('dataStatus').textContent();
  const importBox = async () => {
    if (!await at('importBox').evaluate(el => el.open)) await at('importBox').locator('summary').click();
  };
  async function file(name, buffer, expected) {
    await importBox();
    await at('sourceFile').setInputFiles({ name, mimeType: 'text/plain', buffer });
    await panel.waitForFunction(() => !document.getElementById('dataControls').disabled);
    if (expected) assert.match(await status(), expected);
  }
  async function paste(text) {
    await importBox();
    await at('pasteArea').evaluate((element, text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      data.setData('text/html', '<b>このHTMLは使用禁止</b>');
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }));
    }, text);
  }
  const downloads = [];
  panel.on('download', download => downloads.push(download));
  async function save(confirm) {
    const wait = panel.waitForEvent('download');
    await click('save');
    if (confirm) await click('accept');
    const download = await wait;
    assert.equal(await download.failure(), null);
    return readFile(await download.path());
  }
  const current = () => at('grid').locator('td.current').textContent();
  const cell = (r, c) => at('grid').locator('tr').nth(r + 1).locator('td button').nth(c);
  const change = async text => {
    await click('edit');
    await at('cell').fill(text);
    await click('commitCell');
  };
  const csv = '\ufeff番号,値,予備,予備\r\n0012,"架空,""A""\r\n2行目",12345678901234567890,\r\n';
  await file('sample.csv', Buffer.from(csv), /表を作成/);
  assert.match(await at('warnings').textContent(), /重複/);
  assert.equal(await current(), '0012');
  await cell(1, 1).click();
  await click('edit');
  assert.equal(await at('cell').inputValue(), '架空,"A"\n2行目');
  await click('commitCell'); // no edit: keep the original CRLF
  await cell(1, 0).click();
  await change('00034');
  assert.match(await at('summary').textContent(), /未保存/);
  const exported = await save(false);
  assert.equal(exported.toString(), '\ufeff"番号","値","予備","予備"\r\n"00034","架空,""A""\r\n2行目","12345678901234567890",""\r\n');
  assert.match(await at('summary').textContent(), /保存完了は未確認/);
  await file('again.csv', exported);
  await click('accept');
  assert.equal(await current(), '00034');
  await cell(1, 2).click();
  const before = await at('grid').innerHTML();
  await file('ragged.csv', Buffer.from('a,b\n1'), /列数/);
  await file('invalid.csv', Buffer.from([0xff]), /文字コード/);
  await paste('"閉じていない');
  assert.match(await status(), /引用符/);
  await paste('置き換えない');
  await click('reject');
  assert.equal(await at('grid').innerHTML(), before);
  await click('addColumn');
  await click('delColumn');
  await click('accept');
  await click('addRow');
  await click('delRow');
  await click('accept');
  assert.equal(await cell(1, 2).textContent(), '12345678901234567890');
  console.log('DATA_FILE_PASS: UTF-8 BOM, Japanese, quotes/CRLF, exact download/reload, reject/undo import, row/column changes');

  await importBox();
  await at('hasHeader').uncheck();
  await paste('0001\t<b>文字</b>\t2026/01/02\t\r\n0002\t架空\t末尾\t\r\n');
  await click('accept');
  assert.equal(await at('grid').locator('b').count(), 0);
  assert.equal(await cell(0, 1).textContent(), '<b>文字</b>');
  await at('searchBox').locator('summary').click();
  await at('find').fill('架空');
  await click('findNext');
  assert.equal(await current(), '架空');
  await at('insert').fill('　=1+1');
  await click('replaceAll');
  await click('reject');
  assert.equal(await current(), '架空');
  await click('replaceAll');
  await click('accept');
  await at('outputEncoding').selectOption('plain');
  await click('save');
  assert.match(await at('question').textContent(), /数式/);
  await click('reject');
  assert.equal(downloads.length, 1);
  const tsv = await save(true);
  assert.equal(tsv.toString(), '"0001"\t"<b>文字</b>"\t"2026/01/02"\t""\r\n"0002"\t"　=1+1"\t"末尾"\t""\r\n');
  assert.equal(downloads.length, 2);
  await file('again.tsv', tsv);
  await click('accept');
  assert.equal(await cell(1, 1).textContent(), '　=1+1');
  await importBox();
  await at('encoding').selectOption('shift_jis');
  await file('sjis.csv', Buffer.from([0x93, 0xfa, 0x96, 0x7b]));
  await click('accept');
  assert.equal(await current(), '日本');
  await click('discard');
  await click('reject');
  assert.equal(await current(), '日本');
  await click('discard');
  await click('accept');
  assert(await at('workspace').isHidden());
  assert.equal(await at('grid').textContent(), '');
  assert.equal(await at('find').inputValue(), '');
  await click('createTable');
  await change('架空の未保存値');
  await click('opsTab');
  assert.equal(await at('value').inputValue(), '');
  await click('dataTab');
  assert.equal(await current(), '架空の未保存値');
  // The selection frame and the click area cover the whole cell in wide and narrow columns.
  const size = panel.viewportSize();
  const covered = () => at('grid').locator('.current').evaluateAll(cells => cells.map(cell => {
    const layer = getComputedStyle(cell.querySelector('button'), '::after');
    return layer.position === 'absolute' && layer.boxShadow.includes('rgb(7, 86, 123)') &&
      Math.abs(parseFloat(layer.width) - cell.clientWidth) <= 1 &&
      Math.abs(parseFloat(layer.height) - cell.clientHeight) <= 1;
  }));
  const wideGap = () => cell(1, 0).evaluate(button => button.parentElement.clientWidth - button.offsetWidth);
  async function clickRightEdge(r, c) {
    await cell(r, c).evaluate(button => button.parentElement.scrollIntoView({ block: 'nearest', inline: 'end' }));
    const box = await cell(r, c).locator('..').boundingBox();
    await panel.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
  }
  await panel.setViewportSize({ width: 1100, height: 760 });
  await paste('左上\t右上\r\n左下\t右下');
  await click('accept');
  assert(await wideGap() > 20, 'wide column expected');
  await clickRightEdge(1, 1);
  assert.equal(await current(), '右下');
  assert.deepEqual(await covered(), [true, true, true], 'wide: column header, row header, cell');
  await cell(1, 0).focus();
  await panel.keyboard.press('Tab');
  await panel.keyboard.press('Enter');
  assert.equal(await current(), '右下');
  assert.deepEqual(await at('grid').locator('td.current button').evaluate(button => {
    const layer = getComputedStyle(button, '::after');
    return [button.matches(':focus-visible'), layer.outlineStyle, layer.outlineWidth, layer.outlineOffset];
  }), [true, 'solid', '3px', '-5px'], 'focus outline inside the selection frame');

  await panel.setViewportSize({ width: 280, height: 760 });
  const long = '架空の長い値'.repeat(10);
  await paste([long, long, long].join('\t'));
  await click('accept');
  const narrow = await cell(0, 0).evaluate(button => [button.offsetWidth, parseFloat(getComputedStyle(button).fontSize) * 12,
    button.scrollWidth > button.clientWidth]);
  assert(narrow[0] <= narrow[1] + 1 && narrow[2], 'long text stays truncated within 12em');
  await clickRightEdge(0, 1);
  assert.match(await at('selection').textContent(), /1行・2列/);
  assert.deepEqual(await covered(), [true, true, true], 'narrow: column header, row header, cell');
  assert(await at('grid').evaluate(table => {
    const scroller = table.parentElement;
    scroller.scrollLeft = scroller.scrollWidth;
    const header = table.querySelector('tr:nth-child(2) th');
    const box = header.getBoundingClientRect();
    return scroller.scrollLeft > 0 && header.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), 'sticky row header stays above scrolled cells');
  await panel.setViewportSize(size);
  console.log('DATA_FRAME_PASS: whole-cell selection frame and click area, focus outline, truncation and sticky header');
  await panel.reload();
  await at('createTable').waitFor({ state: 'visible' });
  assert(await at('workspace').isHidden());
  assert.equal(await at('grid').textContent(), '');
  await click('opsTab');
  console.log('DATA_EDIT_PASS: simulated plain TSV paste, search/replace, formula cancel/confirm, CP932, discard and isolation');
}
