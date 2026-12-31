import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import {
  BINARY,
  DELETED,
  MAX_FILES,
  type Change,
  type Commit,
  type History,
} from '../core/history';
import { parseLog, type LogFile } from './parseLog';

export class ExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExtractError';
  }
}

const SUBMODULE_MODE = '160000';
const ABSENT_MODE = '000000';
/** How much of git's error output is kept. */
const MAX_STDERR = 4000;
const NEWLINE = 0x0a;
/** Up to the next space, but without the quote and colon that git may put after it. */
const URL_IN_TEXT = /[a-z0-9+.-]+:\/\/\S*?(?='?:?(?:\s|$))/gi;
/** Inherited variables that would point git at another repository's data. */
const REPO_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
];

/** Settings that would otherwise change what `git log` reports. */
const CONFIG = [
  'log.showRoot=true',
  'log.showSignature=false',
  'core.attributesFile=/dev/null',
  'core.bigFileThreshold=512m',
].flatMap((setting) => ['-c', setting]);

const LOG = [
  'log',
  '--first-parent',
  '--diff-merges=first-parent',
  '--reverse',
  '--raw',
  '--numstat',
  '--no-renames',
  '--no-ext-diff',
  '--no-textconv',
  // A branch or tag can be named like an abbreviated object name.
  '--no-abbrev',
  // Overrides i18n.logOutputEncoding, which could turn the output into UTF-16.
  '--encoding=UTF-8',
  // These two override diff.relative and diff.orderFile.
  '--no-relative',
  '-O/dev/null',
  '-z',
  '--format=@%H%x20%ct',
  'HEAD',
];

interface Git {
  readonly child: ChildProcessByStdio<null, Readable, Readable>;
  /** Rejects unless git exits successfully. */
  readonly done: Promise<void>;
}

/** Builds the history of the current branch of a local clone. */
export async function extractHistory(repoDir: string, repoName: string): Promise<History> {
  if (repoName === '') throw new ExtractError('The repo name is empty');
  await checkRepo(repoDir);

  const git = startGit(repoDir, [...CONFIG, ...LOG]);
  try {
    const { commits, files } = await readLog(repoDir, git.child.stdout);
    await git.done;
    const generatedAt = Math.floor(Date.now() / 1000);
    return { repo: repoName, generatedAt, commits, files };
  } catch (error) {
    // If the output ended, git's own failure explains more than the parser can.
    if (git.child.stdout.readableEnded) await git.done;
    else git.child.kill();
    throw error;
  }
}

async function checkRepo(repoDir: string): Promise<void> {
  const shallow = await gitText(repoDir, ['rev-parse', '--is-shallow-repository']).catch(
    (error: unknown) => {
      // Git names this setting when the folder is another user's, and says how to allow it.
      if (!(error instanceof GitExit) || error.message.includes('safe.directory')) throw error;
      throw new ExtractError(`Not a git repository: ${repoDir}\n${error.message}`);
    },
  );
  if (shallow === 'true') {
    throw new ExtractError(
      'This is a shallow clone, so most of the history is missing. ' +
        'In GitHub Actions, set "fetch-depth: 0" on actions/checkout. ' +
        'Locally, run "git fetch --unshallow".',
    );
  }
  await gitText(repoDir, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch((error: unknown) => {
    // With --quiet, status 1 means only that HEAD names no commit.
    if (error instanceof GitExit && error.status === 1) {
      throw new ExtractError(`The repository has no commits yet. Make one first: ${repoDir}`);
    }
    throw error;
  });
}

async function readLog(repoDir: string, output: Readable) {
  const commits: Commit[] = [];
  // Filled in place: copying per change would be quadratic on large repos.
  const files = new Map<string, Change[]>();

  for await (const { hash, time, files: changed } of parseLog(output)) {
    const index = commits.push({ hash, time }) - 1;
    for (const file of changed) {
      const changes = files.get(file.path);
      const lines = await linesAfter(repoDir, hash, file, changes?.at(-1)?.[1]);
      if (lines === undefined) continue;
      if (changes) changes.push([index, lines]);
      else files.set(file.path, [[index, lines]]);
    }
    if (files.size > MAX_FILES) {
      throw new ExtractError(`The history has more than ${MAX_FILES} files, which is too many`);
    }
  }

  return { commits, files: Array.from(files, ([path, changes]) => ({ path, changes })) };
}

/**
 * The file's line count after this commit, given its count before.
 * `undefined` means there is nothing to record.
 */
async function linesAfter(
  repoDir: string,
  hash: string,
  { path, oldMode, newMode, blob, added, deleted }: LogFile,
  previous: number | undefined,
): Promise<number | undefined> {
  // A submodule is not a file, so only the file side of a change counts.
  const isFile = newMode !== ABSENT_MODE && newMode !== SUBMODULE_MODE;
  const wasFile = previous !== undefined && previous !== DELETED;
  if (!isFile) return wasFile ? DELETED : undefined;
  if (added === null || deleted === null) return BINARY;
  if (!wasFile || oldMode === SUBMODULE_MODE) return added;
  // git gives no base count for binary content, so read the new content.
  if (previous === BINARY) return countLines(repoDir, blob, `${hash}:${path}`);
  return previous + added - deleted;
}

/** Counts lines as numstat does: a last line without a newline still counts. */
async function countLines(repoDir: string, blob: string, name: string): Promise<number> {
  let count = 0;
  let last = NEWLINE;
  // By object name: an escaped path cannot be passed back to git.
  const git = startGit(repoDir, ['cat-file', 'blob', blob]);
  git.child.stdout.on('data', (chunk: Buffer) => {
    for (let at = chunk.indexOf(NEWLINE); at !== -1; at = chunk.indexOf(NEWLINE, at + 1)) count++;
    last = chunk[chunk.length - 1] ?? last;
  });
  await git.done.catch((error: Error) => {
    throw new ExtractError(`Could not read ${name}\n${error.message}`);
  });
  return last === NEWLINE ? count : count + 1;
}

export class GitExit extends ExtractError {
  constructor(
    readonly status: number | null,
    message: string,
  ) {
    super(message);
  }
}

/** The environment, without what would override the repository git is told to use. */
export function gitEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !REPO_VARIABLES.includes(name)),
  );
}

/** Runs git directly, never through a shell. */
function startGit(repoDir: string, args: readonly string[]): Git {
  const env = gitEnv();
  const child = spawn('git', ['-C', repoDir, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  let isCut = false;
  child.stderr.setEncoding('utf8').on('data', (text: string) => {
    stderr += text;
    isCut ||= stderr.length > MAX_STDERR;
    stderr = stderr.slice(-MAX_STDERR);
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', (error: NodeJS.ErrnoException) => {
      const reason = error.code === 'ENOENT' ? 'git is not installed' : error.message;
      reject(new ExtractError(`Could not run git: ${reason}`));
    });
    child.on('close', (status, signal) => {
      if (status === 0) return resolve();
      const how = signal ? `was stopped by ${signal}` : `exited with status ${status}`;
      // Without any URL, since one can hold a token. A cut line may begin within one.
      const whole = isCut ? stderr.replace(/^[^\n]*/, '') : stderr;
      reject(new GitExit(status, `git ${how}\n${whole.trim().replace(URL_IN_TEXT, '<url>')}`));
    });
  });
  // Callers await this later; an early failure must not count as unhandled.
  done.catch(() => {});
  return { child, done };
}

export async function gitText(repoDir: string, args: readonly string[]): Promise<string> {
  const git = startGit(repoDir, args);
  let text = '';
  git.child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    text += chunk;
  });
  await git.done;
  return text.trim();
}
