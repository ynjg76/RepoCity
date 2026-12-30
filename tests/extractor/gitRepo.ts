import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';

/** A temporary folder for the current test, and the empty repo inside it. */
export let root: string;
export let repo: string;

/** Gives every test a new repo, isolated from the user's git settings. */
export function useTempRepo(): void {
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
}

export function gitIn(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

export const git = (...args: string[]) => gitIn(repo, ...args);

export function init(dir: string): void {
  mkdirSync(dir, { recursive: true });
  gitIn(dir, 'init', '-q', '-b', 'main');
  gitIn(dir, 'config', 'commit.gpgsign', 'false');
}

export function write(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

export function commit(message = 'change'): void {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
}

export const lines = (count: number) => 'line\n'.repeat(count);
