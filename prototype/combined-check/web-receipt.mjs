// Per-run in-memory evidence only. No browser/Node APIs, selectors, timers, logging or I/O.
// Caller binds BOTH values to the same unique, user-mapped final result of the same
// document/operation. Pass null if ambiguous or unavailable, never parse raw HTML.
// An observed receipt is not a durable downstream idempotency guarantee.
const token = s => typeof s === 'string' && s.length > 0 && s.length <= 512 && s.trim() !== '';
const validBaseline = b => b && typeof b === 'object' &&
  ((b.rowKey === '' && b.receiptId === '') || (token(b.rowKey) && token(b.receiptId)));

export function createReceiptGate() {
  const rowKeys = new Set(), receiptIds = new Set();
  let phase = 'idle', expected = '', dispatchCount = 0;
  const halt = () => {
    if (phase === 'unknown' || phase === 'sent') {
      expected = ''; phase = 'unknown'; return 'RESULT_UNKNOWN';
    }
    expected = ''; phase = 'stopped'; return 'NOT_DISPATCHED';
  };
  return Object.freeze({
    // A wholly blank but available result is distinct from a missing result mapping.
    arm(key, baseline) {
      if (phase !== 'idle' || !token(key) || !validBaseline(baseline) ||
          key === baseline.rowKey || rowKeys.has(key) || dispatchCount >= 20) return halt();
      if (baseline.receiptId !== '') {
        rowKeys.add(baseline.rowKey); receiptIds.add(baseline.receiptId);
      }
      expected = key; phase = 'armed'; return 'ARMED';
    },
    // Call immediately BEFORE a manual/automatic side effect becomes possible.
    // Only this transition authorizes one action. A lost response never authorizes replay.
    dispatch() {
      if (phase !== 'armed') return halt();
      ++dispatchCount; rowKeys.add(expected); phase = 'sent'; return 'DISPATCH_ONCE';
    },
    // Call once for the final jointly-read snapshot (e.g. after change, or at timeout).
    // Caller may wait read-only first; it must not issue another action while waiting.
    observe(result) {
      if (phase !== 'sent') return halt();
      if (!result || result.confirmed !== true || result.rowKey !== expected ||
          !token(result.receiptId) || receiptIds.has(result.receiptId)) return halt();
      receiptIds.add(result.receiptId); expected = ''; phase = 'idle'; return 'RECEIPT_CONFIRMED';
    },
    stop: halt
  });
}
