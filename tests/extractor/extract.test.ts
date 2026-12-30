import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BINARY, DELETED, decodeHistory, encodeHistory, type History } from '../../src/core/history';
import { ExtractError, extractHistory } from '../../src/extractor/extract';

let root: string;
let repo: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'repo-city-'));
  repo = join(root, 'repo');
  // Stubbed on the process so the extractor's git is isolated too.
  vi.stubEnv('GIT_DIR', undefined);
  vi.stubEnv('GIT_WORK_TREE', undefined);
  vi.stubEnv('GIT_INDEX_FILE', undefined);
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_SYSTEM', '/dev/null');
  for (const who of ['AUTHOR', 'COMMITTER']) {
    vi.stubEnv(`GIT_${who}_NAME`, 'Test');
    vi.stubEnv(`GIT_${who}_EMAIL`, 'test@example.test');
    vi.stubEnv(`GIT_${who}_DATE`, '1700000000 +0000');
  }
  init(repo);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function gitIn(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

const git = (...args: string[]) => gitIn(repo, ...args);

function init(dir: string): void {
  mkdirSync(dir, { recursive: true });
  gitIn(dir, 'init', '-q', '-b', 'main');
  gitIn(dir, 'config', 'commit.gpgsign', 'false');
}

function write(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

function commit(message = 'change'): void {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
}

const lines = (count: number) => 'line\n'.repeat(count);

async function extract(dir = repo): Promise<History> {
  const history = await extractHistory(dir, 'owner/name');
  // Whatever is produced must be a readable history file.
  expect(decodeHistory(encodeHistory(history))).toEqual(history);
  return history;
}

async function changesOf(path: string): Promise<unknown> {
  return (await extract()).files.find((file) => file.path === path)?.changes;
}

describe('extractHistory', () => {
  it('tracks add, edit, delete', async () => {
    write('a.txt', lines(3));
    commit();
    write('a.txt', lines(5));
    commit();
    git('rm', '-q', 'a.txt');
    commit();
    expect(await changesOf('a.txt')).toEqual([[0, 3], [1, 5], [2, DELETED]]);
  });

  it('records the repo name, time and commits oldest first', async () => {
    write('a.txt', lines(1));
    commit();
    vi.stubEnv('GIT_COMMITTER_DATE', '1700000100 +0000');
    commit('empty');
    const before = Math.floor(Date.now() / 1000);
    const history = await extract();
    expect(history.repo).toBe('owner/name');
    expect(history.generatedAt).toBeGreaterThanOrEqual(before);
    expect(history.generatedAt).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(history.commits).toEqual([
      { hash: git('rev-parse', 'HEAD~1'), time: 1700000000 },
      { hash: git('rev-parse', 'HEAD'), time: 1700000100 },
    ]);
  });

  it('lists files in the order they first appear', async () => {
    write('z.txt', lines(1));
    commit();
    write('a.txt', lines(1));
    commit();
    expect((await extract()).files.map((file) => file.path)).toEqual(['z.txt', 'a.txt']);
  });

  it('re-adds a deleted file', async () => {
    write('a.txt', lines(3));
    commit();
    git('rm', '-q', 'a.txt');
    commit();
    write('a.txt', lines(2));
    commit();
    expect(await changesOf('a.txt')).toEqual([[0, 3], [1, DELETED], [2, 2]]);
  });

  it('treats a rename as delete plus add', async () => {
    write('old.txt', lines(3));
    commit();
    git('mv', 'old.txt', 'new.txt');
    commit();
    expect(await changesOf('old.txt')).toEqual([[0, 3], [1, DELETED]]);
    expect(await changesOf('new.txt')).toEqual([[1, 3]]);
  });

  it('keeps an edit that leaves the line count unchanged', async () => {
    write('a.txt', 'one\n');
    commit();
    write('a.txt', 'two\n');
    commit();
    expect(await changesOf('a.txt')).toEqual([[0, 1], [1, 1]]);
  });

  it('counts empty files and a last line without a newline', async () => {
    write('empty.txt', '');
    write('a.txt', 'one\ntwo');
    commit();
    expect(await changesOf('empty.txt')).toEqual([[0, 0]]);
    expect(await changesOf('a.txt')).toEqual([[0, 2]]);
  });

  it('counts a merge once', async () => {
    write('a.txt', lines(1));
    commit();
    git('switch', '-qc', 'side');
    write('b.txt', lines(2));
    commit();
    write('b.txt', lines(4));
    commit();
    git('switch', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
    const history = await extract();
    expect(history.commits).toHaveLength(2);
    expect(history.files.find((file) => file.path === 'b.txt')?.changes).toEqual([[1, 4]]);
  });

  it('marks binary files', async () => {
    write('a.bin', new Uint8Array([1, 0, 2]));
    commit();
    expect(await changesOf('a.bin')).toEqual([[0, BINARY]]);
  });

  it.each([
    ['with a final newline', lines(4), 4],
    ['without a final newline', 'a\nb\nc', 3],
  ])('recounts a binary file that becomes text, %s', async (_name, edited, count) => {
    write('a.bin', new Uint8Array([1, 0, 2]));
    commit();
    write('a.bin', lines(2));
    commit();
    write('a.bin', edited);
    commit();
    write('a.bin', `${edited}\nmore\n`);
    commit();
    const changes = (await changesOf('a.bin')) as [number, number][];
    // git reports the binary-to-text commit itself as binary.
    expect(changes.slice(0, 3)).toEqual([[0, BINARY], [1, BINARY], [2, count]]);
    expect(changes[3]?.[1]).toBe(`${edited}\nmore\n`.split('\n').length - 1);
  });

  it('skips submodules', async () => {
    const other = join(root, 'other');
    init(other);
    writeFileSync(join(other, 'inner.txt'), lines(1));
    gitIn(other, 'add', '-A');
    gitIn(other, 'commit', '-qm', 'inner');
    write('a.txt', lines(1));
    commit();
    git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', other, 'vendor');
    commit();
    gitIn(join(repo, 'vendor'), 'commit', '-q', '--allow-empty', '-m', 'bump');
    commit();
    git('rm', '-qf', 'vendor');
    commit();
    expect((await extract()).files.map((file) => file.path)).toEqual(['a.txt', '.gitmodules']);
  });

  it('treats a change between file and submodule as delete or add', async () => {
    write('a', lines(3));
    commit();
    git('rm', '-q', 'a');
    git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD')},a`);
    git('commit', '-qm', 'to submodule');
    git('update-index', '--force-remove', 'a');
    write('a', lines(2));
    commit();
    expect(await changesOf('a')).toEqual([[0, 3], [1, DELETED], [2, 2]]);
  });

  it('counts symlinks as files', async () => {
    write('a', lines(3));
    commit();
    rmSync(join(repo, 'a'));
    symlinkSync('target', join(repo, 'a'));
    commit();
    expect(await changesOf('a')).toEqual([[0, 3], [1, 1]]);
  });

  it('keeps unusual names', async () => {
    const names = ['a\tb.txt', '"q".txt', '日本 🏙.md', '__proto__', 'new\nline', '@at', ':colon', 'dir/-\t-'];
    for (const name of names) write(name, lines(1));
    commit();
    const history = await extract();
    expect(history.files.map((file) => file.path).sort()).toEqual([...names].sort());
    for (const file of history.files) expect(file.changes).toEqual([[0, 1]]);
  });

  it('recounts a file whose name is not valid UTF-8', async () => {
    // Built in the index, because not every filesystem accepts such a name.
    const commitBlob = (content: string) => {
      const blob = execFileSync('git', ['-C', repo, 'hash-object', '-w', '--stdin'], { input: content })
        .toString()
        .trim();
      execFileSync('git', ['-C', repo, 'update-index', '--index-info'], {
        input: Buffer.from(`100644 ${blob}\ta\xe9\n`, 'latin1'),
      });
      git('commit', '-qm', 'raw name');
    };
    commitBlob('\0');
    commitBlob('one\n');
    commitBlob('one\ntwo\n');
    expect(await changesOf('a\\xe9')).toEqual([[0, BINARY], [1, BINARY], [2, 2]]);
  });

  it('reads the whole repo from a subdirectory', async () => {
    write('a.txt', lines(1));
    write('sub/b.txt', lines(1));
    commit();
    git('config', 'diff.relative', 'true');
    const history = await extract(join(repo, 'sub'));
    expect(history.files.map((file) => file.path)).toEqual(['a.txt', 'sub/b.txt']);
  });

  it('is not affected by the user\'s git settings', async () => {
    write('a.txt', lines(3));
    write('z.txt', lines(3));
    commit();
    write('a.txt', lines(5));
    commit();
    const expected = await extract();

    write('../order', 'z.txt\n');
    write('../attributes', '* binary\n');
    write(
      '../config',
      [
        '[diff]',
        `  orderFile = ${join(root, 'order')}`,
        '  external = false',
        '  relative = true',
        '  renames = true',
        '[core]',
        `  attributesFile = ${join(root, 'attributes')}`,
        '  bigFileThreshold = 1',
        '[log]',
        '  showRoot = false',
        '  showSignature = true',
        '[color]',
        '  ui = always',
      ].join('\n'),
    );
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'config'));

    expect((await extract()).files).toEqual(expected.files);
  });

  it.each(['commit', 'blob'])(
    'recounts from the blob when a tag on a %s is named like its short id',
    async (target) => {
      write('a.bin', new Uint8Array([1, 0, 2]));
      write('other.txt', lines(1));
      commit();
      write('a.bin', lines(2));
      commit();
      write('a.bin', lines(3));
      commit();
      const short = git('rev-parse', '--short', 'HEAD:a.bin');
      git('tag', short, target === 'commit' ? 'HEAD' : 'HEAD:other.txt');
      expect(await changesOf('a.bin')).toEqual([[0, BINARY], [1, BINARY], [2, 3]]);
    },
  );

  it.each([
    ['GIT_DIR', '.git'],
    ['GIT_COMMON_DIR', '.git'],
    ['GIT_OBJECT_DIRECTORY', '.git/objects'],
    ['GIT_WORK_TREE', '.'],
    ['GIT_INDEX_FILE', '.git/index'],
  ])('ignores an inherited %s that points elsewhere', async (name, path) => {
    const other = join(root, 'other');
    init(other);
    writeFileSync(join(other, '.gitattributes'), '* binary\n');
    gitIn(other, 'add', '-A');
    gitIn(other, 'commit', '-qm', 'other');
    write('a.txt', lines(2));
    commit();
    // The same attributes object, so that the other repo's index can be read here.
    git('hash-object', '-w', join(other, '.gitattributes'));
    vi.stubEnv(name, join(other, path));
    const history = await extract();
    expect(history.files).toEqual([{ path: 'a.txt', changes: [[0, 2]] }]);
    expect(process.env[name]).toBe(join(other, path));
  });

  /** Adds a commit with a committer date that `git commit` would refuse to write. */
  function commitDated(date: string): void {
    const parent = execFileSync('git', ['-C', repo, 'for-each-ref', '--format=%(objectname)', 'refs/heads/main'])
      .toString()
      .trim();
    const object = [
      `tree ${git('write-tree')}`,
      ...(parent ? [`parent ${parent}`] : []),
      'author Test <test@example.test> 1700000000 +0000',
      `committer Test <test@example.test> ${date} +0000`,
      '',
      'odd date',
      '',
    ].join('\n');
    const hash = execFileSync('git', ['-C', repo, 'hash-object', '-t', 'commit', '-w', '--literally', '--stdin'], {
      input: object,
    });
    git('update-ref', 'refs/heads/main', hash.toString().trim());
  }

  it.each([
    ['negative', '-100'],
    ['oversized', '99999999999999999999'],
  ])('replaces a %s commit date with the previous time, or 0', async (_name, date) => {
    commitDated(date);
    commitDated('1700000500');
    commitDated(date);
    const history = await extract();
    expect(history.commits.map((entry) => entry.time)).toEqual([0, 1700000500, 1700000500]);
  });

  it('is not affected by a log output encoding setting', async () => {
    write('日本.txt', lines(1));
    commit();
    write('../config', '[i18n]\n  logOutputEncoding = UTF-16\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'config'));
    const history = await extract();
    expect(history.files).toEqual([{ path: '日本.txt', changes: [[0, 1]] }]);
  });

  it('rejects a shallow clone', async () => {
    write('a.txt', lines(1));
    commit();
    commit();
    const shallow = join(root, 'shallow');
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${repo}`, shallow]);
    await expect(extract(shallow)).rejects.toThrow(ExtractError);
    await expect(extract(shallow)).rejects.toThrow('fetch-depth: 0');
  });

  it('rejects an empty repo', async () => {
    await expect(extract()).rejects.toThrow(ExtractError);
    await expect(extract()).rejects.toThrow('no commits');
  });

  it('rejects a directory that is not a git repository', async () => {
    const plain = join(root, 'plain');
    mkdirSync(plain);
    vi.stubEnv('GIT_CEILING_DIRECTORIES', root);
    await expect(extract(plain)).rejects.toThrow(ExtractError);
    await expect(extract(plain)).rejects.toThrow(/Not a git repository[\s\S]*fatal:/);
  });

  it('rejects an empty repo name', async () => {
    write('a.txt', lines(1));
    commit();
    await expect(extractHistory(repo, '')).rejects.toThrow(ExtractError);
  });

  it('reports git that is not installed', async () => {
    vi.stubEnv('PATH', join(root, 'nowhere'));
    await expect(extractHistory(repo, 'owner/name')).rejects.toThrow(ExtractError);
    await expect(extractHistory(repo, 'owner/name')).rejects.toThrow('git is not installed');
  });

  it('rejects with git\'s message when git fails part way', async () => {
    write('a.txt', lines(1));
    commit();
    const blob = git('rev-parse', 'HEAD:a.txt');
    write('a.txt', lines(2));
    commit();
    rmSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
    await expect(extract()).rejects.toThrow(ExtractError);
    await expect(extract()).rejects.toThrow(/fatal:/);
  });

  it.each([
    ['is killed', 'kill -9 $$', 'SIGKILL'],
    ['exits with an error', 'echo boom >&2; exit 3', 'boom'],
  ])('returns no partial history when git %s after writing its log', async (_name, ending, message) => {
    write('a.txt', lines(1));
    commit();
    const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const fake = join(root, 'bin', 'git');
    write('../bin/git', `#!/bin/sh\ncase " $* " in *" log "*) "${real}" "$@"; ${ending};; esac\nexec "${real}" "$@"\n`);
    chmodSync(fake, 0o755);
    vi.stubEnv('PATH', `${dirname(fake)}:${process.env['PATH']}`);
    await expect(extractHistory(repo, 'owner/name')).rejects.toThrow(ExtractError);
    await expect(extractHistory(repo, 'owner/name')).rejects.toThrow(message);
  });
});
