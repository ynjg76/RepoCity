import { describe, expect, it } from 'vitest';
import { lifeAt, linesAt } from '../../src/core/city';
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

describe('lifeAt', () => {
  const file: FileHistory = {
    path: 'a.js',
    changes: [
      [1, 10],
      [3, 12],
      [4, DELETED],
      [6, DELETED],
      [7, BINARY],
      [9, 20],
    ],
  };

  it('says when the current life began and when the file last changed', () => {
    expect(lifeAt(file, 1)).toEqual({ lines: 10, added: 1, changed: 1 });
    expect(lifeAt(file, 2)).toEqual({ lines: 10, added: 1, changed: 1 });
    expect(lifeAt(file, 3)).toEqual({ lines: 12, added: 1, changed: 3 });
  });

  it('starts again after a deletion', () => {
    expect(lifeAt(file, 7)).toEqual({ lines: BINARY, added: 7, changed: 7 });
    expect(lifeAt(file, 100)).toEqual({ lines: 20, added: 7, changed: 9 });
  });

  it('is null while the file does not exist', () => {
    for (const commit of [0, 4, 5, 6]) expect(lifeAt(file, commit)).toBeNull();
  });
});
