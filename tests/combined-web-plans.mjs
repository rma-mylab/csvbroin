// How steps are saved and taken in again (#51 C-2): the make, files that are not ours, the
// columns of another table, and the storage. No Chrome and no page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptPlan, acceptPlansFile, cleanPlanName, freePlanName, makePlan, matchColumns, pageAddress, plansFile, samePlan } from '../prototype/combined-check/web-plans.mjs';
import { createPlanStore } from '../prototype/combined-check/web-store.mjs';
import { memory } from './memory-storage.mjs';
import { wordsNumber } from '../prototype/combined-check/web-values.mjs';

const field = { role: 'input', type: 'text', id: 'a1', name: '', label: 0, heading: 5, buttons: 6 }, button = { role: 'click', type: 'BUTTON:submit', id: '', name: '', label: 7 };
const whole = () => ({ format: 'csvbroin-web-plan', version: 1, name: '申請', origin: 'https://a.invalid', path: '/entry', steps: [
  { kind: 'fill', column: 2, header: '氏名', target: { ...field } }, { kind: 'wait', mode: 'appear', text: '完了', seconds: 20 },
  { kind: 'click', target: { ...button } }], success: { text: '受付', seconds: 10 }, home: { how: 'button', target: { ...button, label: 8 } } });
test('saved steps come back as they were, and nothing else with them', () => {
  assert.deepEqual(acceptPlan(JSON.parse(JSON.stringify(whole()))).plan, whole());
  const more = whole();
  Object.assign(more, { cells: ['SECRET'], url: 'SECRET' });
  Object.assign(more.steps[0], { value: 'SECRET' });
  Object.assign(more.steps[0].target, { value: 'SECRET', heading2: 'SECRET' });
  Object.assign(more.home, { url: 'SECRET' });
  assert.deepEqual(acceptPlan(more).plan, whole());
  const { format, version, ...parts } = whole();
  assert.deepEqual(makePlan(parts), whole());
  // No "place" or "heading" is made up where there is none: that has a meaning.
  const bare = whole();
  bare.steps[0].target = { role: 'input', type: 'text', id: '', name: 'n', label: 0 };
  assert.deepEqual(Object.keys(acceptPlan(bare).plan.steps[0].target), ['role', 'type', 'id', 'name', 'label']);
});
test('what was beside a target is numbers in their order, is not needed, and makes no other steps (#115)', () => {
  const most = Array.from({ length: 256 }, (_, i) => i), of = beside => {
    const plan = whole();
    for (const { target } of [plan.steps[0], plan.steps[2], plan.home]) if (beside !== undefined) target.beside = beside;
    return plan;
  };
  for (const good of [[0], [0, 0, 7, 7], most]) assert.deepEqual(acceptPlan(JSON.parse(JSON.stringify(of(good)))).plan, of(good));
  for (const bad of [null, 'SECRET', {}, [], ['1'], [1.5], [-1], [2, 1], [...most, 999]]) assert.equal(acceptPlan(of(bad)).why, 'format', JSON.stringify(bad));
  for (const [a, b, equal] of [[of(), of([1]), true], [of([1]), of(), true], [of([1]), of([1]), true], [of([1]), of([2]), false]]) assert.equal(samePlan(a, b), equal);
});
test('the others with the heading of a field are kept in the same way, only where they tell something (#138)', () => {
  const of = (kin, more = {}) => {
    const plan = whole();
    Object.assign(plan.steps[0].target, { id: 'i', name: 'n', heading: 7, ...more });
    delete plan.steps[0].target.place;
    if (kin !== undefined) plan.steps[0].target.kin = kin;
    return plan;
  };
  for (const good of [[0], [0, 0, 7, 7]]) assert.deepEqual(acceptPlan(JSON.parse(JSON.stringify(of(good)))).plan, of(good));
  for (const bad of [null, 'SECRET', {}, [], ['1'], [1.5], [-1], [2, 1], Array(257).fill(1)]) assert.equal(acceptPlan(of(bad)).why, 'format', JSON.stringify(bad));
  for (const more of [{ id: '' }, { name: '' }, { heading: undefined }]) assert.equal(acceptPlan(of([1], more)).why, 'format', JSON.stringify(more));
  const click = whole();
  click.steps[2].target.kin = [1];
  assert.equal(acceptPlan(click).why, 'format');
  for (const [a, b, equal] of [[of(), of([1]), true], [of([1]), of(), true], [of([1]), of([1]), true], [of([1]), of([2]), false]]) assert.equal(samePlan(a, b), equal);
});
test('the screen of a step is numbers in their order, is not needed, and makes no other steps (#108)', () => {
  const screen = Array.from({ length: 256 }, (_, i) => i * 2), of = (...screens) => {
    const plan = whole();
    [plan.steps[0], plan.steps[2], plan.home].forEach(({ target }, i) => { if (screens[i] !== undefined) target.screen = screens[i]; });
    return plan;
  };
  const known = of(screen, [], [5]);
  assert.deepEqual(acceptPlan(JSON.parse(JSON.stringify(known))).plan, known);
  for (const bad of [null, 'SECRET', {}, ['1'], [1.5], [-1], [2, 1], [1, 1], [...screen, 999]]) for (const at of [0, 1, 2])
    assert.deepEqual(acceptPlan(of(...Array.from({ length: 3 }, (_, i) => i === at ? bad : undefined))), { why: 'format' }, JSON.stringify(bad));
  const scroll = { ...whole(), steps: [{ kind: 'scroll', target: { role: 'scroll', type: 'DIV', id: 'x', name: '', label: 0, screen: [1] } }] };
  assert.deepEqual(acceptPlan(scroll), { why: 'format' });
  // Steps that were saved before have none.
  for (const [a, b, same] of [[whole(), known, true], [known, whole(), true], [known, of(undefined, [], [5]), true], [known, of(screen, [], [5]), true], [known, of(screen, [1], [5]), false], [known, of(screen, [], [6]), false]])
    assert.equal(samePlan(a, { ...b, name: '申請（2）' }), same);
});
test('a file of another make or version is refused as a whole', () => {
  for (const raw of [null, 5, [], {}, { ...whole(), format: 'x' }]) assert.deepEqual(acceptPlan(raw), { why: 'format' });
  for (const version of [0, 2, '1', undefined]) assert.deepEqual(acceptPlan({ ...whole(), version }), { why: 'version' });
  const change = work => { const raw = whole(); work(raw); return raw; };
  for (const raw of [change(x => { x.name = ' \n'; }), change(x => { x.steps = []; }), change(x => { x.steps = Array(21).fill(x.steps[1]); }),
    change(x => { x.steps[0] = null; }), change(x => { x.steps[0].kind = 'constructor'; }), change(x => { x.steps[0].kind = 'script'; }), change(x => { x.steps[1].mode = 'x'; }),
    change(x => { x.steps[0].target.heading = '氏名'; }), change(x => { x.steps[0].target.type = 'password'; }), change(x => { x.steps[2].target.type = '*'; }),
    change(x => { x.steps[2].target = { ...field }; }), change(x => { x.home = { how: 'script' }; }), change(x => { x.home.target = null; }),
    change(x => { x.origin = 'file://'; }), change(x => { x.origin = 'https://a.invalid/'; }), change(x => { x.path = '/entry?key=1'; }),
    change(x => { x.path = '@b.invalid/'; })]) assert.deepEqual(acceptPlan(raw), { why: 'format' }, JSON.stringify(raw));
});

