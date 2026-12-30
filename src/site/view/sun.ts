import { DirectionalLight, Vector3 } from 'three';
import type { Plate } from './ground';

/** Nearly behind the first view, so that both walls it shows are lit. */
const DIRECTION = new Vector3(-28, 26, -22).normalize();
const INTENSITY = 2.9;
/** How far shadow edges blur in a single picture, in city units. */
const BLUR = 0.08;
/** The radius of the sun as seen from the city, in radians. The real one gives harder shadows. */
const RADIUS = 0.105;
/** Turning by this angle each time spreads points evenly over a disc. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** How many points of the sun's disc make up a soft shadow. */
export const SUN_POINTS = 48;

export interface Sun {
  readonly light: DirectionalLight;
  /** Lights this plate and what stands on it from now on. */
  fit(plate: Plate, cityHeight: number): void;
  /** Shines from one point of the sun's disc, of which 0 is near the middle. */
  shineFrom(point: number): void;
}

/**
 * A light whose shadow map covers exactly the city. It casts nearly hard shadows. Real ones are
 * softer the further they fall, because the sun is a disc, so averaging pictures lit from
 * different points of that disc gives real soft shadows.
 */
export function createSun(color: string, shadowMapSize: number): Sun {
  const light = new DirectionalLight(color, INTENSITY);
  light.castShadow = true;
  light.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  let corners: readonly Vector3[] = [];
  /** Far enough for the whole city to lie in front of the light. */
  let distance = 1;

  return {
    light,
    fit({ width, depth, thickness }, cityHeight) {
      corners = [-width / 2, width / 2].flatMap((x) =>
        [-thickness, cityHeight].flatMap((y) =>
          [-depth / 2, depth / 2].map((z) => new Vector3(x, y, z)),
        ),
      );
      distance = width + depth + cityHeight;
    },
    shineFrom(point) {
      const radius = RADIUS * Math.sqrt(point / SUN_POINTS);
      const angle = point * GOLDEN_ANGLE;
      const offset = new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(radius);
      light.position.copy(DIRECTION).add(offset).multiplyScalar(distance);
      light.updateMatrixWorld();
      fitShadow(light, corners, distance);
    },
  };
}

function fitShadow(light: DirectionalLight, corners: readonly Vector3[], distance: number): void {
  const { shadow } = light;
  const { camera } = shadow;
  shadow.updateMatrices(light);
  const seen = corners.map((corner) => corner.clone().applyMatrix4(camera.matrixWorldInverse));
  const [xs, ys] = [seen.map(({ x }) => x), seen.map(({ y }) => y)];
  camera.left = Math.min(...xs);
  camera.right = Math.max(...xs);
  camera.bottom = Math.min(...ys);
  camera.top = Math.max(...ys);
  camera.near = 0;
  // Reaches past the city, to include the shadow of the plate on the table.
  camera.far = 2 * distance;
  camera.updateProjectionMatrix();

  const size = Math.max(camera.right - camera.left, camera.top - camera.bottom);
  shadow.radius = (BLUR * shadow.mapSize.x) / size;
  // Keeps surfaces from shading themselves. In city units first, then as a share of the depth.
  shadow.normalBias = BLUR / 2;
  shadow.bias = -BLUR / 4 / camera.far;
}
