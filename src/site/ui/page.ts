import { createLanguageCounter, type LanguageCount } from '../../core/languageCounts';
import type { Actions, Page, Screen } from '../app';
import { parseRepoInput } from '../url';
import type { Point } from '../view/scene';
import { createControls, type Controls } from './controls';
import { create, createOutsideLink } from './dom';
import { createDropZone } from './dropZone';
import { createHeading, noticesOf, summaryOf } from './heading';
import { createRepoBox } from './home';
import { createTools } from './tools';

const NAME = 'Repo City';
const PURPOSE =
  'Turns any public GitHub repo into a wooden model city, with a building for every file.';
/** Longer ones come from strangers' files only. */
const LONGEST_NAME = 120;
const REPLAY_HELP = 'https://github.com/ynjg76/RepoCity#readme';

/** Puts everything around the canvas on the page. */
export function createPage(
  main: HTMLElement,
  roofOnScreen: (file: number) => Point | null,
  actions: Actions,
): Page {
  /** For screen readers. It is always there, since a region that appears is often not read. */
  const announcer = create('p', 'visually-hidden');
  announcer.setAttribute('role', 'status');
  const announce = (text: string) => void (announcer.textContent = text);

  const heading = createHeading();
  const tools = createTools(actions, announce);
  const box = createRepoBox('home', actions, announce);
  // The gallery of repos with a replay will follow the box here.
  const home = create('section', 'home', box.element);
  const replayNote = createReplayNote();
  heading.element.append(home);
  main.append(tools.element, heading.element, replayNote, announcer);
  main.append(createDropZone(actions.openFile));

  let controls: Controls | undefined;
  let update: ((commit: number) => void) | undefined;

  function show(screen: Screen): void {
    controls?.dispose();
    controls = undefined;
    update = undefined;
    // The styles arrange the page by this, and leave room for the city accordingly.
    main.dataset['screen'] = screen.kind;
    home.hidden = screen.kind === 'loading' || screen.kind === 'city';
    replayNote.hidden = !(screen.kind === 'city' && screen.city.isToday);
    tools.reset({
      open: home.hidden,
      share: screen.kind === 'city' && screen.city.isShareable,
    });
    heading.setNotices([]);

    if (screen.kind === 'city') showCity(screen);
    else showWords(screen);
  }

  function showWords(screen: Exclude<Screen, { kind: 'city' }>): void {
    const name = screen.kind === 'home' ? NAME : screen.name;
    setName(name);
    switch (screen.kind) {
      case 'home':
        heading.setSummary(PURPOSE);
        box.reset('');
        announce('');
        break;
      case 'loading':
        heading.setSummary('Loading its history');
        announce(`Loading ${name}`);
        break;
      case 'error':
        heading.setSummary(screen.message);
        box.reset(parseRepoInput(name) ? name : '');
        announce(screen.message);
        break;
    }
  }

  function showCity({ city, commit, canExplore }: Extract<Screen, { kind: 'city' }>): void {
    const name = city.history.repo.slice(0, LONGEST_NAME);
    const countAt = createLanguageCounter(city.history);
    const summarize = (commit: number, counts: readonly LanguageCount[]) => {
      const files = counts.reduce((sum, { count }) => sum + count, 0);
      const summary = summaryOf(city, commit, files);
      heading.setSummary(summary);
      return summary;
    };
    const counts = countAt(commit);
    const notices = noticesOf(city);
    setName(name);
    heading.setNotices(notices);
    announce([`${name}: ${summarize(commit, counts)}.`, ...notices].join(' '));

    if (canExplore) {
      const parts = { city, commit, counts, actions, roofOnScreen, announce, main };
      controls = createControls({ ...parts, tools: tools.element });
    }
    update = (commit) => {
      const counts = countAt(commit);
      summarize(commit, counts);
      controls?.setCommit(commit, counts);
    };
  }

  function setName(name: string): void {
    heading.setName(name);
    document.title = name === NAME ? NAME : `${name}, ${NAME}`;
  }

  return {
    show,
    setCommit: (commit) => update?.(commit),
    select: (file) => controls?.select(file),
    cameraMoved: () => controls?.cameraMoved(),
  };
}

function createReplayNote(): HTMLElement {
  const link = createOutsideLink('turn on replay', REPLAY_HELP);
  return create('p', 'replay-note', 'Only today can be shown. The owner of this repo can ', link, ' to add its history.');
}
