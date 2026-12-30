import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { build } from 'vite';
import { readHistory } from '../../src/site/data/readHistory';
import { commit, git, gitIn, lines, repo, root, useTempRepo, write } from '../extractor/gitRepo';

const PROJECT = join(import.meta.dirname, '../..');
const ACTION = readFileSync(join(PROJECT, 'action.yml'), 'utf8');

/** The values of a key in action.yml, each of which is on one line. */
function valuesOf(key: string): readonly string[] {
  const line = new RegExp(`^ +(?:- )?${key}: (.+)$`, 'gm');
  return Array.from(ACTION.matchAll(line), (match) => match[1]!);
}

describe('action/repo-city.js', () => {
  it('is what `npm run build:cli` makes from the source', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'repo-city-'));
    try {
      await build({
        root: PROJECT,
        configFile: join(PROJECT, 'vite.cli.config.ts'),
        logLevel: 'silent',
        build: { outDir },
      });
      const fresh = readFileSync(join(outDir, 'repo-city.js'), 'utf8');
      const committed = readFileSync(join(PROJECT, 'action/repo-city.js'), 'utf8');
      expect(committed === fresh, 'Out of date: run `npm run build:cli` and commit it').toBe(true);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe('action.yml', () => {
  useTempRepo();

  let remote: string;

  beforeEach(() => {
    remote = join(root, 'the remote.git');
    gitIn(root, 'init', '-q', '--bare', '-b', 'main', remote);
    write('a.txt', lines(3));
    commit();
    write('b/ü.txt', lines(2));
    commit();
    git('push', '-q', remote, 'main');
  });

  /** Runs the shell steps one after another, as GitHub does, until one fails. */
  function runSteps(cwd: string) {
    const temp = join(root, 'runner temp');
    mkdirSync(temp);
    const env = {
      ...process.env,
      GITHUB_ACTION_PATH: PROJECT,
      GITHUB_REPOSITORY: 'some-owner/some.repo',
      RUNNER_TEMP: temp,
    };
    let output = '';
    for (const step of valuesOf('run')) {
      const args = ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step];
      const { status, stdout, stderr } = spawnSync('bash', args, { cwd, env, encoding: 'utf8' });
      output += stdout + stderr;
      if (status !== 0) return { status, output };
    }
    return { status: 0, output };
  }

  it('publishes a history that the site can read', async () => {
    const clone = join(root, 'a clone');
    gitIn(root, 'clone', '-q', remote, clone);
    expect(runSteps(clone)).toMatchObject({ status: 0 });
    const show = spawnSync('git', ['-C', remote, 'show', 'repo-city:history.json.gz']);
    const history = await readHistory(new Blob([new Uint8Array(show.stdout)]).stream());
    expect(history.repo).toBe('some-owner/some.repo');
    expect(history.commits).toHaveLength(2);
    expect(history.files.map(({ path }) => path)).toEqual(['a.txt', 'b/ü.txt']);
    expect(gitIn(clone, 'status', '--porcelain')).toBe('');
  });

  it('stops at a shallow clone, and says how to get the whole history', () => {
    const shallow = join(root, 'shallow');
    gitIn(root, 'clone', '-q', '--depth', '1', `file://${remote}`, shallow);
    const { status, output } = runSteps(shallow);
    expect(status).toBe(1);
    expect(output).toContain('fetch-depth: 0');
    expect(gitIn(remote, 'for-each-ref', 'refs/heads/repo-city')).toBe('');
  });

  it('stops at a repo without commits, and says what to do', () => {
    const empty = join(root, 'empty');
    gitIn(root, 'init', '-q', empty);
    const { status, output } = runSteps(empty);
    expect(status).toBe(1);
    expect(output).toMatch(/no commits.*Make one/);
  });

  it('has only pinned actions, and no expressions that could become shell code', () => {
    const used = valuesOf('uses');
    expect(used.length).toBeGreaterThan(0);
    for (const name of used) expect(name).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d/);
    expect(valuesOf('run')).toHaveLength(ACTION.match(/run:/g)!.length);
    expect(ACTION).not.toContain('${{');
  });
});
