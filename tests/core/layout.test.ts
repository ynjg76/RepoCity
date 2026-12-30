import { describe, expect, it } from 'vitest';
import {
  layoutEra,
  LayoutLimitError,
  MAX_DISTRICTS,
  MAX_PLOTS,
  type District,
  type Layout,
} from '../../src/core/layout';
import { historyOf, randomInts } from './histories';

const MAX_FOLDERS = 64;

const layoutOf = (paths: readonly string[]): Layout =>
  layoutEra(historyOf(1, paths.map((path) => [path, [0, 1]] as const)), {
    start: 0,
    end: 1,
    files: paths.map((_, i) => i),
  });

const foldersOf = (path: string): string[] => path.split('/').slice(0, -1).slice(0, MAX_FOLDERS);
/** Depth is part of the key because "/a" has a folder "" inside the root "". */
const keyOf = (folders: readonly string[]): string => `${folders.length}:${folders.join('/')}`;

/** Few distinct names, so that folders are shared, and some that are easy to mishandle. */
const NAMES = ['a', 'b', 'src', 'lib', '', '..', '.', '__proto__', 'constructor', 'a.ts', '🏙'];

function randomPaths(seed: number, count: number): string[] {
  const random = randomInts(seed);
  const name = () => NAMES[random(NAMES.length)]!;
  const paths = Array.from({ length: count }, (_, i) => {
    const depth = random(20) === 0 ? 60 + random(10) : random(5);
    const folders = Array.from({ length: depth }, () => (depth > 5 ? 'deep' : name()));
    return [...folders, random(4) === 0 ? name() : `f${i}`].join('/');
  });
  return [...new Set(paths)].filter((path) => path !== '');
}

const inside = (inner: District, outer: District): boolean =>
  inner.x >= outer.x &&
  inner.z >= outer.z &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.z + inner.d <= outer.z + outer.d;

const overlap = (a: District, b: District): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d;

/** Fails unless the layout keeps every rule. */
function checkRules(paths: readonly string[], layout: Layout): void {
  const districts = new Map(
    layout.districts.map((d) => [keyOf(d.depth === 0 ? [] : d.path.split('/')), d]),
  );
  const expected = new Set(['0:']);
  for (const path of paths) {
    foldersOf(path).forEach((_, i, folders) => expected.add(keyOf(folders.slice(0, i + 1))));
  }
  expect(districts.size).toBe(layout.districts.length);
  expect(new Set(districts.keys())).toEqual(expected);
  expect(districts.get('0:')).toEqual({
    path: '', depth: 0, x: 0, z: 0, w: layout.width, d: layout.depth,
  });

  const siblings = new Map<string, District[]>();
  for (const [key, district] of districts) {
    if (key === '0:') continue;
    const parent = keyOf(district.path.split('/').slice(0, -1));
    if (!inside(district, districts.get(parent)!)) expect.fail(`${key} leaves its parent`);
    siblings.set(parent, [...(siblings.get(parent) ?? []), district]);
  }
  for (const group of siblings.values()) {
    group.forEach((a, i) => {
      if (group.slice(i + 1).some((b) => overlap(a, b))) expect.fail(`${a.path} overlaps`);
    });
  }

  expect(layout.plots.map((plot) => plot.file).sort((a, b) => a - b)).toEqual(paths.map((_, i) => i));
  // Plots sit on a half-unit grid, so two overlap exactly when they share a half-unit cell.
  const cells = new Map<string, string>();
  for (const { file, x, z } of layout.plots) {
    const folder = keyOf(foldersOf(paths[file]!));
    const plot = { path: '', depth: 0, x: x - 0.5, z: z - 0.5, w: 1, d: 1 };
    if (!inside(plot, districts.get(folder)!)) expect.fail(`${paths[file]} leaves ${folder}`);
    if (siblings.get(folder)?.some((child) => overlap(plot, child))) {
      expect.fail(`${paths[file]} is in a child district of ${folder}`);
    }
    expect(Number.isInteger(x * 2) && Number.isInteger(z * 2)).toBe(true);
    for (const cellX of [x * 2 - 1, x * 2]) {
      for (const cellZ of [z * 2 - 1, z * 2]) {
        const cell = `${cellX},${cellZ}`;
        if (cells.has(cell)) expect.fail(`${paths[file]} overlaps another plot`);
        cells.set(cell, folder);
      }
    }
  }
  // Within one unit in any direction there are only plots of the same folder: that is the street.
  for (const [cell, folder] of cells) {
    const [cellX, cellZ] = cell.split(',').map(Number) as [number, number];
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const other = cells.get(`${cellX + dx},${cellZ + dz}`);
        if (other !== undefined && other !== folder) expect.fail(`no street: ${folder} and ${other}`);
      }
    }
  }
}

