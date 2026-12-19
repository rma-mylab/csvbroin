// What came of each row of the table, in memory only. Pure: it knows no page and no value.
// Rows are known by the id the table gives them. An id is never used twice, so a row that
// was added, or another table, can never take over the result of a former one.
//   done:    every step was carried out (whether the site accepted it is not known)
//   skipped: not started, because a value does not fit its field
//   review:  ended on the way, after something was typed or clicked
//   pending: not run; with a reason if it stopped before anything was done
export const rowStates = Object.freeze(['done', 'skipped', 'review', 'pending']);
const codes = new Set(['missing', 'many', 'changed', 'blocked', 'value', 'text', 'reverted',
  'elsewhere', 'loading', 'unknown', 'cancel', 'context']);
const whole = (n, least) => Number.isSafeInteger(n) && n >= least;

export function createRowResults() {
  const rows = new Map();
  return Object.freeze({
    // step: where it ended, from 1. code: why, a fixed word. at: when, in milliseconds.
    // revision: which state of the row's values was used, as a number.
    record(id, { state, step = null, code = null, at, revision = 0 }) {
      if (!whole(id, 1) || !rowStates.includes(state) || !whole(at, 0) || !whole(revision, 0) ||
          (step !== null && !whole(step, 1)) || (code !== null && !codes.has(code))) throw Error('RESULT_INVALID');
      rows.set(id, Object.freeze({ state, step, code, at, revision }));
    },
    get: id => rows.get(id) ?? null,
    // Rows that must not be sent again unless the user says so.
    settled: id => ['done', 'review'].includes(rows.get(id)?.state),
    size: () => rows.size,
    // Forgets every row that is not in the table any more.
    keep(ids) {
      const there = new Set(ids);
      for (const id of [...rows.keys()]) if (!there.has(id)) rows.delete(id);
    },
    count(ids) {
      const sum = { done: 0, skipped: 0, review: 0, pending: 0 };
      for (const id of ids) sum[rows.get(id)?.state ?? 'pending']++;
      return sum;
    },
  });
}
