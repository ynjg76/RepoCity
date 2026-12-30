import { linesAt } from '../core/city';
import type { History } from '../core/history';
import type { LoadResult } from './data/loadCity';
import { EMPTY_LAND, MODEL_TOWN } from './modelTown';
import { formatRoute, parseRepoInput, parseRoute, type RepoName, type Route } from './url';
import type { CityView } from './view/scene';
import { fileProblem, loadProblem } from './words';

/** How long things must rest before the address follows them. */
const ADDRESS_DELAY_MS = 300;
const COMMIT_IS_GONE =
  "The commit in this link is not in this repo's history, so this is the latest one.";

/** A city, and what the page has to say about it. */
export interface OpenCity {
  readonly history: History;
  /** What links to GitHub are made from, or null if the history's name is not that of a repo. */
  readonly repo: RepoName | null;
  /** Whether it is only the files of today, with estimated line counts. */
  readonly isToday: boolean;
  readonly isIncomplete: boolean;
  /** Whether turning on replay would show what is missing. */
  readonly replayWouldHelp: boolean;
  /** Whether a link opens it for others too. A file is only on the visitor's computer. */
  readonly isShareable: boolean;
  readonly notices: readonly string[];
}

/** What the page shows. */
export type Screen =
  | { readonly kind: 'home' }
  | { readonly kind: 'loading'; readonly name: string }
  | { readonly kind: 'error'; readonly name: string; readonly message: string }
  | {
      readonly kind: 'city';
      readonly city: OpenCity;
      readonly commit: number;
      /** False without a drawing, which most of the controls are about. */
      readonly canExplore: boolean;
    };

/** Everything around the canvas. */
export interface Page {
  show(screen: Screen): void;
  /** The shown city is now at this commit. */
  setCommit(commit: number): void;
  /** Shows the details of a file, or none. */
  select(file: number | null): void;
  /** The camera is not, or no longer, where the drawing of the shown screen opened. */
  cameraMoved(): void;
}

/** What the visitor can do on the page. */
export interface Actions {
  openRepo(repo: RepoName): void;
  openFile(file: File): void;
  setCommit(commit: number): void;
  select(file: number | null): void;
  /** Flies to a file and selects it. */
  visit(file: number): void;
  highlight(files: readonly number[]): void;
  /** The address of exactly what is shown, from its `#` on. */
  currentLink(): string;
}

/** The part of the address after `#`, and the browser's history. */
export interface Address {
  read(): string;
  push(hash: string): void;
  replace(hash: string): void;
}

export interface AppParts {
  readonly load: (owner: string, repo: string, signal: AbortSignal) => Promise<LoadResult>;
  readonly readFile: (file: Blob) => Promise<History>;
  readonly view: CityView;
  readonly address: Address;
  readonly createPage: (actions: Actions) => Page;
}

export interface App {
  /** Opens what the address says. Call at the start, and whenever the visitor changes it. */
  followAddress(): void;
  /** Call when there is no drawing, or no longer. */
  stopDrawing(): void;
}

