import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { encodeHistory, type History } from '../../src/core/history';
import type { CameraPose, CityView } from '../../src/site/view/scene';

declare global {
  interface Window {
    view: CityView;
    picks: (number | null)[];
    /** For tests that listen to the camera. */
    reports: CameraPose[];
    clock: {
      /** How many frames were drawn. */
      frames: number;
      /** Whether no frame is waiting to be drawn. */
      isIdle(): boolean;
      /**
       * The milliseconds that the next frames take. Later ones take 100, as on a slow device. The
       * view then leaves out the soft shadows, which would take most of the time in these tests.
       */
      steps: number[];
    };
  }
}

/** Answers requests from `files` by path, and everything outside the dev server with a 404. */
export async function serve(page: Page, files: Readonly<Record<string, string | Buffer>> = {}) {
  const outside: string[] = [];
  await page.route('**/*', (route) => {
    const { hostname, pathname, href } = new URL(route.request().url());
    const body = files[pathname];
    if (body !== undefined) return route.fulfill({ body, contentType: typeOf(pathname) });
    if (hostname === 'localhost') return route.fallback();
    outside.push(href);
    return route.fulfill({ status: 404 });
  });
  return { outside };
}

function typeOf(pathname: string): string {
  if (pathname.endsWith('.html')) return 'text/html';
  return pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream';
}

/** Serves a history as the only one in the gallery. */
export function galleryWith(h: History): Readonly<Record<string, string | Buffer>> {
  return {
    '/gallery/index.json': JSON.stringify([{ repo: h.repo, file: 'fixture.json.gz' }]),
    '/gallery/fixture.json.gz': gzipSync(encodeHistory(h)),
  };
}

/**
 * Opens a page with nothing but a view, as `window.view`, and its picks, as `window.picks`. Its
 * frames follow `window.clock`, so that a slow computer cannot change what they show.
 */
export async function openView(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    const waiting = new Set<number>();
    window.clock = { frames: 0, steps: [], isIdle: () => waiting.size === 0 };
    let now = 0;
    window.requestAnimationFrame = (callback) => {
      const id = request(() => {
        waiting.delete(id);
        window.clock.frames++;
        now += window.clock.steps.shift() ?? 100;
        callback(now);
      });
      waiting.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      waiting.delete(id);
      cancel(id);
    };
  });
  await serve(page, { '/view.html': VIEW_PAGE });
  await page.goto('/view.html');
  await page.waitForFunction(() => window.view !== undefined);
}

/** Waits until the view stops drawing, and returns how many frames it has drawn in all. */
export async function settled(page: Page): Promise<number> {
  // The view asks for its next frame while it draws one, so none waiting means that it is done.
  // Polled by time, because polling by frame would use the clock's frames.
  await page.waitForFunction(() => window.clock.isIdle(), undefined, { polling: 20 });
  return page.evaluate(() => window.clock.frames);
}

const VIEW_PAGE = `<!doctype html>
<title>View</title>
<canvas></canvas>
<script type="module">
  import '/src/site/styles.css';
  import { createCityView } from '/src/site/view/scene.ts';
  window.picks = [];
  window.reports = [];
  const view = createCityView(document.querySelector('canvas'));
  view.onPick((file) => window.picks.push(file));
  window.view = view;
</script>`;

/** Colors of the page as it looks now, at points given as shares of its width and height. */
export async function colorsAt(
  page: Page,
  points: readonly (readonly [x: number, y: number])[],
): Promise<readonly (readonly [r: number, g: number, b: number])[]> {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ([png, points]) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) => {
        const at = [Math.floor(x * image.width), Math.floor(y * image.height)] as const;
        const [r, g, b] = context.getImageData(...at, 1, 1).data;
        return [r!, g!, b!] as const;
      });
    },
    [png, points] as const,
  );
}
