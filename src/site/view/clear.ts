/** Finding a place for the city, on screen, where no panel is in front of it. */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Where the city's anchor goes, and how large the city is, as a share of what it was. */
export interface Place extends Point {
  readonly scale: number;
}

/** Kept free between the city and a panel or the edge of the window. */
const MARGIN = 12;
/** A city would rather stay partly behind the words than become smaller than this. */
const LEAST_SCALE = 0.6;
/** The places tried are this far apart. */
const STEP = 6;
/** Halvings of the range of sizes, which settle the size to within 1%. */
const HALVINGS = 6;

/**
 * Places the outline of `points` clear of the panels: as large as it can be up to its own size,
 * and then as near to where it was as it can. The points are relative to `anchor`, which is where
 * they are now. Null if only a very small city would be clear of everything.
 */
export function placeClear(
  points: readonly Point[],
  anchor: Point,
  window: Size,
  panels: readonly Box[],
): Place | null {
  const hull = convexHull(points);
  const at = (scale: number) => nearestClearPlace(hull, scale, anchor, window, panels);
  const whole = at(1);
  if (whole) return whole;

  let best = at(LEAST_SCALE);
  if (!best) return null;
  let [fits, tooLarge] = [LEAST_SCALE, 1];
  for (let i = 0; i < HALVINGS; i++) {
    const scale = (fits + tooLarge) / 2;
    const place = at(scale);
    if (place) [best, fits] = [place, scale];
    else tooLarge = scale;
  }
  return best;
}

/** The place nearest to `anchor` where the hull at this scale is clear, if there is one. */
function nearestClearPlace(
  hull: readonly Point[],
  scale: number,
  anchor: Point,
  window: Size,
  panels: readonly Box[],
): Place | null {
  const shape = hull.map(({ x, y }) => ({ x: x * scale, y: y * scale }));
  const bounds = boundsOf(shape);
  const isClear = (place: Point) => panels.every((panel) => !overlaps(shape, bounds, place, panel));
  const within = {
    left: MARGIN - bounds.left,
    right: window.width - MARGIN - bounds.right,
    top: MARGIN - bounds.top,
    bottom: window.height - MARGIN - bounds.bottom,
  };
  const distance = ({ x, y }: Point) => Math.hypot(x - anchor.x, y - anchor.y);

  const fitsWindow =
    anchor.x >= within.left &&
    anchor.x <= within.right &&
    anchor.y >= within.top &&
    anchor.y <= within.bottom;
  if (fitsWindow && isClear(anchor)) return { x: anchor.x, y: anchor.y, scale };

  let nearest: Place | null = null;
  // Through the anchor, so that a move in one direction only does not drift in the other.
  for (let x = firstStep(within.left, anchor.x); x <= within.right; x += STEP) {
    for (let y = firstStep(within.top, anchor.y); y <= within.bottom; y += STEP) {
      const place = { x, y, scale };
      if ((!nearest || distance(place) < distance(nearest)) && isClear(place)) nearest = place;
    }
  }
  return nearest;
}

/** The least number from `least` up that is a whole number of steps from `through`. */
function firstStep(least: number, through: number): number {
  return through + Math.ceil((least - through) / STEP) * STEP;
}

/**
 * Whether the hull, moved to `place`, comes within the margin of the box. Two convex shapes are
 * apart exactly when some edge of one of them has the other wholly on its far side.
 */
function overlaps(hull: readonly Point[], bounds: Box, place: Point, box: Box): boolean {
  const left = box.left - MARGIN - place.x;
  const right = box.right + MARGIN - place.x;
  const top = box.top - MARGIN - place.y;
  const bottom = box.bottom + MARGIN - place.y;
  // The box's edges first.
  if (bounds.right <= left || bounds.left >= right) return false;
  if (bounds.bottom <= top || bounds.top >= bottom) return false;
  // Then the hull's: all four corners of the box beyond one of them.
  return hull.every((from, i) => {
    const to = hull[(i + 1) % hull.length]!;
    const isBeyond = (x: number, y: number) =>
      (to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x) <= 0;
    return !(
      isBeyond(left, top) &&
      isBeyond(right, top) &&
      isBeyond(left, bottom) &&
      isBeyond(right, bottom)
    );
  });
}

function boundsOf(points: readonly Point[]): Box {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  return { left, right, top: Math.min(...ys), bottom: Math.max(...ys) };
}

/**
 * The outermost of the points, in order around them, such that the inside of every edge is where
 * the cross product is positive (Andrew's monotone chain).
 */
function convexHull(points: readonly Point[]): readonly Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const turn = (a: Point, b: Point, c: Point) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const chain = (ordered: readonly Point[]) => {
    const side: Point[] = [];
    for (const point of ordered) {
      while (side.length > 1 && turn(side.at(-2)!, side.at(-1)!, point) <= 0) side.pop();
      side.push(point);
    }
    // The last point of one side begins the other.
    return side.slice(0, -1);
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}
