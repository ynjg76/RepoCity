import { describe, expect, it } from 'vitest';
import type { OpenCity } from '../../../src/site/app';
import { noticesOf } from '../../../src/site/ui/heading';
import { historyOf } from '../../core/histories';

const city = (parts: Partial<OpenCity>): OpenCity => ({
  history: historyOf(1, [['a.js', [0, 1]]]),
  repo: { owner: 'o', repo: 'r' },
  isToday: true,
  isIncomplete: true,
  replayWouldHelp: true,
  isShareable: true,
  notices: [],
  ...parts,
});

describe('noticesOf', () => {
  it('says nothing about a complete city', () => {
    expect(noticesOf(city({ isIncomplete: false, notices: ['Other.'] }))).toEqual(['Other.']);
  });

  it('advises the owner to turn on replay when that would help', () => {
    expect(noticesOf(city({}))).toEqual([expect.stringMatching(/^Incomplete.*owner can turn on replay/)]);
  });

  it('points to GitHub instead when replay would not help', () => {
    const [notice, ...others] = noticesOf(city({ replayWouldHelp: false, notices: ['Damaged.'] }));
    expect(notice).toMatch(/^Incomplete.*on GitHub\.$/);
    expect(notice).not.toMatch(/replay/);
    expect(others).toEqual(['Damaged.']);
  });
});
