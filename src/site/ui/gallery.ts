import type { ReadEntry } from '../data/gallery';
import { formatRoute, parseRepoInput } from '../url';
import { countOf } from '../words';
import { create } from './dom';

/**
 * The repos that are ready to replay, as links. Hidden until the list arrives with something in it,
 * and then `onShown` is called, since the city has less room from then on.
 */
export function createGallery(
  list: Promise<readonly ReadEntry[]>,
  onShown: () => void,
): HTMLElement {
  const title = create('h2', '', 'Ready to replay');
  title.id = 'gallery-title';
  const items = create('ul');
  const gallery = create('section', 'gallery', title, items);
  gallery.setAttribute('aria-labelledby', title.id);
  gallery.hidden = true;

  void list.then((entries) => {
    items.replaceChildren(...entries.flatMap(createItem));
    if (items.childElementCount === 0) return;
    gallery.hidden = false;
    onShown();
  });
  return gallery;
}

/** Nothing for an entry whose repo cannot be linked to, or whose size is not known. */
function createItem({ repo, commits, files }: ReadEntry): readonly HTMLLIElement[] {
  const name = parseRepoInput(repo);
  // Only a plain owner/repo, not one of the longer ways to write it.
  if (!name || `${name.owner}/${name.repo}` !== repo) return [];
  if (!isCount(commits) || !isCount(files)) return [];

  const size = `${countOf(commits, 'commit')}, ${countOf(files, 'file')}`;
  const link = create('a', '', create('span', 'repo', repo), ' ', create('span', 'size', size));
  link.href = formatRoute(name);
  return [create('li', '', link)];
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