test('dialog click clues survive JSON and storage, and require the dialog plan version', () => {
  const raw = whole(), target = { role: 'click', type: 'BUTTON:button', id: '', name: '', label: 123, dialog: 456 };
  raw.steps.push({ kind: 'click', target });
  assert.deepEqual(acceptPlan(raw), { why: 'version' });
  const plan = makePlan(raw);
  assert.equal(plan.version, 2);
  assert.deepEqual(acceptPlansFile(JSON.parse(JSON.stringify(plansFile([whole(), plan])))).plans, [whole(), plan]);
  const storage = createPlanStore(memory());
  assert.equal(storage.save('dialog', plan), true);
  assert.deepEqual(storage.get('dialog').plan.steps.at(-1).target, target);
  for (const dialog of [null, 0, -1, '456']) {
    const bad = structuredClone(plan);
    bad.steps.at(-1).target.dialog = dialog;
    assert.deepEqual(acceptPlan(bad), { why: 'format' });
  }
});
test('the file holds all steps; one that cannot be read refuses it as a whole', () => {
  const two = [whole(), { ...whole(), name: '別', origin: 'https://b.invalid' }], file = plansFile(two);
  assert.deepEqual(acceptPlansFile(JSON.parse(JSON.stringify(file))), { plans: two });
  assert(!JSON.stringify(acceptPlansFile({ ...file, plans: [{ ...whole(), cells: 'SECRET' }] })).includes('SECRET'));
  for (const raw of [null, [], whole(), { ...file, plans: [] }, { ...file, plans: {} }, { ...file, plans: [whole(), null] }]) assert.deepEqual(acceptPlansFile(raw), { why: 'format' });
  for (const raw of [{ ...file, version: 2 }, { ...file, plans: [whole(), { ...whole(), version: 2 }] }]) assert.deepEqual(acceptPlansFile(raw), { why: 'version' });
  assert(samePlan(whole(), { ...whole(), name: '申請（2）' }));
  for (const change of [{ name: '別' }, { path: '/other' }, { origin: 'https://b.invalid' }, { home: null }]) assert(!samePlan(whole(), { ...whole(), ...change }));
});
test('what is not finished yet is kept as such; two steps can share a column', () => {
  const raw = whole();
  raw.steps = [{ kind: 'fill', column: 2, header: 'A', target: null }, { kind: 'fill', column: 2, header: 'A', target: null }, { kind: 'wait', mode: 'appear', text: '', seconds: null },
    { kind: 'wait', mode: 'seconds', seconds: 999 }];
  Object.assign(raw, { success: { text: ' ', seconds: 5 }, home: null });
  const { steps, success, home } = acceptPlan(raw).plan;
  assert.deepEqual(steps, [{ kind: 'fill', column: 2, header: 'A', target: null }, { kind: 'fill', column: 2, header: 'A', target: null },
    { kind: 'wait', mode: 'appear', text: '', seconds: 30 }, { kind: 'wait', mode: 'seconds', seconds: 3 }]);
  assert.deepEqual([success, home], [null, null]);
});
test('the first page is one of the same site, without "?"', () => {
  assert.equal(pageAddress('https://a.invalid', '/entry'), 'https://a.invalid/entry');
  for (const [origin, path] of [['https://a.invalid', '/x?y=1'], ['https://a.invalid', '/x#y'], ['https://a.invalid', '.b.invalid/'], ['https://a.invalid', ':99/'],
    ['javascript:', '/x'], ['https://a.invalid', undefined]]) assert.equal(pageAddress(origin, path), null, origin + path);
});
test('names are short and clean, and not given twice', () => {
  assert.equal(cleanPlanName('  a\n\u202e b '), 'a b');
  assert.equal(cleanPlanName('あ'.repeat(60)).length, 40);
  assert.equal(freePlanName('', ['手順1', '手順2']), '手順3');
  assert.deepEqual([freePlanName('申請', []), freePlanName('申請', ['申請', '申請（2）'])], ['申請', '申請（3）']);
});
test('words become numbers that tell them apart; none is 0', () => {
  assert.equal(wordsNumber(''), 0);
  assert.equal(wordsNumber('氏名'), wordsNumber('氏名'));
  assert.equal(new Set(['氏名', '氏名※', '名氏', '登録', '検索', ' '].map(wordsNumber)).size, 6);
  // Saved steps hold these. If this changes, the version in web-plans.mjs must change too.
  assert.equal(wordsNumber('氏名'), 716823340627205);
});
test('columns are matched by name, then by number, and what only the number tells is marked', () => {
  const of = (...list) => list.map(([column, header]) => ({ column, header })), table = (...names) => ({ width: names.length, names });
  const at = list => list.map(x => x && (x.sure ? '' : '?') + x.at);
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'B']), table('A', 'B', 'C'))), ['0', '1']);
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'B']), table('B', 'C', 'A'))), ['2', '0'], 'moved');
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'B']), table('X', 'A'))), ['1', null], 'its number belongs to another one by name');
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'B'], [9, 'C']), table('A', 'X'))), ['0', '?1', null]);
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'A']), table('A', 'A'))), ['0', '1'], 'the same name twice, at the same places');
  assert.deepEqual(at(matchColumns(of([3, 'A']), table('A', 'A', 'B'))), ['?2'], 'a name that is there twice is no guide');
  assert.deepEqual(at(matchColumns(of([1, null], [2, null]), { width: 2, names: null })), ['0', '1'], 'no headers on either side');
  assert.deepEqual(at(matchColumns(of([1, 'A']), { width: 2, names: null })), ['?0']);
  assert.deepEqual(at(matchColumns(of([1, null]), table('A'))), ['?0']);
  assert.deepEqual(at(matchColumns(of([1, 'A'], [null, 'B']), table('A', 'B'), [0])), [null, '1'], 'a column that another step has');
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'B'], [1, 'A']), table('B', 'A'))), ['1', '0', '1']);
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'B'], [2, 'B']), table('A', 'X'))), ['0', '?1', '?1']);
  assert.deepEqual(at(matchColumns(of([1, 'A'], [2, 'A'], [1, 'A']), table('X', 'Y', 'A'))), ['?0', '?1', '?0'],
    'different saved columns with the same header stay distinct');
  assert.deepEqual(at(matchColumns(of([2, 'A'], [4, 'C'], [null, 'B'], [null, 'B']), table('X', 'A', 'B', 'C'))),
    ['1', '3', null, null], 'old unassigned steps offering the same header remain ambiguous');
});
test('the storage keeps each list for itself, the last used first, and survives what it cannot read', () => {
  const storage = memory(), store = createPlanStore(storage), { plan } = acceptPlan(whole());
  storage.setItem('other', 'x');
  assert(store.save('a', plan, 1) && store.save('b', { ...plan, name: 'B' }, 5) && store.save('c', { ...plan, name: 'C' }, 3));
  storage.setItem('csvbroin.web-plan.bad', '{');
  storage.setItem('csvbroin.web-plan.old', JSON.stringify({ used: 9, plan: { ...plan, version: 0 } }));
  assert.deepEqual(store.list().map(x => x.id), ['b', 'c', 'a']);
  assert.deepEqual(store.get('a'), { id: 'a', used: 1, plan });
  store.remove('b');
  assert.deepEqual(store.list().map(x => x.id), ['c', 'a']);
  store.clear();
  assert.deepEqual([...storage.map.keys()], ['other']);
  const full = createPlanStore({ ...memory(), setItem() { throw Error('full'); } });
  assert.equal(full.save('a', plan), false);
  const none = createPlanStore(null);
  assert.deepEqual([none.save('a', plan), none.list(), none.size()], [false, [], 0]);
});

