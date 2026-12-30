/** Hands and trackpads shake a little. Anything further is a drag. */
const MAX_MOVE_PX = 6;

/**
 * Calls back with the position of each click in normalized device coordinates (-1 to 1, y up).
 * A drag that rotates the camera also ends in a browser click, so those are left out, even if
 * they end where they began.
 */
export function listenForClicks(
  canvas: HTMLCanvasElement,
  onClick: (x: number, y: number) => void,
  signal: AbortSignal,
): void {
  let start = { x: 0, y: 0 };
  let isDrag = false;

  const down = ({ clientX, clientY, isPrimary }: PointerEvent) => {
    // A second finger turns the touch into a pinch.
    isDrag = !isPrimary;
    start = { x: clientX, y: clientY };
  };
  const move = ({ clientX, clientY }: PointerEvent) => {
    if (Math.hypot(clientX - start.x, clientY - start.y) > MAX_MOVE_PX) isDrag = true;
  };
  const click = ({ clientX, clientY }: MouseEvent) => {
    if (isDrag) return;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    onClick(((clientX - left) / width) * 2 - 1, 1 - ((clientY - top) / height) * 2);
  };
  canvas.addEventListener('pointerdown', down, { signal });
  canvas.addEventListener('pointermove', move, { signal });
  canvas.addEventListener('click', click, { signal });
}
