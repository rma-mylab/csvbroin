import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDiagnosticLog, createRunDiagnosticLog, diagnosticFilename, readChromiumMajor } from '../src/diagnostics.mjs';

test('records safe progress and distinct reasons, without claiming uncertain effects', () => {
  let time = 500.5;
  const log = createDiagnosticLog({ extensionVersion: '0.1.0', browserMajor: 151, now: () => time });
  assert.equal(log.record('pick', 'binding', 'PICK_REQUESTED'), true);
  time += 55;
  assert.equal(log.record('pick', 'identify', 'TARGET_SELECTED'), true);
  time += 90;
  assert.equal(log.record('input', 'verify_target', 'TARGET_AMBIGUOUS'), true);
  time += 10;
  assert.equal(log.record('check_button', 'dispatch', 'CONNECTION_LOST_RESULT_UNKNOWN'), true);
  assert.equal(log.record('check_button', 'dispatch', 'CONTEXT_CHANGED_RESULT_UNKNOWN'), true);
  time += 165;
  assert.equal(log.record('scroll', 'verify_result', 'ACTION_VERIFIED'), true);
  const result = JSON.parse(log.snapshot());
  assert.deepEqual(Object.keys(result), ['schemaVersion', 'extensionVersion', 'chromiumMajor', 'dropped', 'events']);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.extensionVersion, '0.1.0');
  assert.equal(result.chromiumMajor, 151);
  assert.deepEqual(result.events.map(event => [event.sequence, event.elapsedMs, event.outcome]), [
    [1, 0, 'progress'], [2, 0, 'progress'], [3, 100, 'not_executed'],
    [4, 100, 'unknown'], [5, 100, 'unknown'], [6, 300, 'verified'],
  ]);
  assert.match(result.events[2].summary, /複数一致/);
  assert.match(result.events[3].summary, /接続が切れ/);
  assert.match(result.events[4].summary, /対象画面が変わり/);
  assert.equal(log.record('pick', 'dispatch', 'CONNECTION_LOST_RESULT_UNKNOWN'), false);
  assert.equal(log.record('input', 'identify', 'PICK_CANCELLED'), false);
  assert.equal(log.record('input', 'verify_result', 'TARGET_AMBIGUOUS'), false);
});

test('ignores foreign values, keys, payloads and exception text without reading extra values', () => {
  const token = 'FAKE_TEST_CANARY_9df1';
  let clockCalls = 0;
  const log = createDiagnosticLog({ extensionVersion: '0.1.0 ' + token, browserMajor: '151' + token, now: () => ++clockCalls });
  const canary = {
    url: 'https://example.invalid/?ticket=' + token,
    id: token,
    name: token,
    label: token,
    csv: '"Tokyo","' + token + '"',
    path: token + '.csv',
    password: token,
    exception: new Error(token),
    get cannotBeRead() { assert.fail('unexpected read of unrelated product data'); },
    toString() { assert.fail('unexpected coercion of product data'); },
  };
  assert.equal(log.record(canary, 'identify', 'TARGET_SELECTED'), false);
  assert.equal(log.record('pick', canary, 'TARGET_SELECTED'), false);
  assert.equal(log.record('pick', 'identify', canary), false);
  assert.equal(log.record('pick', 'identify', 'toString'), false);
  assert.equal(log.record('pick', 'identify', '__proto__'), false);
  assert.equal(log.record('pick', 'identify', 'TARGET_SELECTED' + token), false);
  assert.equal(clockCalls, 1);
  assert.equal(log.record('input', 'verify_target', 'INTERNAL_BEFORE_ACTION', canary), true);
  assert.equal(log.record('check_button', 'verify_result', 'INTERNAL_RESULT_UNKNOWN', canary), true);
  const snapshot = log.snapshot();
  assert(!snapshot.includes(token), 'diagnostic content contains a disallowed value');
  assert.equal(diagnosticFilename, 'csvbroin-diagnostics.json');
  const parsed = JSON.parse(snapshot);
  assert.equal(parsed.extensionVersion, null);
  assert.equal(parsed.chromiumMajor, null);
  assert.deepEqual(parsed.events.map(event => event.outcome), ['not_executed', 'unknown']);
});

