import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { encodeHistory, type History } from '../../src/core/history';
import type { CityView } from '../../src/site/view/scene';

declare global {
  interface Window {
    view: CityView;
    picks: (number | null)[];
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

/** Opens a page with nothing but a view, as `window.view`, and its picks, as `window.picks`. */
export async function openView(page: Page): Promise<void> {
  await serve(page, { '/view.html': VIEW_PAGE });
  await page.goto('/view.html');
  await page.waitForFunction(() => window.view !== undefined);
}

const VIEW_PAGE = `<!doctype html>
<title>View</title>
<canvas></canvas>
<script type="module">
  import '/src/site/styles.css';
  import { createCityView } from '/src/site/view/scene.ts';
  window.picks = [];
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
