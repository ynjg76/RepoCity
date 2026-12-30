import { buildingHeight } from '../../core/building';
import { linesAt } from '../../core/city';
import type { Era } from '../../core/eras';
import type { History } from '../../core/history';
import type { Layout } from '../../core/layout';

/** Numbers per file in a motion buffer: x, z, height. */
export const STRIDE = 3;

/**
 * Writes where every building should be at a commit into `out`, which holds x, z, height per file
 * of the history. A file that is missing then keeps its position, so that it sinks where it stood.
 */
export function writeTargets(
  h: History,
  era: Era,
  layout: Layout,
  commit: number,
  out: Float32Array,
): void {
  // Files without a plot in this era are never visited below, and none of them is alive.
  for (let i = 2; i < out.length; i += STRIDE) out[i] = 0;

  for (const { file, x, z } of layout.plots) {
    const lines = linesAt(h.files[file]!, commit);
    if (lines === null) continue;
    const i = file * STRIDE;
    out[i] = x;
    out[i + 1] = z;
    out[i + 2] = buildingHeight(lines);
  }
}
