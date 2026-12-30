import { describe, expect, test } from 'vitest';
import { stepMotion } from '../../../src/site/view/motion';

const FRAME = 1000 / 60;

describe('stepMotion', () => {
  test('covers 63% of the way in 120 ms, however many frames that takes', () => {
    const target = Float32Array.of(10, 20, 5);
    const once = Float32Array.of(0, 0, 1);
    const often = Float32Array.of(0, 0, 1);

    stepMotion(once, target, 120, false);
    for (let i = 0; i < 12; i++) stepMotion(often, target, 10, false);

    const covered = 1 - Math.exp(-1);
    expect(once[0]).toBeCloseTo(10 * covered, 4);
    expect(once[1]).toBeCloseTo(20 * covered, 4);
    expect(once[2]).toBeCloseTo(1 + 4 * covered, 4);
    expect(often[0]).toBeCloseTo(once[0]!, 3);
  });

  test('never overshoots, in either direction, even after a long pause', () => {
    const current = Float32Array.of(0, 10, 1);
    const target = Float32Array.of(4, 2, 6);

    let [x, z, height] = current;
    for (const dt of [FRAME, 500, FRAME, 60_000, FRAME]) {
      stepMotion(current, target, dt, false);
      expect(current[0]).toBeGreaterThanOrEqual(x!);
      expect(current[0]).toBeLessThanOrEqual(4);
      expect(current[1]).toBeLessThanOrEqual(z!);
      expect(current[1]).toBeGreaterThanOrEqual(2);
      expect(current[2]).toBeGreaterThanOrEqual(height!);
      expect(current[2]).toBeLessThanOrEqual(6);
      [x, z, height] = current;
    }
    expect([...current]).toEqual([...target]);
  });

  test('snap lands on the target at once', () => {
    const current = Float32Array.of(0, 0, 1, 5, 5, 2);
    const target = Float32Array.of(4, 2, 6, 5, 5, 0);

    expect(stepMotion(current, target, FRAME, true)).toBe(false);
    expect([...current]).toEqual([...target]);
  });

  test('reports moving until it lands exactly on the target', () => {
    const current = Float32Array.of(0, 0, 1);
    const target = Float32Array.of(100, 50, 6);

    let frames = 1;
    while (stepMotion(current, target, FRAME, false)) frames++;

    expect(frames).toBeGreaterThan(10);
    expect(frames).toBeLessThan(180);
    expect([...current]).toEqual([...target]);
    expect(stepMotion(current, target, FRAME, false)).toBe(false);
  });

  test('a file at height 0 jumps to its new plot and rises there', () => {
    const current = Float32Array.of(1, 1, 0);
    const target = Float32Array.of(50, 60, 5);

    expect(stepMotion(current, target, FRAME, false)).toBe(true);

    expect([...current.subarray(0, 2)]).toEqual([50, 60]);
    expect(current[2]).toBeGreaterThan(0);
    expect(current[2]).toBeLessThan(5);
  });

  test('takes a new target in the middle of a move', () => {
    const current = Float32Array.of(0, 0, 1);
    stepMotion(current, Float32Array.of(10, 0, 1), 120, false);
    const reached = current[0]!;

    stepMotion(current, Float32Array.of(0, 0, 1), FRAME, false);

    expect(current[0]).toBeLessThan(reached);
    expect(current[0]).toBeGreaterThan(0);
  });

  test('moves every file, and is done only when the last one is', () => {
    const current = Float32Array.of(1, 1, 1, 2, 2, 2);
    const target = Float32Array.of(1, 1, 1, 3, 2, 2);

    expect(stepMotion(current, target, FRAME, false)).toBe(true);
    expect(current[3]).toBeGreaterThan(2);
    expect([...current.subarray(0, 3)]).toEqual([1, 1, 1]);
  });
});
