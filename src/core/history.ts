/** A file's line count after it was removed. */
export const DELETED = -1;
/** A file's line count when its content is binary. */
export const BINARY = -2;

const VERSION = 1;
export const MAX_FILES = 200_000;
/** SHA-1 or SHA-256 object name. */
export const HASH_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/** `commit` indexes `History.commits`; `lines` is a count, `DELETED`, or `BINARY`. */
export type Change = readonly [commit: number, lines: number];

export interface Commit {
  readonly hash: string;
  /** Unix seconds. */
  readonly time: number;
}

export interface FileHistory {
  readonly path: string;
  readonly changes: readonly Change[];
}

export interface History {
  readonly repo: string;
  readonly generatedAt: number;
  readonly commits: readonly Commit[];
  readonly files: readonly FileHistory[];
}

export class HistoryError extends Error {
  readonly code: 'malformed' | 'newer-version' | 'too-large';

  constructor(code: HistoryError['code'], message: string) {
    super(message);
    this.name = 'HistoryError';
    this.code = code;
  }
}

export function encodeHistory(h: History): string {
  return JSON.stringify({
    v: VERSION,
    repo: h.repo,
    generatedAt: h.generatedAt,
    commits: h.commits.map(({ hash, time }) => [hash, time]),
    files: h.files.map(({ path, changes }) => [path, ...changes.flat()]),
  });
}

/** Parses and validates a history file. Throws `HistoryError`. */
export function decodeHistory(json: string): History {
  const data = parseObject(json);

  // Checked first: a newer format may change every other field.
  const version = data['v'];
  if (typeof version === 'number' && version > VERSION) {
    throw new HistoryError('newer-version', `History format ${version} is newer than ${VERSION}`);
  }
  if (version !== VERSION) malformed('unknown format version');

  const repo = data['repo'];
  if (typeof repo !== 'string' || repo === '') malformed('repo must be a non-empty string');

  const generatedAt = data['generatedAt'];
  if (!isCount(generatedAt)) malformed('generatedAt must be a non-negative integer');

  const commits = decodeCommits(data['commits']);
  const files = decodeFiles(data['files'], commits.length);
  return { repo, generatedAt, commits, files };
}

function malformed(reason: string): never {
  throw new HistoryError('malformed', `Malformed history file: ${reason}`);
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function parseObject(json: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    malformed('not valid JSON');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    malformed('not an object');
  }
  return data as Record<string, unknown>;
}

function decodeCommits(value: unknown): readonly Commit[] {
  if (!Array.isArray(value) || value.length === 0) malformed('no commits');
  return value.map((entry: unknown): Commit => {
    if (!Array.isArray(entry) || entry.length !== 2) malformed('commit must be [hash, time]');
    const [hash, time] = entry as unknown[];
    if (typeof hash !== 'string' || !HASH_PATTERN.test(hash)) malformed('invalid commit hash');
    if (!isCount(time)) malformed('commit time must be a non-negative integer');
    return { hash, time };
  });
}

function decodeFiles(value: unknown, commitCount: number): readonly FileHistory[] {
  if (!Array.isArray(value)) malformed('files must be a list');
  if (value.length > MAX_FILES) {
    throw new HistoryError('too-large', `History has more than ${MAX_FILES} files`);
  }
  // A Set, so that paths like "__proto__" are ordinary values.
  const seen = new Set<string>();
  return value.map((entry: unknown): FileHistory => {
    if (!Array.isArray(entry)) malformed('file must be a list');
    const [path, ...values] = entry as unknown[];
    if (typeof path !== 'string' || path === '') malformed('path must be a non-empty string');
    if (seen.has(path)) malformed('duplicate path');
    seen.add(path);
    return { path, changes: decodeChanges(values, commitCount) };
  });
}

/** Reads the flat `commit, lines, commit, lines, ...` tail of a file entry. */
function decodeChanges(values: readonly unknown[], commitCount: number): readonly Change[] {
  if (values.length === 0 || values.length % 2 !== 0) malformed('changes must be pairs');
  const changes: Change[] = [];
  let previous = -1;
  for (let i = 0; i < values.length; i += 2) {
    const commit = values[i];
    const lines = values[i + 1];
    if (!isCount(commit) || commit >= commitCount) malformed('commit index out of range');
    if (commit <= previous) malformed('commit indexes must increase');
    if (!Number.isSafeInteger(lines) || (lines as number) < BINARY) malformed('invalid line count');
    if (i === 0 && lines === DELETED) malformed('a file cannot start deleted');
    changes.push([commit, lines as number]);
    previous = commit;
  }
  return changes;
}
