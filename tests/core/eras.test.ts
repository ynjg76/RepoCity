import { describe, expect, it } from 'vitest';
import { linesAt } from '../../src/core/city';
import { splitEras, type Era } from '../../src/core/eras';
import { DELETED, type Change, type History } from '../../src/core/history';
import { historyOf, randomInts } from './histories';

/** `alive` files that stay, after `dead` files that are deleted at commit 1 of 3. */
function withDeaths(dead: number, alive: number): History {
  return historyOf(3, [
    ...Array.from({ length: dead }, (_, i) => [`dead${i}`, [0, 1], [1, DELETED]] as const),
    ...Array.from({ length: alive }, (_, i) => [`alive${i}`, [0, 1]] as const),
  ]);
}

function randomHistory(seed: number): History {
  const random = randomInts(seed);
  const commitCount = 1 + random(60);
  const files = Array.from({ length: 300 }, (_, i) => {
    const changes: Change[] = [];
    let alive = false;
    for (let commit = random(commitCount); commit < commitCount; commit += 1 + random(20)) {
      alive = !alive || random(3) === 0;
      changes.push([commit, alive ? random(100) : DELETED]);
    }
    return [`f${i}`, ...changes] as const;
  });
  return historyOf(commitCount, files);
}

const aliveAt = (history: History, commit: number): number[] =>
  history.files.flatMap((file, i) => (linesAt(file, commit) === null ? [] : [i]));

/** The rule applied literally, looking at every file at every commit. */
function splitSlowly(history: History): Era[] {
  const eras: Era[] = [];
  let start = 0;
  let reserved = new Set<number>();
  const close = (end: number) =>
    eras.push({ start, end, files: [...reserved].sort((a, b) => a - b) });
  for (let commit = 0; commit < history.commits.length; commit++) {
    const alive = aliveAt(history, commit);
    const next = new Set([...reserved, ...alive]);
    if (next.size > Math.max(1.5 * alive.length, alive.length + 40)) {
      close(commit);
      start = commit;
      reserved = new Set(alive);
    } else {
      reserved = next;
    }
  }
  close(history.commits.length);
  return eras;
}

describe('splitEras', () => {
  it('gives a one-commit history one era', () => {
    expect(splitEras(historyOf(1, [['a', [0, 1]], ['b', [0, 2]]]))).toEqual([
      { start: 0, end: 1, files: [0, 1] },
    ]);
  });

  it('starts a new era at 41 dead files beside 50 live ones, but not at 40', () => {
    expect(splitEras(withDeaths(40, 50))).toHaveLength(1);
    const eras = splitEras(withDeaths(41, 50));
    expect(eras.map(({ start, end, files }) => [start, end, files.length])).toEqual([
      [0, 1, 91],
      [1, 3, 50],
    ]);
  });

  it('allows half as many dead files as live ones in a large repo', () => {
    expect(splitEras(withDeaths(100, 200))).toHaveLength(1);
    expect(splitEras(withDeaths(101, 200))).toHaveLength(2);
  });

  it('keeps files added at the boundary out of the era that ends there', () => {
    const history = historyOf(2, [
      ...Array.from({ length: 41 }, (_, i) => [`old${i}`, [0, 1], [1, DELETED]] as const),
      ['new', [1, 1]],
    ]);
    const [before, after] = splitEras(history);
    expect(before!.files).not.toContain(41);
    expect(after!.files).toEqual([41]);
  });

  it('gives an empty era to a repo whose files were all deleted', () => {
    expect(splitEras(withDeaths(41, 0))[1]).toEqual({ start: 1, end: 3, files: [] });
  });

  it('follows the rule on random histories, covering every commit and living file', () => {
    let eraCount = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const history = randomHistory(seed);
      const eras = splitEras(history);
      expect(eras).toEqual(splitSlowly(history));

      expect(eras[0]!.start).toBe(0);
      expect(eras.at(-1)!.end).toBe(history.commits.length);
      eras.forEach((era, i) => {
        expect(era.end).toBeGreaterThan(era.start);
        if (i > 0) expect(era.start).toBe(eras[i - 1]!.end);
        const files = new Set(era.files);
        for (let commit = era.start; commit < era.end; commit++) {
          expect(aliveAt(history, commit).every((file) => files.has(file))).toBe(true);
        }
      });
      eraCount += eras.length;
    }
    // More than one era per history, so the split itself was tested.
    expect(eraCount).toBeGreaterThan(40);
  });
});
