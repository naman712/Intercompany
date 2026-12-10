// Bounded subset-sum on integer cents (P7, recharge netting).

export interface SubsetItem { id: string; cents: number }

/**
 * Find a set of 2..maxSize items (including every id in `required`) whose cents sum equals `target` (± tolerance).
 * Candidates are expected pre-sorted by relevance (date); at most `maxCandidates` are considered.
 * Returns the first set found (smallest sets first), or null.
 */
export function findSubset(
  items: SubsetItem[], target: number, opts: { required?: string[]; maxSize?: number; minSize?: number; maxCandidates?: number; tolerance?: number; maxNodes?: number } = {},
): string[] | null {
  const maxSize = opts.maxSize ?? 6;
  const minSize = opts.minSize ?? 2;
  const tol = opts.tolerance ?? 0;
  const required = new Set(opts.required ?? []);
  const req = items.filter((i) => required.has(i.id));
  if (req.length !== required.size) return null;
  const reqSum = req.reduce((s, i) => s + i.cents, 0);
  const pool = items.filter((i) => !required.has(i.id)).slice(0, opts.maxCandidates ?? 30);
  const rest = target - reqSum;
  if (req.length >= minSize && Math.abs(rest) <= tol) return req.map((i) => i.id);
  const maxNodes = opts.maxNodes ?? 400000;
  let nodes = 0;
  // iterative deepening on set size so the smallest exact set wins
  for (let k = Math.max(1, minSize - req.length); k <= maxSize - req.length; k++) {
    const chosen: number[] = [];
    const dfs = (start: number, remaining: number, left: number): boolean => {
      if (++nodes > maxNodes) return false;
      if (left === 0) return Math.abs(remaining) <= tol;
      for (let i = start; i <= pool.length - left; i++) {
        chosen.push(i);
        if (dfs(i + 1, remaining - pool[i].cents, left - 1)) return true;
        chosen.pop();
      }
      return false;
    };
    if (dfs(0, rest, k)) return [...req.map((i) => i.id), ...chosen.map((i) => pool[i].id)];
    if (nodes > maxNodes) break;
  }
  return null;
}
