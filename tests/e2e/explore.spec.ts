import { gzipSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';
import { encodeHistory } from '../../src/core/history';
import { colorsAt, historyUrl, openCity, ownerWith, serve, test, treeUrl } from './pages';
import { DEV_SITE } from './sites';
import type { createPage } from '../../src/site/ui/page';
import {
  CITY,
  HASHES,
  REPO,
  TOWN,
  box,
  brightness,
  details,
  drawn,
  heading,
  options,
  said,
  search,
  share,
  slider,
  summary,
  townOf,
  visit,
} from './town';

/** Drops a file on the middle of the window, or stops while it is still held there. */
async function drag(page: Page, name: string, content: Buffer, until: 'held' | 'dropped') {
  await page.evaluate(
    ([name, content, until]) => {
      const transfer = new DataTransfer();
      const bytes = Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
      transfer.items.add(new File([bytes], name));
      const types = until === 'held' ? ['dragenter', 'dragover'] : ['dragenter', 'dragover', 'drop'];
      const target = document.elementFromPoint(innerWidth / 2, innerHeight / 2)!;
      for (const type of types) {
        const init = { bubbles: true, cancelable: true, dataTransfer: transfer };
        target.dispatchEvent(new DragEvent(type, init));
      }
    },
    [name, content.toString('base64'), until] as const,
  );
}

test.describe('home', () => {
  test('says what this is, and asks only for the list of the gallery', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await serve(page);
    await page.goto('/');

    await expect(heading(page)).toHaveText('Repo City');
    await expect(summary(page)).toContainText('GitHub repo');
    await expect(box(page)).toBeVisible();
    await expect(page.locator('.home .hint')).toHaveText('For example, expressjs/express');
    await expect(page.locator('.home .file-line')).toContainText('drop a history file anywhere');
    await expect(page.locator('.timeline, .search, .legend, .details')).toHaveCount(0);
    await drawn(page);
    expect(requests.filter((path) => path !== '/' && !path.startsWith('/assets/'))).toEqual([
      '/gallery/index.json',
    ]);
  });

  test('opens a pasted repo', async ({ page }) => {
    await serve(page, ownerWith(TOWN));
    await page.goto('/');
    await box(page).fill(`https://github.com/${REPO}`);
    await box(page).press('Enter');

    await expect(heading(page)).toHaveText('octo town');
    await expect(summary(page)).toHaveText('13 files on 15 June 2020');
    await expect(page).toHaveURL(/#\/octo\/town$/);
    await expect(page).toHaveTitle('octo/town, Repo City');
    await expect(said(page)).toContainText('octo/town: 13 files on 15 June 2020');
    await expect(slider(page)).toHaveValue('5');
  });

  test('explains text that is not a repo, and stays', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await box(page).fill('express');
    await page.getByRole('button', { name: 'Open', exact: true }).click();

    await expect(box(page)).toHaveAccessibleDescription(/not a GitHub repo.*owner\/name/i);
    await expect(box(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(box(page)).toBeFocused();
    await expect(said(page)).toContainText(/not a GitHub repo/i);
    await box(page).fill('expressjs/express');
    await expect(box(page)).toHaveAttribute('aria-invalid', 'false');
  });
});

test.describe('errors', () => {
  const limited = (headers: Record<string, string>) => ({ status: 403, headers, body: '{}' });
  const cases = [
    ['a missing or private repo', { status: 404 }, /could not be found, or it is private/],
    ['a repo without commits', { status: 409 }, /no commits yet/],
    ['a broken connection', 'offline', /could not be reached/],
    [
      'a used-up limit',
      limited({
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(Date.UTC(2026, 11, 30, 14, 5) / 1000),
      }),
      /Try again at 2:05\sPM/,
    ],
  ] as const;

  test.use({ timezoneId: 'UTC' });

  for (const [name, answer, message] of cases) {
    test(`explains ${name}, and offers the box`, async ({ page }) => {
      await serve(page, { [historyUrl(REPO)]: { status: 404 }, [treeUrl(REPO)]: answer });
      await page.goto(CITY);

      await expect(summary(page)).toHaveText(message);
      await expect(said(page)).toHaveText(message);
      await expect(heading(page)).toHaveText('octo town');
      await expect(box(page)).toHaveValue(REPO);
      await expect(page.locator('.timeline, .search, .legend')).toHaveCount(0);
    });
  }

  test('explains a repo that is too large, and opens the next one', async ({ page }) => {
    const files = Array.from({ length: 30_001 }, (_, i) => [`${i}.js`, [0, 1]] as const);
    await serve(page, { ...ownerWith({ ...townOf(files), repo: 'big/repo' }), ...ownerWith(TOWN) });
    await page.goto('/#/big/repo');
    await expect(summary(page)).toHaveText(/too large to draw.*30,?000.*another repo/i);

    await box(page).fill(REPO);
    await box(page).press('Enter');
    await expect(summary(page)).toHaveText('13 files on 15 June 2020');
  });

  test('says what is loading', async ({ page }) => {
    let answer = () => {};
    await serve(page, ownerWith(TOWN));
    await page.route(historyUrl(REPO), async (route) => {
      await new Promise<void>((resolve) => (answer = resolve));
      await route.fallback();
    });
    await page.goto(CITY);

    await expect(summary(page)).toHaveText('Loading its history');
    await expect(said(page)).toHaveText('Loading octo/town');
    await expect.poll(() => (answer(), page.locator('main').getAttribute('data-screen'))).toBe('city');
  });
});

test.describe("today's city", () => {
  const tree = (truncated: boolean) =>
    JSON.stringify({
      sha: HASHES[0],
      truncated,
      tree: [
        { path: 'lib/app.js', type: 'blob', size: 35_000 },
        { path: 'lib', type: 'tree' },
        { path: 'README.md', type: 'blob', size: 70 },
      ],
    });
  const today = { [historyUrl(REPO)]: { status: 404 }, [treeUrl(REPO)]: tree(false) };

  test('says that it is of today and estimated, and how to turn on replay', async ({ page }) => {
    await openCity(page, CITY, today);

    await expect(summary(page)).toHaveText('Today, 2 files');
    await expect(page.locator('.timeline')).toBeHidden();
    await expect(page.getByText(/incomplete/i)).toHaveCount(0);
    await expect(page.getByRole('link', { name: /turn on replay/i })).toHaveAttribute(
      'href',
      'https://github.com/ynjg76/RepoCity#turn-on-replay-for-your-repo',
    );
    await visit(page, 'lib/app.js');
    await expect(details(page)).toContainText('1,000 lines (estimated)');
    await expect(details(page)).not.toContainText(/added|changed/i);
    await expect(details(page).getByRole('link')).toHaveAttribute(
      'href',
      `https://github.com/${REPO}/blob/${HASHES[0]}/lib/app.js`,
    );
    await expect(page).toHaveURL(/#\/octo\/town\?cam=[-\d.,]+$/);
  });

  test('says so when GitHub cut the list short', async ({ page }) => {
    await openCity(page, CITY, { ...today, [treeUrl(REPO)]: tree(true) });

    await expect(page.locator('.notices')).toContainText(/incomplete.*owner can turn on replay/i);
    await expect(said(page)).toContainText(/incomplete/i);
  });

  const v2 = encodeHistory(TOWN).replace('"v":1', '"v":2');
  for (const [name, file, reason] of [
    ['damaged', Buffer.from('{'), /is damaged, so this is today's city.*owner/],
    ['newer', Buffer.from(v2), /needs a newer version.*Reload/],
    ['oversized', gzipSync(Buffer.alloc(101 * 1024 * 1024, ' ')), /is too large.*smaller repo/],
  ] as const) {
    test(`replaces a ${name} history file, and says why`, async ({ page }) => {
      await openCity(page, CITY, { ...today, [historyUrl(REPO)]: file });

      await expect(summary(page)).toHaveText('Today, 2 files');
      await expect(page.locator('.notices')).toHaveText(reason);
      await expect(said(page)).toContainText(reason);
      await expect(page.locator('.replay-note')).toHaveText('Only today can be shown.');
    });
  }
});

test.describe('the security policy', () => {
  test.use({ breaksPolicy: true });

  test('holds', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    const outcome = await page.evaluate(async () => {
      const violations: string[] = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        violations.push(event.effectiveDirective);
      });
      const script = document.createElement('script');
      script.textContent = 'window.injected = true';
      document.body.append(script);
      const styled = document.createElement('div');
      styled.setAttribute('style', 'color: red');
      const image = new Image();
      image.src = 'https://example.com/a.png';
      await fetch('https://example.com/').catch(() => {});
      await new Promise((done) => setTimeout(done));
      return { violations: violations.sort(), injected: 'injected' in window };
    });

    expect(outcome.injected).toBe(false);
    expect(outcome.violations).toEqual(
      expect.arrayContaining(['connect-src', 'img-src', 'script-src-elem', 'style-src-attr']),
    );
    const policy = await page.locator('meta[http-equiv]').getAttribute('content');
    expect(policy).not.toContain('unsafe');
  });
});

test.describe('details', () => {
  test('describe the clicked building at the shown commit', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    // Flying to a building puts it in the middle of the space that `--room` leaves.
    await visit(page, 'lib/app.js');
    await page.keyboard.press('Escape');
    await expect(details(page)).toHaveCount(0);
    await drawn(page);
    await page.mouse.click((1280 - 250) / 2, (720 - 96) / 2);

    await expect(details(page)).toContainText('lib/app.js');
    await expect(details(page)).toContainText('JavaScript');
    await expect(details(page)).toContainText('1,076 lines');
    await expect(details(page)).toContainText('Added 15 January 2020');
    await expect(details(page)).toContainText('Last changed 15 March 2020');
    const link = details(page).getByRole('link', { name: /GitHub/ });
    await expect(link).toHaveAttribute(
      'href',
      `https://github.com/${REPO}/blob/${HASHES[5]}/lib/app.js`,
    );
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  test('follow the timeline, and close when the file is gone', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/again.py');
    await expect(details(page)).toContainText('60 lines');
    await expect(details(page)).toContainText('Added 15 April 2020');
    await slider(page).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(details(page)).toContainText('50 lines');
    await expect(details(page)).toContainText('Last changed 15 April 2020');
    await expect(details(page).getByRole('link')).toHaveAttribute('href', new RegExp(HASHES[4]!));
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');

    await expect(details(page)).toHaveCount(0);
  });

  test('encode odd names and know binary files', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'docs/50% off?.md');
    await expect(details(page)).toContainText('1 line');
    await expect(details(page).getByRole('link')).toHaveAttribute(
      'href',
      `https://github.com/${REPO}/blob/${HASHES[5]}/docs/50%25%20off%3F.md`,
    );
    await visit(page, 'img/logo.png');
    await expect(details(page)).toContainText('Binary file');
  });

  test('close on a click on nothing, and by their button', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/app.js');
    await page.mouse.click(20, 500);
    await expect(details(page)).toHaveCount(0);
    await visit(page, 'lib/app.js');
    await details(page).getByRole('button', { name: 'Close' }).click();

    await expect(details(page)).toHaveCount(0);
  });

  for (const [width, height] of [[1280, 720], [320, 640], [390, 844], [844, 390]] as const) {
    test(`stay in the window and off the timeline at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openCity(page, CITY, ownerWith(TOWN));
      const bar = (await page.locator('.timeline').boundingBox())!;
      const expectInside = async () => {
        await drawn(page);
        const card = (await page.locator('.details-card').boundingBox())!;
        expect(card.x).toBeGreaterThanOrEqual(0);
        expect(card.y).toBeGreaterThanOrEqual(0);
        expect(card.x + card.width).toBeLessThanOrEqual(width);
        expect(card.y + card.height).toBeLessThanOrEqual(bar.y);
      };
      for (const path of ['lib/app.js', 'src/0.js', 'img/logo.png']) {
        await visit(page, path);
        await expectInside();
      }
      await page.keyboard.press('Escape');
      await visit(page, 'src/3.css');
      // Drags the building toward each edge, and beyond some.
      for (const [dx, dy] of [[0.4, 0], [-0.8, 0], [0.4, 0.3], [0, -0.7]] as const) {
        const from = [width / 2, height * 0.45] as const;
        await page.mouse.move(...from);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(from[0] + dx * width, from[1] + dy * height, { steps: 3 });
        await page.mouse.up({ button: 'right' });
        await expectInside();
      }
    });
  }

  test('point at their building while the camera moves', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/app.js');
    await drawn(page);
    const before = (await page.locator('.details-card').boundingBox())!;
    await page.mouse.move(200, 600);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(300, 600, { steps: 4 });
    await page.mouse.up({ button: 'right' });

    // The ground follows the pointer, so the building has moved about as far.
    await expect
      .poll(async () => (await page.locator('.details-card').boundingBox())!.x - before.x)
      .toBeGreaterThan(60);
  });
});

test.describe('details and other open things', () => {
  test('leave Escape to the box for another repo while that has the focus', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/app.js');
    const opener = page.getByRole('button', { name: 'Open another repo' });
    await opener.click();
    await expect(box(page)).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(box(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(details(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details(page)).toHaveCount(0);
  });

  test('leave Escape to the button of that box while it is open', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/app.js');
    const opener = page.getByRole('button', { name: 'Open another repo' });
    await opener.click();
    await page.keyboard.press('Shift+Tab');
    await expect(opener).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(box(page)).toHaveCount(0);
    await expect(details(page)).toBeVisible();
  });

  test('leave Escape to the open list of the search', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/app.js');
    await search(page).fill('src');
    await expect(options(page).first()).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(options(page)).toHaveCount(0);
    await expect(details(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details(page)).toHaveCount(0);
  });

  test('hide while their building is behind the camera', async ({ page }) => {
    // Wide enough for the camera to stand between its near and its far edge.
    const wide = townOf(Array.from({ length: 400 }, (_, i) => [`src/${i}.js`, [0, 100]] as const));
    await openCity(page, CITY, ownerWith(wide));
    await visit(page, 'src/0.js');
    const label = page.locator('.details-card, .details-line').filter({ visible: true });
    await expect(label).toHaveCount(2);
    const zoom = async (by: number) => {
      for (let i = 0; i < 40; i++) await page.mouse.wheel(0, by);
      await drawn(page);
    };

    // Out, and then in on the far edge, next to the card.
    await page.mouse.move(640, 500);
    await zoom(400);
    await page.mouse.move(570, 170);
    await zoom(-400);
    await expect(label).toHaveCount(0);
    await zoom(400);
    await expect(label).toHaveCount(2);
  });
});

test.describe('search', () => {
  test('counts, lights up, and flies to the first match', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await drawn(page);
    const plain = await brightness(page);
    await search(page).fill('LIB/');

    // `lib/gone.py` is not there at the last commit.
    await expect(page.locator('.match-count')).toHaveText('2 matches');
    await expect(options(page)).toHaveText(['lib/again.py', 'lib/app.js']);
    expect(await brightness(page)).toBeLessThan(0.8 * plain);
    await search(page).press('Enter');
    await expect(details(page)).toContainText('lib/again.py');
    await expect(options(page)).toHaveCount(0);

    await search(page).fill('');
    await expect(page.locator('.match-count')).toHaveText('');
    await page.keyboard.press('Escape');
  });

  test('ends the highlight when it is cleared', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    const plain = await brightness(page);
    await search(page).fill('app');
    expect(await brightness(page)).toBeLessThan(0.8 * plain);
    await search(page).press('Escape');

    await expect(search(page)).toHaveValue('');
    await expect(options(page)).toHaveCount(0);
    expect(await brightness(page)).toBeGreaterThan(0.98 * plain);
  });

  test('darkens nothing for a file that is gone, and lights it up when it is back', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    const plain = await brightness(page);
    await search(page).fill('lib/gone');
    await expect(page.locator('.match-count')).toHaveText('No matches');
    expect(await brightness(page)).toBeGreaterThan(0.98 * plain);

    // It is there up to the fourth commit.
    await slider(page).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('.match-count')).toHaveText('1 match');
    expect(await brightness(page)).toBeLessThan(0.8 * plain);
    await page.keyboard.press('End');
    await expect(page.locator('.match-count')).toHaveText('No matches');
    expect(await brightness(page)).toBeGreaterThan(0.98 * plain);
  });

  test('says whether its list is open, also before anything is typed', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await expect(search(page)).toHaveAttribute('aria-expanded', 'false');
    await search(page).fill('.js');
    await expect(search(page)).toHaveAttribute('aria-expanded', 'true');
  });

  test('chooses from the list by keyboard and by mouse', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await search(page).fill('.js');
    await expect(options(page)).toHaveText(['lib/app.js', 'src/0.js', 'src/1.js']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(search(page)).toHaveAttribute('aria-activedescendant', /./);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(options(page).nth(2)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(details(page)).toContainText('src/1.js');

    await search(page).fill('src');
    await options(page).nth(3).click();
    await expect(details(page)).toContainText('src/3.css');
  });

  test('says when nothing matches, and ignores the timeline keys', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await search(page).focus();
    await page.keyboard.type('no such');
    for (const key of ['Space', 'ArrowLeft', 'Home', 'Enter']) await page.keyboard.press(key);

    await expect(page.locator('.match-count')).toHaveText('No matches');
    await expect(search(page)).toHaveValue('no such ');
    await expect(slider(page)).toHaveValue('5');
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    await expect(details(page)).toHaveCount(0);
  });

  test('follows the timeline', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await search(page).fill('lib');
    await expect(page.locator('.match-count')).toHaveText('2 matches');
    await slider(page).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');

    await expect(page.locator('.match-count')).toHaveText('3 matches');
  });
});

test.describe('the legend', () => {
  const rows = (page: Page) => page.getByRole('list', { name: 'Languages' }).getByRole('listitem');

  test('shows six languages, then the rest', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));

    await expect(rows(page)).toHaveText([
      'JavaScript3', 'CSS2', 'Go1', 'HTML1', 'Markdown1', 'Other1',
    ]);
    await page.getByRole('button', { name: '4 more' }).click();
    await expect(rows(page)).toHaveCount(10);
    await page.getByRole('button', { name: 'Show fewer' }).click();
    await expect(rows(page)).toHaveCount(6);
  });

  /** A page with nothing but what is around the canvas, for a test to give its own view. */
  const PAGE_ALONE = `<!doctype html>
<title>Page</title>
<main><div class="above"><canvas></canvas></div></main>
<script type="module">
  import '/src/site/styles.css';
  import { createPage } from '/src/site/ui/page.ts';
  window.createPage = createPage;
</script>`;

  /**
   * Shows commit 1 of the town on a page of its own, where this fails: fitting the city around the
   * words, or changing the words back to the shown commit after that.
   */
  async function showBroken(page: Page, broken: 'fitting' | 'changing back'): Promise<void> {
    await serve(page, { '/page.html': PAGE_ALONE });
    await page.goto(`${DEV_SITE}/page.html`);
    await page.waitForFunction(() => 'createPage' in window);
    await page.evaluate(
      ([history, broken]) => {
        const refit = () => {
          document.querySelector('.above')!.scrollTop = 40;
          if (broken === 'fitting') throw new Error(broken);
          Object.defineProperty(history.commits[1]!, 'time', {
            get() {
              throw new Error(broken);
            },
          });
        };
        const nothing = () => {};
        const actions = {
          openRepo: nothing,
          openFile: nothing,
          setCommit: nothing,
          select: nothing,
          visit: nothing,
          highlight: nothing,
          currentLink: () => '#/',
        };
        const city = {
          history,
          repo: null,
          isToday: false,
          isIncomplete: false,
          replayWouldHelp: false,
          isShareable: true,
          notices: [],
        };
        const made = (window as unknown as { createPage: typeof createPage }).createPage(
          document.querySelector('main')!,
          { roofOnScreen: () => null, refit },
          actions,
        );
        try {
          made.show({ kind: 'city', city, commit: 1, canExplore: true });
        } catch {
          // What is on the page afterward is what counts.
        }
      },
      [TOWN, broken] as const,
    );
  }

  test('comes back with its commit when fitting the city around the words fails', async ({ page }) => {
    await showBroken(page, 'fitting');

    await expect(summary(page)).toHaveText('13 files on 15 February 2020');
    await expect(page.locator('.legend')).not.toHaveAttribute('data-folded');
  });

  test('comes back where it was scrolled when its commit does not', async ({ page }) => {
    // Too low for the words, so that they scroll.
    await page.setViewportSize({ width: 320, height: 300 });
    await showBroken(page, 'changing back');

    await expect(page.locator('.legend')).not.toHaveAttribute('data-folded');
    expect(await page.locator('.above').evaluate((above) => above.scrollTop)).toBe(0);
  });

  test('counts the files of the shown commit', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await slider(page).focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');

    await expect(summary(page)).toHaveText('13 files on 15 February 2020');
    await expect(rows(page).first()).toHaveText('JavaScript3');
    await page.getByRole('button', { name: /more/ }).click();
    await expect(rows(page).filter({ hasText: 'Python' })).toHaveText('Python1');
  });
});

test.describe('links', () => {
  test('share exactly what is seen', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openCity(page, CITY, ownerWith(TOWN));
    await visit(page, 'lib/app.js');
    await page.keyboard.press('Escape');
    await search(page).fill('');
    await slider(page).focus();
    await page.keyboard.press('ArrowLeft');
    await share(page).click();
    await expect(page.getByRole('button', { name: 'Link copied' })).toBeVisible();
    await expect(said(page)).toHaveText('Link copied');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(new RegExp(`/#/octo/town\\?at=${HASHES[4]}&cam=[-\\d.]+(,[-\\d.]+){5}$`));
    // The address follows by itself.
    await expect(page).toHaveURL(link);
    await drawn(page);
    const sent = await colorsAt(page, SAMPLES);

    const other = await context.newPage();
    await openCity(other, link, ownerWith(TOWN));
    await expect(slider(other)).toHaveValue('4');
    await drawn(other);
    const received = await colorsAt(other, SAMPLES);
    const different = sent.filter((rgb, i) => rgb.some((v, c) => Math.abs(v - received[i]![c]!) > 24));
    expect(different.length).toBeLessThan(SAMPLES.length * 0.03);
    await expect(other).toHaveURL(link);
  });

  /** The middle of the window, where nothing but the city is. */
  const SAMPLES = Array.from({ length: 400 }, (_, i) => {
    return [0.3 + (0.4 * (i % 20)) / 20, 0.3 + (0.4 * Math.floor(i / 20)) / 20] as const;
  });

  test('can be copied by hand if the browser does not allow it', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    });
    await openCity(page, CITY, ownerWith(TOWN));
    await share(page).click();
    const field = page.getByRole('textbox', { name: 'Link to this view' });

    await expect(field).toBeFocused();
    const { value, selected } = await field.evaluate((e: HTMLInputElement) => ({
      value: e.value,
      selected: e.value.slice(e.selectionStart!, e.selectionEnd!),
    }));
    expect(value).toMatch(/^http:\/\/localhost:\d+\/#\/octo\/town\?cam=/);
    expect(selected).toBe(value);
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
  });

  test('open at the latest commit, and say so, when theirs is gone', async ({ page }) => {
    await openCity(page, `${CITY}?at=${'9'.repeat(40)}`, ownerWith(TOWN));

    await expect(slider(page)).toHaveValue('5');
    await expect(page.locator('.notices')).toContainText(/commit in this link/);
  });

  test('go back to the previous city', async ({ page }) => {
    const other = { ...TOWN, repo: 'octo/village' };
    await openCity(page, CITY, { ...ownerWith(TOWN), ...ownerWith(other) });
    await page.keyboard.press('ArrowLeft');
    await expect(page).toHaveURL(/at=/);
    await page.getByRole('button', { name: 'Open another repo' }).click();
    await expect(box(page)).toBeFocused();
    await box(page).fill('octo/village');
    await box(page).press('Enter');
    await expect(heading(page)).toHaveText('octo village');
    await expect(slider(page)).toHaveValue('5');
    await page.goBack();

    await expect(heading(page)).toHaveText('octo town');
    await expect(slider(page)).toHaveValue('4');
    await page.getByRole('link', { name: 'Repo City' }).click();
    await expect(heading(page)).toHaveText('Repo City');
    await expect(page.locator('.timeline')).toHaveCount(0);
  });
});

