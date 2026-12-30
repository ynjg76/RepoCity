/**
 * Checks the extractor against a real GitHub repo: `npm run verify -- <owner/name>`.
 * What the history should say is read straight from git, without the extractor's code.
 */
import { spawn } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import { rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { BINARY, DELETED, decodeHistory, encodeHistory, type History } from '../src/core/history';
import { isRepoName } from '../src/extractor/cli';
import { extractHistory, gitEnv } from '../src/extractor/extract';

/** Content with a NUL byte this early is binary. */
const BINARY_PROBE = 8000;
const SUBMODULE_MODE = '160000';
const MAX_SHOWN = 50;

export interface Comparison {
  readonly filesChecked: number;
  readonly mismatches: readonly string[];
  /** Files marked binary without a NUL byte, as .gitattributes can do. */
  readonly attributeBinary: number;
}

interface Entry {
  readonly path: string;
  readonly blob: string;
}

/** Compares every file of the history's last commit with what git holds. */
export async function compareWithGit(gitDir: string, history: History): Promise<Comparison> {
  // Rejects what the site would, such as a path listed twice, which the Map would hide.
  decodeHistory(encodeHistory(history));
  const recorded = new Map(
    history.files
      .map((file) => [file.path, file.changes.at(-1)?.[1]] as const)
      .filter(([, lines]) => lines !== DELETED),
  );
  const entries = await listFiles(gitDir);
  const mismatches: string[] = [];
  let attributeBinary = 0;
  let at = 0;

  for await (const content of readBlobs(gitDir, entries.map((entry) => entry.blob))) {
    const { path } = entries[at++]!;
    const lines = recorded.get(path);
    recorded.delete(path);
    if (lines === undefined) {
      mismatches.push(`${JSON.stringify(path)}: missing from the history`);
    } else if (lines === BINARY) {
      if (!content.subarray(0, BINARY_PROBE).includes(0)) attributeBinary++;
    } else if (lines !== countLines(content)) {
      mismatches.push(`${JSON.stringify(path)}: history says ${lines} lines, git has ${countLines(content)}`);
    }
  }

  if (at !== entries.length) throw new Error(`git returned ${at} of ${entries.length} files`);
  for (const path of recorded.keys()) mismatches.push(`${JSON.stringify(path)}: not in git`);
  return { filesChecked: at, mismatches, attributeBinary };
}

/** A last line without a newline still counts. */
function countLines(content: Buffer): number {
  let count = 0;
  for (let at = content.indexOf('\n'); at !== -1; at = content.indexOf('\n', at + 1)) count++;
  return content.length > 0 && content[content.length - 1] !== 0x0a ? count + 1 : count;
}

/** The files of HEAD, without submodules. */
async function listFiles(gitDir: string): Promise<readonly Entry[]> {
  const chunks: Buffer[] = [];
  const git = startGit([`--git-dir=${gitDir}`, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD']);
  git.child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  await git.done;

  const output = Buffer.concat(chunks);
  const entries: Entry[] = [];
  for (let start = 0, end = output.indexOf(0); end !== -1; end = output.indexOf(0, start)) {
    // Each record is "<mode> <type> <object>\t<path>".
    const record = output.subarray(start, end);
    const tab = record.indexOf('\t');
    const [mode, , blob] = record.toString('ascii', 0, tab).split(' ');
    if (mode !== SUBMODULE_MODE) entries.push({ path: nameOf(record.subarray(tab + 1)), blob: blob! });
    start = end + 1;
  }
  return entries;
}

/** The history writes bytes above ASCII as `\xNN` in names that are not UTF-8. */
function nameOf(bytes: Buffer): string {
  if (isUtf8(bytes)) return bytes.toString();
  return bytes.toString('latin1').replace(/[\x80-\xff]/g, (c) => `\\x${c.charCodeAt(0).toString(16)}`);
}

/** The contents of the blobs, in order, through one git process. */
async function* readBlobs(gitDir: string, blobs: readonly string[]): AsyncGenerator<Buffer> {
  const git = startGit([`--git-dir=${gitDir}`, 'cat-file', '--batch']);
  git.child.stdin.end(blobs.map((blob) => `${blob}\n`).join(''));
  try {
    yield* splitBatch(git.child.stdout);
    await git.done;
  } finally {
    git.child.kill();
  }
}

/** Reads `<object> blob <size>\n<content>\n` records. */
async function* splitBatch(output: Readable): AsyncGenerator<Buffer> {
  let parts: Buffer[] = [];
  let length = 0;
  /** Bytes of content and newline still expected, once the header is read. */
  let needed: number | undefined;
  const joined = () => (parts.length === 1 ? parts[0]! : Buffer.concat(parts));
  const keep = (rest: Buffer) => {
    parts = [rest];
    length = rest.length;
  };

  for await (const chunk of output as AsyncIterable<Buffer>) {
    parts.push(chunk);
    length += chunk.length;
    for (;;) {
      if (needed === undefined) {
        const buffer = joined();
        const end = buffer.indexOf('\n');
        keep(buffer);
        if (end === -1) break;
        const header = buffer.toString('ascii', 0, end);
        const size = /^[0-9a-f]+ blob (\d+)$/.exec(header)?.[1];
        if (size === undefined) throw new Error(`Unexpected git cat-file output: ${header}`);
        needed = Number(size) + 1;
        keep(buffer.subarray(end + 1));
      }
      if (length < needed) break;
      const buffer = joined();
      yield buffer.subarray(0, needed - 1);
      keep(buffer.subarray(needed));
      needed = undefined;
    }
  }
}

/** Runs git directly, never through a shell. */
function startGit(args: readonly string[]) {
  // A repo that does not exist must fail, not wait for a password.
  const env = { ...gitEnv(), GIT_TERMINAL_PROMPT: '0' };
  const child = spawn('git', args, { env, stdio: ['pipe', 'pipe', 'inherit'] });
  // If git exits early, "done" reports it. The broken pipe must not end the script first.
  child.stdin.on('error', () => {});
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status, signal) => {
      if (status === 0) resolve();
      else reject(new Error(`git ${args.join(' ')} failed with ${signal ?? `status ${status}`}`));
    });
  });
  // Awaited later; an early failure must not count as unhandled.
  done.catch(() => {});
  return { child, done };
}

