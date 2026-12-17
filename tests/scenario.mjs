import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_SCOPE, MAX_SCENARIO_BYTES, MAX_SCENARIO_STEPS, ScenarioError,
  encodeScenario, parseScenario, resolveScenarioColumns, validateScenario,
} from '../src/scenario.mjs';

function sample() {
  return {
    version: 1, scope: DEMO_SCOPE,
    steps: [
      { type: 'click', targetKey: 'search', purpose: 'search' },
      { type: 'wait', conditionKey: 'demo-search-result', timeoutMs: 2000 },
      { type: 'fill', targetKey: 'item', source: { kind: 'column', slot: 'c1' } },
      { type: 'fill', targetKey: 'note', source: { kind: 'column', slot: 'c2' } },
      { type: 'select', targetKey: 'region', source: { kind: 'constant', key: 'regionNorth' } },
      { type: 'scroll', targetKey: 'preview' },
      { type: 'click', targetKey: 'register', purpose: 'register' },
      { type: 'assert', conditionKey: 'demo-registration-marker' },
    ],
    columns: [{ slot: 'c1', headingKey: 'item' }, { slot: 'c2', headingKey: 'note' }],
  };
}
const code = value => err => err instanceof ScenarioError && err.code === value && err.message === value;
const table = (columns, headings) => ({
  header: true, columns, rows: [{ id: 1, values: headings }],
});
test('read/write a typed scenario without an execution or runtime handle', () => {
  const initial = sample();
  const serialized = encodeScenario(initial);
  const restored = parseScenario(serialized);
  assert.deepEqual(restored, initial);
  assert.notEqual(restored, initial);
  restored.steps[2].source.slot = 'c8';
  assert.equal(initial.steps[2].source.slot, 'c1');
  assert.equal(encodeScenario(parseScenario(serialized)), serialized);
  assert(!/documentId|tabId|https?:|架空の品名/.test(serialized));
});

test('rebind approved headings uniquely even when order and column IDs changed', () => {
  const a = table([9, 8, 7], ['地区', 'メモ', '品名']);
  // Resolving links must not get data from below the header.
  a.rows[1] = { get values() { assert.fail('read data from second row'); } };
  assert.deepEqual(resolveScenarioColumns(sample(), a), [
    { slot: 'c1', columnId: 7, reason: 'READY' },
    { slot: 'c2', columnId: 8, reason: 'READY' },
  ]);
  assert.deepEqual(resolveScenarioColumns(sample(), table([0, 4], ['品名', 'メモ'])).map(x => x.columnId), [0, 4]);
});

test('missing, duplicate, invalid header and nonportable columns stay unbound', () => {
  assert.deepEqual(resolveScenarioColumns(sample(), table([1, 2], ['品名', '品名'])), [
    { slot: 'c1', columnId: null, reason: 'AMBIGUOUS' },
    { slot: 'c2', columnId: null, reason: 'MISSING' },
  ]);
  assert.equal(resolveScenarioColumns(sample(), table([1, 2], ['品名', ' 品名 ']))[0].reason, 'AMBIGUOUS');
  for (const invalid of [undefined, {}, { ...table([1, 2], ['品名', 'メモ']), header: false },
    table([1, 1], ['品名', 'メモ']), table([1, 2], ['品名']), table([, 2], ['品名', 'メモ'])]) {
    assert(resolveScenarioColumns(sample(), invalid).every(x => x.reason === 'NO_HEADER' && x.columnId === null));
  }
  const s = sample();
  s.columns[0].headingKey = null;
  assert.deepEqual(resolveScenarioColumns(s, table([1, 2], ['品名', 'メモ']))[0],
    { slot: 'c1', columnId: null, reason: 'REMAP' });
});

test('reject a changed version, real scope, raw element key, or mismatched operation', () => {
  for (const [mutate, reason] of [
    [s => { s.version = 2; }, 'VERSION'],
    [s => { s.scope = 'non-demo'; }, 'SCOPE'],
    [s => { s.steps[0].targetKey = 'external-selector'; }, 'CLICK_KIND'],
    [s => { s.steps[0].purpose = 'register'; }, 'CLICK_KIND'],
    [s => { s.steps[2].targetKey = 'region'; }, 'TARGET'],
    [s => { s.steps[1].conditionKey = 'other-result'; }, 'CONDITION'],
    [s => { s.steps[1].timeoutMs = 90000; }, 'WAIT_LIMIT'],
    [s => { s.steps[4].source.key = 'noteExample'; }, 'CONSTANT'],
    [s => { s.steps[4].source.key = 'toString'; }, 'CONSTANT'],
    [s => { s.steps[7].type = 'unknown'; }, 'STEP_TYPE'],
  ]) {
    const s = sample();
    mutate(s);
    assert.throws(() => parseScenario(JSON.stringify(s)), code(reason));
  }
});

test('reject raw values, unknown fields, unbound slots and live properties instead of leaking them', () => {
  const secretMarker = 'DEMO_TEST_MARKER_NOT_FOR_EXPORT';
  for (const [mutate, reason] of [
    [s => { s.steps[2].source = { kind: 'constant', key: secretMarker }; }, 'CONSTANT'],
    [s => { s.steps[2].source = { kind: 'column', slot: 'c1', value: secretMarker }; }, 'SHAPE'],
    [s => { s.columns[0].headingKey = secretMarker; }, 'COLUMN_HEADING'],
    [s => { s.steps[0].tabId = 94; }, 'SHAPE'],
    [s => { s.csv = secretMarker; }, 'SHAPE'],
    [s => { s.columns.pop(); }, 'COLUMN_MISSING'],
    [s => { s.columns[1].slot = 'c1'; }, 'COLUMN_SLOT'],
  ]) {
    const s = sample();
    mutate(s);
    assert.throws(() => encodeScenario(s), code(reason));
    assert.throws(() => parseScenario(JSON.stringify(s)), code(reason));
  }
  const s = sample();
  Object.defineProperty(s, 'steps', { enumerable: true, get() { assert.fail('getters are not scenario data'); } });
  assert.throws(() => validateScenario(s), code('SHAPE'));
});

test('reject malformed JSON and bound input size and step count before using data', () => {
  assert.throws(() => parseScenario('{'), code('BAD_JSON'));
  assert.throws(() => parseScenario('X'.repeat(MAX_SCENARIO_BYTES + 1)), code('BYTE_LIMIT'));
  assert.throws(() => parseScenario('語'.repeat(Math.floor(MAX_SCENARIO_BYTES / 3) + 1)), code('BYTE_LIMIT'));
  const s = sample();
  s.steps = Array.from({ length: MAX_SCENARIO_STEPS + 1 }, () => s.steps[0]);
  assert.throws(() => encodeScenario(s), code('SHAPE'));
});
