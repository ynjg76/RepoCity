import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gitIn, root, useTempRepo } from '../extractor/gitRepo';

const SCRIPT = join(import.meta.dirname, '../../action/publish.sh');
const BRANCH = 'refs/heads/repo-city';
/** Line endings that a `text` attribute would convert. */
const HISTORY = Buffer.from([0x1f, 0x8b, 0x0d, 0x0a, 0x00, 0xff, 0x0d, 0x0a]);

useTempRepo();

let remote: string;
let clone: string;
let file: string;

const inRemote = (...args: string[]) => gitIn(remote, ...args);
const inClone = (...args: string[]) => gitIn(clone, ...args);

beforeEach(() => {
  remote = join(root, 'the remote.git');
  clone = join(root, 'a clone');
  file = join(root, 'the history');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  mkdirSync(clone);
  inClone('init', '-q', '-b', 'main');
  inClone('remote', 'add', 'origin', remote);
  writeFileSync(join(clone, '.gitattributes'), '* text eol=lf\n');
  writeFileSync(join(clone, 'a.txt'), 'one\n');
  inClone('add', '-A');
  inClone('commit', '-q', '-m', 'first');
  inClone('push', '-q', 'origin', 'main');
  writeFileSync(file, HISTORY);
});

function publish(...args: string[]) {
  return publishFrom(clone, ...args);
}

function publishFrom(cwd: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync('bash', [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
  });
  return { status, stdout, stderr };
}

function expectPublished(): void {
  expect(publish(file)).toMatchObject({ status: 0, stderr: '' });
}

/** The script failed with this advice, and the remote is as it was before. */
function expectRefusal(message: string | RegExp): void {
  const before = inRemote('for-each-ref');
  const { status, stdout, stderr } = publish(file);
  expect(stderr).toMatch(message);
  expect(status).toBeGreaterThan(0);
  expect(stdout).toBe('');
  expect(inRemote('for-each-ref')).toBe(before);
}

/** Puts a branch named `repo-city` with these files on the remote, unknown to the clone. */
function occupyBranch(files: Readonly<Record<string, string>>): void {
  const other = join(root, 'other');
  mkdirSync(other);
  gitIn(other, 'init', '-q', '-b', 'repo-city');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(other, path, '..'), { recursive: true });
    writeFileSync(join(other, path), content);
  }
  gitIn(other, 'add', '-A');
  gitIn(other, 'commit', '-q', '--allow-empty', '-m', 'mine');
  gitIn(other, 'push', '-q', remote, 'repo-city');
}

function writeExecutable(path: string, script: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, script);
  chmodSync(path, 0o755);
}

