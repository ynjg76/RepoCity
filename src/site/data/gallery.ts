/// <reference types="vite/client" />
/** The list of the repos whose histories are served with the site. */
import { isObject } from './isObject';

const GALLERY_FILE_PATTERN = /^[\w.-]+\.json\.gz$/;

export interface GalleryEntry {
  readonly repo: string;
  readonly file: string;
  /** How many commits its history has, and how many files there are at the last one. */
  readonly commits: number;
  readonly files: number;
}

/** What is sure of an entry that was read: the counts are only words for the home page. */
export type ReadEntry = Pick<GalleryEntry, 'repo' | 'file'> &
  Readonly<Partial<Record<'commits' | 'files', unknown>>>;

/** Keyed by fetch function: once per page in the browser, and separate for each test's fake. */
const galleryIndexes = new WeakMap<typeof fetch, Promise<readonly ReadEntry[]>>();

/** The gallery's list, or an empty one if it cannot be read. */
export function galleryIndex(fetchFn: typeof fetch = fetch): Promise<readonly ReadEntry[]> {
  let index = galleryIndexes.get(fetchFn);
  if (!index) {
    index = fetchGalleryIndex(fetchFn);
    galleryIndexes.set(fetchFn, index);
  }
  return index.catch(() => {
    galleryIndexes.delete(fetchFn);
    return [];
  });
}

// Takes no signal: the result is shared, so one caller's abort must not fail it for others.
async function fetchGalleryIndex(fetchFn: typeof fetch): Promise<readonly ReadEntry[]> {
  const response = await fetchFn(`${import.meta.env.BASE_URL}gallery/index.json`);
  if (!response.ok) {
    // Nothing is read from this body, so a failure to cancel it changes nothing.
    response.body?.cancel().catch(() => {});
    throw new Error(`Gallery index returned ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error('Gallery index is not a list');
  return data.filter(isGalleryEntry);
}

function isGalleryEntry(value: unknown): value is ReadEntry {
  if (!isObject(value)) return false;
  const { repo, file } = value;
  return typeof repo === 'string' && typeof file === 'string' && GALLERY_FILE_PATTERN.test(file);
}
