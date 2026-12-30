import type { Change, History } from '../../src/core/history';

/** A history with `commitCount` commits and the given files. */
export function historyOf(
  commitCount: number,
  files: readonly (readonly [path: string, ...changes: Change[]])[],
): History {
  return {
    repo: 'o/r',
    generatedAt: 0,
    commits: Array.from({ length: commitCount }, (_, i) => ({
      hash: i.toString(16).padStart(40, '0'),
      time: i,
    })),
    files: files.map(([path, ...changes]) => ({ path, changes })),
  };
}

/** Random integers below `limit`, the same ones for the same seed (mulberry32). */
export function randomInts(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * limit);
  };
}