describe('layoutEra', () => {
  it('puts a folder and its files in nested districts', () => {
    const layout = layoutOf(['README.md', 'src/a.ts', 'src/core/b.ts']);
    expect(layout.districts.map(({ path, depth }) => [path, depth])).toEqual([
      ['', 0],
      ['src', 1],
      ['src/core', 2],
    ]);
    checkRules(['README.md', 'src/a.ts', 'src/core/b.ts'], layout);
  });

  it.each([
    ['a file at the root', ['a']],
    ['a leading slash', ['/a', '//a', 'a']],
    ['a doubled slash', ['a//b', 'a/b']],
    ['dot segments', ['../a', './a', '..', '.']],
    ['a trailing slash', ['a/', 'a']],
    ['a path that is both file and folder', ['a', 'a/b', 'a/b/c']],
    ['names from Object.prototype', ['__proto__/a', 'constructor/b', '__proto__', 'toString/c/d']],
  ])('keeps the rules for %s', (_, paths) => {
    checkRules(paths, layoutOf(paths));
  });

  it('keeps the rules on 200 generated trees', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const paths = randomPaths(seed, 1 + (seed % 90));
      checkRules(paths, layoutOf(paths));
    }
  });

  it('flattens folders nested deeper than 64 levels into the 64th', () => {
    const paths = [`${'d/'.repeat(64)}a`, `${'d/'.repeat(65)}a`, `${'d/'.repeat(50_000)}b`];
    const layout = layoutOf(paths);
    expect(layout.districts).toHaveLength(65);
    expect(layout.districts.at(-1)).toMatchObject({ depth: 64, path: 'd/'.repeat(64).slice(0, -1) });
    checkRules(paths, layout);
  });

  it('gives an equal result for the same input', () => {
    const paths = randomPaths(7, 500);
    expect(layoutOf(paths)).toEqual(layoutOf(paths));
  });

  it('gives the same districts when the files come in reverse order', () => {
    // Twelve folders of one size, so only their paths can order them.
    const equal = Array.from({ length: 12 }, (_, i) => `d${i}/f`);
    for (const paths of [equal, randomPaths(11, 300)]) {
      const history = historyOf(1, paths.map((path) => [path, [0, 1]] as const));
      const files = paths.map((_, i) => i);
      const districtsOf = (order: number[]) =>
        layoutEra(history, { start: 0, end: 1, files: order }).districts;

      expect(districtsOf([...files].reverse())).toEqual(districtsOf(files));
    }
  });

  it('places blocks largest first', () => {
    // Alphabetical order is the reverse of size order.
    const sizes = { a: 1, b: 4, c: 9 };
    const paths = Object.entries(sizes).flatMap(([folder, count]) =>
      Array.from({ length: count }, (_, i) => `${folder}/${i}`),
    );

    const [, ...districts] = layoutOf(paths).districts;

    expect(districts.map(({ path }) => path)).toEqual(['c', 'b', 'a']);
    expect(districts[0]).toMatchObject({ x: 0, z: 0 });
  });

  it('closes a gap that is too narrow by moving it back to the nearer neighbor', () => {
    const paths = Object.entries({ a: 6, b: 6, c: 3, d: 1 }).flatMap(([folder, count]) =>
      Array.from({ length: count }, (_, i) => `${folder}/${i}`),
    );

    const [, ...districts] = layoutOf(paths).districts;

    // Left of d is a 1-wide gap between c, ending at z = 6, and b, ending at z = 4.
    // Moving it back to z = 4 joins it to the gap behind b, so d starts at x = 3, not 4.
    expect(districts.map(({ path, x, z, w, d }) => [path, x, z, w, d])).toEqual([
      ['a', 0, 0, 4, 3],
      ['b', 4, 0, 3, 4],
      ['c', 0, 3, 3, 3],
      ['d', 3, 4, 2, 2],
    ]);
  });

  it('lays out only the files of the era', () => {
    const history = historyOf(1, [['a', [0, 1]], ['x/b', [0, 1]], ['c', [0, 1]]]);
    const layout = layoutEra(history, { start: 0, end: 1, files: [0, 2] });
    expect(layout.plots.map((plot) => plot.file)).toEqual([0, 2]);
    expect(layout.districts).toHaveLength(1);
  });

  it('gives an era without files an empty district of positive size', () => {
    const layout = layoutOf([]);
    expect(layout.plots).toEqual([]);
    expect(layout.districts).toEqual([
      { path: '', depth: 0, x: 0, z: 0, w: layout.width, d: layout.depth },
    ]);
    expect(layout.width * layout.depth).toBeGreaterThan(0);
  });

  it('reports a limit as a RangeError of its own kind', () => {
    const paths = Array.from({ length: MAX_PLOTS + 1 }, (_, i) => `f${i}`);
    expect(() => layoutOf(paths)).toThrow(
      expect.objectContaining({ name: 'LayoutLimitError' }),
    );
    expect(new LayoutLimitError('')).toBeInstanceOf(RangeError);
  });

  it('accepts MAX_PLOTS files and throws LayoutLimitError above', () => {
    const paths = Array.from({ length: MAX_PLOTS + 1 }, (_, i) => `d${i % 100}/f${i}`);
    expect(MAX_PLOTS).toBe(30_000);
    expect(layoutOf(paths.slice(1)).plots).toHaveLength(30_000);
    expect(() => layoutOf(paths)).toThrow(LayoutLimitError);
  });

  it('accepts MAX_DISTRICTS districts and throws LayoutLimitError above', () => {
    // Each path adds 60 folders; the root is a district too.
    const paths = Array.from({ length: 1000 }, (_, i) => `${`d${i}/`.repeat(60)}f`);
    expect(MAX_DISTRICTS).toBe(60_000);
    expect(layoutOf([...paths.slice(1), `${'d/'.repeat(59)}f`]).districts).toHaveLength(60_000);
    expect(() => layoutOf(paths)).toThrow(LayoutLimitError);
  });

  it.each([
    ['a mixed tree', (i: number) => `p${i % 17}/q${i % 5}/r${i % 41}/f${i}`],
    ['one folder', (i: number) => `f${i}`],
    ['a folder per file', (i: number) => `d${i}/f`],
    ['one huge folder beside small ones', (i: number) => (i < 5000 ? `big/f${i}` : `d${i % 90}/f${i}`)],
  ])('keeps 7,000 files near square: %s', (_, pathOf) => {
    const { width, depth } = layoutOf(Array.from({ length: 7000 }, (_, i) => pathOf(i)));
    expect(width / depth).toBeGreaterThan(0.5);
    expect(width / depth).toBeLessThan(2);
  });

  it('covers over 35% of the land with plots when folders hold a few files each', () => {
    const paths = Array.from({ length: 7000 }, (_, i) => `p${i % 17}/q${i % 50}/f${i}`);
    const { plots, width, depth } = layoutOf(paths);
    expect(plots.length / (width * depth)).toBeGreaterThan(0.35);
  });
});
