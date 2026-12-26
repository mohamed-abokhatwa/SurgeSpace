/** Which names along an axis can be written without touching each other: the first and the last come first, then left to right.
 *  `end`: written to the left of its place. */
export function placeNames(items: { x: number; label: string }[], x0: number, x1: number, charW = 6.4, gap = 8): Map<number, 'start' | 'end'> {
  const out = new Map<number, 'start' | 'end'>(), used: [number, number][] = [], free = (a: number, b: number) => a >= x0 - 1 && b <= x1 + 1 && used.every(([p, q]) => b + gap <= p || a - gap >= q);
  const order = [...items.keys()]; if (order.length > 2) { const last = order.pop()!; order.splice(1, 0, last); }
  for (const i of order) { const w = items[i].label.length * charW + 3, x = items[i].x; if (!items[i].label) continue; if (free(x, x + w)) { out.set(i, 'start'); used.push([x, x + w]); } else if (free(x - w, x)) { out.set(i, 'end'); used.push([x - w, x]); } }
  return out;
}
