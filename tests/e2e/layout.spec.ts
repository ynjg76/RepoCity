import { expect, type Page } from '@playwright/test';
import type { History } from '../../src/core/history';
import { drawNothing, faults, scrollPage } from './faults';
import { historyUrl, openCity, ownerWith, serve, test, treeUrl } from './pages';
import { MANY_EXTENSIONS, townOf } from './town';

/** An even grid. Both sides of every breakpoint in the styles come on top of it. */
const WIDTHS = Array.from({ length: 7 }, (_, i) => 320 + 130 * i);
const HEIGHTS = Array.from({ length: 6 }, (_, i) => 320 + 100 * i);

const REPO = 'purduesigbots-competition/okapi-documentation-website';
const CITY = `/#/${REPO}`;
const EXTENSIONS = ['js', 'ejs', 'html', 'go', 'yml', 'md', 'css', 'py', 'rb'];
const LONG_NAMED: History = {
  ...townOf(
    Array.from({ length: 220 }, (_, i) => {
      const extension = EXTENSIONS[i % 29] ?? 'js';
      return [`part${i % 5}/${i}.${extension}`, [0, 20 + (i % 9) * 25]] as const;
    }),
  ),
  repo: REPO,
};
const MANY_LANGUAGES: History = {
  ...townOf(MANY_EXTENSIONS.map((extension, i) => [`part${i % 5}/${i}.${extension}`, [0, 90]] as const)),
  repo: REPO,
};
const TREE = {
  sha: 'a'.repeat(40),
  tree: LONG_NAMED.files.map(({ path }, i) => ({ type: 'blob', path, size: 900 * (i % 9) })),
};
const TEN_ENTRIES = JSON.stringify(
  Array.from({ length: 10 }, (_, i) => ({
    repo: i % 2 ? `purduesigbots/project-${i}` : `${REPO}-${i}`,
    file: 'fixture.json.gz',
    commits: 28_394 - i,
    files: 6_812 - i,
  })),
);

/** The sizes on both sides of every width and height that a media query of the page asks about. */
async function breakpoints(page: Page): Promise<Record<'width' | 'height', number[]>> {
  const queries = await page.evaluate(() => {
    const queriesIn = (rules: CSSRuleList): string[] =>
      [...rules].flatMap((rule) => [
        ...(rule instanceof CSSMediaRule ? [rule.conditionText] : []),
        ...(rule instanceof CSSGroupingRule ? queriesIn(rule.cssRules) : []),
      ]);
    return [...document.styleSheets].flatMap((sheet) => queriesIn(sheet.cssRules)).join('\n');
  });
  // The build shortens `max-width: 600px` to `width <= 600px`.
  const written = /\((width|height) (<=|>=) (\d+)px\)/g;
  // One that is written in another way would go untested.
  expect(queries.replace(written, '')).not.toMatch(/width|height/);
  const sidesOf = (side: 'width' | 'height') =>
    [...queries.matchAll(written)]
      .filter(([, of]) => of === side)
      .flatMap(([, , order, px]) => [Number(px), Number(px) + (order === '<=' ? 1 : -1)]);
  return { width: sidesOf('width'), height: sidesOf('height') };
}

const ordered = (sizes: readonly number[]) => [...new Set(sizes)].sort((a, b) => a - b);

/** Takes one page through every size, from its top and from its end. */
async function sweep(page: Page): Promise<string[]> {
  const failed: string[] = [];
  const { width: widths, height: heights } = await breakpoints(page);
  expect(widths.length).toBeGreaterThan(0);
  expect(heights.length).toBeGreaterThan(0);
  for (const width of ordered([...WIDTHS, ...widths])) {
    for (const height of ordered([...HEIGHTS, ...heights])) {
      await page.setViewportSize({ width, height });
      await page.evaluate(scrollPage, 'top');
      const wrong = await page.evaluate(faults);
      if (await page.evaluate(scrollPage, 'end')) wrong.push(...(await page.evaluate(faults)));
      if (wrong.length > 0) {
        const kinds = [...new Set(wrong)];
        failed.push(`${width}x${height} (${kinds.length}): ${kinds.slice(0, 3).join('; ')}`);
      }
    }
  }
  return failed;
}

