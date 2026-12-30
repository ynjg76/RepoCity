import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  buildGallery,
  checkShowable,
  eachWithLimit,
  parseGalleryList,
  replaceFolder,
} from '../../scripts/build-gallery';
import { decodeHistory } from '../../src/core/history';
import { historyOf } from '../core/histories';
import { commit, git, init, lines, root, useTempRepo, write } from '../extractor/gitRepo';
import { silentServer } from './silentServer';

useTempRepo();

/** Two commits: the second removes one of the two files. */
function seed(): string {
  write('a.js', lines(3));
  write('old.js', lines(1));
  commit('first');
  git('rm', '-q', 'old.js');
  commit('second');
  return pathToFileURL(join(root, 'repo')).href;
}

async function build(
  repos: readonly string[],
  urls: Readonly<Record<string, string>>,
  cloneLimitMs?: number,
) {
  const outDir = join(root, 'public', 'gallery');
  const printed: string[] = [];
  const code = await buildGallery({
    repos,
    outDir,
    workDir: join(root, 'work'),
    cloneLimitMs,
    urlOf: (repo) => urls[repo] ?? pathToFileURL(join(root, 'no-such-repo')).href,
    log: (line) => void printed.push(line),
  });
  const read = (file: string) => readFileSync(join(outDir, file));
  const index = (): unknown => JSON.parse(read('index.json').toString());
  return { code, printed, outDir, read, index };
}

/** A folder of its own for the clones, to see what is left in it. */
function cloneFolder(): string {
  const folder = join(root, 'tmp');
  mkdirSync(folder);
  vi.stubEnv('TMPDIR', folder);
  return folder;
}

