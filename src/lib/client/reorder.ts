/** Moves the item at `from` so it sits before position `to` (a gap index, 0..length). Returns the same array if nothing changes. */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || from === to || from + 1 === to) return list;
  const n = [...list];
  const [m] = n.splice(from, 1);
  n.splice(to > from ? to - 1 : to, 0, m);
  return n;
}
