import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { History } from '../../core/history';
import type { Layout } from '../../core/layout';
import { matte } from './materials';
import type { Palette } from './palette';
import { STRIDE } from './targets';
import type { Terrain } from './terrain';

const MAX_TREES_PER_PLOT = 3;
/** How far a tree can stand from the center of its plot. */
const SPREAD = 0.275;
const CROWN_RADIUS = 0.195;
const TRUNK_HEIGHT = 0.35;
const FLOATS_PER_MATRIX = 16;

export interface Parks {
  readonly mesh: InstancedMesh;
  /** Shows trees on the plots where no building stands or is to rise. */
  plant(targets: Float32Array): void;
  setShade(shade: number): void;
  dispose(): void;
}

/** Trees for every plot of a layout, of which `plant` shows those on empty plots. */
export function createParks(
  h: History,
  { plots }: Layout,
  terrain: Terrain,
  palette: Palette,
): Parks {
  const groves = plots.map(({ file, x, z }) => ({
    height: file * STRIDE + 2,
    trees: grove(file, x, terrain.heightUnder(h.files[file]!.path), z),
  }));
  const geometry = treeGeometry(palette);
  const material = matte('#ffffff', { vertexColors: true });
  const floats = groves.reduce((sum, { trees }) => sum + trees.length, 0);
  const mesh = new InstancedMesh(geometry, material, floats / FLOATS_PER_MATRIX);
  mesh.count = 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Its instances change all the time, and it is nearly always in view.
  mesh.frustumCulled = false;

  return {
    mesh,
    plant(targets) {
      const matrices = mesh.instanceMatrix.array as Float32Array;
      let end = 0;
      for (const { height, trees } of groves) {
        if (targets[height] !== 0) continue;
        matrices.set(trees, end);
        end += trees.length;
      }
      mesh.count = end / FLOATS_PER_MATRIX;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, end);
      mesh.instanceMatrix.needsUpdate = true;
    },
    setShade: (shade) => void material.color.setScalar(shade),
    dispose() {
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

/** One to three trees as matrices, always the same ones for the same file. */
function grove(file: number, x: number, y: number, z: number): Float32Array {
  const random = randomFrom(file);
  const count = 1 + Math.floor(random() * MAX_TREES_PER_PLOT);
  const matrices = new Float32Array(count * FLOATS_PER_MATRIX);
  const matrix = new Matrix4();
  for (let i = 0; i < count; i++) {
    const size = 0.7 + random() * 0.6;
    const treeX = x + (2 * random() - 1) * SPREAD;
    const treeZ = z + (2 * random() - 1) * SPREAD;
    matrix.makeScale(size, size, size).setPosition(treeX, y, treeZ);
    matrix.toArray(matrices, i * FLOATS_PER_MATRIX);
  }
  return matrices;
}

/** Numbers from 0 to 1, the same ones for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Trunk and crown in one, so that all trees are a single draw. */
function treeGeometry(palette: Palette): BufferGeometry {
  const trunk = new CylinderGeometry(0.03, 0.03, TRUNK_HEIGHT, 5, 1, true).toNonIndexed();
  trunk.translate(0, TRUNK_HEIGHT / 2, 0);
  const crown = new IcosahedronGeometry(CROWN_RADIUS, 1);
  crown.translate(0, TRUNK_HEIGHT + 0.7 * CROWN_RADIUS, 0);
  const parts = [painted(trunk, palette.trunk), painted(crown, palette.tree)];
  const tree = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return tree;
}

function painted(geometry: BufferGeometry, color: string): BufferGeometry {
  const { r, g, b } = new Color(color);
  const vertices = geometry.getAttribute('position').count;
  const colors = Array.from({ length: vertices }, () => [r, g, b]).flat();
  return geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
}
