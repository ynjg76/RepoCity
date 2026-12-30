import { Color, HemisphereLight, Mesh, PlaneGeometry, Scene } from 'three';
import type { City } from './city';
import { matte } from './materials';
import type { Palette } from './palette';
import { createSun, type Sun } from './sun';

/** So large that its edge is always out of view. */
const TABLE_SIZE = 1e5;

/** What is around the city: a table and light. */
export interface Stage {
  readonly scene: Scene;
  readonly sun: Sun;
  /** Moves the table and the light to where the city's current plate needs them. */
  fit(city: City): void;
  dispose(): void;
}

export function createStage(palette: Palette, shadowMapSize: number): Stage {
  const scene = new Scene();
  scene.background = new Color(palette.bg);
  const geometry = new PlaneGeometry(TABLE_SIZE, TABLE_SIZE).rotateX(-Math.PI / 2);
  const material = matte(palette.bg);
  const table = new Mesh(geometry, material);
  table.receiveShadow = true;
  const sun = createSun(palette['sun-light'], shadowMapSize);
  const sky = new HemisphereLight(palette['sky-light'], palette['ground-light'], 1);
  scene.add(table, sky, sun.light);

  return {
    scene,
    sun,
    fit({ plate, bounds }) {
      table.position.y = -plate.thickness;
      sun.fit(plate, bounds.height);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      sun.light.dispose();
    },
  };
}
