import assert from 'node:assert/strict';
import { test } from 'node:test';
import { locateWebPreflightIssue, webCellReturnPosition } from '../prototype/combined-check/web-preflight.mjs';
const columns = [34, 56, 78];

test('Web preflight stores only fixed reason, display row and local table identity', () => {
  const selected = [{ number: 5, columns: [78] }];
  const issue = locateWebPreflightIssue({ code: 'value', position: 1, columnId: 78, detail: 'Never stored' }, selected, 9);
  assert.deepEqual(issue, { code: 'value', generation: 9, rowNumber: 5, columnId: 78 });
  assert.deepEqual(webCellReturnPosition(issue, 9, columns), { rowNumber: 5, columnNumber: 3 });
});
test('replacement, stale generation and ambiguous column never supply a fallback cell', () => {
  const issue = locateWebPreflightIssue({ code: 'blank', position: 2, columnId: 78 },
    [{ number: 1, columns }, { number: 2, columns }], 9);
  assert.deepEqual(webCellReturnPosition(issue, 9, columns), { rowNumber: 2, columnNumber: 3 });
  assert.equal(webCellReturnPosition(issue, 10, columns), null); // Table changed; even matching numeric IDs are stale.
  assert.equal(webCellReturnPosition(issue, 9, [34, 56]), null);
  assert.equal(webCellReturnPosition(issue, 9, [34, 78, 78]), null);
  assert.equal(locateWebPreflightIssue({ code: 'context', position: 1, columnId: 78 },
    [{ number: 1, columns }], 9), null);
  assert.equal(locateWebPreflightIssue({ code: 'target', position: 2, columnId: 78 },
    [{ number: 1, columns }], 9), null);
});
