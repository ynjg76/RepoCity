import { DELETED, type FileHistory, type History } from '../core/history';

/** The town's folders: an extension, and the line count of each file. */
const FOLDERS = [
  ['town', '.md', [40, 220, 10]],
  ['town/hall', '.ts', [900, 60, 420, 500, 160, 80, 300, 40, 220]],
  ['town/hall/rooms', '.ts', [260, 300, 110, 90, 640, 200, 30, 75]],
  ['town/market', '.css', [120, 340, 60, 200, 20, 90, 45]],
  ['town/market/stalls', '.html', [30, 20, 45, 25, 60, 15, 30, 20, 35, 50, 10, 25]],
  ['town/harbor', '.go', [380, 150, 420, 60, 700, 90, 240]],
  ['town/harbor/boats', '.go', [20, 35, 15, 40, 25, 10]],
  ['town/school', '.py', [310, 520, 80, 860, 240, 60, 130, 180, 45]],
  ['town/mill', '.rs', [980, 260, 110, 70, 420]],
  ['town/garden', '.svg', [5, 5, 5, 5]],
  ['town/houses', '.js', [40, 60, 30, 80, 55, 25, 70, 35, 45, 65, 20, 90, 50, 30, 75, 40]],
  ['town/houses/old', '.js', [120, 90, 60, 150, 70, 110]],
] as const;
/** Trees grow on the plots of deleted files. */
const TREES_PER_FOLDER = 3;
/** With many more than this, the plots would not be kept. */
const EMPTY_PLOTS = 36;

/** A made-up town that stands on the table until the visitor opens a repo. */
export const MODEL_TOWN: History = modelOf(
  FOLDERS.flatMap(([folder, extension, sizes]) => [
    ...sizes.map((lines, i): FileHistory => ({
      path: `${folder}/${i}${extension}`,
      changes: [[0, lines]],
    })),
    ...Array.from({ length: TREES_PER_FOLDER }, (_, i) => deletedFile(`${folder}/tree${i}`)),
  ]),
);

/** Land with nothing but trees, for when there is no city yet. */
export const EMPTY_LAND: History = modelOf(
  Array.from({ length: EMPTY_PLOTS }, (_, i) => deletedFile(`${i % 4}/${i}`)),
);

function deletedFile(path: string): FileHistory {
  return { path, changes: [[0, 1], [1, DELETED]] };
}

function modelOf(files: readonly FileHistory[]): History {
  const commit = { hash: '0'.repeat(40), time: 0 };
  return { repo: 'model', generatedAt: 0, commits: [commit, commit], files };
}