test('a wait for the value of a column has a version of its own, so that an older one refuses it (#121)', () => {
  const raw = whole(), wait = { kind: 'wait', mode: 'value', column: 3, header: '品名', seconds: 20 };
  raw.steps.splice(1, 1, { ...wait, text: 'SECRET', value: 'SECRET' });
  assert.deepEqual(acceptPlan(raw), { why: 'version' });
  const plan = makePlan(raw);
  assert.equal(plan.version, 3);
  assert.deepEqual(plan.steps[1], wait);
  assert(!JSON.stringify(plan).includes('SECRET'));
  assert.deepEqual(acceptPlansFile(JSON.parse(JSON.stringify(plansFile([whole(), plan])))).plans, [whole(), plan]);
  assert.deepEqual(acceptPlan({ ...whole(), version: 3 }), { why: 'version' }, 'the others keep theirs');
  // With a dialog too. What is not known yet stays so.
  const dialog = { kind: 'click', target: { role: 'click', type: 'BUTTON:button', id: '', name: '', label: 1, dialog: 2 } };
  assert.equal(makePlan({ ...raw, steps: [...raw.steps, dialog] }).version, 3);
  assert.deepEqual(makePlan({ ...raw, steps: [{ kind: 'wait', mode: 'value', column: 'x', header: 5, seconds: 0 }] }).steps, [{ kind: 'wait', mode: 'value', column: null, header: null, seconds: 30 }]);
  assert(!samePlan(plan, makePlan({ ...raw, steps: raw.steps.map(step => step.mode ? { ...step, column: 4 } : step) })));
});

