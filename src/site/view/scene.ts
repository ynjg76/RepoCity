import { Raycaster, Vector2, WebGLRenderer } from 'three';
import type { History } from '../../core/history';
import { createCityCamera, type CameraPose } from './camera';
import { createCity, type City } from './city';
import { listenForClicks } from './clicks';
import { idleView, replaceWithMessage } from './fallback';
import { layOut } from './layOut';
import { createPainter, type Progress } from './painter';
import { readPalette } from './palette';
import { readPanels, readRoom } from './room';
import { createStage } from './stage';

export type { CameraPose } from './camera';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface CityView {
  /**
   * Shows a history at its last commit, with the whole city in view. Rejects with a message for
   * the visitor if the city cannot be drawn, and with an AbortError if a later `show` or
   * `dispose` replaced this call. Until it resolves, the previous city stays.
   */
  show(h: History): Promise<void>;
  setCommit(commit: number): void;
  /** Shows the whole city again as it is now, such as after a jump to another commit. */
  frame(): void;
  /** Dims everything but these files. An empty list ends that. */
  highlight(files: readonly number[]): void;
  /** Reports the file whose building was clicked, or null for a click beside every building. */
  onPick(cb: (file: number | null) => void): void;
  /** Moves the camera to a building, if the file exists at the current commit. */
  focus(file: number): void;
  /**
   * Where the middle of a file's roof is now, in pixels from the top left of the canvas, which may
   * be outside of it. Null if there is no such building, or if it is behind the camera.
   */
  roofOnScreen(file: number): Point | null;
  /** Centers the city again, to be called when the styles have changed the room for it. */
  refit(): void;
  getCamera(): CameraPose;
  setCamera(p: CameraPose): void;
  /**
   * Reports where the camera is while the visitor or `focus` moves it, or the edge of a smaller
   * era: once per drawn frame, and last of all where it stops. `show` and `setCamera` are not
   * reported.
   */
  onCameraChange(cb: (p: CameraPose) => void): void;
  dispose(): void;
}

const MAX_PIXEL_RATIO = 2;
/** Smaller screens, such as phones, get by with a quarter of the shadow map. */
const LARGE_SCREEN_PX = 2000;

/** Draws cities on a canvas. Without WebGL, a message replaces it and the view does nothing. */
export function createCityView(canvas: HTMLCanvasElement): CityView {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true });
  } catch {
    replaceWithMessage(canvas, 'The city cannot be drawn, because WebGL is off or missing.');
    return idleView();
  }
  return drawingView(canvas, renderer);
}

function drawingView(canvas: HTMLCanvasElement, renderer: WebGLRenderer): CityView {
  const palette = readPalette(canvas);
  const stage = createStage(palette, shadowMapSize());
  const camera = createCityCamera(canvas, redraw);
  const painter = createPainter(renderer, stage, camera.camera, advance);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const pickCallbacks: ((file: number | null) => void)[] = [];
  const cameraCallbacks: ((p: CameraPose) => void)[] = [];
  /** Aborts once the view is disposed. */
  const life = new AbortController();
  let loading: AbortController | undefined;
  let city: City | undefined;

  function redraw(): void {
    if (city) painter.redraw();
  }

  function advance(dtMs: number): Progress {
    const shadowsChanged = city?.moving === true;
    if (shadowsChanged) city?.step(dtMs, reducedMotion.matches);
    const cameraMoved = camera.step(dtMs);
    if (cameraMoved) for (const report of cameraCallbacks) report(camera.getPose());
    return { isMoving: cameraMoved || city?.moving === true, shadowsChanged };
  }

  function resize(): void {
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth === 0 || clientHeight === 0) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_PIXEL_RATIO));
    renderer.setSize(clientWidth, clientHeight, false);
    painter.resize(canvas.width, canvas.height);
    camera.resize(clientWidth, clientHeight, readRoom(canvas), readPanels(canvas));
    if (!city) return;
    painter.redraw();
    // Resizing clears the canvas, so waiting for the next frame would flash.
    painter.drawNow();
  }

  /** Resizes when the window moves to a screen with another pixel ratio. */
  function followPixelRatio(): void {
    // The query stops matching with the first change, so each one needs a new query.
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        resize();
        followPixelRatio();
      },
      { once: true, signal: life.signal },
    );
  }

  /** Fits everything around the city to its current ground. */
  function settle(shown: City): void {
    stage.fit(shown);
    camera.limit(shown.bounds, shown.reach);
    painter.redraw(true);
  }

  function pick(x: number, y: number): void {
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2(x, y), camera.camera);
    const file = city?.pick(raycaster) ?? null;
    for (const report of pickCallbacks) report(file);
  }

  function dispose(): void {
    life.abort();
    loading?.abort();
    resizeObserver.disconnect();
    camera.dispose();
    city?.dispose();
    city = undefined;
    painter.dispose();
    stage.dispose();
    renderer.dispose();
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  followPixelRatio();
  listenForClicks(canvas, pick, life.signal);
  canvas.addEventListener(
    'webglcontextlost',
    () => {
      dispose();
      replaceWithMessage(canvas, 'The city stopped drawing. Reload the page to see it again.');
    },
    { signal: life.signal },
  );

  return {
    async show(h) {
      life.signal.throwIfAborted();
      loading?.abort();
      const mine = new AbortController();
      loading = mine;
      const eras = await layOut(h, mine.signal);
      mine.signal.throwIfAborted();

      if (city) stage.scene.remove(city.group);
      city?.dispose();
      city = createCity(h, eras, palette);
      stage.scene.add(city.group);
      city.setCommit(h.commits.length - 1);
      settle(city);
      // The page may have been arranged for this city since the last resize.
      const { clientWidth, clientHeight } = canvas;
      camera.resize(clientWidth, clientHeight, readRoom(canvas), readPanels(canvas));
      camera.frame(city.outline());
    },
    setCommit(commit) {
      if (city?.setCommit(commit)) settle(city);
      redraw();
    },
    frame() {
      if (city) camera.frame(city.outline());
      redraw();
    },
    highlight(files) {
      city?.highlight(files);
      redraw();
    },
    onPick: (cb) => void pickCallbacks.push(cb),
    focus(file) {
      const middle = city?.middleOf(file);
      if (middle) camera.focus(middle, reducedMotion.matches);
      redraw();
    },
    roofOnScreen(file) {
      const roof = city?.roofOf(file);
      if (!roof) return null;
      camera.camera.updateMatrixWorld();
      const { x, y, z } = roof.project(camera.camera);
      if (z > 1) return null;
      return { x: ((x + 1) / 2) * canvas.clientWidth, y: ((1 - y) / 2) * canvas.clientHeight };
    },
    refit: resize,
    getCamera: () => camera.getPose(),
    setCamera(p) {
      camera.setPose(p);
      redraw();
    },
    onCameraChange: (cb) => void cameraCallbacks.push(cb),
    dispose,
  };
}

function shadowMapSize(): number {
  const longSide = Math.max(screen.width, screen.height);
  return longSide * Math.min(devicePixelRatio, MAX_PIXEL_RATIO) < LARGE_SCREEN_PX ? 2048 : 4096;
}
