// Where the steps are kept between two uses: the storage of the extension's own pages. It needs
// no permission, never leaves this browser and goes when the extension is removed. One entry for
// each saved list of steps, so that two panels do not write over each other's.
import { acceptPlan } from './web-plans.mjs';

const prefix = 'csvbroin.web-plan.';
export function createPlanStore(storage) {
  const keys = () => {
    try { return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(key => key?.startsWith(prefix)); }
    catch { return []; }
  };
  function read(key) {
    try {
      const { used, plan } = JSON.parse(storage.getItem(key)), found = acceptPlan(plan);
      return found.plan ? { id: key.slice(prefix.length), used: Number.isFinite(used) ? used : 0, plan: found.plan } : null;
    } catch { return null; }
  }
  return Object.freeze({
    // All that can be read, the last used one first.
    list: () => keys().map(read).filter(Boolean).sort((a, b) => b.used - a.used),
    get: id => read(prefix + id),
    // False if there is no room or no storage.
    save(id, plan, used = Date.now()) {
      try { storage.setItem(prefix + id, JSON.stringify({ used, plan })); return true; } catch { return false; }
    },
    remove(id) { try { storage.removeItem(prefix + id); } catch {} },
    // Also what can no longer be read.
    clear() { for (const key of keys()) try { storage.removeItem(key); } catch {} },
    size: () => keys().length,
  });
}
