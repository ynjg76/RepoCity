import { DELETED, type FileHistory } from './history';

/** What one file is at a commit. `added` and `changed` are commits. */
export interface Life {
  /** The line count, or `BINARY`. */
  readonly lines: number;
  /** When the file appeared, or came back if it had been deleted before. */
  readonly added: number;
  readonly changed: number;
}

/**
 * The file's line count (or `BINARY`) at a commit, or null when it does not exist then.
 * Runs for every building on every frame, so it searches by halves.
 */
export function linesAt(file: FileHistory, commit: number): number | null {
  const latest = file.changes[changesUntil(file, commit) - 1];
  return latest === undefined || latest[1] === DELETED ? null : latest[1];
}

/** A file's present life at a commit, or null when it does not exist then. */
export function lifeAt(file: FileHistory, commit: number): Life | null {
  const { changes } = file;
  const lines = linesAt(file, commit);
  if (lines === null) return null;
  const latest = changesUntil(file, commit) - 1;
  let first = latest;
  while (first > 0 && changes[first - 1]![1] !== DELETED) first--;
  return { lines, added: changes[first]![0], changed: changes[latest]![0] };
}

/** How many of the file's changes are at or before a commit. */
function changesUntil({ changes }: FileHistory, commit: number): number {
  // Changes before `low` are at or before the commit; those from `high` on are after it.
  let low = 0;
  let high = changes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (changes[middle]![0] <= commit) low = middle + 1;
    else high = middle;
  }
  return low;
}