test('limits retained size, keeps a stable preview and clears session data', () => {
  let time = 0;
  const log = createDiagnosticLog({ now: () => (time += 101) });
  for (let i = 0; i < 400; i++) assert(log.record('check_button', 'verify_result', 'CONTEXT_CHANGED_RESULT_UNKNOWN'));
  const preview = log.snapshot();
  const result = JSON.parse(preview);
  assert.equal(result.events.length, 64);
  assert.equal(result.dropped, 336);
  assert.equal(result.events[0].sequence, 337);
  assert.equal(result.events.at(-1).sequence, 400);
  assert(new TextEncoder().encode(preview).byteLength < 32 * 1024);
  log.record('pick', 'identify', 'TARGET_AMBIGUOUS');
  assert.notEqual(log.snapshot(), preview);
  assert.equal(JSON.parse(preview).events.at(-1).sequence, 400);
  log.clear();
  assert.deepEqual(JSON.parse(log.snapshot()).events, []);
  assert.equal(JSON.parse(log.snapshot()).dropped, 0);
  log.record('pick', 'binding', 'PICK_REQUESTED');
  assert.equal(JSON.parse(log.snapshot()).events[0].sequence, 1);
});

test('retains only validated versions and tolerates a missing, failing or drifting clock', () => {
  assert.equal(readChromiumMajor([{ brand: 'Chromium', version: '151', unused: 'not retained' }]), 151);
  assert.equal(readChromiumMajor([{ brand: 'Chromium', version: '150' }, { brand: 'Google Chrome', version: '151' }]), 151);
  assert.equal(readChromiumMajor(undefined), null);
  assert.equal(readChromiumMajor([{ brand: 'Chromium', version: '151.0.1' }]), null);
  assert.equal(readChromiumMajor([{ brand: 'Chromium', version: '15\n' }]), null);
  assert.equal(readChromiumMajor([{ brand: 'Other Browser', version: '151' }]), null);
  assert.equal(JSON.parse(createDiagnosticLog({ extensionVersion: '0.1.0\n', browserMajor: 4000 }).snapshot()).extensionVersion, null);
  assert.equal(JSON.parse(createDiagnosticLog({ extensionVersion: '0.1.65536' }).snapshot()).extensionVersion, null);
  let next = 0;
  const readings = [100.25, 400.1, 50, Number.MAX_VALUE];
  const log = createDiagnosticLog({ now: () => readings[next++] });
  for (let i = 0; i < 4; i++) assert(log.record('pick', 'binding', 'PICK_REQUESTED'));
  assert.deepEqual(JSON.parse(log.snapshot()).events.map(event => event.elapsedMs), [200, 200, 86400000, 86400000]);
  const failed = createDiagnosticLog({ now() { throw new Error('not included'); } });
  assert(failed.record('pick', 'binding', 'PICK_REQUESTED'));
  assert.equal(JSON.parse(failed.snapshot()).events[0].elapsedMs, 0);
});

test('execution records only a bounded set of fixed codes and displayed whole row numbers', () => {
  const log = createRunDiagnosticLog({ now: () => 0 });
  const marker = 'https://example.invalid/SECRET';
  for (const bad of [null, '2', -1, 0, 2001, 1.2, { id: 17 }]) {
    assert.equal(log.record('batch_run', 'verify_result', 'COMPLETE', 'verified', bad), false);
  }
  assert.equal(log.record(marker, 'verify_result', 'COMPLETE', 'verified'), false);
  assert.equal(log.record('batch_run', marker, 'COMPLETE', 'verified'), false);
  assert.equal(log.record('batch_run', 'verify_result', 'COMPLETE', marker), false);
  assert.equal(log.record('batch_run', 'verify_result', marker, 'unknown', 2, { url: marker }), true);
  assert.equal(log.record('batch_run', 'verify_result', 'TIME', 'partial', 2), true);
  assert.equal(log.record('batch_run', 'prepare', 'OPTION_INVALID', 'not_executed'), true);
  assert.equal(log.record('single_run', 'verify_result', 'COMPLETE', 'verified', 2), true);
  const text = log.snapshot();
  assert(!text.includes(marker));
  assert.deepEqual(JSON.parse(text).events.map(e => [e.code, e.outcome, e.rowNumber]), [
    ['PROTOCOL', 'unknown', 2], ['TIME', 'partial', 2], ['OPTION_INVALID', 'not_executed', undefined],
    ['COMPLETE', 'verified', 2],
  ]);
  for (let i = 0; i < 65; i++) assert(log.record('batch_run', 'dispatch', 'START_REQUESTED', 'progress', 2));
  const current = JSON.parse(log.snapshot());
  assert.equal(current.events.length, 64);
  assert.equal(current.dropped, 5);
  assert.equal(JSON.parse(text).events.length, 4);
  log.clear();
  assert.deepEqual(JSON.parse(log.snapshot()).events, []);
});
