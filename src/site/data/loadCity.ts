/// <reference types="vite/client" />
import { HASH_PATTERN, HistoryError, MAX_FILES, type History } from '../../core/history';
import { readHistory } from './readHistory';

/** The tree API gives bytes, not lines. */
const BYTES_PER_LINE = 35;
const GALLERY_FILE_PATTERN = /^[\w.-]+\.json\.gz$/;
/** Enough for any error message GitHub sends. */
const MAX_ERROR_BYTES = 64 * 1024;

type ErrorReason = 'not-found' | 'empty' | 'rate-limited' | 'network';

export type LoadResult =
  | { kind: 'replay'; history: History; source: 'gallery' | 'owner' | 'file' }
  | {
      kind: 'today';
      history: History;
      incomplete: boolean;
      /** More files than a history may hold, so no replay can show them. */
      tooManyFiles?: true;
      notice?: string;
    }
  | { kind: 'error'; reason: ErrorReason; resetAt?: number };

type LoadError = Extract<LoadResult, { kind: 'error' }>;

/** The outcome of looking for a history file in one place. */
type Attempt =
  | { kind: 'found'; history: History }
  | { kind: 'missing' }
  | { kind: 'failed'; notice: string };

interface GalleryEntry {
  readonly repo: string;
  readonly file: string;
}

interface Request {
  readonly owner: string;
  readonly repo: string;
  readonly signal: AbortSignal;
  readonly fetchFn: typeof fetch;
}

/** Keyed by fetch function: once per page in the browser, and separate for each test's fake. */
const galleryIndexes = new WeakMap<typeof fetch, Promise<readonly GalleryEntry[]>>();

/**
 * Finds a repo's history: the gallery, then the owner's `repo-city` branch, then today's file
 * tree. Rejects only if `signal` aborts.
 */
