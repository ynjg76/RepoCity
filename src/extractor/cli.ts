import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { encodeHistory } from '../core/history';
import { extractHistory, GitExit, gitText } from './extract';

const DEFAULT_OUTPUT = 'history.json.gz';
/** `git remote` exits with this status when there is no such remote. */
const NO_SUCH_REMOTE = 2;
const ASK_FOR_REPO = 'pass --repo <owner/name>';

const GITHUB_ORIGINS = [
  /^git@github\.com:(.+?)(?:\.git)?$/,
  // A login or token may come before the host.
  /^https:\/\/(?:[^/?#]*@)?github\.com\/(.+?)(?:\.git)?$/,
  /^ssh:\/\/git@github\.com\/(.+?)(?:\.git)?$/,
];
const REPO_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;

export function isRepoName(name: string): boolean {
  return REPO_NAME.test(name);
}

/** Runs `repo-city` in `cwd` and returns the exit code. */
export async function run(argv: readonly string[], cwd: string): Promise<number> {
  try {
    await writeHistory(argv, cwd);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`repo-city: ${message.trim().replace(/\s*[\r\n]\s*/g, ' ')}\n`);
    return 1;
  }
}

async function writeHistory(argv: readonly string[], cwd: string): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: { out: { type: 'string' }, repo: { type: 'string' } },
  });
  if (values.repo !== undefined && !isRepoName(values.repo)) {
    throw new Error('--repo must look like owner/name');
  }
  const history = await extractHistory(cwd, values.repo ?? (await originRepo(cwd)));
  const data = gzipSync(encodeHistory(history));
  const path = resolve(cwd, values.out ?? DEFAULT_OUTPUT);
  await replaceFile(path, data);
  process.stdout.write(
    `${history.commits.length} commits, ${history.files.length} files (including deleted)\n` +
      `Wrote ${data.length} bytes to ${path}\n`,
  );
}

/** The GitHub repo that `origin` points to. Never prints the URL: it can hold a token. */
async function originRepo(cwd: string): Promise<string> {
  const url = await gitText(cwd, ['remote', 'get-url', 'origin']).catch((error: unknown) => {
    if (error instanceof GitExit && error.status === NO_SUCH_REMOTE) {
      throw new Error(`There is no origin remote; ${ASK_FOR_REPO}`);
    }
    throw error;
  });
  for (const pattern of GITHUB_ORIGINS) {
    const name = pattern.exec(url)?.[1];
    if (name !== undefined && isRepoName(name)) return name;
  }
  throw new Error(`The origin remote is not a GitHub repository; ${ASK_FOR_REPO}`);
}

/** Writes beside the target first, so a failure never leaves a partial file there. */
async function replaceFile(path: string, data: Uint8Array): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
