/** Makes an element with children. Strings become plain text, whatever they contain. */
export function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  ...children: readonly (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

export function createButton(className: string, text: string, onClick: () => void) {
  const button = create('button', className, text);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

/** A link that opens in a new tab, which learns nothing about this page. */
export function createOutsideLink(text: string, href = ''): HTMLAnchorElement {
  const link = create('a', '', text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

/** Changes an element's text, and leaves the page alone if it is the same. */
export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
