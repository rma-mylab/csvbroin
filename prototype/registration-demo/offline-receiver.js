// A rehearsal-only receipt simulator. Lives in this extension-owned demo
// document. Never persists, contacts a server, or sends values to a worker.
const csvbroinOfflineReceipt = (() => {
  const attempts = new Set(), records = new Set();
  let number = 0;
  async function receive(data, withhold) {
    const { attempt, item, note, region } = data;
    if (!/^[0-9a-f-]{36}$/.test(attempt) || typeof item !== 'string' || !item || item.length > 80 ||
        typeof note !== 'string' || note.length > 120 || !['N', 'S'].includes(region)) return null;
    const record = JSON.stringify([item, note, region]);
    if (attempts.has(attempt) || records.has(record) || number >= 999999) return null;
    attempts.add(attempt);
    records.add(record);
    const receipt = String(++number);
    // The simulator has accepted the request even in this exercise.
    // An omitted response must never become extension-side success.
    if (withhold) return null;
    return Object.freeze({ attempt, number: receipt });
  }
  return Object.freeze({ receive });
})();
