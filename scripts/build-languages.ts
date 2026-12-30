/**
 * Writes src/core/languages.json from GitHub's language data: `npm run build:languages`.
 * Every extension and file name ends up under at most one language.
 */
import { writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import * as linguist from 'linguist-languages';

const OUTPUT = new URL('../src/core/languages.json', import.meta.url);

/** Which language gets an extension that several share. The rest go to the first alphabetically. */
const PREFERRED = new Map([
  ['.ts', 'TypeScript'],
  ['.h', 'C'],
  ['.md', 'Markdown'],
  ['.rs', 'Rust'],
  ['.m', 'Objective-C'],
  ['.pl', 'Perl'],
  ['.cs', 'C#'],
  ['.sql', 'SQL'],
  ['.html', 'HTML'],
  ['.json', 'JSON'],
  ['.yml', 'YAML'],
  ['.yaml', 'YAML'],
  ['.php', 'PHP'],
  ['.sol', 'Solidity'],
  ['.v', 'Verilog'],
  ['.cfg', 'INI'],
  ['.es', 'JavaScript'],
  ['.s', 'Assembly'],
  ['.gd', 'GDScript'],
  ['.f', 'Fortran'],
  ['.pp', 'Puppet'],
]);

/**
 * Extensions left out, so that their files are "Other". Plain text has no color in GitHub's data,
 * and the languages that do claim these are rarely what the file holds.
 */
const AMBIGUOUS = new Set(['.txt', '.inc', '.spec', '.mod']);

/** Fields that some languages lack. */
interface Language {
  readonly name: string;
  readonly color?: string;
  readonly extensions?: readonly string[];
  readonly filenames?: readonly string[];
}

const languages = Object.values<Language>(linguist)
  .filter((language) => language.color !== undefined)
  // Not localeCompare: the result must not depend on the machine's locale.
  .sort((a, b) => (a.name < b.name ? -1 : 1));

for (const [extension, name] of PREFERRED) {
  const language = languages.find((candidate) => candidate.name === name);
  if (!language?.extensions?.includes(extension)) {
    throw new Error(`PREFERRED gives ${extension} to ${name}, which linguist-languages does not`);
  }
}

const extensionOwners = new Map(PREFERRED);
const filenameOwners = new Map<string, string>();
for (const { name, extensions = [], filenames = [] } of languages) {
  for (const extension of extensions) {
    if (!extensionOwners.has(extension)) extensionOwners.set(extension, name);
  }
  for (const filename of filenames) {
    if (!filenameOwners.has(filename)) filenameOwners.set(filename, name);
  }
}

const rows = languages
  .map(({ name, color, extensions = [], filenames = [] }) => ({
    name,
    color,
    extensions: extensions.filter(
      (extension) => extensionOwners.get(extension) === name && !AMBIGUOUS.has(extension),
    ),
    filenames: filenames.filter((filename) => filenameOwners.get(filename) === name),
  }))
  .filter(({ extensions, filenames }) => extensions.length + filenames.length > 0);

// One language per line, so that updates are easy to review.
const json = `[\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]\n`;
await writeFile(OUTPUT, json);
console.log(`${rows.length} languages, ${json.length} bytes, ${gzipSync(json).length} gzipped`);
