import { expect, type Page } from '@playwright/test';
import { historyUrl, openCity, ownerWith, serve, test, treeUrl } from './pages';
import { box, CITY, details, drawn, heading, REPO, search, slider, TOWN, townOf, visit } from './town';

const playButton = (page: Page) => page.getByRole('button', { name: /^(Play|Pause)$/ });
const opener = (page: Page) => page.getByRole('button', { name: 'Open another repo' });
const MISSING = { [historyUrl('no/where')]: { status: 404 }, [treeUrl('no/where')]: { status: 404 } };
const start = async (page: Page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serve(page, { ...ownerWith(TOWN), ...MISSING });
  await page.goto('/');
};

test('goes from the label to the search when the label closes', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await visit(page, 'lib/app.js');
  await details(page).getByRole('button', { name: 'Close' }).click();
  await expect(search(page)).toBeFocused();

  await visit(page, 'lib/app.js');
  await details(page).getByRole('link').focus();
  await page.keyboard.press('Escape');
  await expect(details(page)).toHaveCount(0);
  await expect(search(page)).toBeFocused();
});

test('goes from the label to the search when its file is gone', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await visit(page, 'lib/again.py');
  await details(page).getByRole('link').focus();
  // As a replay does, without moving the focus.
  await slider(page).evaluate((range: HTMLInputElement) => {
    range.value = '2';
    range.dispatchEvent(new Event('input', { bubbles: true }));
  });

  await expect(details(page)).toHaveCount(0);
  await expect(search(page)).toBeFocused();
});

test('goes from the label to the search when its building passes behind the camera', async ({ page }) => {
  // Wide enough for the camera to stand between its near and its far edge.
  const wide = townOf(Array.from({ length: 400 }, (_, i) => [`src/${i}.js`, [0, 100]] as const));
  await openCity(page, CITY, ownerWith(wide));
  await visit(page, 'src/0.js');
  await details(page).getByRole('link').focus();
  const zoom = async (by: number) => {
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, by);
    await drawn(page);
  };

  // Out, and then in on the far edge, which puts the building behind.
  await page.mouse.move(640, 500);
  await zoom(400);
  await page.mouse.move(570, 170);
  await zoom(-400);

  await expect(page.locator('.details-card')).toBeHidden();
  await expect(search(page)).toBeFocused();
});

test('stays elsewhere when a replay takes the file of the label away', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await slider(page).fill('0');
  await visit(page, 'lib/again.py');
  await playButton(page).focus();
  await page.keyboard.press('Space');
  await expect(details(page)).toHaveCount(0);

  await expect(playButton(page)).toBeFocused();
});

test('goes to the heading when a repo opens from home, where Space plays', async ({ page }) => {
  await start(page);
  await box(page).fill(REPO);
  await box(page).press('Enter');
  await expect(page.locator('.timeline')).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await page.keyboard.press('Space');

  await expect(slider(page)).not.toHaveValue('5');
});

test('goes to the repo box when a repo from the panel cannot be opened', async ({ page }) => {
  await openCity(page, CITY, { ...ownerWith(TOWN), ...MISSING });
  await opener(page).click();
  await box(page).fill('no/where');
  await box(page).press('Enter');
  await expect(page.locator('main')).toHaveAttribute('data-screen', 'error');

  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue('no/where');
});

test('goes to the heading of home from a link that home does not have', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await page.getByRole('link', { name: 'Repo City' }).click();

  await expect(heading(page)).toHaveText('Repo City');
  await expect(heading(page)).toBeFocused();
});

test('goes to what is left when the drawing stops', async ({ page }) => {
  await openCity(page, CITY, ownerWith(TOWN));
  await search(page).focus();
  await page.evaluate(() => {
    const context = document.querySelector('canvas')!.getContext('webgl2')!;
    context.getExtension('WEBGL_lose_context')!.loseContext();
  });
  await expect(search(page)).toHaveCount(0);

  await expect(opener(page)).toBeFocused();
});

test('is left alone when it was nowhere, or on something that stays', async ({ page }) => {
  await openCity(page, CITY, { ...ownerWith(TOWN), ...MISSING });
  await expect(page.locator('body')).toBeFocused();
  await page.evaluate(() => (location.hash = '#/no/where'));
  await expect(page.locator('main')).toHaveAttribute('data-screen', 'error');
  await expect(page.locator('body')).toBeFocused();

  const home = page.getByRole('link', { name: 'Repo City' });
  await home.focus();
  await page.evaluate((address) => (location.hash = address), CITY.slice(1));
  await expect(page.locator('main')).toHaveAttribute('data-screen', 'city');
  await expect(home).toBeFocused();
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('goes to the search without its field, which would bring up the keyboard', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/app.js');
    await details(page).getByRole('button', { name: 'Close' }).tap();

    await expect(page.getByRole('search')).toBeFocused();
  });
});