/** Runs shell commands in place of `git push`, or before it if they do not exit. */
function onPush(commands: string): void {
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const bin = join(root, 'bin');
  const script = `case " $* " in *" push "*) ${commands} ;; esac\nexec '${real}' "$@"`;
  writeExecutable(join(bin, 'git'), `#!/bin/sh\n${script}\n`);
  vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`);
}

/** Everything in the clone that publishing must leave alone. */
const cloneState = () => ({
  head: inClone('symbolic-ref', 'HEAD'),
  refs: inClone('for-each-ref'),
  status: inClone('status', '--porcelain'),
  staged: inClone('ls-files', '--stage'),
  config: readFileSync(join(clone, '.git/config'), 'utf8'),
  fetched: existsSync(join(clone, '.git/FETCH_HEAD')),
  shallow: inClone('rev-parse', '--is-shallow-repository'),
});

describe('publish.sh', () => {
  it('puts one commit with only the history file on the branch', () => {
    expectPublished();
    expect(inRemote('rev-list', '--count', BRANCH)).toBe('1');
    expect(inRemote('ls-tree', '-r', BRANCH)).toMatch(/^100644 blob [0-9a-f]+\thistory\.json\.gz$/);
    const stored = execFileSync('git', ['-C', remote, 'show', `${BRANCH}:history.json.gz`]);
    expect(stored).toEqual(HISTORY);
  });

  it('commits as the GitHub Actions bot, whoever runs it', () => {
    expectPublished();
    const bot = 'github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>';
    expect(inRemote('log', '-1', '--format=%an <%ae>|%cn <%ce>', BRANCH)).toBe(`${bot}|${bot}`);
  });

  it('replaces the commit when it runs again', () => {
    expectPublished();
    const first = inRemote('rev-parse', BRANCH);
    writeFileSync(file, 'newer');
    expectPublished();
    expect(inRemote('rev-parse', BRANCH)).not.toBe(first);
    expect(inRemote('rev-list', '--count', BRANCH)).toBe('1');
    expect(inRemote('show', `${BRANCH}:history.json.gz`)).toBe('newer');
  });

  it('leaves the clone and every other ref alone', () => {
    // The clone does not know this branch, so the script has to look at it first.
    occupyBranch({ 'history.json.gz': 'old' });
    inClone('tag', '-a', 'v1', '-m', 'v1');
    inClone('config', 'push.followTags', 'true');
    writeFileSync(join(clone, 'staged.txt'), 'staged\n');
    inClone('add', 'staged.txt');
    writeFileSync(join(clone, 'a.txt'), 'edited\n');
    writeFileSync(join(clone, 'new.txt'), 'new\n');
    const others = () => inRemote('for-each-ref').replace(/^.*refs\/heads\/repo-city$/m, '');
    const before = { clone: cloneState(), others: others() };
    expectPublished();
    expect(inRemote('show', `${BRANCH}:history.json.gz`)).not.toBe('old');
    expect({ clone: cloneState(), others: others() }).toEqual(before);
  });

  it('works from a detached HEAD, as in a run for a tag', () => {
    inClone('checkout', '-q', '--detach');
    expectPublished();
  });

  it.each([
    ['another file', { 'index.html': 'mine' }],
    ['a file beside the history', { 'history.json.gz': 'old', 'z.txt': 'mine' }],
    ['a folder with the name of the history', { 'history.json.gz/a.txt': 'mine' }],
    ['nothing', {}],
  ])('refuses to replace a branch that holds %s', (_, files) => {
    occupyBranch(files);
    expectRefusal(/repo-city.*holds something other than history\.json\.gz.*Rename or delete/s);
  });

  it.each([
    ['a symlink', '120000', () => inClone('rev-parse', 'HEAD:a.txt')],
    ['a submodule', '160000', () => inClone('rev-parse', 'HEAD')],
  ])('refuses to replace a branch whose history.json.gz is %s', (_, mode, object) => {
    // Made with plumbing, so that it does not depend on what the file system can hold.
    inClone('update-index', '--add', '--cacheinfo', `${mode},${object()},history.json.gz`);
    inClone('rm', '-q', '--cached', 'a.txt', '.gitattributes');
    const made = inClone('commit-tree', '-m', 'mine', inClone('write-tree'));
    inClone('push', '-q', 'origin', `${made}:${BRANCH}`);
    expect(inRemote('ls-tree', BRANCH)).toMatch(new RegExp(`^${mode} .*\thistory\.json\.gz$`));
    expectRefusal(/holds something other than history\.json\.gz/);
  });

  it('works from a folder inside the clone', () => {
    const folder = join(clone, 'some folder');
    mkdirSync(folder);
    writeFileSync(join(folder, 'history'), HISTORY);
    // A second run, so that the branch is there to be looked at.
    for (let run = 0; run < 2; run++) {
      expect(publishFrom(folder, 'history')).toMatchObject({ status: 0, stderr: '' });
    }
    expect(inRemote('ls-tree', '-r', '--name-only', BRANCH)).toBe('history.json.gz');
  });

  it('refuses to run on the branch that it would replace', () => {
    inClone('checkout', '-q', '-b', 'repo-city');
    expectRefusal(/checked out.*Switch to/s);
  });

  it.each([
    ['changed', true],
    ['appeared', false],
  ])('does not overwrite a branch that %s after it was looked at', (_, existed) => {
    if (existed) expectPublished();
    onPush(`"$0" -C '${remote}' update-ref ${BRANCH} main`);
    const { status, stderr } = publish(file);
    expect(stderr).toMatch(/changed.*Run this again/s);
    expect(status).toBeGreaterThan(0);
    expect(inRemote('rev-parse', BRANCH)).toBe(inRemote('rev-parse', 'main'));
  });

  it.each([
    ['changes', true],
    ['appears', false],
  ])('does not overwrite a branch that %s during the push', (_, existed) => {
    if (existed) expectPublished();
    writeFileSync(file, 'newer');
    // A hook inherits a GIT_DIR that names the clone.
    const update = `GIT_DIR='${remote}' git update-ref ${BRANCH} main`;
    writeExecutable(join(clone, '.git/hooks/pre-push'), `#!/bin/sh\n${update}\n`);
    const { status, stderr } = publish(file);
    expect(stderr).toMatch(/changed.*Run this again/s);
    expect(status).toBeGreaterThan(0);
    expect(inRemote('rev-parse', BRANCH)).toBe(inRemote('rev-parse', 'main'));
  });

  it('says what to check when the remote refuses the push', () => {
    const refusal = 'GH006: Protected branch update failed';
    writeExecutable(join(remote, 'hooks/pre-receive'), `#!/bin/sh\necho '${refusal}' >&2\nexit 1\n`);
    expectRefusal(/GH006: Protected branch.*contents: write.*protection rule.*persist-credentials/s);
  });

  it('passes on the exit code of git', () => {
    onPush('exit 42');
    expect(publish(file).status).toBe(42);
  });

  it('says so when there is no origin', () => {
    inClone('remote', 'remove', 'origin');
    expectRefusal(/no origin remote.*actions\/checkout/s);
  });

  it('says so when origin cannot be read', () => {
    inClone('remote', 'set-url', 'origin', join(root, 'nowhere'));
    expectRefusal(/origin remote could not be read/);
  });

  it('never prints the address of origin, which can hold a token', () => {
    const address = 'https://x-access-token:s3cret@127.0.0.1:1/o/r.git';
    inClone('remote', 'set-url', 'origin', address);
    const unreadable = publish(file);
    expect(unreadable.stderr).toMatch(/could not be read/);
    inClone('remote', 'set-url', 'origin', remote);
    onPush(`echo "fatal: unable to access '${address}/': error: 403" >&2; exit 128`);
    const refused = publish(file);
    expect(refused.stderr).toMatch(/error: 403/);
    for (const { stdout, stderr } of [unreadable, refused]) {
      expect(stdout + stderr).not.toMatch(/s3cret|x-access-token|127\.0\.0\.1:1/);
    }
  });

  it.each([
    ['no file', []],
    ['a missing file', ['nowhere.gz']],
    ['a folder', ['.']],
    ['two files', ['a.txt', 'a.txt']],
  ])('asks for a history file when given %s', (_, args) => {
    const { status, stderr } = publish(...args);
    expect(stderr).toMatch(/publish\.sh <history-file>/);
    expect(status).toBeGreaterThan(0);
    expect(inRemote('for-each-ref')).not.toContain(BRANCH);
  });
});
