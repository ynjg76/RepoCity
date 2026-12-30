import type { Point } from '../view/scene';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Placement {
  readonly card: Point;
  /** From the roof to the card, or null if the roof is out of sight. */
  readonly line: Rect | null;
}

/** How far above its roof a label floats, and how far beside it where there is no space above. */
const ABOVE = 74;
const BESIDE = 32;
const LINE_WIDTH = 1.5;

/**
 * Places a card near a roof, always inside `area`. It floats above, with its left edge on a line
 * that rises from the roof. Near the right edge it is turned around, and near the top it stands
 * beside the roof instead.
 */
export function placeLabel(
  roof: Point,
  card: Pick<Rect, 'width' | 'height'>,
  area: Rect,
): Placement {
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  const isBeside = roof.y - ABOVE - card.height < area.y;
  const gap = isBeside ? BESIDE : 0;
  const isTurned = roof.x + gap + card.width > right;

  const wantedX = isTurned ? roof.x - gap - card.width : roof.x + gap;
  const wantedY = isBeside ? roof.y - card.height / 2 : roof.y - ABOVE - card.height;
  const x = clamp(wantedX, area.x, right - card.width);
  const y = clamp(wantedY, area.y, bottom - card.height);

  // A card that had to move away from the roof no longer has an edge for the line to meet.
  const isInSight = x === wantedX && roof.y >= area.y && roof.y <= bottom;
  if (!isInSight) return { card: { x, y }, line: null };
  if (isBeside) {
    const start = isTurned ? roof.x - gap : roof.x;
    return { card: { x, y }, line: { x: start, y: roof.y, width: gap, height: LINE_WIDTH } };
  }
  return { card: { x, y }, line: { x: roof.x, y, width: LINE_WIDTH, height: roof.y - y } };
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high));
}
