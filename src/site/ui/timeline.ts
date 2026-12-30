import { splitEras } from '../../core/eras';
import type { History } from '../../core/history';
import { commitAt } from './playback';

export interface Timeline {
  /** The bar, to be added to the page. It is hidden for a history with one commit. */
  readonly element: HTMLElement;
  /** Jumps to a commit and pauses. `onCommit` is not called. */
  setCommit(commit: number): void;
  dispose(): void;
}

/** How far Shift with an arrow key goes. */
const LONG_STEP = 100;
/** The keys that a slider handles by itself. */
const SLIDER_KEY = /^(Arrow|Page|Home|End)/;

/** In UTC, so that everyone sees the same date for a commit. */
const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A replay in progress. */
interface Replay {
  readonly from: number;
  elapsedMs: number;
  /** When it would have started in one go. Unknown until the next frame. */
  since?: number;
  frame: number;
}

/**
 * A bar with a play button, a slider over all commits, and the date. It opens at the last commit
 * and calls `onCommit` whenever the visitor or a replay changes the commit.
 */
export function createTimeline(h: History, onCommit: (commit: number) => void): Timeline {
  const last = h.commits.length - 1;
  const { element, button, range, date } = buildBar(h);
  const listeners = new AbortController();
  const { signal } = listeners;
  let shown = last;
  let replay: Replay | undefined;

  /** Updates the slider and the date. */
  function display(commit: number): void {
    range.value = String(commit);
    // The slider keeps the number within its ends.
    shown = range.valueAsNumber;
    const time = h.commits[shown]!.time * 1000;
    const text = DATE.format(time);
    date.textContent = text;
    date.dateTime = new Date(time).toISOString().slice(0, 10);
    range.setAttribute('aria-valuetext', text);
  }

  function moveTo(commit: number): void {
    const before = shown;
    display(commit);
    if (shown !== before) onCommit(shown);
  }

  function play(): void {
    if (shown === last) moveTo(0);
    replay = { from: shown, elapsedMs: 0, frame: requestAnimationFrame(advance) };
    button.textContent = 'Pause';
  }

  function pause(): void {
    if (replay) cancelAnimationFrame(replay.frame);
    replay = undefined;
    button.textContent = 'Play';
  }

  function toggle(): void {
    if (replay) pause();
    else play();
  }

  function advance(now: number): void {
    const running = replay!;
    running.since ??= now - running.elapsedMs;
    running.elapsedMs = now - running.since;
    const commit = commitAt(running.from, running.elapsedMs, h.commits.length);
    if (commit === last) pause();
    else running.frame = requestAnimationFrame(advance);
    moveTo(commit);
  }

  /** A move by hand, which ends a replay. */
  function seek(commit: number): void {
    pause();
    moveTo(commit);
  }

  /**
   * Keeps the slider from taking the current key press, which is a shortcut such as Alt+Left for
   * Back. Preventing its default action would take the shortcut away from the browser as well.
   */
  function sitOut(): void {
    range.disabled = true;
    setTimeout(() => {
      range.disabled = false;
      range.focus();
    });
  }

  function onKey(event: KeyboardEvent): void {
    const { key, shiftKey, target } = event;
    const isForUs =
      target === document.body ||
      target === document.documentElement ||
      element.contains(target as Node);
    if (!isForUs) return;
    if (event.altKey || event.ctrlKey || event.metaKey) {
      if (target === range && SLIDER_KEY.test(key)) sitOut();
      return;
    }

    const step = shiftKey ? LONG_STEP : 1;
    if (key === 'ArrowLeft') seek(shown - step);
    else if (key === 'ArrowRight') seek(shown + step);
    else if (key === 'Home') seek(0);
    else if (key === 'End') seek(last);
    // A focused button clicks itself on Space.
    else if (key === ' ' && target !== button) {
      if (!event.repeat) toggle();
    } else return;
    // Otherwise the slider would move a second time, or the page would scroll.
    event.preventDefault();
  }

  display(last);
  if (last < 1) {
    element.hidden = true;
  } else {
    button.addEventListener('click', toggle, { signal });
    // Holding the handle must stop the replay from pulling it away.
    range.addEventListener('pointerdown', pause, { signal });
    range.addEventListener('input', () => seek(range.valueAsNumber), { signal });
    document.addEventListener('keydown', onKey, { signal });
    // No frames run in the background. Forgetting `since` leaves that time out of the replay.
    const forgetStart = () => {
      if (replay) replay.since = undefined;
    };
    document.addEventListener('visibilitychange', forgetStart, { signal });
  }

  return {
    element,
    setCommit(commit) {
      pause();
      display(commit);
    },
    dispose() {
      pause();
      listeners.abort();
      element.remove();
    },
  };
}

function buildBar(h: History) {
  const element = create('div', 'timeline');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Timeline');

  const button = create('button', 'play');
  button.type = 'button';
  button.textContent = 'Play';

  const range = create('input', 'commit');
  range.type = 'range';
  range.min = '0';
  range.max = String(h.commits.length - 1);
  range.setAttribute('aria-label', 'Commit');

  const track = create('div', 'track');
  track.append(eraMarks(h), range);
  const date = create('time', 'date');
  element.append(button, track, date);
  return { element, button, range, date };
}

/** A small line where each era after the first begins, which is where the streets change. */
function eraMarks(h: History): HTMLElement {
  const marks = create('div', 'ticks');
  marks.setAttribute('aria-hidden', 'true');
  for (const { start } of splitEras(h).slice(1)) {
    const mark = create('i', 'tick');
    mark.style.setProperty('--at', String(start / (h.commits.length - 1)));
    marks.append(mark);
  }
  return marks;
}

function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  return element;
}
