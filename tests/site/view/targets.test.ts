import { describe, expect, test } from 'vitest';
import { buildingHeight } from '../../../src/core/building';
import type { Era } from '../../../src/core/eras';
import { BINARY, DELETED } from '../../../src/core/history';
import type { Layout, Plot } from '../../../src/core/layout';
import { writeTargets } from '../../../src/site/view/targets';
import { historyOf } from '../../core/histories';

function cityOf(...plots: readonly Plot[]): { era: Era; layout: Layout } {
  return {
    era: { start: 0, end: 10, files: plots.map(({ file }) => file) },
    layout: { plots, districts: [], width: 10, depth: 10 },
  };
}

describe('writeTargets', () => {
  test('gives a living file its plot and the height for its lines', () => {
    const h = historyOf(10, [['a.ts', [0, 100], [5, 400]]]);
    const { era, layout } = cityOf({ file: 0, x: 1.5, z: 2.5 });
    const out = new Float32Array(3);

    writeTargets(h, era, layout, 4, out);
    expect([...out]).toEqual([1.5, 2.5, Math.fround(buildingHeight(100))]);

    writeTargets(h, era, layout, 5, out);
    expect([...out]).toEqual([1.5, 2.5, Math.fround(buildingHeight(400))]);
  });

  test('gives binary and empty files a visible building', () => {
    const h = historyOf(10, [
      ['logo.png', [0, BINARY]],
      ['empty.txt', [0, 0]],
    ]);
    const { era, layout } = cityOf({ file: 0, x: 1.5, z: 1.5 }, { file: 1, x: 2.5, z: 1.5 });
    const out = new Float32Array(6);

    writeTargets(h, era, layout, 0, out);

    expect(out[2]).toBeGreaterThan(0);
    expect(out[5]).toBeGreaterThan(0);
  });

  test('gives a file that is not there yet, or is deleted, height 0 where it last was', () => {
    const h = historyOf(10, [
      ['later.ts', [5, 100]],
      ['gone.ts', [0, 100], [2, DELETED]],
    ]);
    const { era, layout } = cityOf({ file: 0, x: 1.5, z: 1.5 }, { file: 1, x: 2.5, z: 1.5 });
    const out = Float32Array.of(7, 8, 3, 9, 10, 3);

    writeTargets(h, era, layout, 3, out);

    expect([...out]).toEqual([7, 8, 0, 9, 10, 0]);
  });

  test('gives a file without a plot in this era height 0 where it last was', () => {
    const h = historyOf(10, [
      ['old.ts', [0, 100], [2, DELETED]],
      ['a.ts', [0, 100]],
    ]);
    const { era, layout } = cityOf({ file: 1, x: 1.5, z: 1.5 });
    const out = Float32Array.of(7, 8, 3, 0, 0, 0);

    writeTargets(h, era, layout, 5, out);

    expect([...out.subarray(0, 3)]).toEqual([7, 8, 0]);
    expect(out[5]).toBeGreaterThan(0);
  });
});
