// What a paste from Excel says, and how columns are named (#94). The texts are what Excel 16.0 gave for such cells.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DataError, deleteColumn, deleteRow, parse, setCell, tableFrom } from '../src/table.mjs';
import { cellKey, columnLetter, createCellEdit, headingLock, readPaste } from '../prototype/combined-check/web-table.mjs';

const read = text => readPaste(text, parse, () => new DataError('AMBIGUOUS'));

test('columns are named as in Excel', () => {
  assert.deepEqual([1, 2, 26, 27, 52, 53, 100, 702, 703].map(columnLetter), ['A', 'B', 'Z', 'AA', 'AZ', 'BA', 'CV', 'ZZ', 'AAA']);
});

test('quotes that are part of a cell stay; those that Excel puts around a line break or a tab go', () => {
  for (const [text, rows] of [
    ['A\t5"\tx\r\n', [['A', '5"', 'x']]],
    ['B\t"A" 型\tx\r\n', [['B', '"A" 型', 'x']]],
    ['C\t"A"\tx\r\n', [['C', '"A"', 'x']]],
    ['D\t"\tx\r\n', [['D', '"', 'x']]],
    ['E\t"1\n2"\tx\r\n', [['E', '1\n2', 'x']]],
    ['F\t"5""\n2"\tx\r\n', [['F', '5"\n2', 'x']]],
    ['G\t"a\tb"\tx\r\nG\tc\tx\r\n', [['G', 'a\tb', 'x'], ['G', 'c', 'x']]],
    ['H\ta,b\tx\r\n', [['H', 'a,b', 'x']]],
    ['"\r\n', [['"']]], ['"A"\r\n', [['"A"']]], ['"1\n2"\r\n', [['1\n2']]], ['""\t""\r\n', [['""', '""']]],
    ['x\t"a\tb"\r\ny\t5"\r\n', [['x', 'a\tb'], ['y', '5"']]], ['x\t"1\n2"\r\ny\t"\r\nz\tw\r\n', [['x', '1\n2'], ['y', '"'], ['z', 'w']]],
    ['\r\n', [['']]], ['a\t\r\n\t\r\n', [['a', ''], ['', '']]], ['a\tb', [['a', 'b']]], ['007\t 1 \r\n', [['007', ' 1 ']]],
  ]) assert.deepEqual(read(text), rows, JSON.stringify(text));
});

test('a quote in one row and another further down do not swallow what is between', () => {
  assert.deepEqual(read('品名\t長さ\r\n"\t1\r\nb\t2"\r\n'), [['品名', '長さ'], ['"', '1'], ['b', '2"']]);
  assert.deepEqual(read('品名\t長さ\t幅\r\n板\t"\t"\r\n'), [['品名', '長さ', '幅'], ['板', '"', '"']], 'ditto marks beside each other');
});

test('what can be read in two ways is refused, never guessed', () => {
  assert.throws(() => read('"\r\na\r\n"\r\n'), /AMBIGUOUS/); // Three cells, or one with line breaks.
  assert.throws(() => read('品名\t長さ\r\n"\t1\r\nb\t2\r\nc"\t3\r\n'), /AMBIGUOUS/);
  assert.throws(() => read('"a\tb"\r\n'), /AMBIGUOUS/); // Two cells, or one with a tab.
  assert.throws(() => read('"1\n2"'), /AMBIGUOUS/); // Not from Excel: its rows end with CR LF.
  // One reading that is no table does not make another one right (found by the audit of #94 4a).
  assert.throws(() => read('氏名\t備考\r\n架空一\t"a\tb"\r\n架空二\t"\r\n架空三\t"\r\n架空四\tx\r\n'), /AMBIGUOUS/);
  assert.throws(() => read('氏名\t備考\r\n架空一\t"a\r\nb"\r\n架空二\t"\r\n架空三\t"\r\n架空四\tx\r\n'), /AMBIGUOUS/);
  assert.throws(() => read('架空一\t"a\tb"\tx\r\n"\t"\t"c\td"\r\n'), /AMBIGUOUS/);
  // Too many rows, that would fit if a part of them were one cell.
  assert.throws(() => read(Array.from({ length: 2300 }, (_, i) => '架空' + i + '\t' + ([5, 900].includes(i) ? '"' : 'x')).join('\r\n') + '\r\n'), /AMBIGUOUS/);
});

