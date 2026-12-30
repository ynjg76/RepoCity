import type { CameraPose } from './view/scene';

export interface RepoName {
  readonly owner: string;
  readonly repo: string;
}

/** What an address shows: a repo, at a commit if not the latest, seen by the camera. */
export interface Route extends RepoName {
  readonly at?: string;
  readonly camera?: CameraPose;
}

/** GitHub allows no dots in the names of owners, which tells `github.com/foo` from a repo. */
const OWNER = /^[\w-]+$/;
const REPO = /^[\w.-]+$/;
const GITHUB_PREFIX = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])/i;
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/** Reads `#/owner/repo?at=<hash>&cam=<6 numbers>`. Null for anything that names no repo. */
export function parseRoute(hash: string): Route | null {
  const [path = '', query = ''] = hash.split(/\?(.*)/s);
  const [start, owner, repo, ...rest] = path.split('/').map(decode);
  if (start !== '#' || rest.length > 0) return null;
  const name = repoName(owner, repo);
  if (!name) return null;

  // Unlike decodeURIComponent, this never throws.
  const values = new URLSearchParams(query);
  const at = values.get('at');
  const camera = parseCamera(values.get('cam') ?? '');
  return { ...name, ...(at && { at }), ...(camera && { camera }) };
}

export function formatRoute({ owner, repo, at, camera }: Route): string {
  const values = [
    ...(at === undefined ? [] : [`at=${encodeURIComponent(at)}`]),
    ...(camera === undefined ? [] : [`cam=${formatCamera(camera)}`]),
  ];
  const query = values.length > 0 ? `?${values.join('&')}` : '';
  return `#/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${query}`;
}

/** Reads what people paste for a repo: `owner/repo`, or any address of it on GitHub. */
export function parseRepoInput(text: string): RepoName | null {
  const trimmed = text.trim();
  const isAddress = GITHUB_PREFIX.test(trimmed);
  const path = isAddress ? trimmed.replace(GITHUB_PREFIX, '').replace(/[?#].*$/s, '') : trimmed;
  const [owner, repo, ...rest] = path.replace(/\/$/, '').split('/');
  // An address may go on to a folder or a file. Without one, more parts are a mistake.
  if (rest.length > 0 && !isAddress) return null;
  return repoName(owner, repo?.replace(/\.git$/, ''));
}

/** The page of a file on GitHub as it was at a commit, or null if its path cannot be in a link. */
export function fileLink({ owner, repo }: RepoName, commit: string, path: string): string | null {
  const segments = path.split('/');
  // A browser resolves these, which would make the link lead elsewhere.
  if (segments.some((segment) => segment === '.' || segment === '..')) return null;
  try {
    const encoded = segments.map(encodeURIComponent).join('/');
    return `https://github.com/${owner}/${repo}/blob/${commit}/${encoded}`;
  } catch {
    // Half of a character that takes two.
    return null;
  }
}

function repoName(owner = '', repo = ''): RepoName | null {
  const isName = OWNER.test(owner) && REPO.test(repo) && repo !== '.' && repo !== '..';
  return isName ? { owner, repo } : null;
}

/** Undoes percent-encoding. What is malformed becomes an empty string, which is no name. */
function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return '';
  }
}

function parseCamera(text: string): CameraPose | null {
  const parts = text.split(',');
  const numbers = parts.map(Number);
  // `Number` alone also accepts "", "0x10", and " 1".
  if (parts.length !== 6 || !parts.every((part) => DECIMAL.test(part))) return null;
  if (!numbers.every(Number.isFinite)) return null;
  const [x, y, z, targetX, targetY, targetZ] = numbers as [number, number, number, number, number, number];
  return { position: [x, y, z], target: [targetX, targetY, targetZ] };
}

function formatCamera({ position, target }: CameraPose): string {
  // Through a number again, which drops needless zeros and the sign of -0.00.
  return [...position, ...target].map((value) => String(Number(value.toFixed(2)))).join(',');
}
