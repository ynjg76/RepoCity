import { expect, type Page } from '@playwright/test';
import { openCity, ownerWith, test } from './pages';
import { CITY, drawn, share, slider, townOf } from './town';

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

/** The middle of the Go roof in the picture of the city alone. */
async function markOnScreen(page: Page): Promise<{ x: number; y: number; size: number }> {
  await drawn(page);
  await page.evaluate(() => {
    for (const element of document.querySelectorAll<HTMLElement>('main > :not(canvas)')) {
      element.style.transition = 'none';
      element.style.opacity = '0';
    }
  });
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async (png) => {
    for (const element of document.querySelectorAll<HTMLElement>('main > :not(canvas)')) {
      element.style.removeProperty('opacity');
    }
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
async function expectTheSameView(page: Page, commit: string): Promise<void> {
  await share(page).click();
  await expect(page.getByRole('button', { name: 'Link copied' })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('cam=');
  const sent = await markOnScreen(page);
  expect(sent.size).toBeGreaterThan(10);

  const other = await page.context().newPage();
  await other.setViewportSize(page.viewportSize()!);
  await openCity(other, link, ownerWith(SHRUNK));
  await expect(slider(other)).toHaveValue(commit);
  const received = await markOnScreen(other);

  expect(Math.abs(received.x - sent.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(received.y - sent.y)).toBeLessThanOrEqual(1);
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
