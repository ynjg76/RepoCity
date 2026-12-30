import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeHistory, encodeHistory, MAX_FILES, type History } from '../../../src/core/history';
import { loadCity } from '../../../src/site/data/loadCity';

const INDEX = '/gallery/index.json';
const GALLERY_FILE = '/gallery/o-r.json.gz';
const OWNER_FILE = 'https://raw.githubusercontent.com/o/r/repo-city/history.json.gz';
const TREE = 'https://api.github.com/repos/o/r/git/trees/HEAD?recursive=1';
const SHA = 'b'.repeat(40);

const stored: History = {
  repo: 'someone/else',
  generatedAt: 5,
  commits: [{ hash: 'a'.repeat(40), time: 1 }],
  files: [{ path: 'a.ts', changes: [[0, 3]] }],
};

type Route = () => Response | Promise<Response>;

/** Answers from `routes`; anything else is a 404. */
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return routes[url]?.() ?? new Response('missing', { status: 404 });
  }) as typeof fetch;
  return { fetchFn, calls, urls: () => calls.map((call) => call.url) };
}

const json = (value: unknown, init?: ResponseInit): Route => () =>
  new Response(JSON.stringify(value), init);
const file = (text: string): Route => () => new Response(new Uint8Array(gzipSync(text)));
const status = (code: number, headers?: Record<string, string>): Route => () =>
  new Response('no', { status: code, headers });
const offline: Route = () => Promise.reject(new TypeError('Failed to fetch'));

const goodFile = file(encodeHistory(stored));
const index = json([{ repo: 'O/R', file: 'o-r.json.gz', commits: 1, files: 1 }]);
const blob = (path: string, size: number) => ({ path, type: 'blob', size });
const tree = json({ sha: SHA, tree: [blob('a.ts', 70)], truncated: false });

const load = (fetchFn: typeof fetch, signal = new AbortController().signal) =>
  loadCity('o', 'r', signal, fetchFn);

afterEach(() => vi.useRealTimers());

describe('loadCity source order', () => {
  it('uses the gallery without asking GitHub, matching names in any case', async () => {
    const fake = fakeFetch({ [INDEX]: index, [GALLERY_FILE]: goodFile });

    const result = await load(fake.fetchFn);

    expect(result).toEqual({
      kind: 'replay',
      source: 'gallery',
      history: { ...stored, repo: 'o/r' },
    });
    expect(fake.urls()).toEqual([INDEX, GALLERY_FILE]);
  });

  it('tries the owner file on a gallery miss', async () => {
    const fake = fakeFetch({ [INDEX]: json([]), [OWNER_FILE]: goodFile });

    const result = await load(fake.fetchFn);

    expect(result).toMatchObject({ kind: 'replay', source: 'owner', history: { repo: 'o/r' } });
    expect(fake.urls()).toEqual([INDEX, OWNER_FILE]);
  });

  it('tries the file tree when the owner has no file', async () => {
    const fake = fakeFetch({ [TREE]: tree });

    const result = await load(fake.fetchFn);

    expect(result).toMatchObject({ kind: 'today', incomplete: false });
    expect(result).not.toHaveProperty('notice');
    expect(fake.urls()).toEqual([INDEX, OWNER_FILE, TREE]);
    expect(new Headers(fake.calls[2]?.init?.headers).get('Accept')).toBe(
      'application/vnd.github+json',
    );
  });

  it('tries the owner file when the listed gallery file is gone', async () => {
    const fake = fakeFetch({ [INDEX]: index, [OWNER_FILE]: goodFile });

    await expect(load(fake.fetchFn)).resolves.toMatchObject({ source: 'owner' });
  });

  it('encodes owner and repo', async () => {
    const fake = fakeFetch({});

    await loadCity('a b', 'c?d#e', new AbortController().signal, fake.fetchFn);

    expect(fake.urls().slice(1)).toEqual([
      'https://raw.githubusercontent.com/a%20b/c%3Fd%23e/repo-city/history.json.gz',
      'https://api.github.com/repos/a%20b/c%3Fd%23e/git/trees/HEAD?recursive=1',
    ]);
  });

  it.each(['', '.', '..', 'a/b', '\ud800'])(
    'reports not-found without a request for the name %j',
    async (name) => {
      const fake = fakeFetch({ [TREE]: tree });
      const signal = new AbortController().signal;
      const notFound = { kind: 'error', reason: 'not-found' };

      await expect(loadCity(name, 'r', signal, fake.fetchFn)).resolves.toEqual(notFound);
      await expect(loadCity('o', name, signal, fake.fetchFn)).resolves.toEqual(notFound);
      expect(fake.urls()).toEqual([]);
    },
  );
});

