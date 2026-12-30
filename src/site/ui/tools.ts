import type { Actions } from '../app';
import { create, createButton } from './dom';
import { createRepoBox } from './home';
import { createShare } from './share';

export interface Tools {
  readonly element: HTMLElement;
  /** Focuses the button that opens another repo. */
  focus(): void;
  /** Closes the box, and shows or hides what the screen has no use for. */
  reset(can: { readonly open: boolean; readonly share: boolean }): void;
}

/** What can always be done above a city: go home, open another repo, and share this one. */
export function createTools(actions: Actions, announce: (text: string) => void): Tools {
  const home = create('a', 'text-button brand', 'Repo City');
  home.href = '#/';

  const box = createRepoBox('another', actions, announce);
  const panel = create('div', 'panel', box.element);
  const toggle = createButton('text-button', 'Open another repo', () => setOpen(panel.hidden === true));
  const opener = create('div', 'has-panel', toggle, panel);

  function setOpen(isOpen: boolean): void {
    panel.hidden = !isOpen;
    toggle.setAttribute('aria-expanded', String(isOpen));
    if (!isOpen) return;
    box.reset('');
    box.focus();
  }

  opener.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    setOpen(false);
    toggle.focus();
  });
  document.addEventListener('pointerdown', ({ target }) => {
    if (!opener.contains(target as Node)) setOpen(false);
  });
  setOpen(false);

  const getLink = () => new URL(actions.currentLink(), location.href).href;
  let share: HTMLElement | undefined;
  const row = create('nav', 'tool-row', home, opener);
  row.setAttribute('aria-label', 'Repo City');

  return {
    element: create('div', 'tools', row),
    focus: () => toggle.focus(),
    reset(can) {
      setOpen(false);
      opener.hidden = !can.open;
      share?.remove();
      share = can.share ? createShare(getLink, announce) : undefined;
      if (share) row.append(share);
    },
  };
}
