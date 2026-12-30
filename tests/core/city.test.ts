import { describe, expect, it } from 'vitest';
import { linesAt } from '../../src/core/city';
import { BINARY, DELETED, type FileHistory } from '../../src/core/history';

const file: FileHistory = {
  path: 'a.ts',
  changes: [[2, 10], [5, 0], [6, BINARY], [8, DELETED], [11, 7]],
};

describe('linesAt', () => {
  it('is null before the file exists and while it is deleted', () => {
    expect([0, 1, 8, 9, 10].map((commit) => linesAt(file, commit))).toEqual([
      null, null, null, null, null,
    ]);
  });

  it('gives the latest count at, between, and after changes', () => {
    expect([2, 3, 4, 5, 11, 12, 1000].map((commit) => linesAt(file, commit))).toEqual([
      10, 10, 10, 0, 7, 7, 7,
    ]);
  });

  it('passes BINARY through', () => {
    expect([6, 7].map((commit) => linesAt(file, commit))).toEqual([BINARY, BINARY]);
  });
});
