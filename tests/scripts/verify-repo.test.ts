import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareWithGit } from '../../scripts/verify-repo';
import { BINARY, DELETED, type FileHistory, type History } from '../../src/core/history';
import { commit, git, repo, useTempRepo, write } from '../extractor/gitRepo';

useTempRepo();

const compare = (files: readonly FileHistory[]) => {
  const commits = [0, 1].map((time) => ({ hash: '0'.repeat(40), time }));
  const history: History = { repo: 'o/r', generatedAt: 0, commits, files };
  return compareWithGit(join(repo, '.git'), history);
};

const file = (path: string, lines: number): FileHistory => ({ path, changes: [[0, lines]] });

describe('compareWithGit', () => {
  const correct = [file('a.txt', 2), file('empty', 0), file('b.bin', BINARY), file('dir/\t"é', 1)];

  function seed(): void {
    write('a.txt', 'one\ntwo');
    write('empty', '');
    write('b.bin', new Uint8Array([1, 0, 2]));
    write('dir/\t"é', 'x\n');
    git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},vendor`);
    git('add', 'a.txt', 'empty', 'b.bin', 'dir');
    git('commit', '-qm', 'seed');
  }

  it('accepts a correct history, ignoring submodules and deleted files', async () => {
    seed();
    const gone: FileHistory = { path: 'gone', changes: [[0, 1], [1, DELETED]] };
    expect(await compare([...correct, gone])).toEqual({
      filesChecked: 4,
      mismatches: [],
      attributeBinary: 0,
    });
  });

  it('reports wrong counts, missing files and extra files', async () => {
    seed();
    const [, empty, binary] = correct;
    const { mismatches } = await compare([file('a.txt', 1), empty!, binary!, file('extra', 1)]);
    expect(mismatches).toEqual([
      '"a.txt": history says 1 lines, git has 2',
      '"dir/\\t\\"é": missing from the history',
      '"extra": not in git',
    ]);
  });

  it('rejects a history that lists a path twice', async () => {
    seed();
    await expect(compare([...correct, file('a.txt', 2)])).rejects.toThrow('duplicate path');
  });

  it('compares lines even for content with a NUL byte', async () => {
    write('a', 'x\0\ny\n');
    commit();
    expect((await compare([file('a', 2)])).mismatches).toEqual([]);
    expect((await compare([file('a', 3)])).mismatches).toHaveLength(1);
  });

  it('counts, without failing, a BINARY file that has no NUL byte early on', async () => {
    write('text', 'x\n');
    write('late', `${'x'.repeat(8000)}\0`);
    write('early', `${'x'.repeat(7999)}\0`);
    commit();
    const result = await compare([file('early', BINARY), file('late', BINARY), file('text', BINARY)]);
    expect(result).toEqual({ filesChecked: 3, mismatches: [], attributeBinary: 2 });
  });

  it('reads contents larger than a pipe buffer', async () => {
    write('big', 'line\n'.repeat(100_000));
    write('small', 'x\n');
    commit();
    expect((await compare([file('big', 100_000), file('small', 1)])).mismatches).toEqual([]);
  });
});
