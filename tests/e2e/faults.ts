/**
 * What is wrong with the page at its present size and scroll position, from the boxes of its texts
 * and controls: two that meet, one that is cut off or cannot be scrolled to, or a city that is
 * neither in view nor behind backed words. Runs in the browser, so it can use nothing from outside.
 */
export function faults(): string[] {
  const main = document.querySelector('main')!;
  interface Item {
    readonly element: Element;
    readonly name: string;
    /** Where it is, also if it has scrolled out of the page. */
    readonly whole: DOMRect;
    /** The part of that which is in view. */
    readonly seen: DOMRect;
    /** Whether it scrolls with the page, as the bar at the bottom does not. */
    readonly isInPage: boolean;
  }
  const found: string[] = [];
  const items: Item[] = [];
  const isShown = (element: Element) =>
    !element.closest('.visually-hidden, canvas') &&
    element.checkVisibility({ visibilityProperty: true });
  const cut = (box: DOMRect, view: DOMRect) => {
    const top = Math.max(box.top, view.top);
    return new DOMRect(box.x, top, box.width, Math.max(0, Math.min(box.bottom, view.bottom) - top));
  };

  /** What scrolls the whole page, rather than one list. */
  let page: Element | null = document.querySelector('.heading');
  while (page && getComputedStyle(page).overflowY === 'visible') page = page.parentElement;
  const pageBox = page?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);

  const add = (element: Element, name: string, box: DOMRect) => {
    if (box.width === 0 || box.height === 0) return;
    let whole = box;
    let isInPage = false;
    // What is fixed to the window is not cut by anything around it.
    for (let at = element; at !== main && getComputedStyle(at).position !== 'fixed'; ) {
      at = at.parentElement!;
      const { overflowY } = getComputedStyle(at);
      if (overflowY === 'visible') continue;
      const view = at.getBoundingClientRect();
      const isCut = whole.top < view.top - 1 || whole.bottom > view.bottom + 1;
      // Words that let the pointer through leave the wheel and the finger to the city.
      const scrolls = overflowY !== 'hidden' && getComputedStyle(element).pointerEvents !== 'none';
      if (isCut && !scrolls) found.push(`${name} cannot be scrolled to`);
      if (at === page) isInPage = true;
      else whole = cut(whole, view);
    }
    // Out of view in a list that scrolls.
    if (whole.height === 0) return;
    const seen = isInPage ? cut(whole, pageBox) : whole;
    if (box.left < -0.5 || box.right > innerWidth + 0.5) found.push(`${name} is cut off at a side`);
    const start = isInPage ? pageBox.top - page!.scrollTop : 0;
    const isBelow = !isInPage && whole.bottom > innerHeight + 0.5;
    if (whole.top < start - 0.5 || isBelow) found.push(`${name} is out of reach`);
    items.push({ element, name, whole, seen, isInPage });
  };

  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    const text = node.textContent!.trim();
    if (!text || !isShown(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) add(parent, `"${text.slice(0, 20)}"`, box);
  }
  for (const control of main.querySelectorAll('button, input, a')) {
    if (!isShown(control) || control.closest('.drop-zone')) continue;
    const name = control.textContent?.trim().slice(0, 20) || control.getAttribute('type') || 'field';
    add(control, `[${name}]`, control.getBoundingClientRect());
  }

  const meet = (a: DOMRect, b: DOMRect, by: number) =>
    a.height > 0 &&
    b.height > 0 &&
    a.left < b.right + by &&
    a.right > b.left - by &&
    a.top < b.bottom + by &&
    a.bottom > b.top - by;
  for (const [i, a] of items.entries()) {
    for (const b of items.slice(i + 1)) {
      if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
      // The lines of one heading or sentence are set closer than their letters are high.
      const block = a.element.closest('h1, p');
      if (block !== null && block === b.element.closest('h1, p')) continue;
      // Two that scroll together also meet where nobody has scrolled to yet.
      const view = a.isInPage && b.isInPage ? 'whole' : 'seen';
      if (meet(a[view], b[view], -1)) found.push(`${a.name} meets ${b.name}`);
    }
  }

  // A later part's backing is painted over an earlier part's words, even where the parts are apart.
  const isBacked = 'moved' in main.dataset || 'crowded' in main.dataset;
  const parts = [...main.querySelectorAll('.tools, .heading, .legend, .replay-note, .timeline')];
  for (const [i, part] of parts.entries()) {
    for (const later of isBacked ? parts.slice(i + 1) : []) {
      const { x, y, width, height } = later.getBoundingClientRect();
      const edge = parseFloat(getComputedStyle(later).getPropertyValue('--backing-edge')) - 1;
      if (width === 0) continue;
      const backing = new DOMRect(x - edge, y - edge, width + 2 * edge, height + 2 * edge);
      const isLaterInPage = page !== null && page.contains(later) && getComputedStyle(later).position !== 'fixed';
      for (const { element, name, whole, seen, isInPage } of items) {
        if (!part.contains(element)) continue;
        const isUnder =
          isInPage && isLaterInPage
            ? meet(whole, backing, 0)
            : meet(seen, isLaterInPage ? cut(backing, pageBox) : backing, 0);
        if (isUnder) found.push(`${name} under the backing of ${later.className}`);
      }
    }
  }

  // Without backing, there has to be somewhere for the city to be.
  if (!isBacked) {
    const isFree = (x: number, y: number) =>
      !items.some(({ seen }) => meet(new DOMRect(x, y, 80, 60), seen, 0));
    let hasRoom = false;
    for (let y = 0; y + 60 <= innerHeight && !hasRoom; y += 10) {
      for (let x = 0; x + 80 <= innerWidth && !hasRoom; x += 10) hasRoom = isFree(x, y);
    }
    if (!hasRoom) found.push('no room for the city, and no backing');
  }
  return [...new Set(found)];
}

/**
 * Waits until the page has followed its new size, and then scrolls all of it to its 'end' or back
 * to its 'top'. Returns whether it moved. Runs in the browser too.
 */
export async function scrollPage(to: string): Promise<boolean> {
  const main = document.querySelector('main')!;
  const wait = async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
  };
  await wait();
  let page = document.querySelector('.heading')!;
  while (page.parentElement && getComputedStyle(page).overflowY === 'visible') page = page.parentElement;
  const before = page.scrollTop;
  const wasBacked = 'moved' in main.dataset;
  page.scrollTop = to === 'end' ? page.scrollHeight : 0;
  const hasMoved = page.scrollTop !== before;
  if (hasMoved) await wait();
  // Scrolling has the words backed for good. Back at the top, the page is as if just opened.
  if (to === 'end' && hasMoved && !wasBacked) main.dataset['wasBare'] = '';
  if (to === 'top' && 'wasBare' in main.dataset) {
    delete main.dataset['wasBare'];
    delete main.dataset['moved'];
  }
  return hasMoved;
}

/** Leaves out the drawing, which takes most of the time and moves nothing. Runs before the page. */
export function drawNothing(): void {
  const gl = WebGL2RenderingContext.prototype;
  for (const draw of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'] as const) {
    gl[draw] = () => {};
  }
}
