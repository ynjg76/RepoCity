import { describe, expect, it } from 'vitest';
import { commitAt } from '../../../src/site/ui/playback';

describe('commitAt', () => {
  it('starts at the start commit', () => {
    expect(commitAt(0, 0, 1000)).toBe(0);
    expect(commitAt(400, 0, 1000)).toBe(400);
  });

  it('replays a whole history in 20 seconds', () => {
    expect(commitAt(0, 10_000, 1001)).toBe(500);
    expect(commitAt(0, 19_999, 1000)).toBe(998);
    expect(commitAt(0, 20_000, 1000)).toBe(999);
    expect(commitAt(0, 20_000, 7)).toBe(6);
  });

  it('moves at the same speed from a later commit', () => {
    expect(commitAt(500, 5_000, 1001)).toBe(750);
  });

  it('never passes the last commit', () => {
    expect(commitAt(0, 60_000, 1000)).toBe(999);
    expect(commitAt(900, 20_000, 1000)).toBe(999);
  });

  it('spends at most a second on each commit of a short history', () => {
    expect(commitAt(0, 999, 2)).toBe(0);
    expect(commitAt(0, 1_000, 2)).toBe(1);
    expect(commitAt(0, 9_000, 11)).toBe(9);
    expect(commitAt(3, 2_000, 11)).toBe(5);
  });

  it('stays at the only commit', () => {
    expect(commitAt(0, 0, 1)).toBe(0);
    expect(commitAt(0, 20_000, 1)).toBe(0);
  });
});
