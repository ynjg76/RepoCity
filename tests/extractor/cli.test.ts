import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
    'https://x-access-token:s3cret@github.com/o/r.git',
    'https://s3cret@github.com/o/r',
    'https://user@github.com/o/r.git',
  ])('accepts a login in origin %s, and prints none of it', async (origin) => {
    seed(origin);
    expect(await run([], repo)).toBe(0);
    expect(read().repo).toBe('o/r');
    expect(stdout + stderr).not.toMatch(/s3cret|x-access-token|user@|https:/);
  });

  /** Has every `git log` print this on stderr and fail. */
  function breakGitLog(output: string): void {
    const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(root, 'stderr'), output);
    const script = `case " $* " in *" log "*) cat '${join(root, 'stderr')}' >&2; exit 128 ;; esac`;
    writeFileSync(join(bin, 'git'), `#!/bin/sh\n${script}\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`);
  }

  it.each([
    ['https://s3cret@github.com/o/r/ : error 403', '<url> : error 403'],
    ["'https://s3cret@github.com/o/r/': The requested URL", "'<url>': The requested URL"],
    ["'https://user:s3c'ret@github.com/o/r/' in config", "'<url>' in config"],
  ])('prints no address that git reports, since one can hold a token: %s', async (told, printed) => {
    seed('https://github.com/o/r');
    breakGitLog(`fatal: unable to access ${told}\n`);
    expectFailure(await run([], repo), `unable to access ${printed}`);
    expect(stderr).not.toMatch(/s3c|ret@|github\.com/);
  });

  it.each([
    ['a line of its own', 'fatal: the end\n', 'the end'],
    ['no other line', '', 'exited with status 128'],
  ])('prints no part of an address that was cut, with %s', async (_name, ending, printed) => {
    seed('https://github.com/o/r');
    // Only the last 4000 characters are kept, which begin within the token.
    const rest = `cret@github.com/o/r/ ${'x'.repeat(4000)}`.slice(0, 4000 - ending.length - 1);
    breakGitLog(`fatal: https://s3${rest}\n${ending}`);
    expectFailure(await run([], repo), printed);
    expect(stderr).not.toMatch(/cret|github\.com/);
  });

  it.each([[[]], [['--repo', 'o/r']]])(
    'says how to trust a folder of another owner, given %j',
    async (argv) => {
      seed('https://github.com/o/r');
      // Git's own switch for trying this without a second user.
      vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1');
      expectFailure(await run(argv, repo), 'dubious ownership');
      // The whole command, with the folder, so that it can be copied.
      const command = `git config --global --add safe.directory ${realpathSync(repo)}`;
      expect(stderr).toContain(command);
      expect(stderr).not.toMatch(/not a git repository/i);
    },
  );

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
    'https://x-access-token:s3cret@gitlab.com/o/r.git',
    'https://x-access-token:s3cret@github.com/o/r/extra',
    'https://s3cret@github.com.example.test/o/r',
    'https://example.test/s3cret@github.com/o/r',
    'https://example.test#s3cret@github.com/o/r',
    'https://example.test?s3cret@github.com/o/r',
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
