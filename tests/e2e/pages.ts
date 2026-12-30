import { gzipSync } from 'node:zlib';
import { test as base, expect, type Page } from '@playwright/test';
import { encodeHistory, type History } from '../../src/core/history';
import type { CameraPose, CityView } from '../../src/site/view/scene';
import { DEV_SITE } from './sites';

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

/** What went wrong in the current test without anyone looking: requests and policy errors. */
const surprises: string[] = [];

/** Fails when the page asks for something that the test did not provide, or breaks its policy. */
export const test = base.extend<{ breaksPolicy: boolean; noSurprises: void }>({
  breaksPolicy: [false, { option: true }],
  noSurprises: [
    async ({ page, breaksPolicy }, use) => {
      surprises.length = 0;
      page.on('console', (message) => {
        const isPolicyError = message.text().includes('Content Security Policy');
        if (isPolicyError && !breaksPolicy) surprises.push(message.text());
      });
      await use();
      expect(surprises).toEqual([]);
    },
    { auto: true },
  ],
});

export type Answer =
  | string
  | Buffer
  | 'offline'
  | { readonly status: number; readonly headers?: Readonly<Record<string, string>>; readonly body?: string };

/**
 * Answers requests from `answers`: by path on the site itself, and by full address elsewhere.
 * Nothing ever reaches the network. The site's gallery is empty unless `answers` has one.
 */
export async function serve(
  page: Page,
  answers: Readonly<Record<string, Answer>> = {},
): Promise<void> {
  await page.route('**/*', (route) => {
    const { hostname, pathname, href } = new URL(route.request().url());
    const isSite = hostname === 'localhost';
    const answer = answers[isSite ? pathname : href];
    if (answer === undefined) {
      if (isSite && !pathname.startsWith('/gallery/')) return route.fallback();
      if (!isSite) surprises.push(`Request to ${href}`);
      return route.fulfill({ status: 404 });
    }
    if (answer === 'offline') return route.abort();
    const { status = 200, headers = {}, body } = isPlain(answer) ? { body: answer } : answer;
    return route.fulfill({
      status,
      body,
      contentType: typeOf(pathname),
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': Object.keys(headers).join(', '),
        ...headers,
      },
    });
  });
}

function isPlain(answer: Answer): answer is string | Buffer {
  return typeof answer === 'string' || Buffer.isBuffer(answer);
}

function typeOf(pathname: string): string {
  if (pathname.endsWith('.html')) return 'text/html';
  return pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream';
}

/** Where the site looks for a repo's own history file, and for its files of today. */
export const historyUrl = (repo: string) =>
  `https://raw.githubusercontent.com/${repo}/repo-city/history.json.gz`;
export const treeUrl = (repo: string) =>
  `https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`;

/** Serves a history from the owner's branch. */
export function ownerWith(h: History): Readonly<Record<string, Answer>> {
  return { [historyUrl(h.repo)]: gzipSync(encodeHistory(h)) };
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
  await page.goto(`${DEV_SITE}/view.html`);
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

/** Opens a repo's page and waits until its city is there. */
export async function openCity(
  page: Page,
  address: string,
  answers: Readonly<Record<string, Answer>>,
): Promise<void> {
  // Without animation, so that the tests see where things end up.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serve(page, answers);
  await page.goto(address);
  await expect(page.locator('main')).toHaveAttribute('data-screen', 'city');
}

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

/** What stands on top of the canvas, part by part, so that the gaps between them do not count. */
const PANELS = '.tools, .heading > h1, .heading > p, .home > *, .legend, .replay-note, .timeline';
/** The table has a lighter and a darker side, but nothing of the city is this close to it. */
const TABLE = { color: [68, 77, 72], within: 26 };
const STEP = 4;

/**
 * Looks at the canvas alone, and counts the points where the city shows: under the words and
 * controls, and in the open. Points are a few pixels apart.
 */
export async function cityOnScreen(page: Page): Promise<{ covered: number; open: number }> {
  const boxes = await page.evaluate(async (selector) => {
    await document.fonts.ready;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    const boxes = [...document.querySelectorAll<HTMLElement>(selector)]
      .map((element) => element.getBoundingClientRect())
      .filter(({ width, height }) => width > 0 && height > 0)
      .map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
    for (const element of document.querySelectorAll<HTMLElement>('main > :not(canvas)')) {
      element.style.opacity = '0';
    }
    return boxes;
  }, PANELS);
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ({ png, boxes, table, step }) => {
      for (const element of document.querySelectorAll<HTMLElement>('main > :not(canvas)')) {
        element.style.removeProperty('opacity');
      }
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      const found = { covered: 0, open: 0 };
      for (let y = 0; y < image.height; y += step) {
        for (let x = 0; x < image.width; x += step) {
          const at = 4 * (y * image.width + x);
          if (table.color.every((value, i) => Math.abs(data[at + i]! - value) <= table.within)) continue;
          const isUnder = boxes.some((b) => x >= b.left && x < b.right && y >= b.top && y < b.bottom);
          found[isUnder ? 'covered' : 'open']++;
        }
      }
      return found;
    },
    { png, boxes, table: TABLE, step: STEP },
  );
}

/**
 * A picture of the page once the drawing has come to rest, which its soft shadows take some
 * frames to do.
 */
async function stillPicture(page: Page): Promise<Buffer> {
  let last = await page.screenshot();
  await expect
    .poll(async () => {
      const before = last;
      last = await page.screenshot();
      return before.equals(last);
    })
    .toBe(true);
  return last;
}

/**
 * Whether anything of the page is painted around the words and controls: counts the points just
 * outside them that differ from the canvas alone. A backing reaches there, and text does not.
 */
export async function paintAroundPanels(page: Page): Promise<number> {
  const whole = (await stillPicture(page)).toString('base64');
  const boxes = await page.evaluate((selector) => {
    const boxes = [...document.querySelectorAll<HTMLElement>(selector)]
      .map((element) => element.getBoundingClientRect())
      .filter(({ width, height }) => width > 0 && height > 0)
      .map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
    for (const element of document.querySelectorAll<HTMLElement>('main > :not(canvas)')) {
      element.style.transition = 'none';
      element.style.opacity = '0';
    }
    return boxes;
  }, PANELS);
  const bare = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ({ whole, bare, boxes }) => {
      for (const element of document.querySelectorAll<HTMLElement>('main > :not(canvas)')) {
        element.style.removeProperty('opacity');
      }
      const read = async (png: string) => {
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      };
      const [shown, alone] = [await read(whole), await read(bare)];
      /** Whether a point is within so many pixels of a box. */
      const isNear = (x: number, y: number, by: number) =>
        boxes.some(
          (b) => x >= b.left - by && x < b.right + by && y >= b.top - by && y < b.bottom + by,
        );
      let count = 0;
      for (let y = 0; y < shown.height; y += 2) {
        for (let x = 0; x < shown.width; x += 2) {
          if (!isNear(x, y, 8) || isNear(x, y, 2)) continue;
          const at = 4 * (y * shown.width + x);
          if ([0, 1, 2].some((i) => Math.abs(shown.data[at + i]! - alone.data[at + i]!) > 1)) count++;
        }
      }
      return count;
    },
    { whole, bare, boxes },
  );
}