const PAGES: Readonly<Record<string, (page: Page) => Promise<void>>> = {
  'home with a gallery': async (page) => {
    await serve(page, { '/gallery/index.json': TEN_ENTRIES });
    await page.goto('/');
    await expect(page.locator('.gallery a')).toHaveCount(10);
  },
  'a replay city': (page) => openCity(page, CITY, ownerWith(LONG_NAMED)),
  'a replay city with all of its languages listed': async (page) => {
    await openCity(page, CITY, ownerWith(MANY_LANGUAGES));
    await page.getByRole('button', { name: '24 more' }).click();
  },
  "today's city": (page) =>
    openCity(page, CITY, {
      [historyUrl(REPO)]: { status: 404 },
      [treeUrl(REPO)]: JSON.stringify(TREE),
    }),
  'an error': async (page) => {
    await serve(page, { [historyUrl(REPO)]: { status: 404 }, [treeUrl(REPO)]: { status: 404 } });
    await page.goto(CITY);
    await expect(page.locator('main')).toHaveAttribute('data-screen', 'error');
  },
};

// Each page takes its own turn through the sizes, side by side with the others.
test.describe.configure({ mode: 'parallel' });

for (const [name, open] of Object.entries(PAGES)) {
  test(`keeps the parts of ${name} apart and in reach at every size`, async ({ page }) => {
    // Some 15 s by itself. A busy machine gets the time that it needs.
    test.slow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(drawNothing);
    await open(page);
    await page.evaluate(() => document.fonts.ready.then(() => {}));

    expect(await sweep(page)).toEqual([]);
  });
}

test.describe('a window that is too low for a city', () => {
  test.use({ hasTouch: true });

  /** The lowest place in view with a word of the page, which moves up as the page scrolls. */
  const lowestWord = (page: Page) =>
    page.evaluate(() => {
      const end = document.querySelector('.above')!.getBoundingClientRect().bottom;
      return [...document.querySelectorAll('.search label, h1 span, .summary, .legend li span')]
        .map((word) => word.getBoundingClientRect())
        .map(({ x, y, height }) => ({ x: x + 5, y: y + height / 2 }))
        .filter(({ y }) => y > 0 && y < end)
        .reduce((low, word) => (word.y > low.y ? word : low));
    });
  const MEANS: Readonly<Record<string, (page: Page) => Promise<void>>> = {
    'the wheel': async (page) => {
      const { x, y } = await lowestWord(page);
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 2000);
    },
    'a finger': async (page) => {
      const finger = await page.context().newCDPSession(page);
      // Several short strokes, as the window is low.
      for (let stroke = 0; stroke < 6; stroke++) {
        const { x, y } = await lowestWord(page);
        await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let step = 1; step <= 4; step++) {
          const touchPoints = [{ x, y: y - step * 15 }];
          await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints });
        }
        await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
    },
    'the keyboard': async (page) => {
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Repo City' })).toBeFocused();
      await page.keyboard.press('End');
    },
  };
  for (const [width, height] of [[320, 320], [650, 330]] as const) {
    for (const [name, scroll] of Object.entries(MEANS)) {
      test(`can be scrolled to its end with ${name} at ${width}x${height}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openCity(page, CITY, ownerWith(LONG_NAMED));
        const more = page.getByRole('button', { name: '3 more' });
        await expect(more).not.toBeInViewport({ ratio: 1 });

        await scroll(page);

        await expect(more).toBeInViewport({ ratio: 1 });
      });
    }
  }

  test('lists every language, by wheel and by keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 650, height: 561 });
    await openCity(page, CITY, ownerWith(MANY_LANGUAGES));
    await page.getByRole('button', { name: '24 more' }).click();
    const list = page.getByRole('list', { name: 'Languages' });
    const last = list.getByRole('listitem').last();
    await expect(last).not.toBeInViewport();
    await list.hover();
    await page.mouse.wheel(0, 2000);
    // Not quite 1: the list can end a fraction of a pixel beyond its place.
    await expect(last).toBeInViewport({ ratio: 0.98 });

    await page.keyboard.press('Shift+Tab');
    await expect(list).toBeFocused();
    await page.keyboard.press('Home');
    // The list scrolls smoothly, and a key pressed on the way can be lost to what is still moving.
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0);
    await expect(last).not.toBeInViewport();
    await page.keyboard.press('End');
    await expect(last).toBeInViewport({ ratio: 0.98 });
  });
});
