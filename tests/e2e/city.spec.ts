import { expect, test, type Page } from '@playwright/test';
import { DELETED, type History } from '../../src/core/history';
import { historyOf } from '../core/histories';
import { colorsAt, galleryWith, openView, serve } from './pages';

/** 60 JavaScript files in two folders. File 0 is there from the start and goes in commit 2. */
const FIXTURE: History = {
  ...historyOf(
    4,
    Array.from({ length: 60 }, (_, i) =>
      i === 0
        ? (['src/first.js', [0, 900], [2, DELETED]] as const)
        : ([`${i % 2 ? 'src' : 'test'}/${i}.js`, [i % 4, 100 * (i % 7)]] as const),
    ),
  ),
  repo: 'expressjs/express',
};

const CENTER = { x: 640, y: 360 };
type Rgb = readonly [number, number, number];

const isWood = ([r, g, b]: Rgb) => r > g && g > b && r - b > 30 && r - g < 80;
const isYellow = ([r, g, b]: Rgb) => r > 120 && g > 110 && b < 0.6 * g;
const distance = (a: Rgb, b: Rgb) => Math.max(...a.map((value, i) => Math.abs(value - b[i]!)));

/** An even grid of points over the middle half of the page. */
const MIDDLE = Array.from({ length: 900 }, (_, i) => {
  return [0.25 + (0.5 * (i % 30)) / 30, 0.25 + (0.5 * Math.floor(i / 30)) / 30] as const;
});

/** An even grid of points over the whole page. */
const EVERYWHERE = Array.from({ length: 22_500 }, (_, i) => {
  return [((i % 150) + 0.5) / 150, (Math.floor(i / 150) + 0.5) / 150] as const;
});

/** The part of the page that the city covers, in shares of its width and height. */
async function extentOf(page: Page) {
  const colors = await colorsAt(page, EVERYWHERE);
  const city = EVERYWHERE.filter((_, i) => isWood(colors[i]!));
  const [xs, ys] = [city.map(([x]) => x), city.map(([, y]) => y)];
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  return { left, right, top, bottom, width: right - left, height: bottom - top };
}

/** One file with 7,000 lines, such as a lockfile, among small ones. */
function smallRepo(files: number): History {
  return historyOf(
    1,
    Array.from({ length: files }, (_, i) => [`${i}.js`, [0, i === 0 ? 7000 : 50]] as const),
  );
}

/** Shows the fixture at a commit and points the camera at a file, all without animation. */
async function showFile(page: Page, file: number, commit: number): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(
    async ([h, file, commit]) => {
      await window.view.show(h);
      window.view.setCommit(0);
      window.view.focus(file);
      window.view.setCommit(commit);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    },
    [FIXTURE, file, commit] as const,
  );
}

test.describe('the page', () => {
  test('draws the city, without errors or requests to other sites', async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => {
      // Taking the screenshots below causes this one.
      if (m.text().includes('GPU stall due to ReadPixels')) return;
      if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text());
    });
    page.on('pageerror', (error) => problems.push(error.message));
    const { outside } = await serve(page, galleryWith(FIXTURE));

    await page.goto('/');
    await expect(page.locator('#status')).toHaveText('');

    await expect(async () => {
      const [table, ...city] = await colorsAt(page, [[0.01, 0.01], ...MIDDLE]);
      const drawn = city.filter((color) => distance(color, table!) > 40);
      expect(drawn.length).toBeGreaterThan(MIDDLE.length / 2);
      expect(city.filter(isWood).length).toBeGreaterThan(MIDDLE.length / 5);
      expect(city.filter(isYellow).length).toBeGreaterThan(10);
      expect(isWood(table!)).toBe(false);
    }).toPass();
    expect(problems).toEqual([]);
    expect(outside).toEqual([]);
  });

  test('reads the repo from the address and says why it cannot be shown', async ({ page }) => {
    const { outside } = await serve(page);
    await page.goto('/#/someone/nothing');

    await expect(page.getByRole('status')).toHaveText(
      'This repo could not be found, or it is private.',
    );
    expect(outside.some((url) => url.includes('someone/nothing'))).toBe(true);
  });

  test('says so when there is no WebGL', async ({ page }) => {
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    await serve(page, galleryWith(FIXTURE));
    await page.goto('/');

    await expect(page.getByRole('alert')).toContainText('WebGL');
    await expect(page.locator('canvas')).toHaveCount(0);
  });
});

