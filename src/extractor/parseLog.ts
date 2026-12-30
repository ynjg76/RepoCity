import { isUtf8 } from 'node:buffer';

export interface LogFile {
  readonly path: string;
  /** Git file modes; `000000` means the file is absent on that side. */
  readonly oldMode: string;
  readonly newMode: string;
  /** Full object name of the new content. */
  readonly blob: string;
  readonly status: string;
  /** `null` when git reports the file as binary. */
  readonly added: number | null;
  readonly deleted: number | null;
}

export interface LogCommit {
  readonly hash: string;
  /** Unix seconds. */
  readonly time: number;
  readonly files: readonly LogFile[];
}

type RawEntry = Omit<LogFile, 'added' | 'deleted'>;
type LineCounts = Pick<LogFile, 'added' | 'deleted'>;

/** A commit whose records are still arriving. */
interface Pending {
  readonly hash: string;
  readonly time: number;
  readonly raw: RawEntry[];
  readonly counts: Map<string, LineCounts>;
}

/** The date is empty or out of range when the commit's own date is malformed. */
const HEADER = /^@([0-9a-f]{40}|[0-9a-f]{64}) (-?\d*)$/;
/** The first raw entry of a commit follows a newline. */
const RAW = /^\n?:(\d{6}) (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([A-Z])$/;
const NUMSTAT = /^(\d+|-)\t(\d+|-)\t/;

/**
 * Reads the output of `git log --raw --numstat -z --format=@%H%x20%ct`.
 * Chunks may be split anywhere. Throws if the output is cut short.
 */
export async function* parseLog(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): AsyncGenerator<LogCommit> {
  let commit: Pending | undefined;
  /** A raw entry waiting for its path, which is the next field. */
  let meta: Omit<RawEntry, 'path'> | undefined;
  let time = 0;

  for await (const field of splitOnNul(chunks)) {
    if (meta) {
      commit?.raw.push({ ...meta, path: decodePath(field) });
      meta = undefined;
      continue;
    }
    const text = field.toString();
    const header = HEADER.exec(text);
    if (header) {
      if (commit) yield finish(commit);
      time = toTime(header[2]!, time);
      commit = { hash: header[1]!, time, raw: [], counts: new Map() };
      continue;
    }
    if (!commit) unexpected(text);
    const raw = RAW.exec(text);
    if (raw) {
      meta = { oldMode: raw[1]!, newMode: raw[2]!, blob: raw[3]!, status: raw[4]! };
      continue;
    }
    const counts = NUMSTAT.exec(text);
    if (!counts) unexpected(text);
    // The prefix is ASCII, so its length in characters is its length in bytes.
    commit.counts.set(decodePath(field.subarray(counts[0].length)), {
      added: toCount(counts[1]!),
      deleted: toCount(counts[2]!),
    });
  }

  if (meta) throw new Error('git log output ended before a file name');
  if (commit) yield finish(commit);
}

async function* splitOnNul(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): AsyncGenerator<Buffer> {
  // Pieces of a field that spans chunks. Decoded only once whole.
  let pieces: Uint8Array[] = [];
  for await (const chunk of chunks) {
    let start = 0;
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
      pieces.push(chunk.subarray(start, end));
      yield Buffer.concat(pieces);
      pieces = [];
      start = end + 1;
    }
    if (start < chunk.length) pieces.push(chunk.subarray(start));
  }
  if (pieces.length > 0) throw new Error('git log output ended inside a record');
}

/**
 * Git names are bytes. In a name that is not UTF-8, bytes above ASCII are
 * written as `\xNN`, so that different names stay different.
 */
function decodePath(bytes: Buffer): string {
  if (isUtf8(bytes)) return bytes.toString();
  return Array.from(bytes, (byte) =>
    byte < 0x80 ? String.fromCharCode(byte) : `\\x${byte.toString(16)}`,
  ).join('');
}

/** A missing or unusable date takes the previous commit's time. */
function toTime(text: string, previous: number): number {
  const time = Number(text);
  return text !== '' && Number.isSafeInteger(time) && time >= 0 ? time : previous;
}

function toCount(text: string): number | null {
  return text === '-' ? null : Number(text);
}

function finish({ hash, time, raw, counts }: Pending): LogCommit {
  const files = raw.map((entry): LogFile => {
    const count = counts.get(entry.path);
    if (!count) throw new Error('git log output has a file without line counts');
    return { ...entry, ...count };
  });
  return { hash, time, files };
}

function unexpected(text: string): never {
  throw new Error(`Unexpected git log output: ${JSON.stringify(text.slice(0, 80))}`);
}
