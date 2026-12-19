// How far one row has come, step by step. The worker keeps it, so that it survives a page
// that moves on. Pure: it knows neither the page nor the rows around it.
export function createStepRun(count) {
  let at = 0, sent = false, touched = false, before = false;
  return Object.freeze({
    // Place of the step to do now (from 0), or null when the row is finished.
    current: () => at < count ? at : null,
    // Call right before the command that operates the page. Never true twice for one step,
    // unless the page itself said that it did nothing. writes: not just a scroll.
    issue(writes) {
      if (sent || at >= count) return false;
      before = touched;
      sent = true;
      touched ||= Boolean(writes);
      return true;
    },
    notDone() { if (sent) { sent = false; touched = before; } },
    finish() { if (at < count) { at += 1; sent = false; } },
    // step: the one to do now, from 1. unsure: it was sent and nobody knows what came of it.
    state: () => Object.freeze({ step: Math.min(at + 1, count), done: at, touched, unsure: sent }),
  });
}
