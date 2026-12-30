import type { History } from './history';
import type { Era } from './eras';

export const MAX_PLOTS = 30_000;
/** Real repos stay far below this. It stops a hostile file from using up the memory. */
export const MAX_DISTRICTS = 60_000;

/** A file's place in the city: a 1x1 square with its center at x, z. */
export interface Plot {
  /** Index into `History.files`. */
  readonly file: number;
  readonly x: number;
  readonly z: number;
}

/**
 * A folder's rectangle, from its corner with the lowest x and z. Neighbors touch, and a child's
 * edge can lie on its parent's; the streets are the half unit inside each edge.
 */
export interface District {
  /** "" for the root, and also for the folder with an empty name in a path like "/a". */
  readonly path: string;
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
  /** 0 for the root. */
  readonly depth: number;
}

export interface Layout {
  readonly plots: readonly Plot[];
  readonly districts: readonly District[];
  readonly width: number;
  readonly depth: number;
}

/** Deeper folders are merged into the last one, which also bounds the recursion below. */
const MAX_FOLDER_DEPTH = 64;
/** Kept free around each folder's own files. Two neighbors' margins make a 1-unit street. */
const MARGIN = 0.5;
/** Row widths to try: 70% to 150% of the square root of the total area, in steps of 5%. */
const WIDTH_PERCENTS = Array.from({ length: 17 }, (_, i) => 70 + 5 * i);

interface Folder {
  readonly path: string;
  readonly depth: number;
  readonly files: number[];
  /** By name. A Map, so that names like "__proto__" are ordinary. */
  readonly children: Map<string, Folder>;
}

/** Where a block's corner goes. A turned block has x and z swapped inside it. */
interface Spot {
  readonly x: number;
  readonly z: number;
  readonly turned: boolean;
}

/** A folder's own files as a grid, or a child folder with everything in it. */
interface Block {
  readonly path: string;
  readonly w: number;
  readonly d: number;
  /** Adds the block's plots and districts to the city. */
  readonly place: (spot: Spot, city: City) => void;
}

interface City {
  readonly plots: Plot[];
  readonly districts: District[];
}

interface Packing {
  readonly w: number;
  readonly d: number;
  readonly placed: readonly { readonly block: Block; readonly spot: Spot }[];
}

/** Part of the front line of a packing: everything from `z` on is still free. */
interface Gap {
  readonly x: number;
  readonly w: number;
  readonly z: number;
}

/** The city would be larger than `MAX_PLOTS` or `MAX_DISTRICTS`. */
export class LayoutLimitError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'LayoutLimitError';
  }
}

/** Gives every file of the era a plot. Throws `LayoutLimitError` above either limit. */
export function layoutEra(h: History, era: Era): Layout {
  if (era.files.length > MAX_PLOTS) {
    throw new LayoutLimitError(`A city holds at most ${MAX_PLOTS} files, not ${era.files.length}`);
  }
  const root = folderBlock(buildTree(h, era));
  const city: City = { plots: [], districts: [] };
  root.place({ x: 0, z: 0, turned: false }, city);
  return { ...city, width: root.w, depth: root.d };
}

function buildTree(h: History, era: Era): Folder {
  const root = newFolder('', 0);
  let districts = 1;
  for (const file of era.files) {
    let folder = root;
    // The limit cuts the path after the 64th folder, so no deeper one is ever created.
    const names = h.files[file]!.path.split('/', MAX_FOLDER_DEPTH + 1).slice(0, -1);
    for (const name of names) {
      let child = folder.children.get(name);
      if (child === undefined) {
        // Checked before each new folder, so that memory stays bounded.
        if (++districts > MAX_DISTRICTS) {
          throw new LayoutLimitError(`A city holds at most ${MAX_DISTRICTS} folders`);
        }
        child = newFolder(folder.depth === 0 ? name : `${folder.path}/${name}`, folder.depth + 1);
        folder.children.set(name, child);
      }
      folder = child;
    }
    folder.files.push(file);
  }
  return root;
}

function newFolder(path: string, depth: number): Folder {
  return { path, depth, files: [], children: new Map() };
}

/**
 * Sizes a folder from the inside out: first its children, then the rectangle that holds them.
 * It adds no margin of its own around child folders. Theirs already keep the streets 1 unit wide,
 * and one more per level would leave deep trees mostly empty.
 */
function folderBlock(folder: Folder): Block {
  const { path, depth, files, children } = folder;
  const blocks = [...children.values()].map(folderBlock);
  // The root of an empty era has neither files nor children, but still needs a size.
  if (files.length > 0 || blocks.length === 0) blocks.push(fileBlock(folder));

  const { w, d, placed } = pack(blocks);
  return {
    path,
    w,
    d,
    place(spot, city) {
      const { x, z, turned } = spot;
      city.districts.push({ path, x, z, w: turned ? d : w, d: turned ? w : d, depth });
      for (const inner of placed) inner.block.place(spotWithin(spot, inner.spot), city);
    },
  };
}

/** The folder's own files in a near-square grid, with a margin around it. */
function fileBlock({ path, files }: Folder): Block {
  const columns = Math.max(1, Math.ceil(Math.sqrt(files.length)));
  const rows = Math.ceil(files.length / columns);
  return {
    path,
    w: columns + 2 * MARGIN,
    d: rows + 2 * MARGIN,
    place(spot, city) {
      files.forEach((file, i) => {
        const center = {
          x: MARGIN + (i % columns) + 0.5,
          z: MARGIN + Math.floor(i / columns) + 0.5,
          turned: false,
        };
        const { x, z } = spotWithin(spot, center);
        city.plots.push({ file, x, z });
      });
    },
  };
}

