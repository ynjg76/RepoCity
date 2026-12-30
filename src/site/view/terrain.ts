import type { Layout } from '../../core/layout';

/** Each folder level is a step up, and a step in from the edge of its parent. */
const STEP_UP = 0.2;
const STEP_IN = 0.05;
const FIRST_INSET = 0.1;
/** Very deep folder trees get smaller steps, so that they stay a terrace and not a tower. */
export const MAX_RISE = 2.4;
/** The street around a folder's files is half a unit wide, so no slab may shrink further. */
const MAX_INSET = 0.5;

/** How high and how far in the slab of a district is, by its depth. */
export interface Terrain {
  heightAt(depth: number): number;
  insetAt(depth: number): number;
  /** The height that the building or trees of a file stand on. */
  heightUnder(path: string): number;
}

export function createTerrain({ districts }: Layout): Terrain {
  const deepest = districts.reduce((most, { depth }) => Math.max(most, depth), 1);
  const up = Math.min(STEP_UP, MAX_RISE / deepest);
  const inward = Math.min(STEP_IN, (MAX_INSET - FIRST_INSET) / deepest);
  const heightAt = (depth: number) => depth * up;
  return {
    heightAt,
    insetAt: (depth) => FIRST_INSET + depth * inward,
    // The layout merges the deepest folders into one district, hence the limit.
    heightUnder: (path) => heightAt(Math.min(path.split('/').length - 1, deepest)),
  };
}