describe('buildGallery', () => {
  it('lists each built repo, in the order given', async () => {
    const url = seed();

    const { code, index, read, printed } = await build(['b/two', 'A/one'], {
      'b/two': url,
      'A/one': url,
    });

    expect(code).toBe(0);
    expect(index()).toEqual([
      { repo: 'b/two', file: 'b--two.json.gz', commits: 2, files: 1 },
      { repo: 'A/one', file: 'A--one.json.gz', commits: 2, files: 1 },
    ]);
    const history = decodeHistory(gunzipSync(read('A--one.json.gz')).toString());
    expect(history.repo).toBe('A/one');
    expect(history.files.map((file) => file.path)).toEqual(['a.js', 'old.js']);
    expect(printed).toEqual([
      expect.stringMatching(/^(b\/two|A\/one): 2 commits, 1 file, \d+ KB, \d+\.\d s$/),
      expect.stringMatching(/^(b\/two|A\/one): 2 commits, 1 file, \d+ KB, \d+\.\d s$/),
    ]);
  });

  it('reports a failing repo in one line, and builds the others', async () => {
    const url = seed();

    const { code, index, printed, outDir } = await build(['o/gone', 'o/here'], { 'o/here': url });

    expect(code).toBe(0);
    expect(index()).toMatchObject([{ repo: 'o/here' }]);
    expect(readdirSync(outDir).sort()).toEqual(['index.json', 'o--here.json.gz']);
    const failure = printed.find((line) => line.startsWith('o/gone'))!;
    expect(failure).toMatch(/^o\/gone: failed: git clone .*not.*$/);
    expect(failure).not.toMatch(/\n|^\s+at /);
  });

  it('counts a repo that does not answer as failed, and builds the others', async () => {
    const url = seed();
    const server = await silentServer();

    const { code, index, printed } = await build(
      ['o/hangs', 'o/r'],
      { 'o/hangs': server.url, 'o/r': url },
      1000,
    );

    expect(code).toBe(0);
    expect(index()).toMatchObject([{ repo: 'o/r' }]);
    expect(printed).toContainEqual(expect.stringMatching(/^o\/hangs: failed: git clone took longer/));
    server.close();
  });

  it('keeps the old gallery and exits 1 if every repo fails', async () => {
    const outDir = join(root, 'public', 'gallery');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'index.json'), '["old"]');

    const { code, index } = await build(['o/gone', 'o/lost'], {});

    expect(code).toBe(1);
    expect(index()).toEqual(['old']);
    expect(readdirSync(join(root, 'public'))).toEqual(['gallery']);
  });

  it('puts back the old gallery that a killed swap had moved aside', async () => {
    const moved = join(root, 'work', 'old');
    mkdirSync(moved, { recursive: true });
    writeFileSync(join(moved, 'index.json'), '["old"]');

    const { code, index } = await build(['o/gone'], {});

    expect(code).toBe(1);
    expect(index()).toEqual(['old']);
  });

  it('replaces the whole old gallery, with a folder that all can read', async () => {
    const url = seed();
    const outDir = join(root, 'public', 'gallery');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'stale.json.gz'), '');

    await build(['o/r'], { 'o/r': url });

    expect(readdirSync(outDir).sort()).toEqual(['index.json', 'o--r.json.gz']);
    expect(readdirSync(join(root, 'public'))).toEqual(['gallery']);
    expect(statSync(outDir).mode & 0o777).toBe(0o755);
  });

  it('deletes every clone, also of a repo that fails after cloning', async () => {
    const url = seed();
    const empty = join(root, 'empty');
    init(empty);
    const folder = cloneFolder();

    const { code, printed } = await build(['o/r', 'o/empty'], {
      'o/r': url,
      'o/empty': pathToFileURL(empty).href,
    });

    expect(code).toBe(0);
    expect(printed).toContainEqual(expect.stringMatching(/^o\/empty: failed: .*no commits/));
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe('replaceFolder', () => {
  it('puts the old folder back if the new one cannot take its place', () => {
    const to = join(root, 'gallery');
    mkdirSync(to);
    writeFileSync(join(to, 'index.json'), 'old');

    expect(() => replaceFolder(join(root, 'no-such-folder'), to, join(root, 'old'))).toThrow('ENOENT');

    expect(readFileSync(join(to, 'index.json'), 'utf8')).toBe('old');
  });
});

describe('parseGalleryList', () => {
  const parse = (value: unknown) => parseGalleryList(JSON.stringify(value));

  it('takes owner/repo names', () => {
    expect(parse(['expressjs/express', 'd3/d3'])).toEqual(['expressjs/express', 'd3/d3']);
  });

  it.each([
    ['not a list', { repos: [] }],
    ['an empty list', []],
    ['not a string', [1]],
    ['an option for git', ['--upload-pack=x/y']],
    ['a path out of the folder', ['../x']],
    ['dots for a repo', ['o/..']],
    ['an address', ['https://github.com/o/r']],
    ['three parts', ['o/r/s']],
    ['the same repo twice', ['o/r', 'O/R']],
    ['two repos with one file name', ['a--b/c', 'a/b--c']],
  ])('rejects %s', (_name, value) => {
    expect(() => parse(value)).toThrow();
  });
});

describe('checkShowable', () => {
  const files = (count: number) =>
    Array.from({ length: count }, (_, i) => [`${i}`, [0, 1]] as const);

  it('gives the file to serve for a history that the site can draw', async () => {
    const history = historyOf(1, files(3));

    const data = await checkShowable(history);

    expect(decodeHistory(gunzipSync(data).toString())).toEqual(history);
  });

  it('rejects a history with an era of more plots than a city holds', async () => {
    await expect(checkShowable(historyOf(1, files(30_001)))).rejects.toThrow('at most 30000');
  });
});

describe('eachWithLimit', () => {
  it('works on so many at once, and keeps the order of the results', async () => {
    let running = 0;
    let most = 0;

    const results = await eachWithLimit([30, 10, 20, 5, 1], 2, async (ms) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running--;
      return ms;
    });

    expect(most).toBe(2);
    expect(results).toEqual([30, 10, 20, 5, 1]);
  });
});

describe('the list of the gallery', () => {
  it('passes its own check', () => {
    const list = readFileSync(join(import.meta.dirname, '../../gallery.json'), 'utf8');
    expect(parseGalleryList(list)).toHaveLength(10);
  });

  it('keeps the built gallery and its work folder out of git', () => {
    const ignored = execFileSync('git', ['check-ignore', 'public/gallery', '.gallery-work/x'], {
      cwd: join(import.meta.dirname, '../..'),
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] },
    });
    expect(ignored.trim().split('\n')).toHaveLength(2);
  });
});
