import { Group, Vector3, type Raycaster } from 'three';
import type { History } from '../../core/history';
import { buildingHeight } from '../../core/building';
import { createBuildings, ROOF } from './buildings';
import type { Bounds } from './camera';
import { createGround, plateFor, type Ground, type Plate } from './ground';
import type { EraLayout } from './layout.worker';
import { createMaterials } from './materials';
import { stepMotion } from './motion';
import type { Palette } from './palette';
import { createParks, type Parks } from './parks';
import { STRIDE, writeTargets } from './targets';
import { createTerrain, MAX_RISE, type Terrain } from './terrain';

/** How bright everything but the highlighted buildings is. */
const DIMMED = 0.2;

/** The model of one repo: buildings that move, on ground that belongs to the current era. */
export interface City {
  readonly group: Group;
  /** The radius of a ball around the origin that holds every era, up to the highest roof. */
  readonly reach: number;
  readonly plate: Plate;
  readonly bounds: Bounds;
  /** Whether `step` has anything left to do. */
  readonly moving: boolean;
  /** Returns whether the ground changed. */
  setCommit(commit: number): boolean;
  step(dtMs: number, snap: boolean): void;
  highlight(files: readonly number[]): void;
  /** The nearest building under the ray that is not on its way down. */
  pick(raycaster: Raycaster): number | null;
  /** The middle of a building, or undefined if there is no such file at the current commit. */
  middleOf(file: number): Vector3 | undefined;
  /** The middle of a building's roof while it moves, or undefined as for `middleOf`. */
  roofOf(file: number): Vector3 | undefined;
  /** The corners of the plate and of the roofs. */
  outline(): readonly Vector3[];
  dispose(): void;
}

/** What is replaced when the era changes. */
interface Streets {
  readonly era: EraLayout;
  readonly plate: Plate;
  readonly ground: Ground;
  readonly parks: Parks;
}

export function createCity(h: History, eras: readonly EraLayout[], palette: Palette): City {
  const buildings = createBuildings(h, palette);
  const materials = createMaterials(palette);
  const current = new Float32Array(h.files.length * STRIDE);
  const targets = new Float32Array(h.files.length * STRIDE);
  /** The height of the ground under each file. A building that left keeps its old one. */
  const grounds = new Float32Array(h.files.length);
  const height = highestRoof(h);
  const group = new Group();
  group.add(buildings.mesh);
  let moving = false;
  let streets = build(eras.at(-1)!);

  function build(era: EraLayout): Streets {
    const { layout } = era;
    const terrain = createTerrain(layout);
    writeGrounds(h, era, terrain, grounds);
    const ground = createGround(layout, terrain, palette, materials);
    const parks = createParks(h, layout, terrain, palette, materials);
    group.add(ground.group, parks.mesh);
    return { era, plate: plateFor(layout), ground, parks };
  }

  function demolish({ ground, parks }: Streets): void {
    group.remove(ground.group, parks.mesh);
    ground.dispose();
    parks.dispose();
  }

  /** Whether the building stands or rises, and is not on its way down. */
  function isStanding(file: number): boolean {
    return targets[file * STRIDE + 2]! > 0;
  }

  return {
    group,
    reach: Math.max(...eras.map(({ layout }) => radiusOf(plateFor(layout), height))),
    get plate() {
      return streets.plate;
    },
    get bounds() {
      const { width, depth } = streets.plate;
      return { width, depth, height };
    },
    get moving() {
      return moving;
    },
    setCommit(commit) {
      const era = eras.find(({ era: { end } }) => commit < end) ?? eras.at(-1)!;
      const isNewEra = era !== streets.era;
      if (isNewEra) {
        demolish(streets);
        streets = build(era);
      }
      writeTargets(h, era.era, era.layout, commit, targets);
      streets.parks.plant(targets);
      moving = true;
      return isNewEra;
    },
    step(dtMs, snap) {
      moving = stepMotion(current, targets, dtMs, snap);
      buildings.place(current, grounds);
    },
    highlight(files) {
      buildings.highlight(files, DIMMED);
      materials.setShade(files.length > 0 ? DIMMED : 1);
    },
    pick(raycaster) {
      return buildings.under(raycaster).find(isStanding) ?? null;
    },
    middleOf(file) {
      if (h.files[file] === undefined) return undefined;
      const [x, z, height] = targets.subarray(file * STRIDE, (file + 1) * STRIDE);
      return height ? new Vector3(x, grounds[file]! + height / 2, z) : undefined;
    },
    roofOf(file) {
      if (!isStanding(file)) return undefined;
      const [x, z, height] = current.subarray(file * STRIDE, (file + 1) * STRIDE);
      return new Vector3(x, grounds[file]! + height! + ROOF, z);
    },
    outline() {
      const { width, depth, thickness } = streets.plate;
      const points: Vector3[] = [];
      for (const x of [-width / 2, width / 2]) {
        for (const z of [-depth / 2, depth / 2]) {
          points.push(new Vector3(x, 0, z), new Vector3(x, -thickness, z));
        }
      }
      for (let file = 0; file < h.files.length; file++) {
        const [x, z, height] = targets.subarray(file * STRIDE, (file + 1) * STRIDE);
        if (height) points.push(new Vector3(x, grounds[file]! + height, z));
      }
      return points;
    },
    dispose() {
      demolish(streets);
      materials.dispose();
      buildings.dispose();
    },
  };
}

function writeGrounds(
  h: History,
  { layout }: EraLayout,
  terrain: Terrain,
  out: Float32Array,
): void {
  for (const { file } of layout.plots) out[file] = terrain.heightUnder(h.files[file]!.path);
}

function radiusOf({ width, depth }: Plate, height: number): number {
  return Math.hypot(width / 2, depth / 2, height);
}

/** No roof is higher than this at any commit. */
function highestRoof({ files }: History): number {
  const mostLines = files.reduce(
    (most, { changes }) => changes.reduce((most, [, lines]) => Math.max(most, lines), most),
    0,
  );
  return MAX_RISE + buildingHeight(mostLines) + ROOF;
}