test('checkbox words require v4, exact entries and a checkbox target (#122)',()=>{
  const base=whole(), step=base.steps[0];
  step.target.type='checkbox';
  const entry={source:42,action:'on'};
  step.mapping={kind:'checkbox',entries:[entry,{source:0,action:'skip'}]};
  for (const version of [1,2,3,5]) assert(!acceptPlan({...base,version}).plan);
  const plan=makePlan(base);
  assert.equal(plan.version,4);
  assert.equal(plan.steps[0].mapping.entries[0].source,0);
  assert.deepEqual(acceptPlansFile(plansFile([plan])).plans,[plan]);
  const other=structuredClone(plan);
  other.steps[0].mapping.entries=[];
  assert(!samePlan(plan,other));
  assert.deepEqual(acceptPlan(other).plan,other);
  for (const entries of [[entry,entry],[{...entry,raw:'x'}],[{...entry,source:-1}],[{...entry,source:2**53}],
    [{...entry,action:'choose'}],Array.from({length:101},(_,source)=>({...entry,source}))]) {
    step.mapping.entries=entries;
    assert(!acceptPlansFile(plansFile([whole(),{...base,version:4}])).plans);
  }
  step.mapping.entries=step.mapping.entries.slice(1);
  assert(makePlan(base));
  step.target.type='radio';
  assert.equal(makePlan(base),null);
});

test('radio mappings round trip by number, without a source or option label (#122)',()=>{
  const base=whole(), step=base.steps[0];
  step.target={...field,type:'radio',form:'',name:'plan',id:'',heading:undefined};
  const one={source:1,action:'choose',option:4};
  step.mapping={kind:'radio',entries:[one,{source:3,action:'skip'}]};
  const plan=makePlan(base);
  assert.equal(plan.version,4);
  assert.deepEqual(acceptPlansFile(JSON.parse(JSON.stringify(plansFile([plan])))).plans,[plan]);
  for (const entry of [{...one,option:-1},{...one,option:1.1},{...one,text:'急ぎ'},
      {...one,action:'skip'},{source:1,action:'choose'},{source:1,action:'off'}]) {
    step.mapping.entries=[entry];
    assert(!acceptPlansFile(plansFile([whole(),{...base,version:4}])).plans);
  }
  step.mapping.entries=[one];
  step.target={...field,type:'checkbox'};
  assert.equal(makePlan(base),null);
});
