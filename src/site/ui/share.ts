import { create, createButton } from './dom';

const CONFIRMED_MS = 2000;
const COPIED = 'Link copied';

/**
 * A button that copies a link. If the browser does not allow that, a field appears with the link
 * selected, to be copied by hand.
 */
export function createShare(
  getLink: () => string,
  announce: (text: string) => void,
): HTMLElement {
  const button = createButton('text-button', 'Share', () => void share());
  const element = create('div', 'has-panel', button);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let panel: HTMLElement | undefined;

  async function share(): Promise<void> {
    closePanel();
    const link = getLink();
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      showLink(link);
      return;
    }
    announce(COPIED);
    button.textContent = COPIED;
    clearTimeout(timer);
    timer = setTimeout(() => (button.textContent = 'Share'), CONFIRMED_MS);
  }

  function showLink(link: string): void {
    const field = create('input', 'field');
    field.readOnly = true;
    field.value = link;
    const label = create('label', '', 'Link to this view', field);
    panel = create('div', 'panel', label, create('p', 'hint', 'Copy it from here.'));
    element.append(panel);
    field.focus();
    field.select();
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      closePanel();
      button.focus();
    });
    field.addEventListener('blur', closePanel);
  }

  function closePanel(): void {
    const closing = panel;
    // Forgotten first, because removing a focused field blurs it, which leads here again.
    panel = undefined;
    closing?.remove();
  }

  return element;
}
