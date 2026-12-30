import { expect, type Page } from '@playwright/test';
import { historyUrl, openCity, ownerWith, test, treeUrl } from './pages';
import { CITY, drawn, REPO, search, TOWN } from './town';

const TREE = {
  sha: 'a'.repeat(40),
  tree: Array.from({ length: 60 }, (_, i) => ({ type: 'blob', path: `src/${i}.js`, size: 9000 * (i % 5) })),
};
const TODAY = { [historyUrl(REPO)]: { status: 404 }, [treeUrl(REPO)]: JSON.stringify(TREE) };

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
      const list = parent.closest('ul')?.getBoundingClientRect();
      for (const { x, y, width, height } of range.getClientRects()) {
        const isShown = !list || (y >= list.top && y + height <= list.bottom);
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