async function verify(repo: string): Promise<number> {
  const clone = await mkdtemp(join(tmpdir(), 'repo-city-verify-'));
  const remove = () => rmSync(clone, { recursive: true, force: true });
  const interrupted = () => {
    remove();
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  try {
    const url = `https://github.com/${repo}.git`;
    await startGit(['clone', '--quiet', '--bare', '--single-branch', url, clone]).done;

    const started = performance.now();
    const history = await extractHistory(clone, repo);
    const seconds = (performance.now() - started) / 1000;
    // In kilobytes. Read now, so that it does not include the comparison.
    const peakMegabytes = process.resourceUsage().maxRSS / 1024;

    const { filesChecked, mismatches, attributeBinary } = await compareWithGit(clone, history);
    console.log(
      [
        `repo: ${repo}`,
        `commits: ${history.commits.length}`,
        `files checked: ${filesChecked}`,
        `mismatches: ${mismatches.length}`,
        `marked binary by attributes: ${attributeBinary}`,
        `extraction: ${seconds.toFixed(1)} s`,
        `peak memory: ${peakMegabytes.toFixed(0)} MB`,
        `compressed history: ${gzipSync(encodeHistory(history)).length} bytes`,
        ...mismatches.slice(0, MAX_SHOWN).map((mismatch) => `  ${mismatch}`),
      ].join('\n'),
    );
    return mismatches.length === 0 ? 0 : 1;
  } finally {
    process.off('SIGINT', interrupted);
    remove();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [repo, ...rest] = process.argv.slice(2);
  if (repo === undefined || rest.length > 0 || !isRepoName(repo)) {
    console.error('Usage: npm run verify -- <owner/name>');
    process.exitCode = 1;
  } else {
    process.exitCode = await verify(repo);
  }
}
