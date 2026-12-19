// Which column of a newly loaded table stands for each column of the former one.
// Only header names and the number of columns are looked at; nothing is kept.
export function compareTables(former, values, header) {
  const width = former.columns.length, next = values[0];
  const before = former.header ? former.rows[0].values : null;
  const same = former.header === header && width === next.length &&
    (!header || before.every((name, i) => name === next[i]));
  // The same layout, or no names on either side: column by position.
  if (same || (!former.header && !header))
    return { same, map: former.columns.map((_, i) => i < next.length ? i : null) };
  if (former.header !== header) return { same, map: former.columns.map(() => null) };
  // By name, and only a name that appears exactly once on both sides.
  const only = (names, name) => names.indexOf(name) === names.lastIndexOf(name);
  return { same, map: before.map(name =>
    name.trim() && only(before, name) && next.includes(name) && only(next, name) ? next.indexOf(name) : null) };
}
