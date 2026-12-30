import {
  BoxGeometry,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  type MeshStandardMaterial,
  type Raycaster,
} from 'three';
import { languageOf } from '../../core/building';
import type { History } from '../../core/history';
import { matte } from './materials';
import type { Palette } from './palette';
import { STRIDE } from './targets';

const FOOTPRINT = 0.84;
/** The colored roof that lies on top of the wooden walls. */
export const ROOF = 0.1;
const FLOATS_PER_MATRIX = 16;

export interface Buildings {
  /** Instance `i` is file `i` of the history. */
  readonly mesh: InstancedMesh;
  /** `motion` holds x, z, height per file, and `grounds` the height of the ground under it. */
  place(motion: Float32Array, grounds: Float32Array): void;
  /** Dims every building except `files`, or none if there are none. */
  highlight(files: readonly number[], shade: number): void;
  /** The files whose buildings the ray meets, nearest first. */
  under(raycaster: Raycaster): readonly number[];
  dispose(): void;
}

export function createBuildings(h: History, palette: Palette): Buildings {
  const count = h.files.length;
  const geometry = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const shades = new InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
  geometry.setAttribute('shade', shades);
  const material = roofedMaterial(palette);
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Buildings move, and the city is nearly always in view.
  mesh.frustumCulled = false;
  paintRoofs(mesh, h);
  // Without files there are no roof colors, and the shader does not compile without those.
  mesh.visible = count > 0;

  return {
    mesh,
    place(motion, grounds) {
      const matrices = mesh.instanceMatrix.array;
      for (let file = 0; file < count; file++) {
        const from = file * STRIDE;
        const to = file * FLOATS_PER_MATRIX;
        const height = motion[from + 2]!;
        // Only the diagonal and the last column differ from a zero matrix. A file without a
        // building has no width either, so that nothing of it is drawn.
        matrices[to] = matrices[to + 10] = height > 0 ? FOOTPRINT : 0;
        // The roof grows out of the ground together with the walls.
        matrices[to + 5] = height + Math.min(ROOF, height / 2);
        matrices[to + 12] = motion[from]!;
        matrices[to + 13] = grounds[file]!;
        matrices[to + 14] = motion[from + 1]!;
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    highlight(files, shade) {
      shades.array.fill(files.length === 0 ? 1 : shade);
      for (const file of files) shades.array[file] = 1;
      shades.needsUpdate = true;
    },
    under(raycaster) {
      // Three keeps the first sphere it computes, but buildings move.
      mesh.boundingSphere = null;
      return raycaster.intersectObject(mesh).map(({ instanceId }) => instanceId!);
    },
    dispose() {
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

function paintRoofs(mesh: InstancedMesh, h: History): void {
  const colors = new Map<string, Color>();
  h.files.forEach(({ path }, file) => {
    const hex = languageOf(path).color;
    const color = colors.get(hex) ?? new Color(hex);
    colors.set(hex, color);
    mesh.setColorAt(file, color);
  });
}

/**
 * Wood with a roof in the instance's color. One box is both, since the shader knows how far below
 * the top each point is. Measured in city units, the roof is equally thick on every building.
 */
function roofedMaterial(palette: Palette): MeshStandardMaterial {
  const material = matte('#ffffff');
  const wall = { value: new Color(palette.wall) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms['wall'] = wall;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_VARIABLES}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_VARIABLES}`)
      .replace('#include <color_fragment>', FRAGMENT_COLOR);
  };
  return material;
}

const VERTEX_VARIABLES = /* glsl */ `
attribute float shade;
varying float vShade;
varying float vBelowTop;
varying float vRoof;
`;

// The box is 1 high, so its height is the vertical scale of the instance.
const VERTEX_MAIN = /* glsl */ `
float height = instanceMatrix[1][1];
vShade = shade;
vBelowTop = (1.0 - position.y) * height;
vRoof = min(${ROOF}, height / 3.0);
`;

const FRAGMENT_VARIABLES = /* glsl */ `
uniform vec3 wall;
varying float vShade;
varying float vBelowTop;
varying float vRoof;
`;

// Blends over one pixel, since antialiasing only smooths the edges of triangles.
const FRAGMENT_COLOR = /* glsl */ `
float pixel = max(fwidth(vBelowTop), 0.0001);
float isWall = clamp((vBelowTop - vRoof) / pixel + 0.5, 0.0, 1.0);
diffuseColor.rgb = mix(vColor.rgb, wall, isWall) * vShade;
`;
