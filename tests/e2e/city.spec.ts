import { expect, type Page } from '@playwright/test';
import { DELETED, type History } from '../../src/core/history';
import { historyOf } from '../core/histories';
import {
  colorsAt,
  galleryWith,
  historyUrl,
  openCity,
  openView,
  serve,
  settled,
  test,
  treeUrl,
} from './pages';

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

/** Commit 1 deletes most files, which starts a second era. File 0 exists in both. */
const TWO_ERAS: History = historyOf(
  3,
  Array.from({ length: 270 }, (_, i) => {
    if (i < 10) return [`kept/${i}.js`, [0, 3000]] as const;
    if (i < 70) return [`old/${i}.js`, [0, 100], [1, DELETED]] as const;
    return [`new/${i}.js`, [2, 100]] as const;
  }),
);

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

async function loseContext(page: Page): Promise<void> {
  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!;
    gl.getExtension('WEBGL_lose_context')!.loseContext();
  });
}

const ADDRESS = '/#/expressjs/express';

test.describe('the page', () => {
  test('draws the city without errors', async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => {
      // Taking the screenshots below causes this one.
      if (m.text().includes('GPU stall due to ReadPixels')) return;
      if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text());
    });
    page.on('pageerror', (error) => problems.push(error.message));
    await openCity(page, ADDRESS, galleryWith(FIXTURE));

    await expect(async () => {
      const [table, ...city] = await colorsAt(page, [[0.01, 0.01], ...MIDDLE]);
      const drawn = city.filter((color) => distance(color, table!) > 40);
      expect(drawn.length).toBeGreaterThan(MIDDLE.length / 2);
      expect(city.filter(isWood).length).toBeGreaterThan(MIDDLE.length / 5);
      expect(city.filter(isYellow).length).toBeGreaterThan(10);
      expect(isWood(table!)).toBe(false);
    }).toPass();
    expect(problems).toEqual([]);
  });

  /** Without a drawing there is only the message, and the ways to go elsewhere. */
  async function expectNoControls(page: Page): Promise<void> {
    await expect(page.locator('main')).toHaveAttribute('data-screen', 'city');
    await expect(page.getByRole('link', { name: 'Repo City' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open another repo' })).toBeVisible();
    await expect(page.locator('.timeline, .search, .legend, .details')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Share' })).toHaveCount(0);
    await expect(page.locator('.heading, .replay-note').filter({ visible: true })).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(0);
  }

  test('says so when there is no WebGL, and shows no controls', async ({ page }) => {
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    await openCity(page, ADDRESS, galleryWith(FIXTURE));

    await expect(page.getByRole('alert')).toContainText('WebGL');
    await expectNoControls(page);
  });

  test("does not explain today's city when there is no WebGL", async ({ page }) => {
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    const tree = { sha: 'a'.repeat(40), tree: [{ type: 'blob', path: 'a.js', size: 350 }] };
    await openCity(page, ADDRESS, {
      [historyUrl('expressjs/express')]: { status: 404 },
      [treeUrl('expressjs/express')]: JSON.stringify(tree),
    });

    await expect(page.getByRole('alert')).toContainText('WebGL');
    await expectNoControls(page);
  });

  for (const [width, height] of [[844, 390], [1280, 720], [390, 844], [320, 640]] as const) {
    test(`keeps the message off home without WebGL at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => {
        HTMLCanvasElement.prototype.getContext = () => null;
      });
      await serve(page);
      await page.goto('/');
      const gap = await page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('.message')!);
        const a = range.getBoundingClientRect();
        const b = document.querySelector('.heading')!.getBoundingClientRect();
        // How far they are apart, along the axis where that is more.
        const across = Math.max(b.left - a.right, a.left - b.right);
        const along = Math.max(b.top - a.bottom, a.top - b.bottom);
        return { apart: Math.max(across, along), bottom: a.bottom };
      });

      expect(gap.apart).toBeGreaterThanOrEqual(16);
      expect(gap.bottom).toBeLessThanOrEqual(height);
    });
  }

  test('puts the controls away when the graphics context is lost', async ({ page }) => {
    await openCity(page, ADDRESS, galleryWith(FIXTURE));
    await page.getByRole('combobox').fill('1.js');
    await page.keyboard.press('Enter');
    await expect(page.locator('.timeline, .search, .legend, .details')).toHaveCount(4);
    await loseContext(page);

    await expect(page.getByRole('alert')).toContainText('Reload the page');
    await expectNoControls(page);
  });

  test('shows one message when the graphics context is lost during a load', async ({ page }) => {
    await serve(page, galleryWith(FIXTURE));
    await page.goto('/');
    await expect(page.locator('main')).toHaveAttribute('data-screen', 'home');
    const isLayingOut = new Promise<void>((resolve) => {
      // Never answered, so the load is still going on when the context is lost.
      void page.route('**/layout.worker*', () => resolve());
    });
    await page.evaluate((address) => location.assign(address), ADDRESS);
    await isLayingOut;
    await loseContext(page);

    await expect(page.getByRole('alert')).toContainText('Reload the page');
    await expectNoControls(page);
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

  test('ignores poses without a usable distance', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    await settled(page);
    const poses = await page.evaluate(async () => {
      const { view } = window;
      const before = view.getCamera();
      const after = [];
      for (const [position, target] of [[1e308, -1e308], [1e200, 0], [5, 5]] as const) {
        view.setCamera({ position: [position, 5, 5], target: [target, 5, 5] });
        await new Promise(requestAnimationFrame);
        after.push(view.getCamera());
      }
      return { before, after };
    });

    expect(poses.after).toEqual([poses.before, poses.before, poses.before]);
  });

  test('ignores the focus on files that have no building', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    await settled(page);
    const before = await page.evaluate(() => window.view.getCamera());
    // File 0 is deleted at the last commit, and the others never existed.
    await page.evaluate(() => [0, -2, 1.5, 60, NaN].forEach((file) => window.view.focus(file)));
    await settled(page);

    expect(await page.evaluate(() => window.view.getCamera())).toEqual(before);
  });

  test('glides all the way while a drag is still coasting', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    await page.evaluate(() => window.view.setCommit(0));
    await settled(page);
    // Focuses the moment the button is released, after all the other listeners.
    await page.evaluate(() => {
      window.addEventListener('pointerup', () => window.view.focus(0), { once: true });
    });
    await page.mouse.move(300, 360);
    await page.mouse.down();
    await page.mouse.move(1000, 360);
    await page.mouse.up();
    await settled(page);
    const coasting = await page.evaluate(() => window.view.getCamera());
    await page.evaluate(() => window.view.focus(0));
    await settled(page);
    const goal = await page.evaluate(() => window.view.getCamera());

    coasting.target.forEach((value, i) => expect(value).toBeCloseTo(goal.target[i]!, 1));
  });

  test('reports a glide up to its last position, but no pose set by code', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    const start = await page.evaluate(() => {
      window.view.onCameraChange((pose) => window.reports.push(pose));
      window.view.setCommit(0);
      window.view.focus(0);
      return window.view.getCamera();
    });
    await settled(page);
    const glide = await page.evaluate(() => window.reports);
    const end = await page.evaluate(() => window.view.getCamera());
    await page.evaluate((pose) => window.view.setCamera(pose), start);
    await settled(page);

    expect(glide.length).toBeGreaterThan(3);
    expect(glide[0]).not.toEqual(glide.at(-1));
    expect(end.target).not.toEqual(start.target);
    expect(glide.at(-1)).toEqual(end);
    expect(await page.evaluate(() => window.reports)).toHaveLength(glide.length);
  });

  test('finishes a glide whatever time the frames take', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    const start = await page.evaluate(() => {
      window.view.setCommit(0);
      return window.view.getCamera();
    });
    const glide = async (steps: number[]) => {
      await settled(page);
      await page.evaluate(
        ([start, steps]) => {
          window.view.setCamera(start);
          window.clock.steps = steps;
          window.view.focus(0);
        },
        [start, steps] as const,
      );
      await settled(page);
      return page.evaluate(() => window.view.getCamera().target);
    };

    const end = await glide([]);
    const sameTime = await glide([16, 16, 16, 0, 0, 16]);
    // As on a screen with 240 Hz, where the last steps are very small.
    const fastEnd = await glide([...Array<number>(10).fill(100), ...Array<number>(150).fill(4)]);
    end.forEach((value, i) => {
      expect(sameTime[i]).toBeCloseTo(value, 3);
      expect(fastEnd[i]).toBeCloseTo(value, 3);
    });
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

  test('rejects a history with too many folders in the same way', async ({ page }) => {
    await openView(page);
    const message = await page.evaluate(async (h) => {
      const files = Array.from({ length: 1100 }, (_, i) => ({
        path: `${Array.from({ length: 60 }, (_, depth) => `${i}-${depth}`).join('/')}/a.js`,
        changes: [[0, 50]] as const,
      }));
      return window.view.show({ ...h, files }).catch((error: Error) => error.message);
    }, FIXTURE);

    expect(message).toMatch(/^This repo is too large to draw\..*60000 folders/);
  });

  test('does not blame the size of the repo for a bug', async ({ page }) => {
    await openView(page);
    // A stack overflow is a RangeError too.
    await page.route('**/src/core/layout.ts*', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `export class LayoutLimitError extends RangeError {}
          export const layoutEra = (h, era) => 1 + layoutEra(h, era);`,
      }),
    );
    const message = await page.evaluate(
      (h) => window.view.show(h).catch((error: Error) => error.message),
      FIXTURE,
    );

    expect(message).toBe('The city could not be laid out.');
  });

  test('shows a history without files as an empty plate, without errors', async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => {
      if (m.text().includes('THREE')) problems.push(m.text());
    });
    await openView(page);
    await page.evaluate((h) => window.view.show({ ...h, files: [] }), FIXTURE);
    await settled(page);

    expect(problems).toEqual([]);
    expect((await extentOf(page)).width).toBeGreaterThan(0.2);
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
  test('stops once nothing moves, and starts again after a change', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    const first = await settled(page);
    await page.evaluate(() => window.view.setCommit(0));
    const second = await settled(page);

    expect(first).toBeGreaterThan(2);
    expect(second).toBeGreaterThan(first + 2);
  });

  test('stops at the limits of the zoom too', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    await settled(page);
    const frames = await page.evaluate(async () => {
      const counts = [];
      // At a limit, rounding can put the camera beyond it again and again. It depends on the pose.
      const directions = [[1, 2, 3], [3, 1, 2], [-2, 3, 1], [-1, 1, -4], [5, 2, -3]] as const;
      for (const [x, y, z] of directions) {
        for (const scale of [0.1, 1e4]) {
          const before = window.clock.frames;
          const position = [scale * x, scale * y, scale * z] as const;
          window.view.setCamera({ position, target: [0, 0, 0] });
          // Until the drawing stops, or has clearly gone on for too long.
          while (!window.clock.isIdle() && window.clock.frames - before < 20) {
            await new Promise((done) => setTimeout(done, 10));
          }
          counts.push(window.clock.frames - before);
        }
      }
      return counts;
    });

    // Enough to find out that the clock is slow, and no more.
    expect(Math.max(...frames)).toBeLessThan(8);
  });

  test('softens the shadows after a stall, but not on a slow device', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    /** How many frames a change takes if the first of them last this long. */
    const framesWith = async (steps: number[]) => {
      const before = await settled(page);
      await page.evaluate((steps) => {
        window.clock.steps = steps;
        window.view.highlight([]);
      }, steps);
      return (await settled(page)) - before;
    };

    const fast = Array<number>(100).fill(16);
    const withStall = (ms: number) => [...fast.slice(0, 10), ms, ...fast];
    const smooth = await framesWith(fast);
    expect(await framesWith(withStall(120))).toBe(smooth);
    expect(await framesWith(withStall(60_000))).toBe(smooth);
    expect(await framesWith(Array(100).fill(100))).toBeLessThan(smooth / 3);
  });

  test('dims everything but the highlighted building', async ({ page }) => {
    await openView(page);
    await showFile(page, 0, 0);
    const look = async (files: readonly number[]) => {
      await page.evaluate((files) => window.view.highlight(files), files);
      await settled(page);
      const [building, ...around] = await colorsAt(page, [[0.5, 0.5], ...MIDDLE]);
      const brightness = around.reduce((sum, rgb) => sum + Math.max(...rgb), 0) / around.length;
      return { building: building!, brightness };
    };

    const [plain, dimmed, restored] = [await look([]), await look([0]), await look([])];
    expect(distance(dimmed.building, plain.building)).toBeLessThan(5);
    expect(dimmed.brightness).toBeLessThan(0.8 * plain.brightness);
    expect(distance(restored.building, plain.building)).toBeLessThan(5);
    expect(restored.brightness).toBeCloseTo(plain.brightness, 0);
  });

  test('moves buildings to their places in a new era', async ({ page }) => {
    await openView(page);
    await page.evaluate(async (h) => {
      await window.view.show(h);
      window.view.setCommit(0);
      window.view.focus(0);
    }, TWO_ERAS);
    await settled(page);
    const before = await page.evaluate(() => window.view.getCamera().target);

    // Without time passing, the building has not left its old place yet. Time counts from the
    // second frame on, so the drawing has to be under way by then.
    await page.evaluate(async () => {
      const nextFrame = () => new Promise(requestAnimationFrame);
      window.clock.steps = Array(1000).fill(0);
      window.view.highlight([]);
      await nextFrame();
      window.view.setCommit(2);
      await nextFrame();
      await nextFrame();
    });
    await page.mouse.click(CENTER.x, CENTER.y);
    await page.evaluate(() => {
      window.clock.steps = [];
      window.view.focus(0);
    });
    await settled(page);
    await page.mouse.click(CENTER.x, CENTER.y);

    expect(await page.evaluate(() => window.picks)).toEqual([0, 0]);
    expect(await page.evaluate(() => window.view.getCamera().target)).not.toEqual(before);
  });

  test('builds no shaders for a new era, and frees those of a replaced city', async ({ page }) => {
    await page.addInitScript(() => {
      const counts = { built: 0, freed: 0 };
      Object.assign(window, { counts });
      const { createProgram, deleteProgram } = WebGL2RenderingContext.prototype;
      WebGL2RenderingContext.prototype.createProgram = function () {
        counts.built++;
        return createProgram.call(this);
      };
      WebGL2RenderingContext.prototype.deleteProgram = function (program) {
        counts.freed++;
        deleteProgram.call(this, program);
      };
    });
    const programs = async () => {
      await settled(page);
      return page.evaluate(
        () => (window as unknown as { counts: { built: number; freed: number } }).counts,
      );
    };
    await openView(page);
    await page.evaluate((h) => window.view.show(h), TWO_ERAS);
    const shown = await programs();
    await page.evaluate(() => window.view.setCommit(0));
    const crossed = await programs();
    await page.evaluate((h) => window.view.show(h), TWO_ERAS);
    const replaced = await programs();

    expect(shown.built).toBeGreaterThan(0);
    expect(crossed).toEqual(shown);
    expect(replaced.built - replaced.freed).toBe(shown.built - shown.freed);
  });

  test('fits the window again after a resize', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    await page.setViewportSize({ width: 500, height: 700 });
    await expect(page.locator('canvas')).toHaveJSProperty('width', 500);
    await settled(page);

    const extent = await extentOf(page);
    expect(Math.min(extent.left, extent.top)).toBeGreaterThan(0.03);
    expect(Math.max(extent.right, extent.bottom)).toBeLessThan(0.97);
    expect(extent.width).toBeGreaterThan(0.8);
  });

  test('gets sharper on a screen with more pixels in the same size', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    await expect(page.locator('canvas')).toHaveJSProperty('width', 1280);
    const devtools = await page.context().newCDPSession(page);
    for (const deviceScaleFactor of [2, 1]) {
      const screen = { width: 1280, height: 720, deviceScaleFactor, mobile: false };
      await devtools.send('Emulation.setDeviceMetricsOverride', screen);
      const width = 1280 * deviceScaleFactor;
      await expect(page.locator('canvas')).toHaveJSProperty('width', width);
    }
  });

  test('says so when the graphics context is lost', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    await loseContext(page);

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

  test('dispose ends the drawing at once', async ({ page }) => {
    await openView(page);
    await page.evaluate((h) => window.view.show(h), FIXTURE);
    expect(await settled(page)).toBeGreaterThan(0);
    const disposed = await page.evaluate(() => {
      window.view.setCommit(0);
      window.view.dispose();
      window.view.setCommit(1);
      return window.clock.frames;
    });

    expect(await settled(page)).toBe(disposed);
  });
});
