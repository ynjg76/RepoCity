import { describe, expect, it } from 'vitest';
import { parseLog, type LogCommit } from '../../src/extractor/parseLog';

const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
const THIRD = 'c'.repeat(40);

/** The bytes git writes with `--raw --numstat -z`, including an empty commit. */
const LOG = Buffer.from(
  `@${FIRST} 100\0` +
    '\n:000000 100644 0000000 1111111 A\0日本 🏙.md\0' +
    ':000000 100644 0000000 2222222 A\0@a\tb\n:c\0' +
    '3\t0\t日本 🏙.md\0' +
    '-\t-\t@a\tb\n:c\0' +
    `@${SECOND} 200\0` +
    `@${THIRD} 300\0` +
    '\n:100644 160000 1111111 3333333 T\0日本 🏙.md\0' +
    '1\t3\t日本 🏙.md\0',
);

const EXPECTED: LogCommit[] = [
  {
    hash: FIRST,
    time: 100,
    files: [
      { path: '日本 🏙.md', oldMode: '000000', newMode: '100644', blob: '1111111', status: 'A', added: 3, deleted: 0 },
      { path: '@a\tb\n:c', oldMode: '000000', newMode: '100644', blob: '2222222', status: 'A', added: null, deleted: null },
    ],
  },
  { hash: SECOND, time: 200, files: [] },
  {
    hash: THIRD,
    time: 300,
    files: [
      { path: '日本 🏙.md', oldMode: '100644', newMode: '160000', blob: '3333333', status: 'T', added: 1, deleted: 3 },
    ],
  },
];

async function parse(chunks: Uint8Array[]): Promise<LogCommit[]> {
  const commits: LogCommit[] = [];
  for await (const commit of parseLog(chunks)) commits.push(commit);
  return commits;
}

describe('parseLog', () => {
  it('reads commits, files and line counts', async () => {
    expect(await parse([LOG])).toEqual(EXPECTED);
  });

  it('gives the same result for a chunk boundary at every byte', async () => {
    for (let cut = 0; cut <= LOG.length; cut++) {
      expect(await parse([LOG.subarray(0, cut), LOG.subarray(cut)])).toEqual(EXPECTED);
    }
  });

  it('gives the same result one byte at a time', async () => {
    expect(await parse([...LOG].map((byte) => Buffer.from([byte])))).toEqual(EXPECTED);
  });

  it('keeps names that are not valid UTF-8 distinct', async () => {
    const meta = (path: number) =>
      Buffer.concat([
        Buffer.from('\n:000000 100644 0000000 1111111 A\0'),
        Buffer.from([0x61, path, 0x00]),
      ]);
    const stat = (path: number) => Buffer.from([0x31, 0x09, 0x30, 0x09, 0x61, path, 0x00]);
    const log = Buffer.concat([
      Buffer.from(`@${FIRST} 1\0`),
      meta(0xe8),
      meta(0xe9).subarray(1),
      stat(0xe8),
      stat(0xe9),
    ]);
    const [commit] = await parse([log]);
    expect(commit?.files.map((file) => file.path)).toEqual(['a\\xe8', 'a\\xe9']);
  });

  it.each([
    ['empty', ''],
    ['oversized', '99999999999999999999'],
    ['negative', '-5'],
  ])('gives a commit with an %s date the previous time, or 0', async (_name, date) => {
    const log = Buffer.from(`@${FIRST} ${date}\0@${SECOND} 200\0@${THIRD} ${date}\0`);
    expect((await parse([log])).map((commit) => commit.time)).toEqual([0, 200, 200]);
  });

  it.each([
    ['cut inside a record', LOG.subarray(0, LOG.length - 3)],
    ['cut before the line counts', LOG.subarray(0, LOG.indexOf('3\t0\t'))],
    ['an unknown record', Buffer.from('surprise\0')],
    ['a file before any commit', Buffer.from('1\t0\tf\0')],
  ])('rejects output that is %s', async (_name, bytes) => {
    await expect(parse([bytes])).rejects.toThrow('git log output');
  });
});