test('the limits and the other refusals are those of a file', () => {
  assert.throws(() => read(''), /データが空です/);
  assert.throws(() => read('a\tb\r\nc\r\n'), /2行目の列数が一致しません/);
  assert.throws(() => read('a\u0001\r\n'), /扱えない制御文字/);
  assert.throws(() => read('a\r\n'.repeat(2001)), /2,000行/);
  assert.equal(read('a\r\n'.repeat(2000)).length, 2000);
  const from = performance.now();
  assert.equal(read(('5"\t'.repeat(24) + '5"\r\n').repeat(2000)).length, 2000);
  assert.throws(() => read(('"\t'.repeat(24) + '"\r\n').repeat(2000)), /AMBIGUOUS/);
  assert.throws(() => read('5"' + '\t'.repeat(4000000)), /100列|大きすぎます/);
  assert.throws(() => read('5"' + '\t'.repeat(20000000)), /大きすぎます/);
  assert(performance.now() - from < 6500, 'many quotes take too long: ' + (performance.now() - from));
});

test('nothing but quotes is read otherwise than by the reader of files', () => {
  let seed = 1;
  const random = n => (seed = seed * 48271 % 2147483647) % n;
  for (let i = 0; i < 300; i++) {
    const width = 1 + random(4), rows = Array.from({ length: 1 + random(5) }, () => Array.from({ length: width }, () => ['', 'a', ' b ', '架空', "'1", '1,2'][random(6)]));
    const text = rows.map(row => row.join('\t')).join('\r\n') + '\r\n';
    assert.deepEqual(read(text), parse(text, '\t'));
    assert.deepEqual(read(text), rows);
  }
});