test.describe('picking', () => {
  test('reports the building under a click, and null for the table', async ({ page }) => {
    await openView(page);
    await showFile(page, 0, 0);

    await page.mouse.click(CENTER.x, CENTER.y);
    await page.evaluate(() => {
      const target = [0, 0, 0] as const;
      window.view.setCamera({ position: [500, 400, 500], target });
    });
    await page.mouse.click(5, 5);

    expect(await page.evaluate(() => window.picks)).toEqual([0, null]);
  });

  test('does not take a drag for a click, even one that returns', async ({ page }) => {
    await openView(page);
    await showFile(page, 0, 0);
    const before = await page.evaluate(() => window.view.getCamera().position);

    await page.mouse.move(CENTER.x, CENTER.y);
    await page.mouse.down();
    await page.mouse.move(CENTER.x + 150, CENTER.y, { steps: 5 });
    const during = await page.evaluate(() => window.view.getCamera().position);
    await page.mouse.move(CENTER.x, CENTER.y, { steps: 5 });
    await page.mouse.up();

    expect(during).not.toEqual(before);
    expect(await page.evaluate(() => window.picks)).toEqual([]);
  });

  test('never reports a deleted file', async ({ page }) => {
    await openView(page);
    await showFile(page, 0, 2);

    await page.mouse.click(CENTER.x, CENTER.y);

    const picks = await page.evaluate(() => window.picks);
    expect(picks).toHaveLength(1);
    expect(picks[0]).not.toBe(0);
  });
});

test.describe('the camera', () => {
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    for (const files of [1, 5, 10]) {
      test(`opens on all of ${files} files at ${width}x${height}, and stays`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openView(page);
        const poses = await page.evaluate(async (h) => {
          await window.view.show(h);
          const opened = window.view.getCamera();
          for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
          return { opened, later: window.view.getCamera() };
        }, smallRepo(files));

        const extent = await extentOf(page);
        expect(Math.min(extent.left, extent.top)).toBeGreaterThan(0.03);
        expect(Math.max(extent.right, extent.bottom)).toBeLessThan(0.97);
        expect(Math.max(extent.width, extent.height)).toBeGreaterThan(0.8);
        poses.later.position.forEach((value, i) => {
          expect(value).toBeCloseTo(poses.opened.position[i]!, 3);
        });
      });
    }
  }

  test('stays above the table and near the city, and ignores broken poses', async ({ page }) => {
    await openView(page);
    const poses = await page.evaluate(async (h) => {
      const { view } = window;
      await view.show(h);
      view.setCamera({ position: [9000, -9000, 0], target: [8000, -50, 0] });
      const limited = view.getCamera();
      view.setCamera({ position: [NaN, 1, 1], target: [0, 0, 0] });
      return { limited, after: view.getCamera() };
    }, FIXTURE);

    const { position, target } = poses.limited;
    expect(position[1]).toBeGreaterThan(0);
    expect(target[1]).toBeGreaterThanOrEqual(0);
    expect(Math.hypot(...target)).toBeLessThan(40);
    expect(Math.hypot(...position)).toBeLessThan(500);
    expect(poses.after).toEqual(poses.limited);
  });

  test('glides to a building and reports each step', async ({ page }) => {
    await openView(page);
    const { start, reports, end } = await page.evaluate(async (h) => {
      const { view } = window;
      await view.show(h);
      view.setCommit(0);
      const start = view.getCamera();
      const reports: (readonly number[])[] = [];
      view.onCameraChange(({ target }) => reports.push(target));
      view.focus(0);
      await new Promise((done) => setTimeout(done, 3000));
      return { start, reports, end: view.getCamera() };
    }, FIXTURE);

    expect(reports.length).toBeGreaterThan(3);
    expect(reports[0]).not.toEqual(reports.at(-1));
    expect(end.target).not.toEqual(start.target);
    expect(reports.at(-1)).toEqual(end.target);
  });
});

