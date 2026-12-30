import { describe, expect, it } from 'vitest';
import { placeLabel } from '../../../src/site/ui/placement';

const AREA = { x: 12, y: 12, width: 1000, height: 700 };
const CARD = { width: 200, height: 100 };

describe('placeLabel', () => {
  it('floats above the roof, with its left edge on a line that ends at the roof', () => {
    const { card, line } = placeLabel({ x: 400, y: 500 }, CARD, AREA);

    expect(card.x).toBe(400);
    expect(card.y + CARD.height).toBeLessThan(500);
    expect(line).toMatchObject({ x: 400, y: card.y });
    expect(line!.y + line!.height).toBe(500);
  });

  it('turns around at the right edge, with its right edge on the line', () => {
    const { card, line } = placeLabel({ x: 950, y: 500 }, CARD, AREA);

    expect(card.x + CARD.width).toBe(950);
    expect(line!.x).toBe(950);
  });

  it('stands beside a roof that has no space above', () => {
    const roof = { x: 400, y: 80 };
    const { card, line } = placeLabel(roof, CARD, AREA);

    expect(card.x).toBeGreaterThan(roof.x);
    expect(line).toMatchObject({ x: roof.x, y: roof.y, width: card.x - roof.x });
    expect(roof.y).toBeGreaterThanOrEqual(card.y);
    expect(roof.y).toBeLessThanOrEqual(card.y + CARD.height);
  });

  it('stands on the other side of a high roof near the right edge', () => {
    const roof = { x: 950, y: 80 };
    const { card, line } = placeLabel(roof, CARD, AREA);

    expect(card.x + CARD.width).toBeLessThan(roof.x);
    expect(line!.x).toBe(card.x + CARD.width);
    expect(line!.x + line!.width).toBe(roof.x);
  });

  it('has no line to a roof that is out of sight', () => {
    for (const roof of [
      { x: -300, y: 300 },
      { x: 1900, y: 300 },
      { x: 400, y: -200 },
      { x: 400, y: 900 },
    ]) {
      expect(placeLabel(roof, CARD, AREA).line).toBeNull();
    }
  });

  it('never leaves the area', () => {
    for (let x = -500; x <= 1500; x += 37) {
      for (let y = -500; y <= 1200; y += 37) {
        const { card } = placeLabel({ x, y }, CARD, AREA);
        expect(card.x).toBeGreaterThanOrEqual(AREA.x);
        expect(card.y).toBeGreaterThanOrEqual(AREA.y);
        expect(card.x + CARD.width).toBeLessThanOrEqual(AREA.x + AREA.width);
        expect(card.y + CARD.height).toBeLessThanOrEqual(AREA.y + AREA.height);
      }
    }
  });
});
