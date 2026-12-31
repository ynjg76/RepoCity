import { linesAt } from '../../core/city';
import type { History } from '../../core/history';
import type { Actions } from '../app';
import { countOf } from '../words';
import { create, setText } from './dom';

/** How many matches are listed. More would not fit, and typing further finds them faster. */
const MOST_LISTED = 8;
/** The least time between two updates during a replay. */
const UPDATE_MS = 200;

export interface Search {
  readonly element: HTMLElement;
  focus(): void;
  setCommit(commit: number): void;
  dispose(): void;
}

/**
 * A field that finds files by their path among those that exist at the shown commit. Its list
 * follows the usual pattern for a combobox: the focus stays in the field, and the arrow keys move
 * a marker through the list.
 */
export function createSearch(
  { files }: History,
  startCommit: number,
  { highlight, visit }: Actions,
  announce: (text: string) => void,
): Search {
  const { element, input, count, list } = buildSearch();
  let commit = startCommit;
  /** Every file whose path matches, also those that do not exist now, best first. */
  let found: readonly number[] = [];
  /** Those of them that exist at the shown commit, which are also the ones lit up. */
  let matches: readonly number[] = [];
  let isOpen = false;
  /** The marked option, or -1. */
  let active = -1;
  let updateTimer: ReturnType<typeof setTimeout> | undefined;
  let isStale = false;

  function find(): void {
    found = filesMatching(files, input.value.trim());
    isOpen = true;
    active = -1;
    update();
    announce(count.textContent);
  }

  /** Keeps the files that exist at the shown commit. */
  function update(): void {
    const marked = matches[active];
    const before = matches;
    matches = found.filter((file) => linesAt(files[file]!, commit) !== null);
    if (!isSame(before, matches)) highlight(matches);
    active = marked === undefined ? -1 : matches.indexOf(marked);
    const text = matches.length === 0 ? 'No matches' : countOf(matches.length, 'match', 'matches');
    setText(count, input.value.trim() === '' ? '' : text);
    render();
  }

  function render(): void {
    const listed = isOpen ? matches.slice(0, MOST_LISTED) : [];
    list.replaceChildren(...listed.map((file, i) => createOption(files[file]!.path, i)));
    list.hidden = listed.length === 0;
    input.setAttribute('aria-expanded', String(listed.length > 0));
    mark(active < listed.length ? active : -1);
  }

  function mark(option: number): void {
    active = option;
    [...list.children].forEach((child, i) => {
      child.setAttribute('aria-selected', String(i === option));
    });
    const marked = list.children[option];
    if (marked) input.setAttribute('aria-activedescendant', marked.id);
    else input.removeAttribute('aria-activedescendant');
    marked?.scrollIntoView({ block: 'nearest' });
  }

  function choose(option: number): void {
    const file = matches[option];
    if (file === undefined) return;
    close();
    visit(file);
  }

  function close(): void {
    isOpen = false;
    active = -1;
    render();
  }

  function clear(): void {
    input.value = '';
    find();
  }

  /** Moves the marker, from either end of the list to the other. */
  function move(step: 1 | -1): void {
    isOpen = true;
    render();
    const { length } = list.children;
    if (length === 0) return;
    const start = active === -1 && step === -1 ? 0 : active;
    mark((start + step + length) % length);
  }

  input.addEventListener('input', find);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') move(1);
    else if (event.key === 'ArrowUp') move(-1);
    else if (event.key === 'Enter') choose(Math.max(active, 0));
    else if (event.key === 'Escape') clear();
    else return;
    event.preventDefault();
  });
  // Pressing on the list would take the focus from the field, which closes the list too early.
  list.addEventListener('pointerdown', (event) => event.preventDefault());
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', ({ target }) => {
    const option = (target as Element).closest('li');
    if (option) choose([...list.children].indexOf(option));
  });

  function updateLater(): void {
    updateTimer = setTimeout(() => {
      updateTimer = undefined;
      if (!isStale) return;
      isStale = false;
      update();
      updateLater();
    }, UPDATE_MS);
  }

  return {
    element,
    focus() {
      // On a touch screen the field would bring up the keyboard, which nobody asked for.
      if (matchMedia('(pointer: coarse)').matches) element.focus();
      else input.focus();
    },
    setCommit(next) {
      commit = next;
      if (found.length === 0) return;
      isStale = true;
      if (updateTimer === undefined) updateLater();
    },
    dispose() {
      clearTimeout(updateTimer);
      element.remove();
    },
  };
}

function isSame(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((file, i) => file === b[i]);
}

/**
 * The files whose path contains the text in any case, in the order of their paths. A file whose
 * whole path it is comes first, since a short path can be part of more others than are listed.
 */
export function filesMatching(files: History['files'], text: string): readonly number[] {
  if (text === '') return [];
  const wanted = text.toLowerCase();
  return files
    .map(({ path }, file) => ({ path, file, lower: path.toLowerCase() }))
    .filter(({ lower }) => lower.includes(wanted))
    .sort((a, b) => {
      const byWhole = Number(b.lower === wanted) - Number(a.lower === wanted);
      return byWhole || (a.path < b.path ? -1 : 1);
    })
    .map(({ file }) => file);
}

function createOption(path: string, index: number): HTMLElement {
  const option = create('li', '', path);
  option.id = `match-${index}`;
  option.setAttribute('role', 'option');
  return option;
}

function buildSearch() {
  const input = create('input', 'field');
  input.id = 'search';
  input.type = 'text';
  input.autocomplete = 'off';
  input.autocapitalize = 'none';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'matches');
  input.setAttribute('aria-expanded', 'false');
  const label = create('label', '', 'Find a file');
  label.htmlFor = input.id;

  const count = create('span', 'match-count');
  const list = create('ul', 'matches');
  list.id = 'matches';
  list.hidden = true;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Matching files');
  const element = create('div', 'search', label, input, count, list);
  element.setAttribute('role', 'search');
  element.tabIndex = -1;
  return { element, input, count, list };
}