test.describe('loading', () => {
  test('an earlier history never replaces a later one', async ({ page }) => {
    await openView(page);
    const outcome = await page.evaluate(async (h) => {
      const files = Array.from({ length: 20_000 }, (_, i) => ({
        path: `${i % 500}/${i}.js`,
        changes: [[0, 50]] as const,
      }));
      const slow = window.view.show({ ...h, files }).then(
        () => 'shown',
        (error: Error) => error.name,
      );
      await window.view.show(h);
      const shown = window.view.getCamera();
      const first = await slow;
      await new Promise((done) => setTimeout(done, 1000));
      const round = ({ position, target }: typeof shown) =>
        [...position, ...target].map((value) => value.toFixed(3));
      return { first, shown: round(shown), after: round(window.view.getCamera()) };
    }, FIXTURE);

    expect(outcome.first).toBe('AbortError');
    expect(outcome.after).toEqual(outcome.shown);
  });

  test('rejects a history that is too large, in words for a visitor', async ({ page }) => {
    await openView(page);
    const message = await page.evaluate(async (h) => {
      const files = Array.from({ length: 30_001 }, (_, i) => ({
        path: `${i}.js`,
        changes: [[0, 50]] as const,
      }));
      return window.view.show({ ...h, files }).catch((error: Error) => error.message);
    }, FIXTURE);

    expect(message).toMatch(/^This repo is too large to draw\..*30000 files/);
  });

  test('rejects when the worker fails', async ({ page }) => {
    await openView(page);
    await page.route('**/layout.worker.ts*', (route) => route.abort());
    const message = await page.evaluate(
      (h) => window.view.show(h).catch((error: Error) => error.message),
      FIXTURE,
    );

    expect(message).toBe('The city could not be laid out.');
  });
});

test.describe('drawing', () => {
  test('stops once nothing moves', async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.requestAnimationFrame.bind(window);
      Object.assign(window, { frames: 0 });
      window.requestAnimationFrame = (callback) => {
        (window as unknown as { frames: number }).frames++;
        return original(callback);
      };
    });
    const frames = () => page.evaluate(() => (window as unknown as { frames: number }).frames);
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);

    await expect(async () => {
      const before = await frames();
      await page.waitForTimeout(400);
      expect(await frames()).toBe(before);
    }).toPass();
    expect(await frames()).toBeGreaterThan(2);
  });

  test('says so when the graphics context is lost', async ({ page }) => {
    await openView(page);
    await page.evaluate(async (h) => {
      await window.view.show(h);
      const gl = document.querySelector('canvas')!.getContext('webgl2')!;
      gl.getExtension('WEBGL_lose_context')!.loseContext();
    }, FIXTURE);

    await expect(page.getByRole('alert')).toContainText('Reload the page');
    await expect(page.locator('canvas')).toHaveCount(0);
  });

  test('dispose ends a load, the clicks, and the drawing', async ({ page }) => {
    await openView(page);
    await showFile(page, 0, 0);
    const outcome = await page.evaluate(async (h) => {
      const loading = window.view.show(h).catch((error: Error) => error.name);
      window.view.dispose();
      const again = window.view.show(h).catch((error: Error) => error.name);
      return [await loading, await again];
    }, FIXTURE);
    await page.mouse.click(CENTER.x, CENTER.y);

    expect(outcome).toEqual(['AbortError', 'AbortError']);
    expect(await page.evaluate(() => window.picks)).toEqual([]);
  });
});
