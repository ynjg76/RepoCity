import type { PerspectiveCamera, WebGLRenderer } from 'three';
import { createAverage } from './average';
import type { Stage } from './stage';
import { SUN_POINTS } from './sun';

/** The time that the first frame after a rest counts for. */
const FIRST_FRAME_MS = 1000 / 60;
/** Devices slower than this keep the harder shadows, so that they respond at once. */
const SLOW_FRAME_MS = 60;
/** So many slow frames in a row mean a slow device. Fewer happen on any, such as after a pause. */
const SLOW_FRAMES = 5;

export interface Progress {
  readonly isMoving: boolean;
  readonly shadowsChanged: boolean;
}

/** Draws the scene when something changed, and only then. */
export interface Painter {
  /** Call after any change. `sunMoved` says that the stage was fitted to another city. */
  redraw(sunMoved?: boolean): void;
  /** Call before a `redraw` when the canvas has a new size. */
  resize(width: number, height: number): void;
  /** Draws at once instead of in the next frame. */
  drawNow(): void;
  dispose(): void;
}

/** `advance` moves everything on by some milliseconds. It runs before each frame. */
export function createPainter(
  renderer: WebGLRenderer,
  { scene, sun }: Stage,
  camera: PerspectiveCamera,
  advance: (dtMs: number) => Progress,
): Painter {
  const average = createAverage(renderer);
  let frameRequest = 0;
  let lastFrame: number | undefined;
  /** How many pictures of the resting scene are in the average. */
  let averaged = 0;
  let slowFrames = 0;

  renderer.shadowMap.enabled = true;
  // Shadows only change with a building or the sun, so orbiting reuses them.
  renderer.shadowMap.autoUpdate = false;

  function shineFrom(point: number): void {
    sun.shineFrom(point);
    renderer.shadowMap.needsUpdate = true;
  }

  function requestFrame(): void {
    if (frameRequest === 0) frameRequest = requestAnimationFrame(drawFrame);
  }

  /**
   * Draws, and asks for the next frame while something is moving. Once the scene rests, it is
   * drawn a few more times under a wandering sun to soften the shadows, and then not at all.
   */
  function drawFrame(now: number): void {
    frameRequest = 0;
    const dtMs = lastFrame === undefined ? FIRST_FRAME_MS : now - lastFrame;
    const { isMoving, shadowsChanged } = advance(dtMs);
    if (shadowsChanged) renderer.shadowMap.needsUpdate = true;
    if (averaged > 0) shineFrom(averaged);
    renderer.render(scene, camera);
    if (!isMoving) average.add(averaged++);

    slowFrames = dtMs > SLOW_FRAME_MS ? slowFrames + 1 : 0;
    const isDone = averaged === SUN_POINTS || (averaged > 0 && slowFrames >= SLOW_FRAMES);
    lastFrame = isDone ? undefined : now;
    if (!isDone) requestFrame();
  }

  return {
    redraw(sunMoved = false) {
      // The average belongs to the old picture, and left the sun somewhere on its disc.
      if (averaged > 0 || sunMoved) shineFrom(0);
      averaged = 0;
      requestFrame();
    },
    resize: (width, height) => average.resize(width, height),
    drawNow: () => renderer.render(scene, camera),
    dispose() {
      cancelAnimationFrame(frameRequest);
      average.dispose();
    },
  };
}
