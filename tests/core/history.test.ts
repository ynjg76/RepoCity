import { describe, expect, it } from 'vitest';
import {
  BINARY,
  DELETED,
  HistoryError,
  decodeHistory,
  encodeHistory,
  type History,
} from '../../src/core/history';

const SHA1 = 'a'.repeat(40);
const SHA256 = '0123456789abcdef'.repeat(4);

const history: History = {
  repo: 'o/r',
  generatedAt: 1_800_000_000,
  commits: [
    { hash: SHA1, time: 0 },
    { hash: SHA256, time: 1_700_000_000 },
  ],
  files: [
    { path: 'src/a.ts', changes: [[0, 10], [1, 0]] },
    { path: 'old.txt', changes: [[0, 3], [1, DELETED]] },
    { path: 'logo.png', changes: [[0, BINARY]] },
    { path: '__proto__', changes: [[1, 1]] },
    { path: 'tab\there "quoted" 🏙', changes: [[1, 2]] },
  ],
};

const wire = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    v: 1,
    repo: 'o/r',
    generatedAt: 0,
    commits: [
      [SHA1, 0],
      [SHA256, 1],
    ],
    files: [['a.ts', 0, 1]],
    ...overrides,
  });

const manyFiles = (count: number): string =>
  wire({ files: Array.from({ length: count }, (_, i) => [`f${i}`, 0, 1]) });

const errorCode = (json: string): string | undefined => {
  try {
    decodeHistory(json);
  } catch (error) {
    if (error instanceof HistoryError) return error.code;
    throw error;
  }
  return undefined;
};

describe('encodeHistory', () => {
  it('writes the wire format', () => {
    const json = encodeHistory({
      repo: 'o/r',
      generatedAt: 0,
      commits: [{ hash: SHA1, time: 5 }],
      files: [{ path: 'a.ts', changes: [[0, 7]] }],
    });

    expect(JSON.parse(json)).toEqual({
      v: 1,
      repo: 'o/r',
      generatedAt: 0,
      commits: [[SHA1, 5]],
      files: [['a.ts', 0, 7]],
    });
  });
});

describe('decodeHistory', () => {
  it('round-trips a history', () => {
    expect(decodeHistory(encodeHistory(history))).toEqual(history);
  });

  it('rejects a newer version', () => {
    expect(errorCode(wire({ v: 2 }))).toBe('newer-version');
  });

  it('reports a newer version even when other fields are unrecognized', () => {
    expect(errorCode(JSON.stringify({ v: 2, layers: [] }))).toBe('newer-version');
  });

  it.each<[string, string]>([
    ['not JSON', '{'],
    ['not an object', 'null'],
    ['an array', '[]'],
    ['a missing version', wire({ v: undefined })],
    ['a version below 1', wire({ v: 0 })],
    ['a string version', wire({ v: '2' })],
    ['a missing repo', wire({ repo: undefined })],
    ['an empty repo', wire({ repo: '' })],
    ['a numeric repo', wire({ repo: 1 })],
    ['a missing generatedAt', wire({ generatedAt: undefined })],
    ['a negative generatedAt', wire({ generatedAt: -1 })],
    ['a fractional generatedAt', wire({ generatedAt: 1.5 })],
    ['a missing commit list', wire({ commits: undefined })],
    ['no commits', wire({ commits: [], files: [] })],
    ['a commit that is not a pair', wire({ commits: [[SHA1]] })],
    ['a commit with extra values', wire({ commits: [[SHA1, 0, 0]] })],
    ['a short hash', wire({ commits: [['a'.repeat(39), 0]] })],
    ['a hash of in-between length', wire({ commits: [['a'.repeat(52), 0]] })],
    ['a non-hex hash', wire({ commits: [['g'.repeat(40), 0]] })],
    ['a numeric hash', wire({ commits: [[1, 0]] })],
    ['a string time', wire({ commits: [[SHA1, '0']] })],
    ['a negative time', wire({ commits: [[SHA1, -1]] })],
    ['a fractional time', wire({ commits: [[SHA1, 0.5]] })],
    ['an infinite time', wire().replace(`"${SHA1}",0`, `"${SHA1}",1e999`)],
    ['a missing file list', wire({ files: undefined })],
    ['a file that is not a list', wire({ files: ['a.ts'] })],
    ['a duplicate path', wire({ files: [['a', 0, 1], ['a', 0, 1]] })],
    ['an empty path', wire({ files: [['', 0, 1]] })],
    ['a numeric path', wire({ files: [[1, 0, 1]] })],
    ['a file with no changes', wire({ files: [['a']] })],
    ['a commit index without lines', wire({ files: [['a', 0, 1, 1]] })],
    ['a commit index out of range', wire({ files: [['a', 2, 1]] })],
    ['a negative commit index', wire({ files: [['a', -1, 1]] })],
    ['a fractional commit index', wire({ files: [['a', 0.5, 1]] })],
    ['a string commit index', wire({ files: [['a', '0', 1]] })],
    ['a repeated commit index', wire({ files: [['a', 0, 1, 0, 2]] })],
    ['decreasing commit indexes', wire({ files: [['a', 1, 1, 0, 2]] })],
    ['lines of -3', wire({ files: [['a', 0, -3]] })],
    ['lines of 1.5', wire({ files: [['a', 0, 1.5]] })],
    ['string lines', wire({ files: [['a', 0, '1']] })],
    ['a first change of DELETED', wire({ files: [['a', 0, DELETED]] })],
  ])('rejects malformed files: %s', (_, json) => {
    expect(errorCode(json)).toBe('malformed');
  });

  it('accepts 200,000 files', () => {
    expect(decodeHistory(manyFiles(200_000)).files).toHaveLength(200_000);
  });

  it('rejects too many files', () => {
    expect(errorCode(manyFiles(200_001))).toBe('too-large');
  });
});
