import { gzipSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';
import { encodeHistory } from '../../src/core/history';
import { paintAroundPanels, cityOnScreen, serve, test, type Answer } from './pages';
import { box, heading, REPO, slider, TOWN } from './town';

const REPOS = [REPO, ...Array.from({ length: 9 }, (_, i) => `purduesigbots/project-${i}`)];
const entry = (repo: string, i: number) => ({
  repo,
  file: `${repo.replace('/', '--')}.json.gz`,
  commits: 28_394 - i,
  files: 6_812 - i,
});
const listOf = (entries: unknown) => ({ '/gallery/index.json': JSON.stringify(entries) });
const TEN: Record<string, Answer> = {
  ...listOf(REPOS.map(entry)),
  '/gallery/octo--town.json.gz': gzipSync(encodeHistory(TOWN)),
};
const gallery = (page: Page) => page.getByRole('region', { name: 'Ready to replay' });
const links = (page: Page) => gallery(page).getByRole('link');

async function goHome(page: Page, answers: Record<string, Answer> = TEN): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serve(page, answers);
  await page.goto('/');
}

test('lists each repo as a link, with its commits and files', async ({ page }) => {
  await goHome(page);

  await expect(links(page)).toHaveCount(10);
  await expect(links(page).first()).toHaveAccessibleName(/octo\/town.*28,394 commits, 6,812 files/);
  await expect(links(page).first()).toHaveAttribute('href', '#/octo/town');
});

test('replays a repo of the gallery without asking any other host', async ({ page }) => {
  // `serve` fails the test for any request beyond the site.
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  await goHome(page);

  await links(page).first().click();

  await expect(slider(page)).toHaveValue('5');
  await expect(heading(page)).toBeFocused();
  await expect(gallery(page)).toBeHidden();
  expect(asked.filter((path) => path === '/gallery/index.json')).toHaveLength(1);
});

for (const [name, answers] of [
  ['missing', {}],
  ['empty', listOf([])],
  ['not a list', listOf({ repo: REPO })],
  ['not JSON', { '/gallery/index.json': '<html>' }],
  ['unreachable', { '/gallery/index.json': 'offline' }],
] as const) {
  test(`shows no gallery and no error when the list is ${name}`, async ({ page }) => {
    const errors: Error[] = [];
    page.on('pageerror', (error) => errors.push(error));
    const isList = (url: string) => url.endsWith('/gallery/index.json');
    const listed =
      name === 'unreachable'
        ? page.waitForEvent('requestfailed', (request) => isList(request.url()))
        : page.waitForResponse((response) => isList(response.url()));
    await goHome(page, answers);
    await listed;
    await page.waitForLoadState('networkidle');

    await expect(box(page)).toBeVisible();
    await expect(page.getByText('Ready to replay')).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('leaves out what does not name a repo and its size, and shows the rest as text', async ({ page }) => {
  const good = entry(REPO, 0);
  await goHome(
    page,
    listOf([
      { ...good, repo: '<img src=x onerror=alert(1)>/x' },
      { ...good, repo: 'https://github.com/a/b' },
      { ...good, repo: 'a/no-counts', commits: undefined },
      { ...good, repo: 'a/words', files: 'many' },
      { ...good, repo: 'a/elsewhere', file: '../x.json.gz' },
      good,
    ]),
  );

  await expect(links(page)).toHaveCount(1);
  await expect(links(page)).toContainText('octo/town');
  await expect(gallery(page).locator('img')).toHaveCount(0);
});

for (const [width, height] of [
  [1440, 900],
  [1280, 720],
  [390, 844],
] as const) {
  test(`keeps the repo box in view at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await goHome(page);
    await expect(links(page)).toHaveCount(10);

    await expect(box(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeInViewport({ ratio: 1 });
  });
}

for (const [width, height] of [
  [1440, 900],
  [1280, 720],
  [320, 640],
] as const) {
  test(`reaches all ten by keyboard at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await goHome(page);
    await expect(links(page)).toHaveCount(10);

    await page.locator('.home').getByLabel('Choose a history file').focus();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      await expect(links(page).nth(i)).toBeFocused();
      // Not quite 1: a row can end a fraction of a pixel past the window it was scrolled into.
      await expect(links(page).nth(i)).toBeInViewport({ ratio: 0.98 });
    }
    const sideways = await page.evaluate(() => {
      const above = document.querySelector('.above')!;
      return above.scrollWidth - above.clientWidth;
    });
    expect(sideways).toBeLessThanOrEqual(0);
  });
}

for (const [width, height] of [
  [1440, 900],
  [1280, 720],
  [390, 844],
] as const) {
  test(`covers and fades none of the city on home at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await goHome(page);
    await expect(links(page)).toHaveCount(10);

    const city = await cityOnScreen(page);
    expect(city.covered).toBe(0);
    expect(city.open).toBeGreaterThan(1000);
    expect(await paintAroundPanels(page)).toBe(0);
  });
}

test('keeps the city as large under a short list as under none', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await goHome(page, listOf([]));
  const none = await cityOnScreen(page);

  await goHome(page, listOf([entry(REPO, 0)]));
  await page.reload();
  await expect(links(page)).toHaveCount(1);
  const short = await cityOnScreen(page);

  expect(short.covered).toBe(0);
  expect(short.open).toBeGreaterThan(0.9 * none.open);
});

for (const [width, height] of [
  [320, 640],
  [375, 548],
  [360, 560],
] as const) {
  test(`shows the model town on a ${width}x${height} phone without scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await goHome(page);
    await expect(links(page)).toHaveCount(10);

    const city = await cityOnScreen(page);

    expect(city.covered).toBe(0);
    expect(city.open).toBeGreaterThan(600);
    await expect(page.locator('main')).not.toHaveAttribute('data-crowded');
    // And the list begins in view, so that it is clear there is more.
    await expect(page.getByText('Ready to replay')).toBeInViewport();
  });
}

test('backs the words once home has scrolled over the city', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await goHome(page);
  await expect(links(page)).toHaveCount(10);

  await links(page).last().scrollIntoViewIfNeeded();

  await expect(page.locator('main')).toHaveAttribute('data-moved');
});
