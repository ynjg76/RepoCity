/**
 * Builds the gallery that the site serves: `npm run gallery`. Each repo of gallery.json is cloned,
 * its history extracted, and checked to be one that the site can draw.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { splitEras } from '../src/core/eras';
import { DELETED, encodeHistory, type History } from '../src/core/history';
import { layoutEra } from '../src/core/layout';
import { isRepoName } from '../src/extractor/cli';
import { extractHistory } from '../src/extractor/extract';
import type { GalleryEntry } from '../src/site/data/gallery';
import { readHistory } from '../src/site/data/readHistory';
import { countOf } from '../src/site/words';
import { githubUrl, onInterrupt, withClone } from './clone';

/** Each clone takes room on the disk until its history is read. */
const CLONES_AT_ONCE = 2;

export interface GalleryOptions {
  readonly repos: readonly string[];
  readonly outDir: string;
  /** Where the gallery is put together: on the same disk as `outDir`, and not inside what is served. */
  readonly workDir: string;
  /** Where to clone a repo from. */
  readonly urlOf: (repo: string) => string;
  readonly log: (line: string) => void;
  /** How long one clone may take. */
  readonly cloneLimitMs?: number | undefined;
}

/** The repos that gallery.json names. Throws unless every one is safe to clone and to store. */
export function parseGalleryList(json: string): readonly string[] {
  const list: unknown = JSON.parse(json);
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('gallery.json must be a list of owner/repo names');
  }
  const files = new Set<string>();
  return list.map((repo: unknown) => {
    if (typeof repo !== 'string' || !isRepoName(repo)) {
      throw new Error(`Not an owner/repo name in gallery.json: ${JSON.stringify(repo)}`);
    }
    // Without regard to case, as some file systems have it.
    const file = fileNameOf(repo).toLowerCase();
    if (files.has(file)) {
      throw new Error(`Listed twice in gallery.json, or with the file name of another: ${repo}`);
    }
    files.add(file);
    return repo;
  });
}

function fileNameOf(repo: string): string {
  return `${repo.replace('/', '--')}.json.gz`;
}

/**
 * The history as the file to serve. Throws if the site would refuse to read the file, or to draw
 * any of its eras.
 */
export async function checkShowable(history: History): Promise<Uint8Array> {
  const data = gzipSync(encodeHistory(history));
  const read = await readHistory(new Blob([new Uint8Array(data)]).stream());
  for (const era of splitEras(read)) layoutEra(read, era);
  return data;
}

/** Works on at most `limit` items at once. The results are in the order of the items. */
export async function eachWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<readonly R[]> {
  const results = new Array<R>(items.length);
  // Shared by the workers, so that each item is taken once.
  const queue = items.entries();
  const worker = async () => {
    for (const [at, item] of queue) results[at] = await work(item);
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

async function buildRepo(
  repo: string,
  folder: string,
  { urlOf, log, cloneLimitMs }: GalleryOptions,
): Promise<GalleryEntry> {
  const started = performance.now();
  const read = (clone: string) => extractHistory(clone, repo);
  const history = await withClone(urlOf(repo), read, cloneLimitMs);
  const data = await checkShowable(history);
  const file = fileNameOf(repo);
  await writeFile(join(folder, file), data);

  const commits = history.commits.length;
  const files = history.files.filter(({ changes }) => changes.at(-1)![1] !== DELETED).length;
  const size = `${Math.ceil(data.length / 1024)} KB`;
  const seconds = `${((performance.now() - started) / 1000).toFixed(1)} s`;
  log(`${repo}: ${countOf(commits, 'commit')}, ${countOf(files, 'file')}, ${size}, ${seconds}`);
  return { repo, file, commits, files };
}

/** `undefined` for a repo that cannot be built, which must not keep the others out. */
async function buildOrReport(repo: string, folder: string, options: GalleryOptions) {
  try {
    return await buildRepo(repo, folder, options);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    options.log(`${repo}: failed: ${reason.trim().replace(/\s*[\r\n]\s*/g, ' ')}`);
    return undefined;
  }
}

/** Builds the gallery and returns the exit code: 1 only if no repo could be built. */
export async function buildGallery(options: GalleryOptions): Promise<number> {
  const { repos, outDir, workDir, log } = options;
  mkdirSync(dirname(outDir), { recursive: true });
  mkdirSync(workDir, { recursive: true });
  // Where the old gallery waits while the new one takes its place.
  const old = join(workDir, 'old');
  finishSwap(outDir, old);
  // Built to one side, so that a crash never leaves a half-built gallery in its place.
  const folder = mkdtempSync(join(workDir, 'gallery-'));
  const remove = () => rmSync(folder, { recursive: true, force: true });
  const forget = onInterrupt(remove);
  try {
    const built = await eachWithLimit(repos, CLONES_AT_ONCE, (repo) =>
      buildOrReport(repo, folder, options),
    );
    const entries = built.filter((entry) => entry !== undefined);
    if (entries.length === 0) {
      log('No repo could be built, so the gallery is left as it was.');
      return 1;
    }
    await writeFile(join(folder, 'index.json'), `${JSON.stringify(entries)}\n`);
    // A temporary folder is private, and a web server has to read this one.
    chmodSync(folder, 0o755);
    replaceFolder(folder, outDir, old);
    return 0;
  } finally {
    remove();
    forget();
  }
}

/** Sets right a swap that was killed between its two steps. */
function finishSwap(to: string, old: string): void {
  if (!existsSync(old)) return;
  if (existsSync(to)) rmSync(old, { recursive: true, force: true });
  else renameSync(old, to);
}

/** Puts `from` where `to` is, by way of `old`. The old folder stays if the new one cannot move. */
export function replaceFolder(from: string, to: string, old: string): void {
  const hadOne = existsSync(to);
  if (hadOne) renameSync(to, old);
  try {
    renameSync(from, to);
  } catch (error) {
    if (hadOne) renameSync(old, to);
    throw error;
  }
  rmSync(old, { recursive: true, force: true });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = join(import.meta.dirname, '..');
  process.exitCode = await buildGallery({
    repos: parseGalleryList(await readFile(join(root, 'gallery.json'), 'utf8')),
    outDir: join(root, 'public', 'gallery'),
    workDir: join(root, '.gallery-work'),
    urlOf: githubUrl,
    log: (line) => console.log(line),
  });
}
