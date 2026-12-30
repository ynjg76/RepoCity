import { expect, type Page } from '@playwright/test';
import { paintAroundPanels, cityOnScreen, historyUrl, openCity, ownerWith, serve, test, treeUrl } from './pages';
import { CITY, drawn, REPO, search, slider, TOWN, townOf } from './town';

/** Many files in several folders, so that the city is large and has towers up to its edges. */
const CROWD = townOf(
  Array.from({ length: 900 }, (_, i) => {
    const lines = i % 11 === 0 ? 3000 : 40 + (i % 7) * 30;
    return [`part${i % 9}/${i}.js`, [0, lines]] as const;
  }),
);

const TREE = {
  sha: 'a'.repeat(40),
  tree: Array.from({ length: 60 }, (_, i) => ({ type: 'blob', path: `src/${i}.js`, size: 9000 * (i % 5) })),
};
const TODAY = { [historyUrl(REPO)]: { status: 404 }, [treeUrl(REPO)]: JSON.stringify(TREE) };

/** About the size and shape of express: a few folders, a few hundred files, some of them long. */
const EXPRESS = townOf(
  Array.from({ length: 220 }, (_, i) => {
    const folder = ['lib', 'test', 'test/fixtures', 'examples/auth', 'examples/mvc'][i % 5]!;
    // Enough kinds of file to fill the legend.
    const extension = ['js', 'ejs', 'html', 'go', 'yml', 'md', 'css', 'py', 'rb'][i % 29] ?? 'js';
    return [`${folder}/${i}.${extension}`, [0, i % 23 === 0 ? 1800 : 20 + (i % 9) * 25]] as const;
  }),
);

const TEN_ENTRIES = JSON.stringify(
  [REPO, ...Array.from({ length: 9 }, (_, i) => `purduesigbots/project-${i}`)].map((repo, i) => ({
    repo,
    file: 'fixture.json.gz',
    commits: 28_394 - i,
    files: 6_812 - i,
  })),
);

async function openHome(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serve(page, { '/gallery/index.json': TEN_ENTRIES });
  await page.goto('/');
  await expect(page.locator('.gallery a')).toHaveCount(10);
}

/** The least contrast of any text on the page with what is really drawn behind it. */
async function leastContrast(page: Page): Promise<{ text: string; ratio: number }> {
  await drawn(page);
  const texts = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT);
    const found: { text: string; color: string; x: number; y: number; width: number; height: number }[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (!node.textContent!.trim() || parent.closest('.visually-hidden')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const { color } = getComputedStyle(parent);
      // A list can scroll, and then hides what is beyond its ends.
      // So can the page, above a timeline that stays.
      const list = parent.closest('ul')?.getBoundingClientRect();
      const page = parent.closest('.timeline, .replay-note')
        ? new DOMRect(0, 0, innerWidth, innerHeight)
        : document.querySelector('.above')!.getBoundingClientRect();
      for (const { x, y, width, height } of range.getClientRects()) {
        const isShown = [list ?? page, page].every((view) => y >= view.top && y + height <= view.bottom);
        if (width > 0 && isShown) found.push({ text: node.textContent!, color, x, y, width, height });
      }
    }
    // Hides the letters, so that only what is behind them is in the picture.
    for (const element of document.querySelectorAll<HTMLElement>('main *')) {
      element.style.transition = 'none';
      element.style.color = 'transparent';
    }
    return found;
  });
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ([png, texts]) => {
      for (const element of document.querySelectorAll<HTMLElement>('main *')) {
        element.style.removeProperty('color');
      }
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const luminance = (rgb: readonly number[]) => {
        const [r, g, b] = rgb.map((value) => {
          const share = value / 255;
          return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      let least = { text: '', ratio: Infinity };
      for (const { text, color, x, y, width, height } of texts) {
        const front = luminance(color.match(/[\d.]+/g)!.slice(0, 3).map(Number));
        const { data } = context.getImageData(x, y, Math.ceil(width), Math.ceil(height));
        for (let i = 0; i < data.length; i += 4) {
          const back = luminance([data[i]!, data[i + 1]!, data[i + 2]!]);
          const ratio = (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
          if (ratio < least.ratio) least = { text, ratio };
        }
      }
      return least;
    },
    [png, texts] as const,
  );
}

/** Text that a later part's backing, or the part itself, is painted over. */
async function paintedOver(page: Page): Promise<readonly string[]> {
  await drawn(page);
  return page.evaluate(() => {
    const parts = [...document.querySelectorAll('.tools, .heading, .legend, .replay-note, .timeline')];
    const found: string[] = [];
    for (const [i, earlier] of parts.entries()) {
      const walker = document.createTreeWalker(earlier, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent!.trim() || node.parentElement!.closest('.visually-hidden')) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        // What has scrolled out of the page is not painted at all.
        const end = document.querySelector('.above')!.getBoundingClientRect().bottom;
        if (!earlier.matches('.timeline, .replay-note') && text.bottom > end) continue;
        for (const later of parts.slice(i + 1)) {
          const box = later.getBoundingClientRect();
          // The backing reaches this far around its part.
          const edge = parseFloat(getComputedStyle(later).getPropertyValue('--backing-edge'));
          const meets =
            box.width > 0 &&
            text.width > 0 &&
            text.left < box.right + edge &&
            text.right > box.left - edge &&
            text.top < box.bottom + edge &&
            text.bottom > box.top - edge;
          if (meets) found.push(`${node.textContent} under ${later.className}`);
        }
      }
    }
    return found;
  });
}

/** Goes so near that the city fills the window. */
async function zoomIn(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, -400);
  await drawn(page);
}

