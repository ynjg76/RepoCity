import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { easing } from './motion';
import { placeClear, type Box } from './clear';
import type { Room } from './room';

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
/** The first view fills this share of the free part of the window. */
const FILL = 0.88;
/** However small the window, no more of its height or width than this is left free. */
const MOST_ROOM = 0.6;
/** Never level with the table: seen from there, its far edge would show. */
const LOWEST_ANGLE = MathUtils.degToRad(78);
const MIN_DISTANCE = 14;
const FOCUS_DISTANCE = 48;
/** Steep enough to see a low building behind a high one. Measured from straight above. */
const FOCUS_ANGLE = MathUtils.degToRad(48);
const FOCUS_TIME_CONSTANT_MS = 180;
/** From this close, a glide lands exactly on its goal. */
const ARRIVED = 0.02;
/** The end of a movement that fades out. */
const STILL = 0.001;
const ROUNDING = 1e-6;

/** The block of space that the camera may look at, centered on the origin. */
export interface Bounds {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

export interface CityCamera {
  readonly camera: PerspectiveCamera;
  /**
   * Centers the view in what `room` leaves of the window, and moves the picture from there as far
   * as keeps the points given to `frame` clear of the `panels`.
   */
  resize(width: number, height: number, room: Room, panels: readonly Box[]): void;
  /** Keeps the target inside `bounds`. Zooming out ends when a ball of radius `reach` fits. */
  limit(bounds: Bounds, reach: number): void;
  /**
   * Shows all the points from the default direction, clear of the panels where there is room, also
   * after a resize, until it is moved.
   */
  frame(points: readonly Vector3[]): void;
  /** Moves toward a point, keeping the compass direction. */
  focus(point: Vector3, snap: boolean): void;
  getPose(): CameraPose;
  setPose(pose: CameraPose): void;
  /**
   * Advances any movement, and returns whether there was one: by the visitor or by `focus`, up to
   * and including the frame in which it ends.
   */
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
  /** What the first view shows. */
  let framed: readonly Vector3[] = [];
  /** Whether something else has moved the camera since, which the first view then leaves alone. */
  let isTaken = false;
  /** The free shares of the window's width and height. */
  let free = { across: 1, along: 1 };
  let size = { width: 1, height: 1 };
  let panels: readonly Box[] = [];
  /** From the middle of the window to the middle of what the room leaves of it. */
  let roomShift = { x: 0, y: 0 };
  /** How far back the framed view is, which the limit of the zoom has to allow. */
  let framedDistance = 0;
  let goal: { readonly position: Vector3; readonly target: Vector3 } | undefined;
  /** The pose after the last step, or the one set since. */
  const known = { position: new Vector3(), target: new Vector3() };

  // OrbitControls has its own answer to this, but at a limit of the zoom, rounding makes it say
  // yes forever.
  const hasMoved = () =>
    camera.position.distanceTo(known.position) > STILL ||
    controls.target.distanceTo(known.target) > STILL;
  const remember = () => {
    known.position.copy(camera.position);
    known.target.copy(controls.target);
  };

  const takeOver = () => {
    isTaken = true;
    goal = undefined;
  };
  controls.addEventListener('start', takeOver);
  controls.addEventListener('change', () => {
    if (hasMoved()) onInput();
  });

  /** Forgets the rest of a drag that is still coasting, without moving the camera. */
  const stopCoasting = () => {
    const [position, target] = [camera.position.clone(), controls.target.clone()];
    // Without damping, one update uses up all that is left.
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    camera.position.copy(position);
    controls.target.copy(target);
  };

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
    const { across, along } = edgesOf(camera, free);
    const farthest = (1.5 * reach) / Math.min(across, along);
    controls.maxDistance = Math.max(MIN_DISTANCE, farthest, framedDistance);
    camera.far = 20 * controls.maxDistance;
  };

  /** Moves the picture, not the camera, so that its middle is this far from the window's. */
  const shiftPicture = ({ x, y }: { x: number; y: number }) => {
    camera.setViewOffset(size.width, size.height, -x, -y, size.width, size.height);
  };

  /** Where the framed points would be in the window, seen like this, relative to the anchor. */
  const outlineSeen = (pose: ReturnType<typeof poseShowing>, anchor: { x: number; y: number }) => {
    const probe = camera.clone();
    probe.position.copy(pose.position);
    probe.lookAt(pose.target);
    probe.updateMatrixWorld();
    return framed.map((point) => {
      const { x, y } = point.clone().project(probe);
      return {
        x: ((x + 1) / 2) * size.width - anchor.x,
        y: ((1 - y) / 2) * size.height - anchor.y,
      };
    });
  };

  /**
   * Moves the picture of the first view, and steps the pose back if it must, so that no panel is
   * in front of the city. Without room for that, neither changes, and the answer is no.
   */
  const clearPanels = (pose: ReturnType<typeof poseShowing>): boolean => {
    if (panels.length === 0) return true;
    const anchor = { x: size.width / 2 + roomShift.x, y: size.height / 2 + roomShift.y };
    const place = placeClear(outlineSeen(pose, anchor), anchor, size, panels);
    if (!place) return false;
    pose.position.sub(pose.target).divideScalar(place.scale).add(pose.target);
    shiftPicture({ x: place.x - size.width / 2, y: place.y - size.height / 2 });
    return true;
  };

