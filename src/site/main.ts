import './styles.css';
import { loadCity, type LoadResult } from './data/loadCity';
import { createTimeline } from './ui/timeline';
import { createCityView } from './view/scene';

// A stand-in until the real page exists: it shows one repo at its last commit.
const DEFAULT_REPO = 'expressjs/express';

const status = document.querySelector('#status')!;
const canvas = document.querySelector('canvas')!;

async function start(): Promise<void> {
  const [owner = '', repo = ''] = (location.hash.slice(2) || DEFAULT_REPO).split('/');
  status.textContent = `Loading ${owner}/${repo}`;
  const result = await loadCity(owner, repo, new AbortController().signal);
  if (result.kind === 'error') {
    status.textContent = messageFor(result);
    return;
  }
  const view = createCityView(canvas);
  await view.show(result.history);
  status.textContent = '';
  const timeline = createTimeline(result.history, (commit) => view.setCommit(commit));
  document.querySelector('main')!.append(timeline.element);
}

function messageFor({ reason, resetAt }: Extract<LoadResult, { kind: 'error' }>): string {
  switch (reason) {
    case 'not-found':
      return 'This repo could not be found, or it is private.';
    case 'empty':
      return 'This repo has no commits yet.';
    case 'rate-limited': {
      const when = resetAt && `at ${new Date(resetAt * 1000).toLocaleTimeString()}`;
      return `GitHub's limit for this hour is used up. Try again ${when || 'later'}.`;
    }
    case 'network':
      return 'GitHub could not be reached. Check your connection and try again.';
  }
}

start().catch((error: unknown) => {
  // The view gave up, and its own message has taken the place of the canvas.
  const isExplained = error instanceof DOMException && error.name === 'AbortError';
  if (isExplained) status.textContent = '';
  else status.textContent = error instanceof Error ? error.message : 'Something went wrong.';
});
