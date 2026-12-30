/** How long a replay of a whole history takes. */
const REPLAY_MS = 20_000;
/** A short history plays faster, so that it does not look stuck. */
const MAX_MS_PER_COMMIT = 1_000;

/** The commit that a replay from `startCommit` has reached after `elapsedMs`. */
export function commitAt(startCommit: number, elapsedMs: number, commitCount: number): number {
  const last = commitCount - 1;
  const steps = Math.max((elapsedMs / REPLAY_MS) * last, elapsedMs / MAX_MS_PER_COMMIT);
  return Math.min(last, startCommit + Math.floor(steps));
}
