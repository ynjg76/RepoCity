import {
  BoxGeometry,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineSegments,
  Matrix4,
  Mesh,
} from 'three';
import type { District, Layout } from '../../core/layout';
import type { Materials } from './materials';
import type { Palette } from './palette';
import type { Terrain } from './terrain';

/** Lines float just above their slab, where they do not flicker. */
const EDGE_LIFT = 0.006;

/** The wooden plate under the whole city. */
export interface Plate {
  readonly width: number;
  readonly depth: number;
  readonly thickness: number;
}

export interface Ground {
  readonly group: Group;
  dispose(): void;
}

/** A city this wide gets a plate with the thickness and margin below. */
const PLATE_REFERENCE = 30;
const PLATE_THICKNESS = 1.2;
const PLATE_MARGIN = 1.6;

/** Grows with the city, or a large one would seem to lie on a sheet of paper. */
export function plateFor({ width, depth }: Layout): Plate {
  const scale = Math.max(1, Math.sqrt(Math.max(width, depth) / PLATE_REFERENCE));
  const margin = 2 * PLATE_MARGIN * scale;
  return { width: width + margin, depth: depth + margin, thickness: PLATE_THICKNESS * scale };
}

/** The plate with a stepped slab for every folder. */
export function createGround(
  layout: Layout,
  terrain: Terrain,
  palette: Palette,
  materials: Materials,
): Ground {
  const slabs = layout.districts
    .filter(({ depth }) => depth > 0)
    .map((district) => slabFor(district, terrain));
  const box = new BoxGeometry(1, 1, 1);
  const plate = plateMesh(plateFor(layout), box, materials);
  const steps = slabMesh(slabs, box, palette, materials);
  const edges = new LineSegments(outlines(slabs), materials.edge);
  return {
    group: new Group().add(plate, steps, edges),
    dispose() {
      for (const resource of [steps, box, edges.geometry]) resource.dispose();
    },
  };
}

/** The visible top of a district, and its level. */
interface Slab {
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
  readonly y: number;
  readonly level: number;
}

function slabFor({ x, z, w, d, depth }: District, terrain: Terrain): Slab {
  const inset = terrain.insetAt(depth);
  return {
    x: x + inset,
    z: z + inset,
    w: w - 2 * inset,
    d: d - 2 * inset,
    y: terrain.heightAt(depth),
    level: depth,
  };
}

function plateMesh(
  { width, depth, thickness }: Plate,
  box: BoxGeometry,
  { plateSide: side, plateTop: top }: Materials,
): Mesh {
  // A box has its faces in the order +x, -x, +y, -y, +z, -z.
  const plate = new Mesh(box, [side, side, top, side, side, side]);
  plate.scale.set(width, thickness, depth);
  plate.position.y = -thickness / 2;
  plate.castShadow = true;
  plate.receiveShadow = true;
  return plate;
}

function slabMesh(
  slabs: readonly Slab[],
  box: BoxGeometry,
  palette: Palette,
  materials: Materials,
): InstancedMesh {
  const levels = (['tier-1', 'tier-2', 'tier-3', 'tier-4', 'tier-5'] as const).map(
    (name) => new Color(palette[name]),
  );
  const mesh = new InstancedMesh(box, materials.slab, slabs.length);
  const matrix = new Matrix4();
  slabs.forEach(({ x, z, w, d, y, level }, i) => {
    matrix.makeScale(w, y, d).setPosition(x + w / 2, y / 2, z + d / 2);
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, levels[Math.min(level, levels.length) - 1]!);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function outlines(slabs: readonly Slab[]): BufferGeometry {
  const points = slabs.flatMap(({ x, z, w, d, y }) => {
    const [right, back, top] = [x + w, z + d, y + EDGE_LIFT];
    const corners = [[x, z], [right, z], [right, back], [x, back]] as const;
    return corners.flatMap(([fromX, fromZ], i) => {
      const [toX, toZ] = corners[(i + 1) % corners.length]!;
      return [fromX, top, fromZ, toX, top, toZ];
    });
  });
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));
}
