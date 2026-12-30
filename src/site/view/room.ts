/** The space, in pixels, that the page needs along each edge of the window. */
export interface Room {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * Reads the space that the page needs around the city. The styles decide it, in a variable like
 * `--room: 0 240 96 0`, since they also decide what stands there.
 */
export function readRoom(canvas: Element): Room {
  const sides = getComputedStyle(canvas).getPropertyValue('--room').trim().split(/\s+/);
  const [top = 0, right = 0, bottom = 0, left = 0] = sides.map((side) => Number(side) || 0);
  return { top, right, bottom, left };
}
