/**
 * Draws a history's city from above, to check the layout by eye:
 * `npm run draw -- <history.json.gz> <out.svg> [commit]`, where commit counts from 0.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { languageOf } from '../src/core/building';
import { linesAt } from '../src/core/city';
import { splitEras } from '../src/core/eras';
import { decodeHistory, type History } from '../src/core/history';
import { layoutEra } from '../src/core/layout';

const USAGE = 'Usage: npm run draw -- <history.json.gz> <out.svg> [commit]';
const EMPTY_PLOT = '#cdeccd';
const PIXELS_PER_UNIT = 8;

interface Drawing {
  readonly svg: string;
  readonly summary: string;
}

/** Draws the city at a commit, using the layout of the era that contains it. */
export function drawCity(history: History, commit: number): Drawing {
  const eras = splitEras(history);
  const era = eras.find(({ end }) => commit < end);
  if (era === undefined) throw new RangeError(`There is no commit ${commit}`);
  const { plots, districts, width, depth } = layoutEra(history, era);

  let living = 0;
  const squares = plots.map(({ file, x, z }) => {
    const { path } = history.files[file]!;
    const isAlive = linesAt(history.files[file]!, commit) !== null;
    if (isAlive) living++;
    const fill = isAlive ? languageOf(path).color : EMPTY_PLOT;
    return `<rect x="${x - 0.45}" y="${z - 0.45}" width="0.9" height="0.9" fill="${fill}"><title>${escapeXml(path)}</title></rect>`;
  });
  const outlines = districts.map(
    ({ path, x, z, w, d }) =>
      `<rect x="${x}" y="${z}" width="${w}" height="${d}" fill="#00000008" stroke="#888" stroke-width="0.1"><title>${escapeXml(path)}</title></rect>`,
  );

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * PIXELS_PER_UNIT}" height="${depth * PIXELS_PER_UNIT}" viewBox="0 0 ${width} ${depth}">`,
    '<rect width="100%" height="100%" fill="#fff"/>',
    ...outlines,
    ...squares,
    '</svg>\n',
  ].join('\n');
  const summary = [
    `eras: ${eras.length}`,
    `plots: ${plots.length}`,
    `living files: ${living}`,
    `plots occupied: ${percent(living, plots.length)}`,
    `area covered by plots: ${percent(plots.length, width * depth)}`,
    `width by depth: ${width} x ${depth}`,
  ].join('\n');
  return { svg, summary };
}

function percent(part: number, whole: number): string {
  return `${(whole === 0 ? 0 : (100 * part) / whole).toFixed(1)}%`;
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

/** Paths come from strangers. XML also forbids most control characters, even escaped. */
function escapeXml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '\ufffd')
    .replace(/[&<>"]/g, (character) => ENTITIES[character]!);
}

async function main(args: readonly string[]): Promise<void> {
  const [input, output, commitText, ...rest] = args;
  if (input === undefined || output === undefined || rest.length > 0) throw new Error(USAGE);
  const history = decodeHistory(gunzipSync(await readFile(input)).toString());
  const last = history.commits.length - 1;
  const commit = commitText === undefined ? last : Number(commitText);
  if (!Number.isInteger(commit) || commit < 0 || commit > last) {
    throw new Error(`The commit must be a number from 0 to ${last}`);
  }
  const { svg, summary } = drawCity(history, commit);
  await writeFile(output, svg);
  console.log(summary);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