/** Where a spot inside a block ends up once the block itself is placed. */
function spotWithin(outer: Spot, inner: Spot): Spot {
  return outer.turned
    ? { x: outer.x + inner.z, z: outer.z + inner.x, turned: !inner.turned }
    : { x: outer.x + inner.x, z: outer.z + inner.z, turned: inner.turned };
}

/**
 * Packs blocks into a small, near-square rectangle. Rows as wide as the square root of the area
 * would be ideal if blocks left no space between them. They do, so several widths around it
 * are tried. The smallest width + depth wins, which favors both a small area and a square.
 */
function pack(blocks: readonly Block[]): Packing {
  // Folders that hold a single thing are common, such as src/main/java, and need no search.
  if (blocks.length === 1) {
    const block = blocks[0]!;
    return { w: block.w, d: block.d, placed: [{ block, spot: { x: 0, z: 0, turned: false } }] };
  }

  const sizes = groupBySize([...blocks].sort(largestFirst));
  const side = Math.sqrt(blocks.reduce((sum, { w, d }) => sum + w * d, 0));
  const narrowest = sizes.reduce((most, { short }) => Math.max(most, short), 0);
  const widths = new Set(
    WIDTH_PERCENTS.map((percent) => Math.max(narrowest, Math.floor((side * percent) / 100))),
  );
  return [...widths]
    .map((width) => packInRows(sizes, width))
    .reduce((best, next) => (next.w + next.d < best.w + best.d ? next : best));
}

/** By area, then path, so that the result does not depend on the order of the files. */
function largestFirst(a: Block, b: Block): number {
  const difference = b.w * b.d - a.w * a.d;
  if (difference !== 0) return difference;
  if (a.path === b.path) return 0;
  return a.path < b.path ? -1 : 1;
}

/** Blocks of equal size, up to turning. */
interface SizeGroup {
  readonly long: number;
  readonly short: number;
  readonly blocks: Block[];
}

/** Keeps the order. A folder can hold thousands of children, but they have few distinct sizes. */
function groupBySize(blocks: readonly Block[]): readonly SizeGroup[] {
  const groups = new Map<string, SizeGroup>();
  for (const block of blocks) {
    const long = Math.max(block.w, block.d);
    const short = Math.min(block.w, block.d);
    const key = `${long}x${short}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { long, short, blocks: [block] });
    else group.blocks.push(block);
  }
  return [...groups.values()];
}

/**
 * Fills a strip of the given width in rows, from the front (z = 0) to the back. The next block
 * is always the largest that fits the frontmost gap, so small blocks fill the space that a row's
 * short blocks leave. No block may be wider than the strip on its short side.
 */
function packInRows(sizes: readonly SizeGroup[], width: number): Packing {
  const placed: { block: Block; spot: Spot }[] = [];
  /** How many blocks of each size are placed. */
  const used = sizes.map(() => 0);
  let gaps: readonly Gap[] = [{ x: 0, w: width, z: 0 }];
  let w = 0;
  let d = 0;

  for (let left = sizes.reduce((sum, { blocks }) => sum + blocks.length, 0); left > 0; ) {
    const at = gaps.reduce((front, gap, i) => (gap.z < gaps[front]!.z ? i : front), 0);
    const gap = gaps[at]!;
    const fit = sizes.findIndex(({ short, blocks }, i) => short <= gap.w && used[i]! < blocks.length);
    if (fit === -1) {
      gaps = closeGap(gaps, at);
      continue;
    }
    const { long, short, blocks } = sizes[fit]!;
    const block = blocks[used[fit]!++]!;
    left--;
    // Lying along the row where possible, since that keeps rows shallow.
    const [across, back] = long <= gap.w ? [long, short] : [short, long];
    placed.push({ block, spot: { x: gap.x, z: gap.z, turned: block.w !== across } });
    gaps = fillGap(gaps, at, across, back);
    w = Math.max(w, gap.x + across);
    d = Math.max(d, gap.z + back);
  }
  return { w, d, placed };
}

/** Moves a gap that is too narrow for any block back to its nearer neighbor. */
function closeGap(gaps: readonly Gap[], at: number): readonly Gap[] {
  const z = Math.min(gaps[at - 1]?.z ?? Infinity, gaps[at + 1]?.z ?? Infinity);
  return joinGaps(gaps.map((gap, i) => (i === at ? { ...gap, z } : gap)));
}

/** Puts a block in the left end of a gap. */
function fillGap(gaps: readonly Gap[], at: number, across: number, back: number): readonly Gap[] {
  const { x, w, z } = gaps[at]!;
  const behind = { x, w: across, z: z + back };
  const beside = { x: x + across, w: w - across, z };
  const parts = beside.w > 0 ? [behind, beside] : [behind];
  return joinGaps(gaps.flatMap((gap, i) => (i === at ? parts : [gap])));
}

/** Joins neighbors that are equally far back, so that wide blocks fit again. */
function joinGaps(gaps: readonly Gap[]): readonly Gap[] {
  const joined: Gap[] = [];
  for (const gap of gaps) {
    const last = joined.at(-1);
    if (last?.z === gap.z) joined[joined.length - 1] = { ...last, w: last.w + gap.w };
    else joined.push(gap);
  }
  return joined;
}