export async function loadCity(
  owner: string,
  repo: string,
  signal: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<LoadResult> {
  signal.throwIfAborted();
  if (!isName(owner) || !isName(repo)) return { kind: 'error', reason: 'not-found' };
  const result = await findCity({ owner, repo, signal, fetchFn });
  signal.throwIfAborted();
  return result;
}

/** Whether an owner or repo name can stand as one segment of a URL path. */
function isName(name: string): boolean {
  if (name === '' || name === '.' || name === '..' || name.includes('/')) return false;
  try {
    encodeURIComponent(name);
    return true;
  } catch {
    // A lone surrogate.
    return false;
  }
}

async function findCity(request: Request): Promise<LoadResult> {
  let source: 'gallery' | 'owner' = 'gallery';
  let attempt = await fromGallery(request);
  if (attempt.kind === 'missing') {
    source = 'owner';
    const url = `https://raw.githubusercontent.com/${repoPath(request)}/repo-city/history.json.gz`;
    attempt = await fromFile(request, url);
  }
  if (attempt.kind === 'found') return { kind: 'replay', source, history: attempt.history };

  const today = await todaysCity(request);
  if (today.kind !== 'today' || attempt.kind !== 'failed') return today;
  return { ...today, notice: attempt.notice };
}

/** Every request made for one city goes through here, so none starts after an abort. */
function send({ signal, fetchFn }: Request, url: string, init?: RequestInit): Promise<Response> {
  signal.throwIfAborted();
  return fetchFn(url, { ...init, signal });
}

function discard(response: Response): void {
  // Nothing is read from this body, so a failure to cancel it changes nothing.
  response.body?.cancel().catch(() => {});
}

function fullName({ owner, repo }: Request): string {
  return `${owner}/${repo}`;
}

function repoPath({ owner, repo }: Request): string {
  return `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

async function fromGallery(request: Request): Promise<Attempt> {
  const { signal, fetchFn } = request;
  const entries = await untilAborted(galleryIndex(fetchFn), signal);
  const name = fullName(request).toLowerCase();
  const entry = entries.find(({ repo }) => repo.toLowerCase() === name);
  if (!entry) return { kind: 'missing' };
  return fromFile(request, `${import.meta.env.BASE_URL}gallery/${entry.file}`);
}

/** The gallery's list, or an empty one if it cannot be read. */
function galleryIndex(fetchFn: typeof fetch): Promise<readonly GalleryEntry[]> {
  let index = galleryIndexes.get(fetchFn);
  if (!index) {
    index = fetchGalleryIndex(fetchFn);
    galleryIndexes.set(fetchFn, index);
  }
  return index.catch(() => {
    galleryIndexes.delete(fetchFn);
    return [];
  });
}

// Takes no signal: the result is shared, so one caller's abort must not fail it for others.
async function fetchGalleryIndex(fetchFn: typeof fetch): Promise<readonly GalleryEntry[]> {
  const response = await fetchFn(`${import.meta.env.BASE_URL}gallery/index.json`);
  if (!response.ok) {
    discard(response);
    throw new Error(`Gallery index returned ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error('Gallery index is not a list');
  return data.filter(isGalleryEntry);
}

function isGalleryEntry(value: unknown): value is GalleryEntry {
  if (!isObject(value)) return false;
  const { repo, file } = value;
  return typeof repo === 'string' && typeof file === 'string' && GALLERY_FILE_PATTERN.test(file);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Stops waiting for `promise` when `signal` aborts, without stopping the work behind it. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function fromFile(request: Request, url: string): Promise<Attempt> {
  try {
    const response = await send(request, url);
    if (!response.ok) {
      discard(response);
      if (response.status === 404) return { kind: 'missing' };
      return { kind: 'failed', notice: noticeFor(undefined) };
    }
    const history = await readHistory(response.body ?? new Blob().stream());
    // Links are built from the name, so the file does not get to choose it.
    return { kind: 'found', history: { ...history, repo: fullName(request) } };
  } catch (error) {
    request.signal.throwIfAborted();
    return { kind: 'failed', notice: noticeFor(error) };
  }
}

/** Why there is no replay, and what to do about it. */
function noticeFor(error: unknown): string {
  const [problem, advice] = problemWith(error);
  return `This repo's history file ${problem}, so this is today's city. ${advice}`;
}

function problemWith(error: unknown): readonly [problem: string, advice: string] {
  if (!(error instanceof HistoryError)) {
    return ['could not be downloaded', 'Reload the page to try again.'];
  }
  switch (error.code) {
    case 'malformed':
      return ['is damaged', 'Its owner can run the Repo City action again to replace it.'];
    case 'newer-version':
      return ['needs a newer version of Repo City', 'Reload the page to get that version.'];
    case 'too-large':
      return ['is too large', 'For a replay, try a smaller repo.'];
  }
}

async function todaysCity(request: Request): Promise<LoadResult> {
  const url = `https://api.github.com/repos/${repoPath(request)}/git/trees/HEAD?recursive=1`;
  try {
    const response = await send(request, url, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!response.ok) return await apiError(response);
    return cityFromTree(await response.json(), fullName(request));
  } catch {
    request.signal.throwIfAborted();
    return { kind: 'error', reason: 'network' };
  }
}

async function apiError(response: Response): Promise<LoadError> {
  const { status, headers } = response;
  // GitHub also answers 403 for repos the visitor may not see. Then only the body can tell.
  const limited =
    status === 429 ||
    (status === 403 &&
      (headers.get('x-ratelimit-remaining') === '0' ||
        headers.has('retry-after') ||
        (await mentionsRateLimit(response))));
  discard(response);

  if (limited) {
    const resetAt = resetTime(headers);
    return { kind: 'error', reason: 'rate-limited', ...(resetAt !== undefined && { resetAt }) };
  }
  if (status === 404 || status === 403) return { kind: 'error', reason: 'not-found' };
  if (status === 409) return { kind: 'error', reason: 'empty' };
  return { kind: 'error', reason: 'network' };
}

/** Whether the start of an error body is JSON whose message names a rate limit. */
async function mentionsRateLimit(response: Response): Promise<boolean> {
  const reader = response.body?.getReader();
  if (!reader) return false;
  try {
    const decoder = new TextDecoder();
    let text = '';
    for (let left = MAX_ERROR_BYTES; left > 0; ) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, left), { stream: true });
      left -= value.length;
    }
    const data: unknown = JSON.parse(text);
    const message = isObject(data) ? data['message'] : undefined;
    return typeof message === 'string' && /rate limit/i.test(message);
  } catch {
    // Unreadable, so nothing says this is a limit. An abort is rethrown by the caller.
    return false;
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** When to try again, in Unix seconds, if the headers say. */
function resetTime(headers: Headers): number | undefined {
  const reset = seconds(headers, 'x-ratelimit-reset');
  const retryAfter = seconds(headers, 'retry-after');
  const retryAt =
    retryAfter === undefined ? undefined : Math.floor(Date.now() / 1000) + retryAfter;
  // A used-up limit lifts at its reset. Any other limit says how long to wait.
  const exhausted = headers.get('x-ratelimit-remaining') === '0';
  return exhausted ? (reset ?? retryAt) : (retryAt ?? reset);
}

function seconds(headers: Headers, name: string): number | undefined {
  const value = headers.get(name);
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const count = Number(value);
  return Number.isSafeInteger(count) ? count : undefined;
}

/** A one-commit history of the files in a tree response. */
function cityFromTree(data: unknown, repo: string): LoadResult {
  if (!isObject(data)) return { kind: 'error', reason: 'network' };
  const { sha, tree, truncated } = data;
  if (typeof sha !== 'string' || !HASH_PATTERN.test(sha) || !Array.isArray(tree)) {
    return { kind: 'error', reason: 'network' };
  }
  const sizes = fileSizes(tree);
  const time = Math.floor(Date.now() / 1000);
  const files = [...sizes].slice(0, MAX_FILES).map(([path, size]) => ({
    path,
    changes: [[0, Math.ceil(size / BYTES_PER_LINE)] as const],
  }));
  return {
    kind: 'today',
    incomplete: truncated === true || sizes.size > MAX_FILES,
    ...(sizes.size > MAX_FILES && { tooManyFiles: true }),
    history: { repo, generatedAt: time, commits: [{ hash: sha, time }], files },
  };
}

/** Sizes by path of the usable files in a tree. The first entry for a path wins. */
function fileSizes(tree: readonly unknown[]): ReadonlyMap<string, number> {
  const sizes = new Map<string, number>();
  for (const entry of tree) {
    if (!isObject(entry) || entry['type'] !== 'blob') continue;
    const { path, size } = entry;
    if (typeof path !== 'string' || path === '' || sizes.has(path)) continue;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) continue;
    sizes.set(path, size);
  }
  return sizes;
}