/** Holds what is open, and keeps the page, the drawing, and the address in step with it. */
export function createApp({ load, readFile, view, address, createPage }: AppParts): App {
  const page = createPage({
    openRepo,
    openFile,
    setCommit,
    select,
    visit,
    highlight: (files) => view.highlight(files),
    currentLink,
  });
  /** Aborts when the visitor opens something else. */
  let opening = new AbortController();
  let shown: { readonly city: OpenCity; readonly commit: number } | undefined;
  let selected: number | null = null;
  let canDraw = true;
  let addressTimer: ReturnType<typeof setTimeout> | undefined;

  view.onPick(select);
  view.onCameraChange(() => {
    page.cameraMoved();
    updateAddressSoon();
  });

  function followAddress(): void {
    const route = parseRoute(address.read());
    if (route) void open(nameOf(route), findRepo(route), route);
    else goHome();
  }

  function goHome(): void {
    leave();
    page.show({ kind: 'home' });
    decorate(MODEL_TOWN);
  }

  function openRepo(repo: RepoName): void {
    goTo(formatRoute(repo));
    void open(nameOf(repo), findRepo(repo));
  }

  function openFile(file: File): void {
    // No address would open this file again, but Back returns to what was there before it.
    address.push('');
    void open(file.name, findFile(file));
  }

  function goTo(hash: string): void {
    if (address.read() !== hash) address.push(hash);
  }

  /** Lets go of whatever is open or loading, so that nothing of it can come back. */
  function leave(): AbortSignal {
    opening.abort();
    opening = new AbortController();
    clearTimeout(addressTimer);
    shown = undefined;
    selected = null;
    return opening.signal;
  }

  /** `find` rejects with a message for the visitor. `link` is where to look once it is open. */
  async function open(
    name: string,
    find: (signal: AbortSignal) => Promise<OpenCity>,
    link?: Route,
  ): Promise<void> {
    const signal = leave();
    page.show({ kind: 'loading', name });
    decorate(EMPTY_LAND);
    try {
      const city = await find(signal);
      signal.throwIfAborted();
      await draw(city.history);
      signal.throwIfAborted();
      arrive(city, link);
    } catch (error) {
      if (signal.aborted) return;
      page.show({ kind: 'error', name, message: messageOf(error) });
      // The empty land again, since the message leaves less room for it.
      decorate(EMPTY_LAND);
    }
  }

  /** Puts something on the table that the page works without. */
  function decorate(h: History): void {
    view.show(h).catch(() => {});
  }

  async function draw(h: History): Promise<void> {
    try {
      await view.show(h);
    } catch (error) {
      // Either something else was opened, or the drawing has stopped and says so itself.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      throw new Error(`${messageOf(error)} Try another repo.`);
    }
  }

  function arrive(city: OpenCity, link?: Route): void {
    const { commits } = city.history;
    const latest = commits.length - 1;
    const linked = link?.at === undefined ? latest : findCommit(city.history, link.at);
    const isGone = linked === -1;
    const commit = isGone ? latest : linked;
    const notices = isGone ? [...city.notices, COMMIT_IS_GONE] : city.notices;

    shown = { city: { ...city, notices }, commit };
    if (commit !== latest) {
      view.setCommit(commit);
      // The first view was made for the latest commit, and this one can be taller.
      view.frame();
    }
    if (link?.camera) view.setCamera(link.camera);
    showCity();
    if (link?.camera) page.cameraMoved();
  }

  function showCity(): void {
    if (shown) page.show({ kind: 'city', ...shown, canExplore: canDraw });
  }

  function setCommit(commit: number): void {
    if (!shown) return;
    shown = { ...shown, commit };
    view.setCommit(commit);
    page.setCommit(commit);
    if (selected !== null && !exists(selected)) select(null);
    updateAddressSoon();
  }

  function exists(file: number): boolean {
    const history = shown?.city.history.files[file];
    return history !== undefined && linesAt(history, shown!.commit) !== null;
  }

  function select(file: number | null): void {
    if (!shown || !canDraw || (file !== null && !exists(file))) return;
    selected = file;
    page.select(file);
  }

  function visit(file: number): void {
    view.focus(file);
    select(file);
  }

  function currentLink(): string {
    if (!shown?.city.repo) return '';
    const { city, commit } = shown;
    const { commits } = city.history;
    return formatRoute({
      ...city.repo!,
      ...(commit < commits.length - 1 && { at: commits[commit]!.hash }),
      ...(canDraw && { camera: view.getCamera() }),
    });
  }

  function updateAddressSoon(): void {
    clearTimeout(addressTimer);
    if (!shown?.city.isShareable) return;
    addressTimer = setTimeout(() => address.replace(currentLink()), ADDRESS_DELAY_MS);
  }

  function stopDrawing(): void {
    canDraw = false;
    selected = null;
    showCity();
  }

  function findRepo({ owner, repo }: RepoName) {
    return async (signal: AbortSignal): Promise<OpenCity> => {
      const result = await load(owner, repo, signal);
      if (result.kind === 'error') throw new Error(loadProblem(result));
      const isToday = result.kind === 'today';
      return {
        history: result.history,
        repo: { owner, repo },
        isToday,
        isIncomplete: isToday && result.incomplete,
        // Not if there is a history file that failed to load, or one could not hold the repo.
        replayWouldHelp: isToday && result.notice === undefined && !result.tooManyFiles,
        isShareable: true,
        notices: isToday && result.notice !== undefined ? [result.notice] : [],
      };
    };
  }

  function findFile(file: File) {
    return async (): Promise<OpenCity> => {
      const history = await readFile(file).catch((error: unknown) => {
        throw new Error(fileProblem(error));
      });
      return {
        history,
        repo: parseRepoInput(history.repo),
        isToday: false,
        isIncomplete: false,
        replayWouldHelp: false,
        isShareable: false,
        notices: [],
      };
    };
  }

  return { followAddress, stopDrawing };
}

function nameOf({ owner, repo }: RepoName): string {
  return `${owner}/${repo}`;
}

/** The last commit with this hash, or -1. A history may hold one twice, in any case. */
function findCommit({ commits }: History, hash: string): number {
  return commits.map((commit) => commit.hash.toLowerCase()).lastIndexOf(hash.toLowerCase());
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
