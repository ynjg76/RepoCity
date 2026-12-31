import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { scriptSize, summarize } from '../../scripts/bench';

describe('summarize', () => {
  /** When frames are drawn that take these times, one after the other. */
  const drawnAt = (times: readonly number[]) =>
    times.reduce<readonly number[]>((all, time) => [...all, all.at(-1)! + time], [1000]);

  it('gives the median, the 95th percentile, the longest, and how many missed a refresh', () => {
    const times = [...Array<number>(90).fill(16), ...Array<number>(8).fill(20), 34, 50];
    expect(summarize(drawnAt(times))).toEqual({
      frames: 100,
      median: 16,
      p95: 20,
      longest: 50,
      missed: 2,
    });
  });

  it('gives the same in any order', () => {
    const times = [50, 16, 16, 34, 16];
    expect(summarize(drawnAt(times))).toEqual(summarize(drawnAt([...times].reverse())));
  });

  it('refuses to sum up nothing', () => {
    expect(() => summarize([1000])).toThrow('No frames');
  });
});

describe('scriptSize', () => {
  it('adds up the compressed scripts, and nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'repo-city-'));
    try {
      const [page, worker] = ['page '.repeat(200), 'worker '.repeat(100)];
      writeFileSync(join(dir, 'index.js'), page);
      writeFileSync(join(dir, 'layout.worker.js'), worker);
      writeFileSync(join(dir, 'index.css'), 'style');
      expect(scriptSize(dir)).toBe(gzipSync(page).length + gzipSync(worker).length);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
