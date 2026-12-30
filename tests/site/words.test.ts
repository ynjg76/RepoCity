import { describe, expect, it } from 'vitest';
import { BINARY, HistoryError } from '../../src/core/history';
import { dateOf, fileProblem, linesOf, loadProblem } from '../../src/site/words';

describe('loadProblem', () => {
  it('says what to do next in every case', () => {
    expect(loadProblem({ kind: 'error', reason: 'not-found' })).toMatch(/private.*spelling/);
    expect(loadProblem({ kind: 'error', reason: 'empty' })).toMatch(/no commits yet.*another repo/);
    expect(loadProblem({ kind: 'error', reason: 'network' })).toMatch(/reached.*try again/);
    expect(loadProblem({ kind: 'error', reason: 'rate-limited' })).toMatch(/in an hour/);
  });

  it('gives the local time at which the limit resets', () => {
    const resetAt = new Date(2026, 11, 30, 14, 5).getTime() / 1000;
    expect(loadProblem({ kind: 'error', reason: 'rate-limited', resetAt }, 'en-GB')).toMatch(
      /Try again at 14:05\./,
    );
  });
});

describe('fileProblem', () => {
  it.each([
    ['malformed', /not a Repo City history file, or it is damaged/],
    ['newer-version', /newer version.*Reload/],
    ['too-large', /too large/],
  ] as const)('explains %s', (code, message) => {
    expect(fileProblem(new HistoryError(code, 'secret detail'))).toMatch(message);
  });

  it('explains anything else without its details', () => {
    expect(fileProblem(new TypeError('secret detail'))).toBe(
      'This file could not be read. Choose it again, or try another one.',
    );
  });
});

describe('linesOf', () => {
  it('writes counts, binary files, and estimates', () => {
    expect(linesOf(1076, false)).toBe('1,076 lines');
    expect(linesOf(1, false)).toBe('1 line');
    expect(linesOf(BINARY, false)).toBe('Binary file');
    expect(linesOf(1076, true)).toBe('1,076 lines (estimated)');
  });
});

describe('dateOf', () => {
  it('writes the day in UTC, for people and for machines', () => {
    expect(dateOf(Date.UTC(2026, 11, 29, 23, 30) / 1000)).toEqual({
      text: '29 December 2026',
      iso: '2026-12-29',
    });
  });

  it('survives a time that no calendar reaches', () => {
    expect(dateOf(Number.MAX_SAFE_INTEGER)).toEqual({ text: 'Unknown date', iso: '' });
  });
});
