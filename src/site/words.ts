import { BINARY, HistoryError } from '../core/history';
import type { LoadResult } from './data/loadCity';

type LoadError = Extract<LoadResult, { kind: 'error' }>;

/** In UTC, so that everyone sees the same date for a commit. */
const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const NUMBER = new Intl.NumberFormat('en');
/** The last moment that a `Date` can hold, in Unix seconds. */
const LAST_SECOND = 8.64e12;

/** Why a repo could not be opened, and what to do next. */
export function loadProblem({ reason, resetAt }: LoadError, locale?: string): string {
  switch (reason) {
    case 'not-found':
      return 'This repo could not be found, or it is private. Check its spelling, or try another one.';
    case 'empty':
      return 'This repo has no commits yet, so there is nothing to build. Try another repo.';
    case 'rate-limited': {
      const when = resetAt === undefined ? 'in an hour' : `at ${clockTime(resetAt, locale)}`;
      return `GitHub answers 60 requests an hour, and yours are used up. Try again ${when}. Repos with a replay still open.`;
    }
    case 'network':
      return 'GitHub could not be reached. Check your connection, then try again.';
  }
}

function clockTime(seconds: number, locale?: string): string {
  const time = new Date(seconds * 1000);
  // With a space that keeps "2:05" and "PM" on one line.
  return time
    .toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
    .replace(/\s/, '\u00a0');
}

/** Why a file could not be opened, and what to do next. */
export function fileProblem(error: unknown): string {
  if (!(error instanceof HistoryError)) {
    return 'This file could not be read. Choose it again, or try another one.';
  }
  switch (error.code) {
    case 'malformed':
      return 'This is not a Repo City history file, or it is damaged. Make it again, or try another one.';
    case 'newer-version':
      return 'This file was made for a newer version of Repo City. Reload the page, then open it again.';
    case 'too-large':
      return 'This file is too large to open. Try the history of a smaller repo.';
  }
}

export function linesOf(lines: number, isEstimated: boolean): string {
  if (lines === BINARY) return 'Binary file';
  return isEstimated ? `${countOf(lines, 'line')} (estimated)` : countOf(lines, 'line');
}

/** Such as "1 file" or "1,076 files". */
export function countOf(count: number, noun: string, plural = `${noun}s`): string {
  return `${NUMBER.format(count)} ${count === 1 ? noun : plural}`;
}

export function dateOf(seconds: number): { readonly text: string; readonly iso: string } {
  // A stranger's file may hold any number.
  if (seconds > LAST_SECOND) return { text: 'Unknown date', iso: '' };
  const date = new Date(seconds * 1000);
  return { text: DATE.format(date), iso: date.toISOString().split('T')[0]! };
}
