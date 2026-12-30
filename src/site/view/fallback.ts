import type { CityView } from './scene';

/** Puts a message where the canvas was. */
export function replaceWithMessage(canvas: HTMLCanvasElement, message: string): void {
  const paragraph = document.createElement('p');
  paragraph.className = 'message';
  paragraph.setAttribute('role', 'alert');
  paragraph.textContent = message;
  canvas.replaceWith(paragraph);
}

/** Stands in when nothing can be drawn, so that the rest of the page keeps working. */
export function idleView(): CityView {
  const nowhere = { position: [0, 0, 0], target: [0, 0, 0] } as const;
  return {
    show: async () => {},
    setCommit() {},
    frame() {},
    highlight() {},
    onPick() {},
    focus() {},
    roofOnScreen: () => null,
    refit() {},
    getCamera: () => nowhere,
    setCamera() {},
    onCameraChange() {},
    dispose() {},
  };
}
