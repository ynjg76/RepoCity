import { createLanguageCounter, type LanguageCount } from '../../core/languageCounts';
import type { Actions, Page, Screen } from '../app';
import { galleryIndex } from '../data/gallery';
import { parseRepoInput } from '../url';
import type { CityView } from '../view/scene';
import { createControls, type Controls } from './controls';
import { create, createOutsideLink } from './dom';
import { createDropZone } from './dropZone';
import { createGallery } from './gallery';
import { createHeading, noticesOf, summaryOf } from './heading';
import { createRepoBox } from './home';
import { createTools } from './tools';

const NAME = 'Repo City';
const PURPOSE =
  'Turns any public GitHub repo into a wooden model city, with a building for every file.';
/** Longer ones come from strangers' files only. */
const LONGEST_NAME = 120;
const REPLAY_HELP = 'https://github.com/ynjg76/RepoCity#turn-on-replay-for-your-repo';

/** Puts everything around the canvas on the page. */
export function createPage(
  main: HTMLElement,
  { roofOnScreen, refit }: Pick<CityView, 'roofOnScreen' | 'refit'>,
  actions: Actions,
): Page {
  /** For screen readers. It is always there, since a region that appears is often not read. */
  const announcer = create('p', 'visually-hidden');
  announcer.setAttribute('role', 'status');
  const announce = (text: string) => void (announcer.textContent = text);
  /** What scrolls when the window is too low, with the canvas in it. Below it is the timeline. */
  const above = main.querySelector<HTMLElement>('.above')!;

  const heading = createHeading();
  const tools = createTools(actions, announce);
  const box = createRepoBox('home', actions, announce);
  const gallery = createGallery(galleryIndex(), () => frame());
  const home = create('section', 'home', box.element, gallery);
  const replayNote = createReplayNote();
  heading.element.append(home);
  above.append(tools.element, heading.element);
  main.append(replayNote.element, announcer);
  main.append(createDropZone(actions.openFile));
  // Web fonts change the size of the words, which the city is kept clear of.
  void document.fonts.ready.then(() => frame());
  // From here on the city can be behind the words, which the styles then set apart.
  const backWords = () => void (main.dataset['moved'] = '');
  above.addEventListener('scroll', backWords);
  // The words leave the pointer to the city, unless it is needed to scroll them.
  const fit = new ResizeObserver(() => {
    above.toggleAttribute('data-scrolls', above.scrollHeight > above.clientHeight);
  });
  // A longer list of languages can reach over the city.
  main.addEventListener('click', ({ target }) => {
    if ((target as Element).closest('.legend button')) backWords();
  });

  let controls: Controls | undefined;
  let update: ((commit: number) => void) | undefined;
  /** The commit that the words are about, and the last one there is. Both 0 without a city. */
  let at = { shown: 0, latest: 0 };

  /**
   * Has the city placed clear of the words as they are when a repo opens: at the last commit, with
   * the short list of languages, whatever is shown now. The place then depends on the city and the
   * window alone, so a shared view opens as it was seen.
   */
  function frame(): void {
    const { shown, latest } = at;
    const { scrollTop } = above;
    const unfold = controls?.legend.fold();
    try {
      if (shown !== latest) update?.(latest);
      refit();
    } finally {
      try {
        if (shown !== latest) update?.(shown);
      } finally {
        unfold?.();
        above.scrollTop = scrollTop;
      }
    }
  }

  // The view has already followed the window, but with the words as they are now.
  new ResizeObserver(() => {
    if (at.shown !== at.latest || controls?.legend.isWhole()) frame();
  }).observe(main);

  function show(screen: Screen): void {
    const focused = document.activeElement;
    const hadFocus = main.contains(focused);
    controls?.dispose();
    controls = undefined;
    update = undefined;
    const latest = screen.kind === 'city' ? screen.city.history.commits.length - 1 : 0;
    at = { shown: screen.kind === 'city' ? screen.commit : 0, latest };
    // The styles arrange the page by this, and leave room for the city accordingly.
    main.dataset['screen'] = screen.kind;
    above.scrollTop = 0;
    delete main.dataset['moved'];
    // Without a drawing, there is nothing for the words about a city to be about.
    const isDrawn = screen.kind !== 'city' || screen.canExplore;
    heading.element.hidden = !isDrawn;
    home.hidden = screen.kind === 'loading' || screen.kind === 'city';
    replayNote.element.hidden = !(screen.kind === 'city' && screen.city.isToday && isDrawn);
    tools.reset({
      open: home.hidden,
      share: screen.kind === 'city' && screen.city.isShareable && isDrawn,
    });
    heading.setNotices([]);

    if (screen.kind === 'city') showCity(screen);
    else showWords(screen);
    for (const part of [above, ...above.children]) fit.observe(part);
    // The words and controls are in their places now, so the city can be kept clear of them.
    frame();
    // The city was placed for the last commit, and another can reach under the words.
    if (at.shown !== at.latest) backWords();
    if (hadFocus) refocus(screen, focused!);
  }

  /** Finds a new place for the focus if what had it is gone, or if the heading only kept it. */
  function refocus({ kind }: Screen, focused: Element): void {
    const isGone = focused.getClientRects().length === 0;
    if (!isGone && !(kind === 'error' && focused.matches('h1'))) return;
    if (kind === 'error') box.focus();
    else if (heading.element.hidden) tools.focus();
    else heading.focus();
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
    replayNote.advise(city.replayWouldHelp);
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
    if (!canExplore) {
      announce(main.querySelector('.message')?.textContent ?? '');
      return;
    }
    heading.setNotices(notices);
    announce([`${name}: ${summarize(commit, counts)}.`, ...notices].join(' '));
    const parts = { city, commit, counts, actions, roofOnScreen, announce, main };
    controls = createControls({ ...parts, tools: tools.element, above });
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
    setCommit(commit) {
      // The city of another time can be larger than the one that was framed.
      backWords();
      at = { ...at, shown: commit };
      update?.(commit);
    },
    select: (file) => controls?.select(file),
    cameraMoved() {
      backWords();
      controls?.cameraMoved();
    },
  };
}

/** Says that there is only today, and how to get the rest if there is a way. */
function createReplayNote() {
  const link = createOutsideLink('turn on replay', REPLAY_HELP);
  const advice = [' The owner of this repo can ', link, ' to add its history.'];
  const element = create('p', 'replay-note');
  return {
    element,
    advise(isHelpful: boolean): void {
      element.replaceChildren('Only today can be shown.', ...(isHelpful ? advice : []));
    },
  };
}
