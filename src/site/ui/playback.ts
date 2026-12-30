/** How long a replay of a whole history takes. */
const REPLAY_MS = 20_000;

/** The commit that a replay from `startCommit` has reached after `elapsedMs`. */
export function commitAt(startCommit: number, elapsedMs: number, commitCount: number): number {
  const last = commitCount - 1;
  return Math.min(last, startCommit + Math.floor((elapsedMs / REPLAY_MS) * last));
}