test.describe('history files', () => {
  const FILE = gzipSync(encodeHistory({ ...TOWN, repo: 'priv/ate' }));

  for (const start of ['/', CITY]) {
    test(`open when dropped at ${start}, without any request`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await serve(page, ownerWith(TOWN));
      await page.goto(start);
      await expect(page.locator('main')).toHaveAttribute('data-screen', /home|city/);
      await drawn(page);
      const requests: string[] = [];
      page.on('request', (request) => requests.push(request.url()));
      await drag(page, 'history.json.gz', FILE, 'held');
      await expect(page.getByText('Drop the history file to open it')).toBeVisible();
      await drag(page, 'history.json.gz', FILE, 'dropped');

      await expect(heading(page)).toHaveText('priv ate');
      await expect(page.locator('main')).toHaveAttribute('data-screen', 'city');
      await expect(page.getByText('Drop the history file to open it')).toBeHidden();
      await expect(share(page)).toHaveCount(0);
      await visit(page, 'lib/app.js');
      await expect(details(page).getByRole('link')).toHaveAttribute('href', /com\/priv\/ate\/blob/);
      expect(new URL(page.url()).hash).toBe('');
      // The script of the worker is part of the site, and is the only thing fetched again.
      expect(requests.filter((url) => !url.includes('/assets/layout.worker'))).toEqual([]);
    });
  }

  test('go back to home, which is also what is left of them', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await expect(heading(page)).toHaveText('Repo City');
    await drag(page, 'history.json.gz', FILE, 'dropped');
    await expect(heading(page)).toHaveText('priv ate');
    await expect(page).not.toHaveURL(/#/);

    await page.goBack();
    await expect(heading(page)).toHaveText('Repo City');
    await page.goForward();
    await expect(heading(page)).toHaveText('Repo City');
  });

  test('go back to the city before them, which loads once', async ({ page }) => {
    await openCity(page, CITY, ownerWith(TOWN));
    await drag(page, 'history.json.gz', FILE, 'dropped');
    await expect(heading(page)).toHaveText('priv ate');
    const loads: string[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith(historyUrl(TOWN.repo))) loads.push(r.url());
    });

    await page.goBack();
    await expect(heading(page)).toHaveText('octo town');
    await expect(page.locator('.timeline')).toBeVisible();
    expect(loads).toHaveLength(1);
  });

  test('can be chosen instead, and explain what is wrong with them', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    const picker = page.locator('.home').getByLabel(/choose/i);
    await picker.setInputFiles({ name: 'notes.txt', mimeType: '', buffer: Buffer.from('hello') });
    await expect(summary(page)).toHaveText(/not a Repo City history file/);
    await expect(heading(page)).toHaveText('notes.txt');
    await picker.setInputFiles({ name: 'history.json.gz', mimeType: '', buffer: FILE });

    await expect(heading(page)).toHaveText('priv ate');
  });

  test('show hostile names as plain text, without links', async ({ page }) => {
    const evil = '<img src=x onerror="window.hacked=1">';
    const h = { ...townOf([[`${evil}.js`, [0, 9]], ['../../login', [0, 9]]]), repo: evil };
    await serve(page);
    await page.goto('/');
    await page.locator('.home').getByLabel(/choose/i).setInputFiles({
      name: 'evil.json',
      mimeType: '',
      buffer: Buffer.from(encodeHistory(h)),
    });

    await expect(heading(page)).toHaveText(evil);
    await visit(page, `${evil}.js`);
    await expect(details(page).getByRole('link')).toHaveCount(0);
    expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
    await expect(page.locator('img')).toHaveCount(0);
  });
});

