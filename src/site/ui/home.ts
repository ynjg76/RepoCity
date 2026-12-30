import type { Actions } from '../app';
import { parseRepoInput } from '../url';
import { create } from './dom';

const PROBLEM =
  'That is not a GitHub repo. Type it as owner/name, or paste its address from github.com.';

export interface RepoBox {
  readonly element: HTMLElement;
  /** Fills in the text and takes back any complaint about it. */
  reset(text: string): void;
  focus(): void;
}

/**
 * The ways to open a city: a field for a repo, and a button for a history file. The page has two,
 * on Home and behind a button above a city, so `id` tells them apart.
 */
export function createRepoBox(
  id: string,
  { openRepo, openFile }: Actions,
  announce: (text: string) => void,
): RepoBox {
  const input = create('input', 'field');
  input.id = `${id}-input`;
  input.type = 'text';
  input.autocomplete = 'off';
  input.autocapitalize = 'none';
  input.spellcheck = false;

  const label = create('label', '', 'GitHub repo');
  label.htmlFor = input.id;
  const hint = create('p', 'hint');
  hint.id = `${id}-hint`;
  input.setAttribute('aria-describedby', hint.id);
  const submit = create('button', 'solid', 'Open');
  const form = create('form', 'repo-form', label, input, submit, hint);

  function setProblem(isProblem: boolean): void {
    hint.textContent = isProblem ? PROBLEM : 'For example, expressjs/express';
    hint.classList.toggle('problem', isProblem);
    input.setAttribute('aria-invalid', String(isProblem));
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const repo = parseRepoInput(input.value);
    if (repo) {
      openRepo(repo);
      return;
    }
    setProblem(true);
    announce(PROBLEM);
    input.focus();
  });
  input.addEventListener('input', () => setProblem(false));
  setProblem(false);

  return {
    element: create('div', 'repo-box', form, createFileLine(openFile)),
    reset(text) {
      input.value = text;
      setProblem(false);
    },
    focus: () => input.focus(),
  };
}

function createFileLine(openFile: (file: File) => void): HTMLElement {
  const picker = create('input', 'visually-hidden');
  picker.type = 'file';
  picker.setAttribute('aria-label', 'Choose a history file');
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    // Otherwise choosing the same file again would not count as a change.
    picker.value = '';
    if (file) openFile(file);
  });
  const label = create('label', 'link', 'choose one', picker);
  return create('p', 'file-line', 'You can also drop a history file anywhere here, or ', label, '.');
}
