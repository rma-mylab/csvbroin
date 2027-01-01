// What came of each row of the table, in memory only. Pure: it knows no page and no value.
// Rows are known by the id the table gives them. An id is never used twice, so a row that
// was added, or another table, can never take over the result of a former one.
//   success: every step was carried out, and the text that tells a success came
//   done:    every step was carried out (whether the site accepted it is not known)
//   skipped: not started, because a value does not fit its field
//   review:  ended on the way after something was typed or clicked, or without that text
//   pending: not run; with a reason if it stopped before anything was done
export const rowStates = Object.freeze(['success', 'done', 'skipped', 'review', 'pending']);
const codes = new Set(['missing', 'many', 'changed', 'shifted', 'pace-changed', 'page-changed', 'choice-changed', 'blocked', 'unset', 'skip', 'reselect', 'value', 'text', 'reverted',
  'elsewhere', 'loading', 'unknown', 'cancel', 'context', 'mark', 'stale', 'reload', 'confirm-dismissed', 'former-click', 'former-input',
  'former-last-click', 'former-last-input', 'same', 'gone', 'empty']);
const whole = (n, least) => Number.isSafeInteger(n) && n >= least;

const two = n => String(n).padStart(2, '0');
// The results as a file that Excel opens. Only the place of each row, fixed words and the
// time: never a value, a header, an address or a text that was looked for.
// ids: the rows in order. result: of an id, or null. names, reasons: the fixed words to write.
export function resultsFile(ids, result, names, reasons) {
  const lines = ids.map((id, i) => {
    const { state = 'pending', step, code, at } = result(id) ?? {}, time = at === undefined ? null : new Date(at);
    return [i + 1, names[state], step ?? '', code ? reasons[code] ?? reasons.unknown : '', time ?
      [time.getFullYear(), two(time.getMonth() + 1), two(time.getDate())].join('-') + ' ' +
      [time.getHours(), time.getMinutes(), time.getSeconds()].map(two).join(':') : ''].join(',');
  });
  return '\uFEFF' + ['行番号,結果,止まった手順,理由,時刻', ...lines].join('\r\n') + '\r\n';
}

export function createRowResults() {
  const rows = new Map();
  return Object.freeze({
    // step: where it ended, from 1. code: why, a fixed word. at: when, in milliseconds.
    // revision: which state of the row's values was used, as a number.
    record(id, { state, step = null, code = null, at, revision = 0, columnId }) {
      if (!whole(id, 1) || !rowStates.includes(state) || !whole(at, 0) || !whole(revision, 0) ||
          (step !== null && !whole(step, 1)) || (code !== null && !codes.has(code))) throw Error('RESULT_INVALID');
      rows.set(id, Object.freeze({ state, step, code, at, revision, ...(state==="skipped" && whole(columnId,1) ? { columnId } : {}) }));
    },
    get: id => rows.get(id) ?? null,
    // Rows that must not be sent again unless the user says so.
    settled: id => ['success', 'done', 'review'].includes(rows.get(id)?.state),
    size: () => rows.size,
    // Forgets every row that is not in the table any more.
    keep(ids) {
      const there = new Set(ids);
      for (const id of [...rows.keys()]) if (!there.has(id)) rows.delete(id);
    },
    count(ids) {
      const sum = { success: 0, done: 0, skipped: 0, review: 0, pending: 0 };
      for (const id of ids) sum[rows.get(id)?.state ?? 'pending']++;
      return sum;
    },
  });
}