describe('gallery index', () => {
  it('is fetched once', async () => {
    const fake = fakeFetch({ [INDEX]: index, [GALLERY_FILE]: goodFile });

    await Promise.all([load(fake.fetchFn), load(fake.fetchFn)]);
    await load(fake.fetchFn);

    expect(fake.urls().filter((url) => url === INDEX)).toHaveLength(1);
  });

  it('is fetched again after a failure', async () => {
    let attempts = 0;
    const fake = fakeFetch({
      [INDEX]: () => (++attempts === 1 ? offline() : index()),
      [GALLERY_FILE]: goodFile,
      [TREE]: tree,
    });

    await expect(load(fake.fetchFn)).resolves.toMatchObject({ kind: 'today' });
    await expect(load(fake.fetchFn)).resolves.toMatchObject({ source: 'gallery' });
  });

  it.each<[string, Route]>([
    ['not JSON', () => new Response('<html>')],
    ['not a list', json({ repo: 'o/r' })],
    ['a server error', status(500)],
    ['bad entries', json([null, 3, { repo: 'o/r' }, { repo: 1, file: 'x.json.gz' }])],
    ['a path outside the gallery', json([{ repo: 'o/r', file: '../o-r.json.gz' }])],
    ['a full URL', json([{ repo: 'o/r', file: 'https://evil.test/x.json.gz' }])],
  ])('counts as empty when it is %s', async (_name, route) => {
    const fake = fakeFetch({ [INDEX]: route, [TREE]: tree });

    const result = await load(fake.fetchFn);

    expect(result).toMatchObject({ kind: 'today' });
    expect(result).not.toHaveProperty('notice');
    expect(fake.urls()).toEqual([INDEX, OWNER_FILE, TREE]);
  });
});

describe("today's city", () => {
  it("builds today's city", async () => {
    vi.useFakeTimers({ now: 1_700_000_000_500, toFake: ['Date'] });
    const fake = fakeFetch({
      [TREE]: json({
        sha: SHA,
        truncated: false,
        tree: [
          { path: 'src', type: 'tree' },
          { path: 'vendor', type: 'commit' },
          blob('src/big.ts', 3500),
          blob('empty', 0),
          blob('__proto__', 36),
        ],
      }),
    });

    const result = await load(fake.fetchFn);

    expect(result).toEqual({
      kind: 'today',
      incomplete: false,
      history: {
        repo: 'o/r',
        generatedAt: 1_700_000_000,
        commits: [{ hash: SHA, time: 1_700_000_000 }],
        files: [
          { path: 'src/big.ts', changes: [[0, 100]] },
          { path: 'empty', changes: [[0, 0]] },
          { path: '__proto__', changes: [[0, 2]] },
        ],
      },
    });
  });

  it('skips entries that do not fit', async () => {
    const fake = fakeFetch({
      [TREE]: json({
        sha: SHA,
        tree: [
          null,
          'blob',
          blob('', 1),
          { type: 'blob', size: 1 },
          { path: 7, type: 'blob', size: 1 },
          { path: 'no-size', type: 'blob' },
          blob('negative', -1),
          blob('fraction', 1.5),
          { path: 'text-size', type: 'blob', size: '10' },
          blob('ok', 35),
          blob('ok', 70),
        ],
      }),
    });

    const result = await load(fake.fetchFn);

    if (result.kind !== 'today') throw new Error(result.kind);
    expect(result.history.files).toEqual([{ path: 'ok', changes: [[0, 1]] }]);
    expect(decodeHistory(encodeHistory(result.history))).toEqual(result.history);
  });

  it('reports an incomplete tree', async () => {
    const fake = fakeFetch({ [TREE]: json({ sha: SHA, tree: [], truncated: true }) });

    const result = await load(fake.fetchFn);
    expect(result).toMatchObject({ incomplete: true });
    expect(result).not.toHaveProperty('tooManyFiles');
  });

  it('reports a tree with more files than a history may hold', async () => {
    const files = Array.from({ length: MAX_FILES + 1 }, (_, i) => blob(`${i}`, 1));
    const fake = fakeFetch({ [TREE]: json({ sha: SHA, tree: files, truncated: false }) });

    await expect(load(fake.fetchFn)).resolves.toMatchObject({ incomplete: true, tooManyFiles: true });
  });

  it.each<[string, Route]>([
    ['not JSON', () => new Response('<html>')],
    ['null', json(null)],
    ['missing its tree', json({ sha: SHA })],
    ['carrying a bad hash', json({ sha: 'nope', tree: [] })],
    ['a server error', status(500)],
  ])('reports a network error for a response that is %s', async (_name, route) => {
    const fake = fakeFetch({ [TREE]: route });

    await expect(load(fake.fetchFn)).resolves.toEqual({ kind: 'error', reason: 'network' });
  });
});

