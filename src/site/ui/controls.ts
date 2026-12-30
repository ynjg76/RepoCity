import type { LanguageCount } from '../../core/languageCounts';
import type { Actions, OpenCity } from '../app';
import type { Point } from '../view/scene';
import { createDetails, type Details } from './details';
import { createLegend, type Legend } from './legend';
import { createSearch } from './search';
import { createTimeline } from './timeline';

/** Everything that a drawn city is explored with. */
export interface Controls {
  setCommit(commit: number, counts: readonly LanguageCount[]): void;
  select(file: number | null): void;
  cameraMoved(): void;
  /** Whether all languages are listed, and what lists only the first for a moment. */
  readonly legend: Pick<Legend, 'isWhole' | 'fold'>;
  dispose(): void;
}

export interface ControlsParts {
  readonly city: OpenCity;
  readonly commit: number;
  readonly counts: readonly LanguageCount[];
  readonly actions: Actions;
  readonly roofOnScreen: (file: number) => Point | null;
  readonly announce: (text: string) => void;
  /** Where the search goes. */
  readonly tools: HTMLElement;
  /** Where the legend goes, and below that, in `main`, the timeline. */
  readonly above: HTMLElement;
  readonly main: HTMLElement;
}

export function createControls(parts: ControlsParts): Controls {
  const { city, actions, roofOnScreen, announce, tools, above, main } = parts;
  let commit = parts.commit;
  const search = createSearch(city.history, commit, actions, announce);
  const legend = createLegend();
  legend.show(parts.counts);
  const timeline = createTimeline(city.history, actions.setCommit);
  timeline.setCommit(commit);
  tools.append(search.element);
  above.append(legend.element);
  main.append(timeline.element);
  let details: Details | undefined;

  function closeDetails(): void {
    const hadFocus = details?.element.contains(document.activeElement);
    details?.dispose();
    details = undefined;
    if (hadFocus) search.focus();
  }

  return {
    legend,
    setCommit(next, counts) {
      commit = next;
      legend.show(counts);
      search.setCommit(next);
      details?.setCommit(next);
    },
    select(file) {
      closeDetails();
      if (file === null) return;
      const close = () => actions.select(null);
      details = createDetails(city, file, roofOnScreen, close, search.focus);
      // Right after the search, so that Tab leads from there to the link.
      tools.after(details.element);
      details.setCommit(commit);
      announce(`${city.history.files[file]!.path} selected`);
    },
    cameraMoved: () => details?.place(),
    dispose() {
      details?.dispose();
      search.dispose();
      timeline.dispose();
      legend.element.remove();
    },
  };
}
