import { languageOf } from '../../core/building';
import { lifeAt } from '../../core/city';
import type { OpenCity } from '../app';
import { fileLink } from '../url';
import type { Point } from '../view/scene';
import { dateOf, linesOf } from '../words';
import { create, createButton, createOutsideLink, setText } from './dom';
import { placeLabel, type Rect } from './placement';

/** What Escape closes first when it has the focus. */
const OPEN_AROUND_FOCUS =
  '.has-panel:has([aria-expanded="true"]), [role="combobox"][aria-expanded="true"]';
/** The least space between the card and the edges of the window or the timeline. */
const MARGIN = 12;
/** The label stops following its building after so many frames without a movement. */
const REST_FRAMES = 12;
/** As in the styles, which then give the card a fixed place. */
const NARROW = '(max-width: 600px)';

export interface Details {
  readonly element: HTMLElement;
  setCommit(commit: number): void;
  /** Keeps the label on its building while either of them moves. */
  follow(): void;
  /** Places the label at once, to be called whenever the camera has moved. */
  place(): void;
  dispose(): void;
}

/**
 * The label of one building: what its file is at the shown commit, and a line to its roof.
 * `leave` moves the focus elsewhere when the label has to hide while it holds it.
 */
export function createDetails(
  city: OpenCity,
  file: number,
  roofOnScreen: (file: number) => Point | null,
  close: () => void,
  leave: () => void,
): Details {
  const history = city.history.files[file]!;
  const { element, card, line, facts, link } = buildDetails(history.path, close);
  const narrow = matchMedia(NARROW);
  let frame = 0;

  function setCommit(commit: number): void {
    const life = lifeAt(history, commit);
    if (!life) return;
    const { commits } = city.history;
    const dates = city.isToday
      ? []
      : [
          `Added ${dateOf(commits[life.added]!.time).text}`,
          `Last changed ${dateOf(commits[life.changed]!.time).text}`,
        ];
    const texts = [languageOf(history.path).name, linesOf(life.lines, city.isToday), ...dates];
    facts.forEach((fact, i) => setText(fact, texts[i] ?? ''));

    const href = city.repo && fileLink(city.repo, commits[commit]!.hash, history.path);
    link.hidden = href === null;
    if (href !== null && link.href !== href) link.href = href;
    follow();
  }

  function place(): void {
    const roof = narrow.matches ? null : roofOnScreen(file);
    // Behind the camera there is nothing to point at. Narrow windows have a fixed place instead.
    const isHidden = !roof && !narrow.matches;
    // Asked first: hiding what has the focus drops it to the body of the page.
    if (isHidden && card.contains(document.activeElement)) leave();
    card.hidden = isHidden;
    line.hidden = !roof;
    if (!roof) return;
    const at = placeLabel(roof, { width: card.offsetWidth, height: card.offsetHeight }, freeArea());
    card.style.transform = `translate(${at.card.x}px, ${at.card.y}px)`;
    line.hidden = at.line === null;
    if (!at.line) return;
    line.style.transform = `translate(${at.line.x}px, ${at.line.y}px)`;
    line.style.width = `${at.line.width}px`;
    line.style.height = `${at.line.height}px`;
  }

  /** The window without the bar at its bottom, less a margin. */
  function freeArea(): Rect {
    const bar = document.querySelector('.timeline:not([hidden])')?.getBoundingClientRect();
    const bottom = bar?.top ?? innerHeight;
    return {
      x: MARGIN,
      y: MARGIN,
      width: innerWidth - 2 * MARGIN,
      height: bottom - 2 * MARGIN,
    };
  }

  function follow(): void {
    cancelAnimationFrame(frame);
    let last = '';
    let still = 0;
    const next = () => {
      place();
      const now = card.style.transform + line.style.transform;
      still = now === last ? still + 1 : 0;
      last = now;
      if (still < REST_FRAMES) frame = requestAnimationFrame(next);
    };
    next();
  }

  const listeners = new AbortController();
  const { signal } = listeners;
  addEventListener('resize', follow, { signal });
  narrow.addEventListener('change', follow, { signal });
  // Heard before anything else, so that the search keeps its text for another press.
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || (event.target as Element).closest(OPEN_AROUND_FOCUS)) return;
    event.stopPropagation();
    event.preventDefault();
    close();
  };
  document.addEventListener('keydown', onKey, { capture: true, signal });

  return {
    element,
    setCommit,
    follow,
    place,
    dispose() {
      cancelAnimationFrame(frame);
      listeners.abort();
      element.remove();
    },
  };
}

function buildDetails(path: string, close: () => void) {
  const facts = Array.from({ length: 4 }, () => create('p'));
  const link = createOutsideLink('View on GitHub');
  const button = createButton('close', '', close);
  button.setAttribute('aria-label', 'Close');
  const card = create('div', 'details-card', create('strong', '', path), ...facts, link, button);
  const line = create('i', 'details-line');
  const element = create('div', 'details', line, card);
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Selected building');
  return { element, card, line, facts, link };
}