describe('falls back when a history file is bad', () => {
  const damaged =
    "This repo's history file is damaged, so this is today's city. Its owner can run the Repo City action again to replace it.";
  const newer =
    "This repo's history file needs a newer version of Repo City, so this is today's city. Reload the page to get that version.";
  const large =
    "This repo's history file is too large, so this is today's city. For a replay, try a smaller repo.";
  const unavailable =
    "This repo's history file could not be downloaded, so this is today's city. Reload the page to try again.";
  const tooManyFiles = JSON.stringify({
    v: 1,
    repo: 'o/r',
    generatedAt: 1,
    commits: [[SHA, 1]],
    files: Array.from({ length: 200_001 }, () => 0),
  });

  it.each<[string, Route, string]>([
    ['damaged', file('not json'), damaged],
    ['newer', file('{"v":2}'), newer],
    ['too large', file(tooManyFiles), large],
    ['behind a server error', status(500), unavailable],
    ['unreachable', offline, unavailable],
  ])('when the owner file is %s', async (_name, route, notice) => {
    const fake = fakeFetch({ [OWNER_FILE]: route, [TREE]: tree });

    await expect(load(fake.fetchFn)).resolves.toMatchObject({ kind: 'today', notice });
  });

  it('goes straight to today when the gallery file is bad', async () => {
    const fake = fakeFetch({ [INDEX]: index, [GALLERY_FILE]: file('{'), [TREE]: tree });

    await expect(load(fake.fetchFn)).resolves.toMatchObject({ kind: 'today', notice: damaged });
    expect(fake.urls()).toEqual([INDEX, GALLERY_FILE, TREE]);
  });

  it("returns today's error when that fails too", async () => {
    const fake = fakeFetch({ [OWNER_FILE]: file('{'), [TREE]: status(404) });

    await expect(load(fake.fetchFn)).resolves.toEqual({ kind: 'error', reason: 'not-found' });
  });
});

describe('maps errors', () => {
  const error = async (route: Route) => load(fakeFetch({ [TREE]: route }).fetchFn);

  it.each<[number, string]>([
    [404, 'not-found'],
    [403, 'not-found'],
    [409, 'empty'],
  ])('maps %i to %s', async (code, reason) => {
    await expect(error(status(code))).resolves.toEqual({ kind: 'error', reason });
  });

  it.each([403, 429])('reads the reset time from a %i rate limit', async (code) => {
    const headers = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' };

    await expect(error(status(code, headers))).resolves.toEqual({
      kind: 'error',
      reason: 'rate-limited',
      resetAt: 1_700_000_000,
    });
  });

  it('counts retry-after from now', async () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    const headers = {
      'retry-after': '60',
      'x-ratelimit-remaining': '12',
      'x-ratelimit-reset': '9999',
    };

    await expect(error(status(403, headers))).resolves.toMatchObject({ resetAt: 1060 });
  });

  it('reports a rate limit with no reset time', async () => {
    await expect(error(status(429))).resolves.toEqual({ kind: 'error', reason: 'rate-limited' });
  });

  it.each<[string, Record<string, string>, number | undefined]>([
    ['retry-after when the reset is missing', { 'retry-after': '60' }, 1060],
    ['retry-after when the reset is invalid', { 'x-ratelimit-reset': 'soon', 'retry-after': '60' }, 1060],
    ['the reset when retry-after is invalid', { 'x-ratelimit-reset': '1700', 'retry-after': '-1' }, 1700],
    ['no time when a number is unsafe', { 'x-ratelimit-reset': '9'.repeat(20) }, undefined],
    ['no time when a number overflows', { 'retry-after': '9'.repeat(400) }, undefined],
  ])('with the limit used up, takes %s', async (_name, headers, resetAt) => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    const exhausted = { 'x-ratelimit-remaining': '0', ...headers };

    await expect(error(status(403, exhausted))).resolves.toStrictEqual({
      kind: 'error',
      reason: 'rate-limited',
      ...(resetAt !== undefined && { resetAt }),
    });
  });

  it.each(['API rate limit exceeded', 'You have exceeded a secondary RATE LIMIT.'])(
    'reads a rate limit from the message %j',
    async (message) => {
      await expect(error(json({ message }, { status: 403 }))).resolves.toEqual({
        kind: 'error',
        reason: 'rate-limited',
      });
    },
  );

  it.each<[string, Route]>([
    ['another message', json({ message: 'Resource not accessible' }, { status: 403 })],
    ['a message that is not text', json({ message: ['rate limit'] }, { status: 403 })],
    ['not an object', json('rate limit', { status: 403 })],
    ['empty', () => new Response(null, { status: 403 })],
    [
      'broken',
      () =>
        new Response(new ReadableStream({ pull: (c) => c.error(new Error('cut off')) }), {
          status: 403,
        }),
    ],
  ])('treats a 403 whose body is %s as not-found', async (_name, route) => {
    await expect(error(route)).resolves.toEqual({ kind: 'error', reason: 'not-found' });
  });

  it('reads at most 64 KB of a 403 body and cancels the rest', async () => {
    let pulled = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1024;
          controller.enqueue(new Uint8Array(1024).fill(32));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );

    const result = await error(() => new Response(endless, { status: 403 }));

    expect(result).toEqual({ kind: 'error', reason: 'not-found' });
    expect(pulled).toBe(64 * 1024);
    expect(cancelled).toBe(true);
  });

  it('maps a rejected fetch to network', async () => {
    await expect(error(offline)).resolves.toEqual({ kind: 'error', reason: 'network' });
  });
});