test('what Excel gives for any cells is read as those cells, or refused', () => {
  let seed = 7, same = 0, refused = 0;
  const random = n => (seed = seed * 48271 % 2147483647) % n;
  const parts = ['', 'a', '"', '""', '5"', '"A"', '"a', 'b"', '\n', '\t', '\r\n', 'x\ny', '"\n"', 'a\tb', 'c\r\nd', '1'];
  const excel = value => /[\t\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
  for (let i = 0; i < 20000; i++) {
    const width = 1 + random(4), kinds = 2 + random(parts.length - 1);
    const rows = Array.from({ length: 1 + random(5) }, () => Array.from({ length: width }, () => parts[random(kinds)]));
    try {
      assert.deepEqual(read(rows.map(row => row.map(excel).join('\t')).join('\r\n') + '\r\n'), rows);
      same++;
    } catch (error) {
      if (error.message !== 'AMBIGUOUS') throw error;
      refused++;
    }
  }
  assert(same > 8000 && refused > 500, same + ' read, ' + refused + ' refused');
});

// ---- Rewriting a cell (#94 4b) ----
// A table of the real kind, with the cells known by their ids.
function editing(values = [['氏名', '数量'], ['架空一', '3'], ['架空二', 'a\r\nb'], ['架空三', '9']]) {
  const table = tableFrom(values.map(row => row.slice()), true), writes = [];
  const place = at => { const r = table.rows.findIndex(row => row.id === at.row), c = table.columns.indexOf(at.column); return r < 0 || c < 0 ? null : [r, c]; };
  const edit = createCellEdit({
    read(at) { const found = place(at); return found ? table.rows[found[0]].values[found[1]] : undefined; },
    write(at, value) { setCell(table, ...place(at), value); writes.push([...place(at), value]); edit.refresh(); },
  });
  return { table, writes, edit, spot: (r, c) => ({ row: table.rows[r].id, column: table.columns[c] }), cells: () => table.rows.map(row => row.values.join('|')) };
}

test('a cell is written once, when it is settled, and nowhere else', () => {
  const { edit, spot, writes, cells } = editing();
  assert.equal(edit.settle(), true, 'nothing is open');
  assert(edit.open(spot(1, 1)));
  assert.deepEqual([edit.text(), edit.changed()], ['3', false]);
  edit.type('100');
  assert.deepEqual([edit.changed(), writes], [true, []], 'only typed');
  assert.equal(edit.open(spot(2, 0)), false, 'another cell only after this one is settled');
  assert.deepEqual([edit.at(), edit.text()], [spot(1, 1), '100']);
  assert(edit.settle() && edit.settle());
  assert.deepEqual([writes, cells()], [[[1, 1, '100']], ['氏名|数量', '架空一|100', '架空二|a\r\nb', '架空三|9']]);
  edit.type('7');
  edit.undo();
  assert.deepEqual([edit.text(), edit.changed(), edit.settle(), writes.length], ['100', false, true, 1], 'back to what was settled last');
  edit.type('5');
  edit.type('100');
  assert(edit.settle());
  assert.equal(writes.length, 1, 'typed back: not written');
});

test('a cell that was not changed keeps its kind of line breaks; one that was gets those of the box', () => {
  const { edit, spot, writes, table } = editing();
  edit.open(spot(2, 1));
  assert.equal(edit.text(), 'a\nb');
  edit.type('a\nb');
  assert(edit.settle());
  assert.deepEqual([writes, table.rows[2].values[1]], [[], 'a\r\nb']);
  edit.type('a\nb\nc');
  assert(edit.settle());
  assert.equal(table.rows[2].values[1], 'a\nb\nc');
});

test('a value that cannot be put in stays in the box and changes nothing', () => {
  const { edit, spot, writes, cells } = editing(), before = cells();
  edit.open(spot(1, 0));
  for (const bad of ['a\u0007', '\ud800', 'x'.repeat(32769)]) {
    edit.type(bad);
    assert.equal(edit.settle(), false);
    assert(edit.error() instanceof DataError);
    assert.deepEqual([edit.changed(), edit.text() === bad, edit.open(spot(3, 1)), edit.settle(), writes, cells()], [true, true, false, false, [], before]);
  }
  edit.type('架空');
  assert.equal(edit.error(), null, 'typing takes the reason away');
  edit.type('a\u0007');
  edit.settle();
  edit.undo();
  assert.deepEqual([edit.error(), edit.text(), edit.settle(), writes], [null, '架空一', true, []]);
});

test('a cell is known by its ids: rows that move or go never lead to another one', () => {
  const { edit, spot, table, cells } = editing();
  edit.open(spot(3, 1));
  deleteRow(table, 1);
  edit.refresh();
  edit.type('90');
  assert(edit.settle());
  assert.deepEqual(cells(), ['氏名|数量', '架空二|a\r\nb', '架空三|90']);
  table.header = false; // The heading is switched: the same cell.
  edit.refresh();
  edit.type('91');
  assert(edit.settle());
  assert.equal(cells()[2], '架空三|91');
  table.rows[2].values[1] = 'replaced';
  edit.refresh();
  assert.equal(edit.text(), 'replaced');
  edit.type('lost');
  deleteColumn(table, 1);
  edit.refresh();
  assert.deepEqual([edit.at(), edit.text(), edit.settle(), cells()], [null, '', true, ['氏名', '架空二', '架空三']]);
});

test('whatever is done in the box, the table holds only what was settled there', () => {
  let seed = 11;
  const random = n => (seed = seed * 48271 % 2147483647) % n;
  for (let i = 0; i < 500; i++) {
    const { edit, spot, cells, table } = editing(), model = table.rows.map(row => row.values.slice());
    let at = null, typed = null;
    for (let j = 0; j < 30; j++) {
      const what = random(5);
      if (what === 0) {
        const next = [random(4), random(2)], free = typed === null;
        assert.equal(edit.open(spot(...next)), free);
        if (free) at = next;
      } else if (what < 3 && at) {
        const text = ['', '1', 'x\ny', 'bad\u0001', '架空'][random(5)];
        edit.type(text);
        typed = text === model[at[0]][at[1]].replace(/\r\n?/g, '\n') ? null : text;
      } else if (what === 3) { edit.undo(); typed = null; } else {
        const bad = typed?.includes('\u0001') ?? false;
        assert.equal(edit.settle(), !bad);
        if (typed !== null && !bad) { model[at[0]][at[1]] = typed; typed = null; }
      }
      assert.deepEqual(cells(), model.map(row => row.join('|')));
    }
  }
});

test('Enter settles, but not the one that ends a conversion, nor one with another key', () => {
  assert.deepEqual([
    { key: 'Enter' }, { key: 'Enter', isComposing: true }, { key: 'Enter', keyCode: 229 }, { key: 'Process', keyCode: 229 }, { key: 'Enter', shiftKey: true }, { key: 'Enter', ctrlKey: true },
    { key: 'Enter', altKey: true }, { key: 'Enter', metaKey: true }, { key: 'Escape' }, { key: 'Escape', isComposing: true }, { key: 'a' }, { key: 'Tab' },
  ].map(cellKey), ['down', null, null, null, null, null, null, null, 'undo', null, null, null]);
});

test('the heading cannot be switched after a run, nor with a single row', () => {
  assert.equal(headingLock({ rows: 2, ran: false }), '');
  assert.match(headingLock({ rows: 1, ran: false }), /^1行だけ/);
  for (const rows of [1, 2, 2000]) assert.match(headingLock({ rows, ran: true }), /^実行した後は/);
});
