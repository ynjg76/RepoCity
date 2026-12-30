/** Temporary clones of repos, which are deleted however the script ends. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitEnv } from '../src/extractor/extract';

/** The exit status of a script that a signal stops is 128 plus the signal's number. */
const EXIT_STATUS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
const SIGNALS = Object.keys(EXIT_STATUS) as (keyof typeof EXIT_STATUS)[];
/** How much of git's error output is kept. */
const MAX_STDERR = 4000;
/**
 * git itself waits for ever on a connection that hangs. The gallery's ten repos are cloned two at
 * a time, so even if all of them hang it takes five of these: 15 minutes of the 30 that the
 * deploy job has. The largest of them needs well under one.
 */
const CLONE_LIMIT_MS = 3 * 60 * 1000;

const cleanups = new Set<() => void>();

function interrupted(signal: keyof typeof EXIT_STATUS): void {
  // Last made, first undone: git is stopped before its folder is deleted.
  for (const cleanup of [...cleanups].reverse()) cleanup();
  process.exit(EXIT_STATUS[signal]);
}

/** Runs `cleanup` if the script is interrupted before the returned function is called. */
export function onInterrupt(cleanup: () => void): () => void {
  if (cleanups.size === 0) for (const signal of SIGNALS) process.on(signal, interrupted);
  cleanups.add(cleanup);
  return () => {
    cleanups.delete(cleanup);
    if (cleanups.size === 0) for (const signal of SIGNALS) process.off(signal, interrupted);
  };
}

export function githubUrl(repo: string): string {
  return `https://github.com/${repo}.git`;
}

/** Clones into a new temporary folder, hands that to `work`, and then deletes it. */
export async function withClone<T>(
  url: string,
  work: (dir: string) => Promise<T>,
  limitMs: number = CLONE_LIMIT_MS,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'repo-city-clone-'));
  // Retries, since a git that was just stopped may not be quite gone.
  const remove = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  const forget = onInterrupt(remove);
  try {
    await cloneBare(url, dir, limitMs);
    return await work(dir);
  } finally {
    remove();
    forget();
  }
}

/** A bare clone checks no file out, so nothing of the repo is ever run. */
async function cloneBare(url: string, dir: string, limitMs: number): Promise<void> {
  // A repo that does not exist must fail, not wait for a password.
  const env = { ...gitEnv(), GIT_TERMINAL_PROMPT: '0' };
  const args = ['-c', 'core.hooksPath=/dev/null', 'clone', '--quiet', '--bare'];
  args.push('--single-branch', '--no-tags', '--', url, dir);
  // In a process group of its own, so that stopping it stops its helpers too.
  const git = spawn('git', args, { env, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const forget = onInterrupt(() => killGroup(git.pid));
  let stderr = '';
  git.stderr.setEncoding('utf8').on('data', (text: string) => {
    stderr = (stderr + text).slice(-MAX_STDERR);
  });
  let isLate = false;
  const limit = setTimeout(() => {
    isLate = true;
    killGroup(git.pid);
  }, limitMs);
  try {
    await new Promise<void>((resolve, reject) => {
      git.on('error', reject);
      git.on('close', (status, signal) => {
        if (status === 0) return resolve();
        if (isLate) {
          const seconds = Math.round(limitMs / 1000);
          return reject(new Error(`git clone took longer than ${seconds} s and was stopped`));
        }
        const how = signal ? `was stopped by ${signal}` : `exited with status ${status}`;
        reject(new Error(`git clone ${how}: ${stderr.trim()}`));
      });
    });
  } finally {
    clearTimeout(limit);
    forget();
  }
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It has already ended.
  }
}
