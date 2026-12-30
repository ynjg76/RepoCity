import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETED, HistoryError, type History } from '../../src/core/history';
import { createApp, type Actions, type Screen } from '../../src/site/app';
import type { LoadResult } from '../../src/site/data/loadCity';
import type { CameraPose, CityView } from '../../src/site/view/scene';
import { historyOf } from '../core/histories';

const POSE: CameraPose = { position: [1, 2, 3], target: [4, 5, 6] };
const CAM = 'cam=1,2,3,4,5,6';
const hashOf = (commit: number) => commit.toString(16).padStart(40, '0');

/** Five commits. File 0 goes in the last one. */
const historyFor = (repo: string): History => ({
  ...historyOf(5, [
    ['gone.js', [0, 10], [4, DELETED]],
    ['kept.js', [1, 10]],
  ]),
  repo,
});
const replay = (repo: string): LoadResult => ({
  kind: 'replay',
  source: 'owner',
  history: historyFor(repo),
});

/** A promise that the test settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Lets everything that is not waiting for the test finish. */
const settle = () => vi.advanceTimersByTimeAsync(0);

/** The app with stand-ins for GitHub, the 3D view, the page, and the address bar. */
function open(address = '') {
  const loads = new Map<string, ReturnType<typeof deferred<LoadResult>>>();
  const signals = new Map<string, AbortSignal>();
  /** The address of each history entry. */
  const entries = [address];
  let screen: Screen | undefined;
  let actions!: Actions;
  let reportCamera = (_: CameraPose) => {};
  let pick = (_: number | null) => {};
  /** The last repo that `show` was called with, leaving out the empty table. */
  const drawn: string[] = [];

  const view = {
    show: vi.fn(async (h: History) => void drawn.push(h.repo)),
    setCommit: vi.fn(),
    highlight: vi.fn(),
    onPick: (cb) => void (pick = cb),
    focus: vi.fn(),
    roofOnScreen: () => null,
    frame: vi.fn(),
    refit: vi.fn(),
    getCamera: () => POSE,
    setCamera: vi.fn(),
    onCameraChange: (cb) => void (reportCamera = cb),
    dispose: vi.fn(),
  } satisfies CityView;
  const page = {
    show: vi.fn((next: Screen) => void (screen = next)),
    setCommit: vi.fn(),
    select: vi.fn(),
    cameraMoved: vi.fn(),
  };
  const readFile = vi.fn(async (_: Blob) => historyFor('dropped/file'));
  const app = createApp({
    load(owner, repo, signal) {
      const load = deferred<LoadResult>();
      loads.set(`${owner}/${repo}`, load);
      signals.set(`${owner}/${repo}`, signal);
      return load.promise;
    },
    readFile,
    view,
    address: {
      read: () => entries.at(-1)!,
      push: (hash) => void entries.push(hash),
      replace: (hash) => void entries.splice(-1, 1, hash),
    },
    createPage(given) {
      actions = given;
      return page;
    },
  });
  app.followAddress();

  return {
    app,
    actions,
    view,
    page,
    readFile,
    entries,
    drawn,
    signals,
    screen: () => screen!,
    city: () => {
      if (screen?.kind !== 'city') throw new Error(`No city, but ${JSON.stringify(screen)}`);
      return screen;
    },
    openRepo: (repo: string) => {
      const [owner, name] = repo.split('/') as [string, string];
      actions.openRepo({ owner, repo: name });
    },
    async answer(repo: string, result: LoadResult = replay(repo)) {
      loads.get(repo)!.resolve(result);
      await settle();
    },
    async refuse(repo: string, error: unknown) {
      loads.get(repo)!.reject(error);
      await settle();
    },
    async moveCamera() {
      reportCamera(POSE);
      await settle();
    },
    pick: (file: number | null) => pick(file),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('opening', () => {
  it('starts at home without loading anything', async () => {
    const { screen, signals } = open();
    await settle();

    expect(screen()).toEqual({ kind: 'home' });
    expect(signals.size).toBe(0);
  });

  it('shows what is loading, and then the city at its latest commit', async () => {
    const { answer, city, screen, view } = open('#/a/a');
    expect(screen()).toEqual({ kind: 'loading', name: 'a/a' });
    await answer('a/a');

    expect(city()).toMatchObject({ commit: 4, canExplore: true });
    expect(city().city).toMatchObject({
      repo: { owner: 'a', repo: 'a' },
      isToday: false,
      isShareable: true,
      notices: [],
    });
    expect(view.show).toHaveBeenLastCalledWith(historyFor('a/a'));
  });

  it('adds a history entry for another repo, but not for the same one again', async () => {
    const { answer, entries, openRepo } = open();
    openRepo('a/a');
    await answer('a/a');
    openRepo('a/a');
    openRepo('b/b');

    expect(entries).toEqual(['', '#/a/a', '#/b/b']);
  });

  it('ignores a stale load', async () => {
    const { answer, city, drawn, openRepo, signals } = open();
    openRepo('a/a');
    openRepo('b/b');
    expect(signals.get('a/a')!.aborted).toBe(true);
    await answer('b/b');
    await answer('a/a');

    expect(city().city.history.repo).toBe('b/b');
    expect(drawn.at(-1)).toBe('b/b');
    expect(drawn).not.toContain('a/a');
  });

  it('ignores a stale load that answers first, or fails', async () => {
    const { answer, openRepo, refuse, screen } = open();
    openRepo('a/a');
    openRepo('b/b');
    openRepo('c/c');
    await answer('a/a');
    expect(screen()).toEqual({ kind: 'loading', name: 'c/c' });
    await refuse('b/b', new Error('late'));

    expect(screen()).toEqual({ kind: 'loading', name: 'c/c' });
  });

  it('ignores a stale load whose city is still being drawn', async () => {
    const { answer, city, openRepo, view } = open();
    await settle();
    const drawing = deferred<void>();
    openRepo('a/a');
    await settle();
    view.show.mockReturnValueOnce(drawing.promise as Promise<undefined>);
    await answer('a/a');
    openRepo('b/b');
    await answer('b/b');
    drawing.resolve();
    await settle();

    expect(city().city.history.repo).toBe('b/b');
  });

  it('goes home while a repo is loading', async () => {
    const { answer, app, entries, openRepo, screen } = open();
    openRepo('a/a');
    entries.push('#/');
    app.followAddress();
    await answer('a/a');

    expect(screen()).toEqual({ kind: 'home' });
  });

  it('explains an error and keeps the address, so that a reload tries again', async () => {
    const { answer, entries, screen } = open('#/a/a');
    await answer('a/a', { kind: 'error', reason: 'not-found' });

    expect(screen()).toEqual({
      kind: 'error',
      name: 'a/a',
      message: expect.stringMatching(/could not be found, or it is private/),
    });
    expect(entries).toEqual(['#/a/a']);
  });

  it('explains why a city cannot be drawn', async () => {
    const { answer, screen, view } = open('#/a/a');
    await settle();
    view.show.mockRejectedValueOnce(new Error('This repo is too large to draw.'));
    await answer('a/a');

    expect(screen()).toMatchObject({
      kind: 'error',
      message: expect.stringMatching(/^This repo is too large to draw\. .*another repo/),
    });
  });

  it('labels the city of today, and passes on what is wrong with it', async () => {
    const { answer, city } = open('#/a/a');
    const history = { ...historyOf(1, [['a.js', [0, 1]]]), repo: 'a/a' };
    await answer('a/a', { kind: 'today', history, incomplete: true, notice: 'It is damaged.' });

    expect(city().city).toMatchObject({
      isToday: true,
      isIncomplete: true,
      isShareable: true,
      notices: ['It is damaged.'],
    });
  });

  it.each([
    ['there is no history file', {}, true],
    ['a history file failed to load', { notice: 'It is damaged.' }, false],
    ['the repo is too large for one', { tooManyFiles: true as const }, false],
  ])('knows whether replay would help when %s', async (_, extra, replayWouldHelp) => {
    const { answer, city } = open('#/a/a');
    const history = { ...historyOf(1, [['a.js', [0, 1]]]), repo: 'a/a' };
    await answer('a/a', { kind: 'today', history, incomplete: true, ...extra });

    expect(city().city).toMatchObject({ replayWouldHelp });
  });
});

describe('links', () => {
  it('applies the commit and the camera once, after the city is shown', async () => {
    const { answer, city, page, view } = open(`#/a/a?at=${hashOf(2)}&${CAM}`);
    const order: string[] = [];
    view.show.mockImplementation(async (h) => void order.push(`show ${h.repo}`));
    view.setCommit.mockImplementation(() => order.push('commit'));
    view.setCamera.mockImplementation(() => order.push('camera'));
    await answer('a/a');
    await vi.advanceTimersByTimeAsync(5000);

    expect(order).toEqual(['show a/a', 'commit', 'camera']);
    expect(view.setCommit).toHaveBeenCalledWith(2);
    expect(view.setCamera).toHaveBeenCalledWith(POSE);
    expect(city().commit).toBe(2);
    expect(page.setCommit).not.toHaveBeenCalled();
  });

  it('opens at the latest commit when the linked one is gone', async () => {
    const { answer, city, view } = open(`#/a/a?at=${'f'.repeat(40)}`);
    await answer('a/a');

    expect(city().commit).toBe(4);
    expect(city().city.notices).toEqual([expect.stringMatching(/commit in this link/)]);
    expect(view.setCommit).not.toHaveBeenCalled();
  });

  it('finds a commit in any case, and the last of two with the same hash', async () => {
    const { answer, city } = open(`#/a/a?at=${'AB'.repeat(20)}`);
    const h = historyFor('a/a');
    const commits = h.commits.map((c, i) => (i === 1 || i === 3 ? { ...c, hash: 'ab'.repeat(20) } : c));
    await answer('a/a', { kind: 'replay', source: 'owner', history: { ...h, commits } });

    expect(city().commit).toBe(3);
  });

  it('updates the address 300 ms after things settle', async () => {
    const { actions, answer, entries, moveCamera } = open('#/a/a');
    await answer('a/a');
    await vi.advanceTimersByTimeAsync(1000);
    expect(entries).toEqual(['#/a/a']);

    actions.setCommit(3);
    await vi.advanceTimersByTimeAsync(200);
    await moveCamera();
    await vi.advanceTimersByTimeAsync(299);
    expect(entries).toEqual(['#/a/a']);
    await vi.advanceTimersByTimeAsync(1);
    expect(entries).toEqual([`#/a/a?at=${hashOf(3)}&${CAM}`]);
  });

  it('leaves out the latest commit', async () => {
    const { actions, answer, entries } = open(`#/a/a?at=${hashOf(3)}`);
    await answer('a/a');
    actions.setCommit(4);
    await vi.advanceTimersByTimeAsync(300);

    expect(entries).toEqual([`#/a/a?${CAM}`]);
  });

  it('never writes the address of a city that was left', async () => {
    const { answer, entries, moveCamera, openRepo } = open('#/a/a');
    await answer('a/a');
    await moveCamera();
    openRepo('b/b');
    await moveCamera();
    await vi.advanceTimersByTimeAsync(1000);

    expect(entries).toEqual(['#/a/a', '#/b/b']);
  });

  it('gives a full link at any time', async () => {
    const { actions, answer } = open('#/a/a');
    await answer('a/a');
    expect(actions.currentLink()).toBe(`#/a/a?${CAM}`);
    actions.setCommit(1);
    expect(actions.currentLink()).toBe(`#/a/a?at=${hashOf(1)}&${CAM}`);
  });

  it('goes back to the previous city as it was left', async () => {
    const { actions, answer, app, city, entries, openRepo } = open('#/a/a');
    await answer('a/a');
    actions.setCommit(2);
    await vi.advanceTimersByTimeAsync(300);
    openRepo('b/b');
    await answer('b/b');
    entries.pop();
    app.followAddress();
    await answer('a/a');

    expect(city()).toMatchObject({ commit: 2, city: { history: { repo: 'a/a' } } });
  });
});

describe('files', () => {
  const file = (name = 'history.json.gz') => new File(['x'], name);

  it('opens a file without a link or a load', async () => {
    const { actions, answer, city, entries, moveCamera, signals } = open('#/a/a');
    await answer('a/a');
    actions.openFile(file());
    await settle();
    await moveCamera();
    await vi.advanceTimersByTimeAsync(1000);

    expect(city().city).toMatchObject({
      repo: { owner: 'dropped', repo: 'file' },
      isShareable: false,
      isToday: false,
    });
    expect(entries).toEqual(['#/a/a', '']);
    expect([...signals.keys()]).toEqual(['a/a']);
  });

  it('adds one history entry even when the address is already empty, so that Back returns', () => {
    const { actions, entries } = open();
    actions.openFile(file());

    expect(entries).toEqual(['', '']);
  });

  it.each(['no repo', '../..', 'a/b/c'])('builds no links from the name %j', async (repo) => {
    const { actions, city, readFile } = open();
    readFile.mockResolvedValueOnce(historyFor(repo));
    actions.openFile(file());
    await settle();

    expect(city().city).toMatchObject({ repo: null, history: { repo } });
  });

  it('explains what is wrong with a file', async () => {
    const { actions, readFile, screen } = open();
    readFile.mockRejectedValueOnce(new HistoryError('newer-version', 'x'));
    actions.openFile(file('new.json.gz'));
    await settle();

    expect(screen()).toEqual({
      kind: 'error',
      name: 'new.json.gz',
      message: expect.stringMatching(/newer version of Repo City/),
    });
  });

  it('loses to a repo opened while it was read', async () => {
    const { actions, answer, city, openRepo, readFile } = open();
    const reading = deferred<History>();
    readFile.mockReturnValueOnce(reading.promise);
    actions.openFile(file());
    openRepo('a/a');
    await answer('a/a');
    reading.resolve(historyFor('dropped/file'));
    await settle();

    expect(city().city.history.repo).toBe('a/a');
  });
});

describe('exploring', () => {
  async function openCity() {
    const opened = open('#/a/a');
    await opened.answer('a/a');
    return opened;
  }

  it('moves the city and the page to a commit', async () => {
    const { actions, page, view } = await openCity();
    actions.setCommit(2);

    expect(view.setCommit).toHaveBeenCalledWith(2);
    expect(page.setCommit).toHaveBeenCalledWith(2);
  });

  it('selects the clicked building, and nothing on a click beside it', async () => {
    const { page, pick } = await openCity();
    pick(1);
    expect(page.select).toHaveBeenLastCalledWith(1);
    pick(null);
    expect(page.select).toHaveBeenLastCalledWith(null);
  });

  it('closes the label when its file is gone', async () => {
    const { actions, page, pick } = await openCity();
    actions.setCommit(3);
    pick(0);
    actions.setCommit(2);
    expect(page.select).toHaveBeenCalledTimes(1);
    actions.setCommit(4);

    expect(page.select).toHaveBeenLastCalledWith(null);
  });

  it('selects no file that does not exist at the commit', async () => {
    const { actions, page } = await openCity();
    actions.select(0);
    actions.select(99);

    expect(page.select).not.toHaveBeenCalled();
  });

  it('flies to a file and selects it', async () => {
    const { actions, page, view } = await openCity();
    actions.visit(1);

    expect(view.focus).toHaveBeenCalledWith(1);
    expect(page.select).toHaveBeenCalledWith(1);
  });

  it('ignores clicks where there is no city', () => {
    const { page, pick } = open();
    pick(0);

    expect(page.select).not.toHaveBeenCalled();
  });

  it('puts the controls away when the drawing stops, and never brings them back', async () => {
    const { answer, app, city, openRepo, page, pick } = await openCity();
    app.stopDrawing();
    expect(city()).toMatchObject({ canExplore: false });
    pick(1);
    expect(page.select).not.toHaveBeenCalled();
    openRepo('b/b');
    await answer('b/b');

    expect(city()).toMatchObject({ canExplore: false, city: { history: { repo: 'b/b' } } });
  });

  it('still opens the page when the drawing stops during a load', async () => {
    const { answer, app, city, view } = open('#/a/a');
    await settle();
    view.show.mockRejectedValueOnce(new DOMException('gone', 'AbortError'));
    app.stopDrawing();
    await answer('a/a');

    expect(city()).toMatchObject({ canExplore: false });
  });
});
