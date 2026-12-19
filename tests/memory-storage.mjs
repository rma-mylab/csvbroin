// The browser's storage, in memory, for the unit tests.
export const memory = () => {
  const map = new Map();
  return { map, get length() { return map.size; }, key: i => [...map.keys()][i] ?? null, getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); }, removeItem: key => { map.delete(key); } };
};
