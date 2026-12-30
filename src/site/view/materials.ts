import {
  LineBasicMaterial,
  MeshStandardMaterial,
  type MeshStandardMaterialParameters,
} from 'three';
import type { Palette } from './palette';

/** Every surface of the model is matte, like unvarnished wood. */
export function matte(
  color: string,
  options: MeshStandardMaterialParameters = {},
): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, ...options });
}

/** What the ground and the trees of a city are made of. */
export interface Materials {
  readonly plateTop: MeshStandardMaterial;
  readonly plateSide: MeshStandardMaterial;
  /** White, since every slab brings its own color. */
  readonly slab: MeshStandardMaterial;
  readonly edge: LineBasicMaterial;
  /** White, since trunk and crown bring their own colors. */
  readonly tree: MeshStandardMaterial;
  /** Darkens all of them, down to black at 0. */
  setShade(shade: number): void;
  dispose(): void;
}

/** Shared by all eras of a city, because new materials would mean compiling the shaders again. */
export function createMaterials(palette: Palette): Materials {
  const materials = {
    plateTop: matte(palette.plate),
    plateSide: matte(palette['plate-side']),
    slab: matte('#ffffff'),
    edge: new LineBasicMaterial({ color: palette.edge }),
    tree: matte('#ffffff', { vertexColors: true }),
  };
  const all = Object.values(materials);
  const colors = all.map(({ color }) => color.clone());
  return {
    ...materials,
    setShade(shade) {
      all.forEach(({ color }, i) => color.copy(colors[i]!).multiplyScalar(shade));
    },
    dispose() {
      for (const material of all) material.dispose();
    },
  };
}
