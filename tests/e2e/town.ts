/** A small repo for the tests of the page, and what they do with it. */
import { expect, type Page } from '@playwright/test';
import { BINARY, DELETED, type Change, type History } from '../../src/core/history';
import { historyOf } from '../core/histories';
import { colorsAt } from './pages';

export const REPO = 'octo/town';
export const CITY = `/#/${REPO}`;
export const HASHES = ['a', 'b', 'c', 'd', 'e', 'f'].map((digit) => digit.repeat(40));

/** One commit in the middle of each month from January 2020, and files in nine languages. */
export const TOWN = townOf([
  ['lib/app.js', [0, 120], [2, 1076]],
  ['lib/gone.py', [1, 40], [4, DELETED]],
  ['lib/again.py', [0, 5], [1, DELETED], [3, 50], [5, 60]],
  ['img/logo.png', [0, BINARY]],
  ['docs/50% off?.md', [0, 1]],
  ...['js', 'js', 'css', 'css', 'html', 'ts', 'rb', 'go', 'rs'].map(
    (extension, i) => [`src/${i}.${extension}`, [0, 100 + i]] as const,
  ),
]);

/** Thirty languages. */
export const MANY_EXTENSIONS = (
  'js ejs html go yml md css py rb ts rs java kt swift c cpp cs php lua sh pl hs ml scala clj ex ' +
  'erl dart r jl'
).split(' ');

export function townOf(files: readonly (readonly [path: string, ...changes: Change[]])[]): History {
  const h = historyOf(6, files);
  const commits = HASHES.map((hash, month) => ({ hash, time: Date.UTC(2020, month, 15) / 1000 }));
  return { ...h, repo: REPO, commits };
}

export const box = (page: Page) => page.getByRole('textbox', { name: 'GitHub repo' });
export const search = (page: Page) => page.getByRole('combobox', { name: 'Find a file' });
export const options = (page: Page) => page.getByRole('option');
export const details = (page: Page) => page.getByRole('group', { name: 'Selected building' });
export const slider = (page: Page) => page.getByRole('slider', { name: 'Commit' });
export const summary = (page: Page) => page.locator('.summary');
export const share = (page: Page) => page.getByRole('button', { name: 'Share' });
export const heading = (page: Page) => page.getByRole('heading', { level: 1 });
export const said = (page: Page) => page.getByRole('status');

/** Selects the file that a search for its whole path finds. */
export async function visit(page: Page, path: string): Promise<void> {
  await search(page).fill(path);
  await search(page).press('Enter');
  await expect(details(page)).toContainText(path);
}

/** Lets everything be drawn that follows from the last change. */
export const drawn = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  });

/** How bright the middle of the window is on average. Dimmed cities are much darker. */
export async function brightness(page: Page): Promise<number> {
  await drawn(page);
  const grid = Array.from({ length: 400 }, (_, i) => {
    return [0.2 + (0.5 * (i % 20)) / 20, 0.2 + (0.6 * Math.floor(i / 20)) / 20] as const;
  });
  const colors = await colorsAt(page, grid);
  return colors.reduce((sum, rgb) => sum + Math.max(...rgb), 0) / colors.length;
}
