import type { OpenCity } from '../app';
import { parseRepoInput } from '../url';
import { countOf, dateOf } from '../words';
import { create, setText } from './dom';

const INCOMPLETE = 'Incomplete: this repo has more files than GitHub lists at once.';
const TURN_ON_REPLAY = 'Its owner can turn on replay, which reads them all.';
const BROWSE_INSTEAD = 'You can browse all of them on GitHub.';

export interface Heading {
  readonly element: HTMLElement;
  focus(): void;
  /** Shows a name in large type, one line for the owner and one for the repo. */
  setName(name: string): void;
  setSummary(text: string): void;
  setNotices(notices: readonly string[]): void;
}

export function createHeading(): Heading {
  const title = create('h1');
  // Takes the focus when what had it is gone, but is no stop for the Tab key.
  title.tabIndex = -1;
  const summary = create('p', 'summary');
  const notices = create('ul', 'notices');
  return {
    element: create('header', 'heading', title, summary, notices),
    focus: () => title.focus(),
    setName(name) {
      const lines = linesOfName(name);
      title.replaceChildren(...lines.flatMap((line) => [create('span', '', line), ' ']));
      // The styles make long names smaller.
      title.style.setProperty('--longest', String(Math.max(...lines.map((line) => line.length))));
    },
    setSummary: (text) => setText(summary, text),
    setNotices: (texts) => notices.replaceChildren(...texts.map((text) => create('li', '', text))),
  };
}

function linesOfName(name: string): readonly string[] {
  if (name === 'Repo City') return name.split(' ');
  const repo = parseRepoInput(name);
  return repo ? [repo.owner, repo.repo] : [name];
}

/** What there is to see at a commit, such as "223 files on 29 December 2026". */
export function summaryOf({ history, isToday }: OpenCity, commit: number, files: number): string {
  if (isToday) return `Today, ${countOf(files, 'file')}`;
  return `${countOf(files, 'file')} on ${dateOf(history.commits[commit]!.time).text}`;
}

export function noticesOf(city: OpenCity): readonly string[] {
  const { isIncomplete, replayWouldHelp, notices } = city;
  if (!isIncomplete) return notices;
  const advice = replayWouldHelp ? TURN_ON_REPLAY : BROWSE_INSTEAD;
  return [`${INCOMPLETE} ${advice}`, ...notices];
}