  const reframe = () => {
    if (framed.length === 0) return;
    const pose = poseShowing(framed, edgesOf(camera, free), bounds.height);
    // The picture follows the window and the panels even once the camera has been moved, so that
    // a link to a view shows it as it was seen.
    shiftPicture(roomShift);
    // Where the city has to lie under the words, the styles back them from the start.
    canvas.closest('main')?.toggleAttribute('data-crowded', !clearPanels(pose));
    if (isTaken) return;
    camera.position.copy(pose.position);
    controls.target.copy(pose.target);
    framedDistance = pose.position.distanceTo(pose.target);
    applyDistances();
    controls.update();
    remember();
  };

  return {
    camera,
    resize(width, height, room, nextPanels) {
      const across = freeSpace(width, room.left, room.right);
      const along = freeSpace(height, room.top, room.bottom);
      free = { across: across.share, along: along.share };
      camera.aspect = width / height;
      [size, panels, roomShift] = [{ width, height }, nextPanels, { x: across.shift, y: along.shift }];
      // The camera still looks at the middle of the city.
      shiftPicture(roomShift);
      applyDistances();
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
      isTaken = false;
      reframe();
    },
    focus(point, snap) {
      takeOver();
      // Left in, it would pull against the glide, which would then seem stuck and end early.
      stopCoasting();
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
      const [from, to] = [new Vector3(...position), new Vector3(...target)];
      // A shared link can say anything. The limits handle every pose that has a direction. Large
      // numbers can overflow to a distance of infinity, and numbers that are none make it NaN.
      const distance = from.distanceTo(to);
      if (!(distance > 0 && distance < Infinity)) return;
      takeOver();
      camera.position.copy(from);
      controls.target.copy(to);
      stayInBounds();
      controls.update();
      remember();
    },
    step(dtMs) {
      const isGliding = goal !== undefined;
      const left = goal ? camera.position.distanceTo(goal.position) : 0;
      const isLast = left < ARRIVED;
      if (goal) {
        const share = isLast ? 1 : easing(dtMs, FOCUS_TIME_CONSTANT_MS);
        camera.position.lerp(goal.position, share);
        controls.target.lerp(goal.target, share);
      }
      controls.update();
      stayInBounds();
      if (goal) {
        // The limits can hold a glide back for good, but a frame without any time cannot.
        const isStuck = dtMs > 0 && left - camera.position.distanceTo(goal.position) < ROUNDING;
        if (isLast || isStuck) goal = undefined;
      }
      const moved = isGliding || hasMoved();
      if (moved) remember();
      fitNearPlane(camera, bounds.height);
      return moved;
    },
    dispose() {
      controls.dispose();
    },
  };
}

/** What two sides leave of a length: its share, and how far its middle is from the whole's. */
function freeSpace(length: number, before: number, after: number) {
  const scale = Math.min(1, (MOST_ROOM * length) / (before + after || 1));
  return {
    share: 1 - ((before + after) * scale) / length,
    shift: ((before - after) * scale) / 2,
  };
}

/** The tangents of the angles from the middle of the free space to its sides. */
interface Edges {
  readonly across: number;
  readonly along: number;
}

function edgesOf(camera: PerspectiveCamera, free: Edges): Edges {
  const tangent = Math.tan(MathUtils.degToRad(camera.fov / 2));
  return { across: tangent * camera.aspect * free.across, along: tangent * free.along };
}

/**
 * The pose that shows all points as large as possible from the default direction, centered.
 *
 * With axes along the camera's right, up, and back, a point (r, u, b) is between the left and right
 * edges of the view if |r - shift| <= (distance - b) * edge, where edge is the tangent of the angle
 * to either of them. Of all points, the one with the largest r + b * edge decides the right edge
 * and the one with the largest -r + b * edge the left one. Half their sum gives the least distance,
 * and half their difference the shift that centers them.
 */
function poseShowing(points: readonly Vector3[], { across, along }: Edges, cityHeight: number) {
  const back = FIRST_DIRECTION;
  const right = new Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);

  const fit = (axis: Vector3, edge: number) => {
    const reachOf = (sign: number) =>
      points.reduce(
        (most, p) => Math.max(most, sign * p.dot(axis) + p.dot(back) * edge),
        -Infinity,
      );
    const [ahead, behind] = [reachOf(1), reachOf(-1)];
    return { distance: (ahead + behind) / (2 * edge), shift: (ahead - behind) / 2 };
  };
  const horizontal = fit(right, FILL * across);
  const vertical = fit(up, FILL * along);
  const distance = Math.max(horizontal.distance, vertical.distance, MIN_DISTANCE);

  const target = right.multiplyScalar(horizontal.shift).addScaledVector(up, vertical.shift);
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
