import { expect, test, type Page } from '@playwright/test';
import { DELETED, type History } from '../../src/core/history';
import { historyOf } from '../core/histories';
import { colorsAt, galleryWith, serve } from './pages';

declare global {
  interface Window {
    timeline: import('../../src/site/ui/timeline').Timeline;
    /** Every commit the timeline has reported. */
    reported: number[];
    /** Lets `ms` pass and runs the frames that were waiting. */
    tick(ms: number): void;
    hide(isHidden: boolean): void;
  }
}

const DAY = 86_400;
const START = Date.UTC(2020, 0, 1) / 1000;

/** One commit a day from 1 January 2020. */
function daily(commits: number): History {
  const h = historyOf(commits, [['a.js', [0, 10]]]);
  return { ...h, commits: h.commits.map((c, i) => ({ ...c, time: START + i * DAY })) };
}

const LONG = daily(1001);

const PAGE = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Timeline</title>
<input aria-label="Search">
<script type="module">
  import '/src/site/styles.css';
  import { createTimeline } from '/src/site/ui/timeline.ts';
  window.reported = [];
  window.open = (h) => {
    window.timeline = createTimeline(h, (commit) => window.reported.push(commit));
    document.body.append(window.timeline.element);
  };
</script>`;

/** Opens a page with nothing but a timeline and a text field, with frames run by `tick`. */
async function openTimeline(page: Page, h: History = LONG): Promise<void> {
  await page.addInitScript(() => {
    let now = 0;
    let lastId = 0;
    const waiting = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = (callback) => {
      waiting.set(++lastId, callback);
      return lastId;
    };
    window.cancelAnimationFrame = (id) => void waiting.delete(id);
    window.tick = (ms) => {
      now += ms;
      const due = [...waiting.values()];
      waiting.clear();
      for (const callback of due) callback(now);
    };
    window.hide = (isHidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: isHidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  await serve(page, { '/timeline.html': PAGE });
  await page.goto('/timeline.html');
  await page.waitForFunction(() => typeof window.open === 'function');
  await page.evaluate((h) => (window.open as unknown as (h: History) => void)(h), h);
}

const slider = (page: Page) => page.getByRole('slider', { name: 'Commit' });
const button = (page: Page) => page.getByRole('button', { name: /^(Play|Pause)$/ });
const date = (page: Page) => page.locator('time');
const tick = (page: Page, ms: number) => page.evaluate((ms) => window.tick(ms), ms);
const reported = (page: Page) => page.evaluate(() => window.reported);
const jump = (page: Page, commit: number) =>
  page.evaluate((commit) => window.timeline.setCommit(commit), commit);
/** Starts playing and runs the first frame, from which the time counts. */
async function play(page: Page): Promise<void> {
  await button(page).click();
  await tick(page, 16);
}

test.describe('the timeline', () => {
  test('opens at the last commit, with its date', async ({ page }) => {
    await openTimeline(page);

    await expect(slider(page)).toHaveValue('1000');
    await expect(date(page)).toHaveText('27 September 2022');
    await expect(slider(page)).toHaveAttribute('aria-valuetext', '27 September 2022');
    await expect(button(page)).toHaveText('Play');
    expect(await reported(page)).toEqual([]);
  });

  test('writes dates in UTC, and orders by commit even if dates run backwards', async ({
    browser,
  }) => {
    const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati' });
    const page = await context.newPage();
    const late = Date.UTC(2026, 11, 29, 23, 30) / 1000;
    const h = daily(2);
    await openTimeline(page, {
      ...h,
      commits: [{ ...h.commits[0]!, time: late }, { ...h.commits[1]!, time: START }],
    });

    await expect(date(page)).toHaveText('1 January 2020');
    await jump(page, 0);
    await expect(date(page)).toHaveText('29 December 2026');
    await context.close();
  });

  test('plays from the chosen commit, and the date advances', async ({ page }) => {
    await openTimeline(page);
    await jump(page, 0);
    await play(page);
    await expect(button(page)).toHaveText('Pause');
    await tick(page, 2000);

    await expect(slider(page)).toHaveValue('100');
    await expect(date(page)).toHaveText('10 April 2020');
    expect(await reported(page)).toEqual([100]);
  });

  test('restarts from the first commit at the end, and stops at the last', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    await expect(slider(page)).toHaveValue('0');
    await tick(page, 19_000);
    await expect(button(page)).toHaveText('Pause');
    await tick(page, 1000);

    await expect(slider(page)).toHaveValue('1000');
    await expect(button(page)).toHaveText('Play');
    await tick(page, 1000);
    expect(await reported(page)).toEqual([0, 950, 1000]);
  });

  test('reports a commit only when it changes', async ({ page }) => {
    await openTimeline(page, daily(3));
    await play(page);
    for (let i = 0; i < 9; i++) await tick(page, 1000);
    await tick(page, 1000);
    await page.keyboard.press('End');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');

    expect(await reported(page)).toEqual([0, 1, 2]);
  });

  test('pauses where it is', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    await tick(page, 4000);
    await button(page).click();
    await tick(page, 4000);

    await expect(button(page)).toHaveText('Play');
    await expect(slider(page)).toHaveValue('200');
    await play(page);
    await tick(page, 4000);
    await expect(slider(page)).toHaveValue('400');
  });

  test('goes on from where it was after time in the background', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    await tick(page, 4000);
    await page.evaluate(() => window.hide(true));
    await page.evaluate(() => window.hide(false));
    await tick(page, 3_600_000);
    await expect(slider(page)).toHaveValue('200');
    await tick(page, 2000);

    await expect(slider(page)).toHaveValue('300');
    await expect(button(page)).toHaveText('Pause');
  });

  test('pauses when the handle is dragged', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    const box = (await slider(page).boundingBox())!;
    await page.mouse.move(box.x + 6, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await tick(page, 4000);

    await expect(button(page)).toHaveText('Play');
    const value = Number(await slider(page).inputValue());
    expect(Math.abs(value - 500)).toBeLessThan(10);
    expect((await reported(page)).at(-1)).toBe(value);
  });

  test('pauses as soon as the handle is held', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    const box = (await slider(page).boundingBox())!;
    await page.mouse.move(box.x + 6, box.y + box.height / 2);
    await page.mouse.down();

    await expect(button(page)).toHaveText('Play');
    await page.mouse.up();
  });

  test('pauses when set from outside, and reports nothing', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    await jump(page, 7);
    await tick(page, 4000);

    await expect(button(page)).toHaveText('Play');
    await expect(slider(page)).toHaveValue('7');
    await expect(date(page)).toHaveText('8 January 2020');
    expect(await reported(page)).toEqual([0]);
  });

  test('marks where the street plan changes, for the eye only', async ({ page }) => {
    // Commit 1 deletes most files and commit 2 adds many, which gives two eras.
    const h = historyOf(
      5,
      Array.from({ length: 270 }, (_, i) => {
        if (i < 10) return [`kept/${i}.js`, [0, 1]] as const;
        if (i < 70) return [`old/${i}.js`, [0, 1], [1, DELETED]] as const;
        return [`new/${i}.js`, [2, 1]] as const;
      }),
    );
    await openTimeline(page, h);
    const ticks = page.locator('.ticks');

    await expect(ticks).toHaveAttribute('aria-hidden', 'true');
    await expect(ticks.locator('i')).toHaveCount(1);
    const handleAt = async (commit: number) => {
      await jump(page, commit);
      const box = (await slider(page).boundingBox())!;
      return box.x + 5 + ((box.width - 10) * commit) / 4;
    };
    const mark = (await ticks.locator('i').boundingBox())!;
    expect(Math.abs(mark.x + mark.width / 2 - (await handleAt(1)))).toBeLessThan(1.5);
  });

  for (const focus of ['nothing', 'the handle', 'the button'] as const) {
    test(`steps with the arrow keys while ${focus} has focus`, async ({ page }) => {
      await openTimeline(page);
      if (focus === 'the handle') await slider(page).focus();
      if (focus === 'the button') await button(page).focus();
      const press = async (key: string, value: number) => {
        await page.keyboard.press(key);
        await expect(slider(page)).toHaveValue(String(value));
      };

      await press('ArrowLeft', 999);
      await press('Shift+ArrowLeft', 899);
      await press('ArrowRight', 900);
      await press('Shift+ArrowRight', 1000);
      await press('Home', 0);
      await press('ArrowLeft', 0);
      await press('End', 1000);
      await expect(date(page)).toHaveText('27 September 2022');
      expect(await reported(page)).toEqual([999, 899, 900, 1000, 0, 1000]);
    });

    test(`toggles once per press of Space while ${focus} has focus`, async ({ page }) => {
      await openTimeline(page);
      if (focus === 'the handle') await slider(page).focus();
      if (focus === 'the button') await button(page).focus();

      await page.keyboard.press('Space');
      await expect(button(page)).toHaveText('Pause');
      await page.keyboard.press('Space');
      await expect(button(page)).toHaveText('Play');
    });
  }

  test('does not flicker while Space is held', async ({ page }) => {
    await openTimeline(page);
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');

    await expect(button(page)).toHaveText('Pause');
  });

  test('pauses on a key that moves', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    await page.keyboard.press('ArrowRight');
    await tick(page, 4000);

    await expect(button(page)).toHaveText('Play');
    await expect(slider(page)).toHaveValue('1');
  });

  test("leaves other keys to the handle's own handling, and pauses", async ({ page }) => {
    await openTimeline(page);
    await slider(page).focus();
    await play(page);
    await slider(page).focus();
    await page.keyboard.press('ArrowUp');
    await tick(page, 4000);

    await expect(button(page)).toHaveText('Play');
    await expect(slider(page)).toHaveValue('1');
  });

  test('ignores keys typed into a text field, and shortcuts', async ({ page }) => {
    await openTimeline(page);
    const search = page.getByRole('textbox', { name: 'Search' });
    await search.focus();
    for (const key of ['a', 'Space', 'b', 'ArrowLeft', 'Home']) await page.keyboard.press(key);
    await search.blur();
    for (const key of ['Alt+ArrowLeft', 'Control+Home', 'Meta+ArrowLeft']) {
      await page.keyboard.press(key);
    }

    await expect(search).toHaveValue('a b');
    await expect(slider(page)).toHaveValue('1000');
    await expect(button(page)).toHaveText('Play');
    expect(await reported(page)).toEqual([]);
  });

  test('leaves shortcuts to the browser while the handle has focus', async ({ page }) => {
    await openTimeline(page);
    await jump(page, 500);
    await slider(page).focus();
    await page.evaluate(() => {
      window.addEventListener('keydown', (e) => (document.title += e.defaultPrevented ? '!' : '.'));
      document.title = '';
    });
    for (const modifier of ['Alt', 'Control', 'Meta']) {
      for (const key of ['ArrowLeft', 'ArrowUp', 'Home']) {
        await page.keyboard.press(`${modifier}+${key}`);
        await expect(slider(page)).toBeFocused();
      }
    }

    await expect(slider(page)).toHaveValue('500');
    expect(await reported(page)).toEqual([]);
    expect(await page.title()).toMatch(/^\.+$/);
    await page.keyboard.press('ArrowLeft');
    await expect(slider(page)).toHaveValue('499');
  });

  test('lets the mouse through between its controls, but not on them', async ({ page }) => {
    await openTimeline(page);
    const bar = (await page.locator('.timeline').boundingBox())!;
    const play = (await button(page).boundingBox())!;
    const hit = (x: number) =>
      page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('.timeline') !== null,
        [x, bar.y + bar.height / 2] as const,
      );

    expect(await hit(play.x + play.width / 2)).toBe(true);
    expect(await hit(play.x + play.width + 11)).toBe(false);
    expect(await hit(bar.x + bar.width / 2)).toBe(true);
  });

  test('writes the date for machines too', async ({ page }) => {
    await openTimeline(page);
    await expect(date(page)).toHaveAttribute('datetime', '2022-09-27');
    await jump(page, 0);
    await expect(date(page)).toHaveAttribute('datetime', '2020-01-01');
  });

  test('is absent for a history with one commit', async ({ page }) => {
    await openTimeline(page, daily(1));

    await expect(page.locator('.timeline')).toBeHidden();
    await expect(page.getByRole('slider')).toHaveCount(0);
    await expect(page.getByRole('button')).toHaveCount(0);
    await page.keyboard.press('Space');
    await page.keyboard.press('Home');
    await tick(page, 4000);
    expect(await reported(page)).toEqual([]);
  });

  test('is gone and deaf after dispose', async ({ page }) => {
    await openTimeline(page);
    await play(page);
    await page.evaluate(() => window.timeline.dispose());
    await tick(page, 4000);
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');
    await tick(page, 4000);

    await expect(page.locator('.timeline')).toHaveCount(0);
    expect(await reported(page)).toEqual([0]);
  });

  for (const width of [1440, 320]) {
    test(`fits ${width}px with targets 44px tall, and nothing shifts`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await openTimeline(page);
      const boxes = () =>
        Promise.all(
          [button(page), slider(page), date(page)].map(async (l) => (await l.boundingBox())!),
        );
      // The longest date there is, and a short one.
      await jump(page, 993);
      await expect(date(page)).toHaveText('20 September 2022');
      const long = await boxes();
      await jump(page, 121);
      await expect(date(page)).toHaveText('1 May 2020');
      const short = await boxes();
      await button(page).click();
      const playing = await boxes();

      expect(short).toEqual(long);
      expect(playing).toEqual(long);
      const [play, range, label] = long;
      expect(play!.height).toBeGreaterThanOrEqual(44);
      expect(range!.height).toBeGreaterThanOrEqual(44);
      expect(range!.width).toBeGreaterThan(width / 2);
      for (const box of long) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y + box.height).toBeLessThanOrEqual(640);
      }
      expect(await date(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      expect(label!.height).toBeLessThan(30);
    });
  }

  test('shows where the keyboard focus is', async ({ page }) => {
    await openTimeline(page);
    await page.getByRole('textbox').focus();
    const bar = page.locator('.timeline');
    const plain = await bar.screenshot();
    await page.keyboard.press('Tab');
    await expect(button(page)).toBeFocused();
    const onButton = await bar.screenshot();
    await page.keyboard.press('Tab');
    await expect(slider(page)).toBeFocused();
    const onHandle = await bar.screenshot();

    expect(onButton.equals(plain)).toBe(false);
    expect(onHandle.equals(plain)).toBe(false);
    expect(onHandle.equals(onButton)).toBe(false);
  });
});

test.describe('the timeline on the page', () => {
  /** Twelve commits, each adding ten files. */
  const GROWING: History = {
    ...historyOf(
      12,
      Array.from({ length: 120 }, (_, i) => [`${i % 4}/${i}.js`, [Math.floor(i / 10), 300]] as const),
    ),
    repo: 'expressjs/express',
  };

  const GRID = Array.from({ length: 10_000 }, (_, i) => {
    return [((i % 100) + 0.5) / 100, (Math.floor(i / 100) + 0.5) / 100] as const;
  });
  const isRoof = ([r, g, b]: readonly [number, number, number]) => r > 120 && g > 110 && b < 0.6 * g;

  async function openPage(page: Page, h: History): Promise<void> {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await serve(page, galleryWith(h));
    await page.goto('/');
    await expect(page.locator('#status')).toHaveText('');
  }

  const roofs = async (page: Page) => (await colorsAt(page, GRID)).filter(isRoof).length;

  test('takes the city through its history', async ({ page }) => {
    await openPage(page, GROWING);
    await expect.poll(() => roofs(page)).toBeGreaterThan(100);
    const atEnd = await roofs(page);
    await page.keyboard.press('Home');

    await expect.poll(() => roofs(page)).toBeLessThan(atEnd / 3);
  });

  for (const [width, height] of [[1440, 900], [844, 390], [390, 844]] as const) {
    test(`leaves the city clear of the bar at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openPage(page, GROWING);
      const bar = (await page.locator('.timeline').boundingBox())!;

      await expect.poll(() => roofs(page)).toBeGreaterThan(50);
      // The bar's button is as light as the wood, so it would count as city.
      await page.locator('.timeline').evaluate((e) => (e.style.visibility = 'hidden'));
      const colors = await colorsAt(page, GRID);
      const isWood = ([r, g, b]: readonly [number, number, number]) =>
        r > g && g > b && r - b > 30 && r - g < 80;
      const lowest = Math.max(...GRID.filter((_, i) => isWood(colors[i]!)).map(([, y]) => y));
      expect(lowest * height).toBeLessThan(bar.y);
    });
  }

  test('has no timeline for a repo with one commit', async ({ page }) => {
    await openPage(page, { ...GROWING, commits: GROWING.commits.slice(0, 1), files: [] });

    await expect(page.locator('.timeline')).toBeHidden();
  });
});
