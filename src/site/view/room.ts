import type { Box } from './clear';

/** What stands in front of the canvas, part by part, so that the gaps between them stay usable. */
const PANELS =
  '.tools, .heading > h1, .heading > p, .heading > ul, .home > *, .legend, .replay-note, .timeline';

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

/**
 * Where the words and controls are, from the top left of the canvas, while the page is not
 * scrolled. What scrolls is around the canvas, and hides what is below its end.
 */
export function readPanels(canvas: Element): readonly Box[] {
  const origin = canvas.getBoundingClientRect();
  const page = canvas.parentElement!;
  const end = page.getBoundingClientRect().bottom;
  return Array.from(canvas.ownerDocument.querySelectorAll(PANELS), (panel) => {
    const { left, top, right, bottom } = panel.getBoundingClientRect();
    if (!page.contains(panel)) return { left, top, right, bottom };
    const { scrollTop } = page;
    return { left, top: top + scrollTop, right, bottom: Math.min(bottom + scrollTop, end) };
  })
    .filter(({ left, top, right, bottom }) => right > left && bottom > top)
    .map(({ left, top, right, bottom }) => ({
      left: left - origin.left,
      top: top - origin.top,
      right: right - origin.left,
      bottom: bottom - origin.top,
    }));
}