for (const [width, height] of [[1280, 720], [390, 844], [844, 390]] as const) {
  test.describe(`text at ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('is readable over a city, near or far, dimmed or not', async ({ page }) => {
      await openCity(page, CITY, ownerWith(TOWN));
      expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
      await zoomIn(page);
      expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
      await search(page).fill('src');
      expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
    });

    test("is readable over today's city and over home", async ({ page }) => {
      await openCity(page, CITY, TODAY);
      await zoomIn(page);
      expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
      await page.goto('/#/');
      await expect(page.locator('main')).toHaveAttribute('data-screen', 'home');
      await zoomIn(page);
      expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
    });
  });
}

for (const [width, height] of [[1440, 900], [1280, 720], [390, 844]] as const) {
  test.describe(`the opening view at ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('has no part of the city covered or faded by a panel', async ({ page }) => {
      await openCity(page, CITY, ownerWith(CROWD));

      const city = await cityOnScreen(page);
      expect(city.covered).toBe(0);
      // Framed clear of the panels, and not shrunk away to get there.
      expect(city.open * 16).toBeGreaterThan(0.1 * width * height);
      expect(await paintAroundPanels(page)).toBe(0);
    });
  });
}

for (const [width, height] of [[375, 548], [600, 500], [320, 480], [568, 320]] as const) {
  test.describe(`the opening view on a small screen, ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('is readable on home', async ({ page }) => {
      await openHome(page);

      expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
    });

    test('is readable over a city', async ({ page }) => {
      await openCity(page, CITY, ownerWith(EXPRESS));

      expect(await paintedOver(page)).toEqual([]);
      expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
    });
  });
}

test('follows rotation and resizing: backs the words where there is no room, and only there', async ({
  page,
}) => {
  const main = page.locator('main');
  const turnTo = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await drawn(page);
  };
  const expectReadable = async () => {
    expect(await paintedOver(page)).toEqual([]);
    expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
  };
  await page.setViewportSize({ width: 320, height: 568 });
  await openCity(page, CITY, ownerWith(EXPRESS));
  await expectReadable();
  await turnTo(568, 320);
  await expectReadable();

  await turnTo(320, 480);
  await expect(main).toHaveAttribute('data-crowded');
  await turnTo(480, 320);
  await expectReadable();

  await turnTo(390, 844);
  await expect(main).not.toHaveAttribute('data-crowded');
  expect(await paintAroundPanels(page)).toBe(0);
});

/** Long files at the first commit, and short ones by the last, so that the old city is far taller. */
const SHRUNK = townOf(
  Array.from({ length: 900 }, (_, i) => {
    const change = i % 4 === 0 ? 4000 : 40;
    return [`part${i % 9}/${i}.js`, [0, change], [1, 40]] as const;
  }),
);

test('has readable text from the start on a link to an older commit', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCity(page, `${CITY}?at=${SHRUNK.commits[0]!.hash}`, ownerWith(SHRUNK));
  await expect(slider(page)).toHaveValue('0');

  await expect(page.locator('main')).toHaveAttribute('data-moved');
  expect((await leastContrast(page)).ratio).toBeGreaterThanOrEqual(4.5);
});

test('backs the words once the history has moved, since the city may have grown', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await expect(page.locator('main')).not.toHaveAttribute('data-moved');
  await slider(page).fill('1');

  await expect(page.locator('main')).toHaveAttribute('data-moved');
});

test('backs the words once the list of languages has grown', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await page.getByRole('button', { name: /more$/ }).click();

  await expect(page.locator('main')).toHaveAttribute('data-moved');
});

test('leaves the city to the mouse between and behind the words', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await zoomIn(page);
  const hits = await page.evaluate(() =>
    ['.summary', '.legend ul', '.date'].map((part) => {
      const { x, y, width, height } = document.querySelector(part)!.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2)!.tagName;
    }),
  );

  expect(hits).toEqual(['CANVAS', 'CANVAS', 'CANVAS']);
});
