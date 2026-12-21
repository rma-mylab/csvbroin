import assert from 'node:assert/strict';
import { test } from 'node:test';
import { locateWebPreflightIssue, webCellReturnPosition } from '../prototype/combined-check/web-preflight.mjs';
const columns = [34, 56, 78];

test('a problem keeps only its fixed reason, step, display row and local table identity', () => {
  const selected = [{ number: 5, columns: [78] }];
  const issue = locateWebPreflightIssue({ code: 'value', position: 1, step: 3, columnId: 78, detail: 'Never stored' }, selected, [null, 78, 78], 9);
  assert.deepEqual(issue, { code: 'value', generation: 9, stepNumber: 3, rowNumber: 5, columnId: 78 });
  assert.deepEqual(webCellReturnPosition(issue, 9, columns), { rowNumber: 5, columnNumber: 3 });
});
test('replacement, stale generation and ambiguous column never supply a fallback cell', () => {
  const issue = locateWebPreflightIssue({ code: 'value', position: 2, step: 3, columnId: 78 },
    [{ number: 1, columns }, { number: 2, columns }], columns, 9);
  assert.deepEqual(webCellReturnPosition(issue, 9, columns), { rowNumber: 2, columnNumber: 3 });
  assert.equal(webCellReturnPosition(issue, 10, columns), null); // Table changed; even matching numeric IDs are stale.
  assert.equal(webCellReturnPosition(issue, 9, [34, 56]), null);
  assert.equal(webCellReturnPosition(issue, 9, [34, 78, 78]), null);
  const at = message => locateWebPreflightIssue(message, [{ number: 1, columns }], columns, 9);
  assert.equal(at({ code: 'context', position: 1, columnId: 78 }), null);
  // Only a value is corrected in a cell; a target is corrected in its step.
  for (const [message, step, row] of [[{ code: 'value', position: 2, step: 3, columnId: 78 }, 3, null], [{ code: 'target', step: 3, position: 1, columnId: 78 }, 3, null],
    [{ code: 'target', step: 2 }, 2, null], [{ code: 'target', step: 4 }, null, null]])
    assert.deepEqual([at(message).stepNumber, at(message).rowNumber], [step, row], JSON.stringify(message));
});
