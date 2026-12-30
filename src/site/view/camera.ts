import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { easing } from './motion';

export interface CameraPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

/** A narrow angle, as in a photo of a model taken from some distance. */
const FIELD_OF_VIEW = 20;
/**
 * From the city toward the camera, in the first view. The layout leaves spare ground in the corner
 * with the highest x and z, so this looks from the opposite one, where the city is dense.
 */
const FIRST_DIRECTION = new Vector3(-70, 58, -64).normalize();
/** The first view fills this share of the window. */
const FILL = 0.88;
/** Never level with the table: seen from there, its far edge would show. */
const LOWEST_ANGLE = MathUtils.degToRad(78);
const MIN_DISTANCE = 14;
const FOCUS_DISTANCE = 48;
/** Steep enough to see a low building behind a high one. Measured from straight above. */
const FOCUS_ANGLE = MathUtils.degToRad(48);
const FOCUS_TIME_CONSTANT_MS = 180;
/** From this close, a glide lands exactly on its goal. */
const ARRIVED = 0.02;

/** The block of space that the camera may look at, centered on the origin. */
export interface Bounds {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

export interface CityCamera {
  readonly camera: PerspectiveCamera;
  resize(width: number, height: number): void;
  /** Keeps the target inside `bounds`. Zooming out ends when a ball of radius `reach` fits. */
  limit(bounds: Bounds, reach: number): void;
  /** Shows all the points from the default direction, also after a resize, until it is moved. */
  frame(points: readonly Vector3[]): void;
  /** Moves toward a point, keeping the compass direction. */
  focus(point: Vector3, snap: boolean): void;
  getPose(): CameraPose;
  setPose(pose: CameraPose): void;
  /** Advances any movement, and returns whether the camera moved. */
  step(dtMs: number): boolean;
  dispose(): void;
}

/** `onInput` is called when the visitor moves the camera, so that the city is drawn again. */
export function createCityCamera(canvas: HTMLCanvasElement, onInput: () => void): CityCamera {
  const camera = new PerspectiveCamera(FIELD_OF_VIEW);
  camera.position.copy(FIRST_DIRECTION).multiplyScalar(MIN_DISTANCE);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.maxPolarAngle = LOWEST_ANGLE;
  controls.minDistance = MIN_DISTANCE;
  controls.zoomToCursor = true;
  // Panning slides over the ground, so the target cannot sink below the table.
  controls.screenSpacePanning = false;

  let bounds: Bounds = { width: 0, depth: 0, height: 0 };
  let reach = 0;
  /** What the first view shows, until something else moves the camera. */
  let framed: readonly Vector3[] = [];
  let goal: { readonly position: Vector3; readonly target: Vector3 } | undefined;

  const takeOver = () => {
    framed = [];
    goal = undefined;
  };
  controls.addEventListener('start', takeOver);
  controls.addEventListener('change', onInput);

  /** Brings the target back into bounds, and the camera along with it. */
  const stayInBounds = () => {
    const inside = controls.target.clone();
    inside.x = MathUtils.clamp(inside.x, -bounds.width / 2, bounds.width / 2);
    inside.y = MathUtils.clamp(inside.y, 0, bounds.height);
    inside.z = MathUtils.clamp(inside.z, -bounds.depth / 2, bounds.depth / 2);
    camera.position.add(inside).sub(controls.target);
    controls.target.copy(inside);
  };

  const applyDistances = () => {
    const narrowest = Math.min(halfAngleTangent(camera), halfAngleTangent(camera) * camera.aspect);
    controls.maxDistance = Math.max(MIN_DISTANCE, (1.5 * reach) / narrowest);
    camera.far = 20 * controls.maxDistance;
  };

  const reframe = () => {
    if (framed.length === 0) return;
    const { position, target } = poseShowing(framed, camera, bounds.height);
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
  };

  return {
    camera,
    resize(width, height) {
      camera.aspect = width / height;
      applyDistances();
      camera.updateProjectionMatrix();
      reframe();
    },
    limit(nextBounds, nextReach) {
      bounds = nextBounds;
      reach = nextReach;
      applyDistances();
    },
    frame(points) {
      goal = undefined;
      framed = points;
      reframe();
    },
    focus(point, snap) {
      takeOver();
      const offset = camera.position.clone().sub(controls.target);
      const distance = Math.min(offset.length(), FOCUS_DISTANCE);
      const angle = Math.min(controls.getPolarAngle(), FOCUS_ANGLE);
      offset.setFromSphericalCoords(distance, angle, controls.getAzimuthalAngle());
      goal = { position: point.clone().add(offset), target: point.clone() };
      if (!snap) return;
      camera.position.copy(goal.position);
      controls.target.copy(goal.target);
    },
    getPose: () => ({ position: camera.position.toArray(), target: controls.target.toArray() }),
    setPose({ position, target }) {
      // A shared link can say anything. The limits handle every pose that is made of numbers.
      if (![...position, ...target].every(Number.isFinite)) return;
      takeOver();
      camera.position.fromArray(position);
      controls.target.fromArray(target);
      stayInBounds();
      controls.update();
    },
    step(dtMs) {
      if (goal) {
        const isNear = camera.position.distanceTo(goal.position) < ARRIVED;
        const share = isNear ? 1 : easing(dtMs, FOCUS_TIME_CONSTANT_MS);
        camera.position.lerp(goal.position, share);
        controls.target.lerp(goal.target, share);
      }
      const moved = controls.update();
      // Also ends a glide that the limits hold back.
      if (!moved) goal = undefined;
      stayInBounds();
      fitNearPlane(camera, bounds.height);
      return moved;
    },
    dispose() {
      controls.dispose();
    },
  };
}

function halfAngleTangent(camera: PerspectiveCamera): number {
  return Math.tan(MathUtils.degToRad(camera.fov / 2));
}

/**
 * The pose that shows all points as large as possible, centered, from the default direction.
 *
 * With axes along the camera's right, up, and back, a point (r, u, b) is inside the left and right
 * edges of the view if |r - shift| <= (distance - b) * tangent. Of all points, the one with the
 * largest r + b * tangent decides the right edge and the one with the largest -r + b * tangent the
 * left one. Halving their sum gives the distance, and halving their difference the shift.
 */
function poseShowing(points: readonly Vector3[], camera: PerspectiveCamera, cityHeight: number) {
  const back = FIRST_DIRECTION;
  const right = new Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);
  const tangent = halfAngleTangent(camera) * FILL;