test.describe('small windows', () => {
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [844, 390]] as const) {
    test(`keep everything apart and the city in view at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openCity(page, CITY, ownerWith(TOWN));
      const parts = ['.heading', '.tools', '.legend', '.timeline'];
      const boxes = await Promise.all(
        parts.map(async (part) => ({ part, ...(await page.locator(part).boundingBox())! })),
      );
      for (const a of boxes) {
        expect(a.x, a.part).toBeGreaterThanOrEqual(0);
        expect(a.y, a.part).toBeGreaterThanOrEqual(0);
        expect(a.x + a.width, a.part).toBeLessThanOrEqual(width);
        expect(a.y + a.height, a.part).toBeLessThanOrEqual(height);
        for (const b of boxes.slice(boxes.indexOf(a) + 1)) {
          const isApart =
            a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
          expect(isApart, `${a.part} and ${b.part}`).toBe(true);
        }
      }
      // The middle of the window belongs to the city, and turning it works.
      const middle = await page.evaluate(
        () => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.tagName,
      );
      expect(middle).toBe('CANVAS');
      for (const target of await page.locator('.tools').locator('a, button, input').filter({ visible: true }).all()) {
        expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });
  }

  test('fit home', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await serve(page);
    await page.goto('/');
    const heading = (await page.locator('.heading').boundingBox())!;

    expect(heading.x).toBeGreaterThanOrEqual(0);
    expect(heading.x + heading.width).toBeLessThanOrEqual(320);
    expect(heading.y + heading.height).toBeLessThanOrEqual(640);
  });
});
