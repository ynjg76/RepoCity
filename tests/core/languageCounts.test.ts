import { describe, expect, it } from 'vitest';
import { linesAt } from '../../src/core/city';
import { languageOf } from '../../src/core/building';
import { BINARY, DELETED, type Change } from '../../src/core/history';
import { createLanguageCounter } from '../../src/core/languageCounts';
import { historyOf, randomInts } from './histories';

const plain = (counts: ReturnType<ReturnType<typeof createLanguageCounter>>) =>
  counts.map(({ language, count }) => [language.name, count]);

describe('createLanguageCounter', () => {
  it('counts the living files, most first and then by name', () => {
    const h = historyOf(3, [
      ['a.js', [0, 1], [2, DELETED]],
      ['b.js', [0, 1], [1, 5]],
      ['a.css', [1, 1]],
      ['b.css', [1, 1]],
      ['a.html', [1, 1]],
      ['logo.png', [1, BINARY]],
      ['__proto__', [2, 0]],
    ]);
    const countAt = createLanguageCounter(h);

    expect(plain(countAt(0))).toEqual([['JavaScript', 2]]);
    expect(plain(countAt(1))).toEqual([
      ['CSS', 2],
      ['JavaScript', 2],
      ['HTML', 1],
      ['Other', 1],
    ]);
    expect(plain(countAt(2))).toEqual([
      ['CSS', 2],
      ['Other', 2],
      ['HTML', 1],
      ['JavaScript', 1],
    ]);
  });

  it('matches a full count after any jump, forward or back', () => {
    const random = randomInts(8);
    const commits = 60;
    const extensions = ['js', 'css', 'py', 'nothing'];
    const h = historyOf(
      commits,
      Array.from({ length: 200 }, (_, i) => {
        const changes: Change[] = [];
        for (let c = random(commits); c < commits; c += 1 + random(20)) {
          changes.push([c, changes.length > 0 && random(3) === 0 ? DELETED : random(50)]);
        }
        return [`${i}.${extensions[random(4)]}`, ...changes] as const;
      }).filter(([, ...changes]) => changes.length > 0),
    );
    const countAt = createLanguageCounter(h);

    for (let jump = 0; jump < 100; jump++) {
      const commit = random(commits);
      const expected: Record<string, number> = {};
      for (const file of h.files) {
        if (linesAt(file, commit) === null) continue;
        const { name } = languageOf(file.path);
        expected[name] = (expected[name] ?? 0) + 1;
      }
      expect(Object.fromEntries(plain(countAt(commit)))).toEqual(expected);
    }
  });
});
