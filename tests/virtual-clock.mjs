// A clock that nobody waits for (#128): timers and messages of a MessageChannel run one by one, in the order of
// their time and, at the same time, in the order they were asked for. Every one is a task of its own of Node, so
// that all promises that go on because of it are done before the next one, and before the time moves on.
// It holds only where nothing else is waited for (files, real timers, real messages): give all of these to the code.
// Work itself takes no time here, except for code that goes on and on without a pause: it must come to its limit too.
// dateRate: how fast Date.now() goes by this clock.
export function virtualClock({ dateRate = 1 } = {}) {
  const waiting = new Map(); // By number, so in the order they were asked for.
  let now = 0, serial = 0, running = false, still = 0;
  const add = (ms, fn) => {
    waiting.set(++serial, { at: now + ms, fn });
    if (!running) { running = true; setImmediate(next); }
    return serial;
  };
  function next() {
    let first = null;
    for (const [id, { at }] of waiting) if (first === null || at < waiting.get(first).at) first = id;
    if (first === null) { running = false; return; }
    const { at, fn } = waiting.get(first);
    waiting.delete(first);
    if (at > now) { now = at; still = 0; } else if (++still > 1000) ++now; // The tests come to 56.
    setImmediate(next); // Before the call: an error in it must not stop the clock.
    fn();
  }
  class Port {
    onmessage = null;
    postMessage(data) {
      const copy = structuredClone(data), { other } = this;
      add(0, () => { if (!other.closed) other.onmessage?.({ data: copy }); });
    }
    close() { this.closed = this.other.closed = true; }
  }
  return {
    // At least 1 ms, as in Node: what looks again and again without a pause must come to its limit.
    setTimeout: (fn, ms = 0, ...args) => add(Math.max(1, Number(ms) || 0), () => fn(...args)),
    clearTimeout: id => { waiting.delete(id); },
    performance: { now: () => now },
    Date: { now: () => Math.floor(now * dateRate) },
    MessageChannel: class {
      constructor() {
        this.port1 = new Port();
        this.port2 = new Port();
        this.port1.other = this.port2;
        this.port2.other = this.port1;
      }
    },
  };
}
