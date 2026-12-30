import { DELETED, type History } from './history';

/** A stretch of commits during which no building moves. */
export interface Era {
  readonly start: number;
  /** Exclusive. */
  readonly end: number;
  /** Every file alive at some point in the era, as ascending indexes into `History.files`. */
  readonly files: readonly number[];
}

/** The files, as indexes into `History.files`, that one commit adds and removes. */
export interface Turnover {
  readonly added: number[];
  readonly removed: number[];
}

/** Dead files may hold plots up to half the number of living files... */
const MAX_RESERVED_RATIO = 1.5;
/** ...and always up to this many, so that tiny young repos do not move all the time. */
const MIN_DEAD_PLOTS = 40;

/** Splits the history into eras, so that plots of long-gone files do not empty the city. */
export function splitEras(h: History): readonly Era[] {
  const eras: Era[] = [];
  const alive = new Set<number>();
  /** Files with a plot: everything alive at some point since `start`. */
  let reserved = new Set<number>();
  let start = 0;

  turnoverByCommit(h).forEach(({ added, removed }, commit) => {
    for (const file of removed) alive.delete(file);
    for (const file of added) alive.add(file);
    const newPlots = added.filter((file) => !reserved.has(file));

    if (reserved.size + newPlots.length > maxReserved(alive.size)) {
      // The files this commit adds belong to the new era only.
      eras.push({ start, end: commit, files: ascending(reserved) });
      start = commit;
      reserved = new Set(alive);
    } else {
      for (const file of newPlots) reserved.add(file);
    }
  });

  eras.push({ start, end: h.commits.length, files: ascending(reserved) });
  return eras;
}

function maxReserved(alive: number): number {
  return Math.max(MAX_RESERVED_RATIO * alive, alive + MIN_DEAD_PLOTS);
}

/** Lists what each commit adds and removes, for passes over the commits in order. */
export function turnoverByCommit(h: History): readonly Turnover[] {
  const turnovers = h.commits.map((): Turnover => ({ added: [], removed: [] }));
  h.files.forEach(({ changes }, file) => {
    let wasAlive = false;
    for (const [commit, lines] of changes) {
      const isAlive = lines !== DELETED;
      if (isAlive && !wasAlive) turnovers[commit]!.added.push(file);
      if (!isAlive && wasAlive) turnovers[commit]!.removed.push(file);
      wasAlive = isAlive;
    }
  });
  return turnovers;
}

function ascending(files: ReadonlySet<number>): readonly number[] {
  return [...files].sort((a, b) => a - b);
}
