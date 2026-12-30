import type { LanguageCount } from '../../core/languageCounts';
import { create, createButton, setText } from './dom';

/** How many languages are listed before the visitor asks for the rest. */
const FEW = 6;

export interface Legend {
  readonly element: HTMLElement;
  /** Shows these counts. Called for every frame of a replay, so it only touches what differs. */
  show(counts: readonly LanguageCount[]): void;
}

export function createLegend(): Legend {
  const list = create('ul');
  list.setAttribute('aria-label', 'Languages');
  let isWhole = false;
  let counts: readonly LanguageCount[] = [];
  const more = createButton('text-button', '', () => {
    isWhole = !isWhole;
    render();
  });
  const rows: ReturnType<typeof createRow>[] = [];

  function render(): void {
    const listed = isWhole ? counts : counts.slice(0, FEW);
    while (rows.length < listed.length) {
      const row = createRow();
      rows.push(row);
      list.append(row.element);
    }
    rows.splice(listed.length).forEach(({ element }) => element.remove());
    listed.forEach((count, i) => rows[i]!.show(count));

    // The whole list can scroll by itself, for which some browsers need it to have the focus.
    if (isWhole) list.tabIndex = 0;
    else list.removeAttribute('tabindex');
    more.hidden = counts.length <= FEW;
    more.setAttribute('aria-expanded', String(isWhole));
    setText(more, isWhole ? 'Show fewer' : `${counts.length - FEW} more`);
  }

  return {
    element: create('section', 'legend', list, more),
    show(next) {
      counts = next;
      render();
    },
  };
}

function createRow() {
  const swatch = create('i', 'swatch');
  const name = create('span');
  const count = create('b');
  let color = '';
  return {
    element: create('li', '', swatch, name, count),
    show({ language, count: files }: LanguageCount): void {
      if (language.color !== color) {
        color = language.color;
        swatch.style.backgroundColor = color;
      }
      setText(name, language.name);
      setText(count, files.toLocaleString('en'));
    },
  };
}
