import { STRIDE } from './targets';

/** After this long, 63% of the way is done. */
const TIME_CONSTANT_MS = 120;
/** Closer than this counts as there. It is far less than a pixel. */
const SETTLED = 0.001;

/** The share of the remaining way that a move covers in `dtMs`, at any frame rate. */
export function easing(dtMs: number, timeConstantMs: number = TIME_CONSTANT_MS): number {
  return 1 - Math.exp(-dtMs / timeConstantMs);
}

/**
 * Moves every building toward its target, and returns whether any is still moving. Each step
 * depends only on where a building is and where it should be, so targets can change at any time.
 */
export function stepMotion(
  current: Float32Array,
  target: Float32Array,
  dtMs: number,
  snap: boolean,
): boolean {
  if (snap) {
    current.set(target);
    return false;
  }
  const share = easing(dtMs);
  let moving = false;
  for (let i = 0; i < current.length; i += STRIDE) {
    if (current[i + 2] === 0) {
      // Nothing is visible yet, so the building rises on its new plot instead of gliding there.
      current[i] = target[i]!;
      current[i + 1] = target[i + 1]!;
    }
    for (let j = i; j < i + STRIDE; j++) {
      const left = target[j]! - current[j]!;
      if (left === 0) continue;
      if (Math.abs(left) < SETTLED) {
        current[j] = target[j]!;
      } else {
        current[j]! += left * share;
        moving = true;
      }
    }
  }
  return moving;
}
