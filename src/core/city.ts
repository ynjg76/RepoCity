import { DELETED, type FileHistory } from './history';

/**
 * The file's line count (or `BINARY`) at a commit, or null when it does not exist then.
 * Runs for every building on every frame, so it searches by halves.
 */
export function linesAt(file: FileHistory, commit: number): number | null {
  const { changes } = file;
  // Changes before `low` are at or before the commit; those from `high` on are after it.
  let low = 0;
  let high = changes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (changes[middle]![0] <= commit) low = middle + 1;
    else high = middle;
  }
  const latest = changes[low - 1];
  return latest === undefined || latest[1] === DELETED ? null : latest[1];
}
