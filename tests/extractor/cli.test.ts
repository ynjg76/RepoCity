import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeHistory, type History } from '../../src/core/history';
import { run } from '../../src/extractor/cli';
import { commit, git, gitIn, init, lines, repo, root, useTempRepo, write } from './gitRepo';

useTempRepo();

let stdout: string;
let stderr: string;

beforeEach(() => {
  stdout = '';
  stderr = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    stdout += String(text);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
    stderr += String(text);
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function seed(origin?: string): void {
  write('a.txt', lines(3));
  commit();
  if (origin !== undefined) git('remote', 'add', 'origin', origin);
}

const read = (path = join(repo, 'history.json.gz')): History =>
  decodeHistory(gunzipSync(readFileSync(path)).toString());

/** The command failed with one line on stderr, and no stack trace. */
function expectFailure(code: number, message: string | RegExp): void {
  expect(code).toBe(1);
  expect(stderr).toMatch(/^repo-city: [^\n\r]+\n$/);
  expect(stderr).toMatch(message);
  expect(stderr).not.toMatch(/\bat .+:\d+:\d+/);
  expect(stdout).toBe('');
}

describe('repo-city', () => {
  it('writes history.json.gz', async () => {
    seed('https://github.com/o/r.git');
    expect(await run([], repo)).toBe(0);
    const history = read();
    expect(history.repo).toBe('o/r');
    expect(history.commits).toHaveLength(1);
    expect(history.files).toEqual([{ path: 'a.txt', changes: [[0, 3]] }]);
    const path = join(repo, 'history.json.gz');
    expect(stdout).toContain('1 commits, 1 files (including deleted)');
    expect(stdout).toContain(`${readFileSync(path).length} bytes`);
    expect(stdout).toContain(path);
    expect(stderr).toBe('');
  });

  it.each([
    'git@github.com:o/r.git',
    'git@github.com:o/r',
    'https://github.com/o/r',
    'https://github.com/o/r.git',
    'ssh://git@github.com/o/r.git',
    'ssh://git@github.com/o/r',
  ])('reads the repo name from origin %s', async (origin) => {
    seed(origin);
    expect(await run([], repo)).toBe(0);
    expect(read().repo).toBe('o/r');
  });

  it.each([
    'https://github.com/my-org/d3.js.git',
    'git@github.com:my-org/d3.js',
    'git@github.com:my-org/d3.js.git',
    'ssh://git@github.com/my-org/d3.js',
  ])('keeps dots in the repo name from origin %s', async (origin) => {
    seed(origin);
    expect(await run([], repo)).toBe(0);
    expect(read().repo).toBe('my-org/d3.js');
  });

  it('prefers --repo to origin', async () => {
    seed('https://github.com/o/r');
    expect(await run(['--repo', 'other/name'], repo)).toBe(0);
    expect(read().repo).toBe('other/name');
  });

  it('writes --out relative to the current directory, from a subdirectory', async () => {
    write('sub/b.txt', lines(1));
    seed('https://github.com/o/r');
    const cwd = join(repo, 'sub');
    expect(await run(['--out', '../out.gz'], cwd)).toBe(0);
    expect(read(join(repo, 'out.gz')).files.map((file) => file.path)).toEqual(['a.txt', 'sub/b.txt']);
    expect(existsSync(join(cwd, 'history.json.gz'))).toBe(false);
  });

  it('asks for --repo when origin is missing', async () => {
    seed();
    expectFailure(await run([], repo), '--repo');
    expect(existsSync(join(repo, 'history.json.gz'))).toBe(false);
  });

  it.each([
    'https://gitlab.com/o/r.git',
    'https://x-access-token:s3cret@github.com/o/r.git',
    'https://github.com.example.test/o/r',
    'https://github.com/o/r/extra',
    '/local/s3cret/path',
  ])('asks for --repo and does not print the origin %s', async (origin) => {
    seed(origin);
    expectFailure(await run([], repo), '--repo');
    expect(stderr).not.toContain(origin);
    expect(stderr).not.toContain('s3cret');
  });

  it.each(['', 'name', 'a/b/c', 'o/..', 'o /r', '-o/r', 'o/r\n'])('rejects --repo %j', async (name) => {
    seed('https://github.com/o/r');
    expectFailure(await run([`--repo=${name}`], repo), 'owner/name');
  });

  it.each([[['--nope']], [['extra']], [['--out']]])('rejects the arguments %j', async (argv) => {
    seed('https://github.com/o/r');
    expectFailure(await run(argv, repo), /./);
  });

  it.each([
    ['GIT_DIR', '.git'],
    ['GIT_COMMON_DIR', '.git'],
  ])('reads origin from this repo despite an inherited %s', async (name, path) => {
    const other = join(root, 'other');
    init(other);
    gitIn(other, 'remote', 'add', 'origin', 'https://github.com/wrong/repo');
    seed('https://github.com/o/r');
    vi.stubEnv(name, join(other, path));
    expect(await run([], repo)).toBe(0);
    expect(read().repo).toBe('o/r');
  });

  it('reports a directory that is not a git repository', async () => {
    const plain = join(root, 'plain');
    mkdirSync(plain);
    vi.stubEnv('GIT_CEILING_DIRECTORIES', root);
    expectFailure(await run([], plain), /not a git repository/i);
  });

  it('leaves an existing history file alone when extraction fails', async () => {
    const path = join(repo, 'history.json.gz');
    writeFileSync(path, 'old');
    expectFailure(await run(['--repo', 'o/r'], repo), 'no commits');
    expect(readFileSync(path, 'utf8')).toBe('old');
  });

  it('reports a plain Error from reading the log on one line', async () => {
    seed();
    const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    write('../bin/git', `#!/bin/sh\ncase " $* " in *" log "*) printf 'junk\\0';; *) exec "${real}" "$@";; esac\n`);
    chmodSync(join(root, 'bin', 'git'), 0o755);
    vi.stubEnv('PATH', `${join(root, 'bin')}:${process.env['PATH']}`);
    expectFailure(await run(['--repo', 'o/r'], repo), 'Unexpected git log output');
  });

  it.each([
    ['is a directory', 'taken'],
    ['has no parent directory', 'missing/out.gz'],
  ])('reports an --out that %s, leaving no temporary file', async (_name, out) => {
    seed('https://github.com/o/r');
    write('target/taken/keep', '');
    const target = join(repo, 'target');
    expectFailure(await run(['--out', out], target), /./);
    expect(readdirSync(target)).toEqual(['taken']);
    expect(readdirSync(join(target, 'taken'))).toEqual(['keep']);
  });
});