  const fit = (axis: Vector3, tangent: number) => {
    const reachOf = (sign: number) =>
      points.reduce(
        (most, p) => Math.max(most, sign * p.dot(axis) + p.dot(back) * tangent),
        -Infinity,
      );
    const [ahead, behind] = [reachOf(1), reachOf(-1)];
    return { distance: (ahead + behind) / 2 / tangent, shift: (ahead - behind) / 2 };
  };
  const across = fit(right, tangent * camera.aspect);
  const along = fit(up, tangent);
  const distance = Math.max(across.distance, along.distance, MIN_DISTANCE);

  const target = right.multiplyScalar(across.shift).addScaledVector(up, along.shift);
  const position = target.clone().addScaledVector(back, distance);
  // The same line of sight, but turning around the point on it that is nearest to the city's
  // vertical axis. Farther out, the bounds would push the target back and the city out of view.
  const nearest = -(target.x * back.x + target.z * back.z) / (back.x ** 2 + back.z ** 2);
  const height = MathUtils.clamp(target.y + nearest * back.y, 0, cityHeight);
  target.addScaledVector(back, (height - target.y) / back.y);
  return { position, target };
}

/**
 * Moves the near plane as far out as the camera's height allows, since nothing is nearer than the
 * highest roof. Seen from afar, slabs and their outlines would otherwise flicker.
 */
function fitNearPlane(camera: PerspectiveCamera, cityHeight: number): void {
  const near = Math.max(0.3, (camera.position.y - cityHeight) * 0.8);
  if (near === camera.near) return;
  camera.near = near;
  camera.updateProjectionMatrix();
}
