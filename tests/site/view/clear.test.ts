import { describe, expect, it } from 'vitest';
import { placeClear, type Box } from '../../../src/site/view/clear';

/** A diamond, as a city's plate looks: 400 wide and 200 high, around its middle. */
const CITY = [{ x: -200, y: 0 }, { x: 0, y: -100 }, { x: 200, y: 0 }, { x: 0, y: 100 }];
const WINDOW = { width: 1000, height: 600 };
const MIDDLE = { x: 500, y: 300 };

const panel = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe('placeClear', () => {
  it('leaves a city that touches nothing where it is', () => {
    expect(placeClear(CITY, MIDDLE, WINDOW, [panel(0, 0, 200, 100)])).toEqual({ ...MIDDLE, scale: 1 });
  });

  it('lets a panel reach beside the corners of the city, which are empty', () => {
    expect(placeClear(CITY, MIDDLE, WINDOW, [panel(0, 0, 360, 220)])).toEqual({ ...MIDDLE, scale: 1 });
  });

  it('moves the city as little as clears a panel, at the same size', () => {
    const place = placeClear(CITY, MIDDLE, WINDOW, [panel(0, 0, 1000, 250)])!;

    expect(place.scale).toBe(1);
    expect(place.x).toBe(500);
    // Its top, 100 above the middle, is below the panel and its margin.
    expect(place.y - 100).toBeGreaterThanOrEqual(262);
    expect(place.y - 100).toBeLessThan(272);
  });

  it('shrinks the city only as far as it has to', () => {
    const place = placeClear(CITY, MIDDLE, WINDOW, [panel(0, 0, 1000, 420)])!;

    expect(place.scale).toBeLessThan(1);
    expect(place.scale).toBeGreaterThan(0.7);
    expect(place.y - 100 * place.scale).toBeGreaterThanOrEqual(432);
    expect(place.y + 100 * place.scale).toBeLessThanOrEqual(600);
  });

  it('gives up when the city would have to become very small', () => {
    expect(placeClear(CITY, MIDDLE, WINDOW, [panel(0, 0, 1000, 560)])).toBeNull();
  });

  it('outlines the city by its outermost points, in any order', () => {
    const inner = [{ x: 0, y: 0 }, { x: 50, y: 10 }];

    expect(placeClear([...inner, ...CITY].reverse(), MIDDLE, WINDOW, [panel(0, 0, 360, 220)])).toEqual({
      ...MIDDLE,
      scale: 1,
    });
  });
});
