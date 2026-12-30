import { expect, type Page } from '@playwright/test';
import type { History } from '../../src/core/history';
import { historyUrl, openCity, ownerWith, serve, test, treeUrl } from './pages';
import { townOf } from './town';

const WIDTHS = [320, 360, 375, 390, 414, 480, 568, 600, 601, 667, 768, 844, 1024];
const HEIGHTS = [320, 360, 400, 440, 441, 480, 548, 640, 760, 844];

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

/**
 * What is wrong with the page at its present size, from the boxes of its texts and controls: two
 * that meet, one that is cut off or cannot be scrolled to, or a city that is neither in view nor
 * behind backed words.
 */
function faults(): string[] {
  const main = document.querySelector('main')!;
  interface Item {
    readonly element: Element;
    readonly name: string;
    readonly box: DOMRect;
  }
  const found: string[] = [];
  const items: Item[] = [];
  const isShown = (element: Element) =>
    !element.closest('.visually-hidden, canvas') &&
    element.checkVisibility({ visibilityProperty: true });

  const add = (element: Element, name: string, box: DOMRect) => {
    if (box.width === 0 || box.height === 0) return;
    let { top, bottom } = box;
    let canScroll = false;
    const bar = element.closest('.timeline, .replay-note');
    const isFixed = bar !== null && getComputedStyle(bar).position === 'fixed';
    // What is fixed to the window is not cut by anything around it.
    for (let parent = element.parentElement; !isFixed && parent && parent !== document.body; ) {
      const style = getComputedStyle(parent);
      if (style.overflowY !== 'visible') {
        const view = parent.getBoundingClientRect();
        // A list that lets the pointer through cannot be scrolled. The page itself does so by
        // its words, which take the pointer where it can scroll.
        const scrolls =
          style.overflowY !== 'hidden' && (parent === main || style.pointerEvents !== 'none');
        const isCut = top < view.top - 1 || bottom > view.bottom + 1;
        if (isCut && !scrolls) found.push(`${name} cannot be scrolled to`);
        if (parent === main) canScroll = scrolls;
        [top, bottom] = [Math.max(top, view.top), Math.min(bottom, view.bottom)];
      }
      parent = parent.parentElement;
    }
    if (box.left < -0.5 || box.right > innerWidth + 0.5) found.push(`${name} is cut off at a side`);
    if (box.top < -0.5 || (box.bottom > innerHeight + 0.5 && (isFixed || !canScroll))) {
      found.push(`${name} is out of reach`);
    }
    if (bottom > top) items.push({ element, name, box: new DOMRect(box.x, top, box.width, bottom - top) });
  };

  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    const text = node.textContent!.trim();
    if (!text || !isShown(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) add(parent, `"${text.slice(0, 20)}"`, box);
  }
  for (const control of main.querySelectorAll('button, input, a')) {
    if (!isShown(control) || control.closest('.drop-zone')) continue;
    const name = control.textContent?.trim().slice(0, 20) || control.getAttribute('type') || 'field';
    add(control, `[${name}]`, control.getBoundingClientRect());
  }

  const meet = (a: DOMRect, b: DOMRect, by: number) =>
    a.left < b.right + by && a.right > b.left - by && a.top < b.bottom + by && a.bottom > b.top - by;
  for (const [i, a] of items.entries()) {
    for (const b of items.slice(i + 1)) {
      if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
      // The lines of one heading or sentence are set closer than their letters are high.
      const block = a.element.closest('h1, p');
      if (block !== null && block === b.element.closest('h1, p')) continue;
      if (meet(a.box, b.box, -1)) found.push(`${a.name} meets ${b.name}`);
    }
  }

  // A later part's backing is painted over an earlier part's words, even where the parts are apart.
  const isBacked = 'moved' in main.dataset || 'crowded' in main.dataset;
  const parts = [...main.querySelectorAll('.tools, .heading, .legend, .replay-note, .timeline')];
  for (const [i, part] of parts.entries()) {
    for (const later of isBacked ? parts.slice(i + 1) : []) {
      const box = later.getBoundingClientRect();
      const edge = parseFloat(getComputedStyle(later).getPropertyValue('--backing-edge'));
      if (box.width === 0) continue;
      for (const item of items) {
        if (part.contains(item.element) && meet(item.box, box, edge - 1)) {
          found.push(`${item.name} under the backing of ${later.className}`);
        }
      }
    }
  }

  // Without backing, there has to be somewhere for the city to be.
  if (!isBacked) {
    const taken = items.map(({ box }) => box);
    const isFree = (x: number, y: number) =>
      !taken.some((box) => meet(new DOMRect(x, y, 80, 60), box, 0));
    let hasRoom = false;
    for (let y = 0; y + 60 <= innerHeight && !hasRoom; y += 10) {
      for (let x = 0; x + 80 <= innerWidth && !hasRoom; x += 10) hasRoom = isFree(x, y);
    }
    if (!hasRoom) found.push('no room for the city, and no backing');
  }
  return [...new Set(found)];
}

/** Takes one page through every size. */
async function sweep(page: Page): Promise<string[]> {
  const failed: string[] = [];
  for (const width of WIDTHS) {
    for (const height of HEIGHTS) {
      await page.setViewportSize({ width, height });
      await page.evaluate(async () => {
        for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
        document.querySelector('main')!.scrollTop = 0;
      });
      const wrong = await page.evaluate(faults);
      if (wrong.length > 0) {
        failed.push(`${width}x${height} (${wrong.length}): ${wrong.slice(0, 3).join('; ')}`);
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
    await open(page);
    await page.evaluate(() => document.fonts.ready.then(() => {}));

    expect(await sweep(page)).toEqual([]);
  });
}
