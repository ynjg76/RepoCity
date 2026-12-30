import { describe, expect, it } from 'vitest';
import { filesMatching } from '../../../src/site/ui/search';

const filesAt = (...paths: string[]) => paths.map((path) => ({ path, changes: [[0, 1]] as const }));

describe('filesMatching', () => {
  it('finds a text anywhere in the path, in any case, in the order of paths', () => {
    const files = filesAt('src/b.ts', 'README.md', 'lib/SRC.ts', 'src/a.ts');

    expect(filesMatching(files, 'src')).toEqual([2, 3, 0]);
  });

  it('puts a file first whose whole path was typed, so that every file can be reached', () => {
    const files = filesAt('a/index.js', 'b/index.js', 'index.js');

    expect(filesMatching(files, 'Index.js')).toEqual([2, 0, 1]);
  });

  it('finds nothing for an empty text', () => {
    expect(filesMatching(filesAt('a.ts'), '')).toEqual([]);
  });
});