describe('abort and unread bodies', () => {
  it.each([
    ['the index', INDEX, [INDEX]],
    ['the gallery file', GALLERY_FILE, [INDEX, GALLERY_FILE]],
    ['the tree', TREE, [INDEX, GALLERY_FILE, OWNER_FILE, TREE]],
  ])('rethrows an abort during %s and starts nothing more', async (_name, at, expected) => {
    const controller = new AbortController();
    const abort: Route = () => {
      controller.abort();
      return Promise.reject(controller.signal.reason);
    };
    const fake = fakeFetch({ [INDEX]: index, [at]: abort });

    await expect(load(fake.fetchFn, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fake.urls()).toEqual(expected);
  });

  it.each<[string, string, number, string[]]>([
    ['the owner file', OWNER_FILE, 200, [INDEX, OWNER_FILE]],
    ['the tree', TREE, 200, [INDEX, OWNER_FILE, TREE]],
    ['a 403', TREE, 403, [INDEX, OWNER_FILE, TREE]],
  ])('rethrows an abort while the body of %s is read', async (_name, at, code, expected) => {
    const controller = new AbortController();
    let pulls = 0;
    // The first pull delivers the start of the body; the abort arrives before the rest.
    const body = new ReadableStream<Uint8Array>(
      {
        pull(stream) {
          if (++pulls === 1) return stream.enqueue(new TextEncoder().encode('{"'));
          controller.abort();
          stream.error(controller.signal.reason);
        },
      },
      { highWaterMark: 0 },
    );
    const fake = fakeFetch({ [at]: () => new Response(body, { status: code }) });

    await expect(load(fake.fetchFn, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(pulls).toBe(2);
    expect(fake.urls()).toEqual(expected);
  });

  it('does not wait for the shared index after an abort', async () => {
    const controller = new AbortController();
    const fake = fakeFetch({ [INDEX]: () => new Promise<Response>(() => {}) });

    const loading = load(fake.fetchFn, controller.signal);
    controller.abort();

    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    expect(fake.urls()).toEqual([INDEX]);
  });

  it('makes no request when already aborted', async () => {
    const fake = fakeFetch({});

    await expect(load(fake.fetchFn, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fake.urls()).toEqual([]);
  });

  it('cancels the bodies of responses it does not read', async () => {
    const cancelled: number[] = [];
    const unread =
      (code: number): Route =>
      () =>
        new Response(new ReadableStream({ cancel: () => void cancelled.push(code) }), {
          status: code,
        });
    const fake = fakeFetch({ [INDEX]: unread(503), [OWNER_FILE]: unread(500), [TREE]: unread(409) });

    await load(fake.fetchFn);

    expect(cancelled).toEqual([503, 500, 409]);
  });
});
