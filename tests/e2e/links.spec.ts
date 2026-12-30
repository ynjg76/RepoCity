import { expect, type Page } from '@playwright/test';
import { openCity, ownerWith, showWords, test } from './pages';
import { CITY, drawn, MANY_EXTENSIONS, share, slider, townOf } from './town';

/**
 * Far taller at its first commit than at its last, with one tower of Go, whose roof color nothing
 * else has, to tell where on the screen the city is.
 */
const SHRUNK = townOf(
  Array.from({ length: 900 }, (_, i) => {
    if (i === 450) return ['part0/mark.go', [0, 4000]] as const;
    return [`part${i % 9}/${i}.js`, [0, i % 4 === 0 ? 4000 : 40], [1, 40]] as const;
  }),
);

/** As many files, always the same, in so many languages that their whole list is long. */
const VARIED = townOf(
  Array.from({ length: 900 }, (_, i) => {
    if (i === 450) return ['part0/mark.go', [0, 4000]] as const;
    const extension = MANY_EXTENSIONS.filter((e) => e !== 'go')[i % 60] ?? 'js';
    return [`part${i % 9}/${i}.${extension}`, [0, 40]] as const;
  }),
);

/** The middle of the Go roof in the picture of the city alone. */
async function markOnScreen(page: Page): Promise<{ x: number; y: number; size: number }> {
  await drawn(page);
  await showWords(page, false);
  const png = (await page.screenshot()).toString('base64');
  await showWords(page, true);
  return page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data, width } = context.getImageData(0, 0, image.width, image.height);
    let [x, y, size] = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r > 90 || g < 110 || b < 140) continue;
      x += (i / 4) % width;
      y += Math.floor(i / 4 / width);
      size++;
    }
    return { x: x / size, y: y / size, size };
  }, png);
}

async function zoom(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  for (let i = 0; i < 2; i++) await page.mouse.wheel(0, -200);
  await drawn(page);
}

/** Shares what is seen, and expects whoever opens the link to see the roof at the same place. */
async function expectTheSameView(
  page: Page,
  commit: string,
  history = SHRUNK,
  within = 1,
): Promise<void> {
  await share(page).click();
  await expect(page.getByRole('button', { name: 'Link copied' })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('cam=');
  const sent = await markOnScreen(page);
  expect(sent.size).toBeGreaterThan(10);

  const other = await page.context().newPage();
  await other.setViewportSize(page.viewportSize()!);
  await openCity(other, link, ownerWith(history));
  await expect(slider(other)).toHaveValue(commit);
  const received = await markOnScreen(other);

  expect(Math.abs(received.x - sent.x)).toBeLessThanOrEqual(within);
  expect(Math.abs(received.y - sent.y)).toBeLessThanOrEqual(within);
}

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test.describe(`a shared link at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, permissions: ['clipboard-read', 'clipboard-write'] });

    test('opens on the view of an older commit that was shared', async ({ page }) => {
      await openCity(page, CITY, ownerWith(SHRUNK));
      await slider(page).fill('0');
      await zoom(page);

      await expectTheSameView(page, '0');
    });

    test('opens on the view of one who came by a link to a commit', async ({ page }) => {
      await openCity(page, `${CITY}?at=${SHRUNK.commits[0]!.hash}`, ownerWith(SHRUNK));
      await zoom(page);

      await expectTheSameView(page, '0');
    });

    test('opens on the same view after the window was resized at an older commit', async ({
      page,
    }) => {
      await openCity(page, CITY, ownerWith(SHRUNK));
      await slider(page).fill('0');
      await zoom(page);
      await page.setViewportSize({ width: width - 40, height: height - 40 });
      await drawn(page);
      await page.setViewportSize({ width, height });
      await drawn(page);

      await expectTheSameView(page, '0');
    });
  });
}

/** How far the page has been scrolled. */
const scrolledBy = (page: Page) =>
  page.evaluate(() => document.querySelector('.above')!.scrollTop);

/** Makes the window another size and back, which frames the city anew. */
async function resizeAndBack(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  for (const by of [-40, 0]) {
    await page.setViewportSize({ width: width + by, height: height + by });
    await drawn(page);
  }
}

for (const [width, height] of [[700, 700], [390, 844]] as const) {
  test.describe(`a shared link from a page that was resized at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, permissions: ['clipboard-read', 'clipboard-write'] });

    test('opens on the same view after all languages were listed', async ({ page }) => {
      await openCity(page, CITY, ownerWith(VARIED));
      await zoom(page);
      await page.getByRole('button', { name: /more$/ }).click();
      await resizeAndBack(page);
      await expect(page.getByRole('button', { name: 'Show fewer' })).toBeVisible();

      await expectTheSameView(page, '5', VARIED);
    });
  });
}

test.describe('a shared link from a low window', () => {
  test.use({ viewport: { width: 844, height: 330 }, permissions: ['clipboard-read', 'clipboard-write'] });

  test('opens on the same view after the page was scrolled and resized', async ({ page }) => {
    await openCity(page, CITY, ownerWith(VARIED));
    await zoom(page);
    await page.getByRole('button', { name: /more$/ }).focus();
    await page.keyboard.press('End');
    await expect.poll(() => scrolledBy(page)).toBeGreaterThan(5);
    await resizeAndBack(page);
    expect(await scrolledBy(page)).toBeGreaterThan(5);

    // The numbers in a link are rounded, which moves a city that is drawn this small by a pixel.
    await expectTheSameView(page, '5', VARIED, 2);
  });
});
