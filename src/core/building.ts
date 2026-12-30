import languages from './languages.json';

export interface Language {
  readonly name: string;
  readonly color: string;
}

const HEIGHT_PER_ROOT_LINE = 0.15;
/** Empty and binary files still get a visible building. */
const MIN_HEIGHT = 0.2;
/** Keeps one generated file from dwarfing the city. */
const MAX_HEIGHT = 12;

const OTHER: Language = { name: 'Other', color: '#8b8b8b' };

// Maps, so that names like "constructor" find nothing.
const byFilename = new Map<string, Language>();
const byExtension = new Map<string, Language>();
for (const { name, color, extensions, filenames } of languages) {
  const language = { name, color };
  for (const extension of extensions) byExtension.set(extension, language);
  for (const filename of filenames) byFilename.set(filename, language);
}
const longestExtension = Math.max(...[...byExtension.keys()].map((extension) => extension.length));

/** The height of a building for a line count or `BINARY`. */
export function buildingHeight(lines: number): number {
  const height = HEIGHT_PER_ROOT_LINE * Math.sqrt(Math.max(lines, 0));
  return Math.min(Math.max(height, MIN_HEIGHT), MAX_HEIGHT);
}

/** The language of a file, by its exact name or else its longest known extension. */
export function languageOf(path: string): Language {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return byFilename.get(name) ?? languageOfExtension(name) ?? OTHER;
}

function languageOfExtension(name: string): Language | undefined {
  // Starting near the end keeps a very long name from costing a lookup per dot.
  let dot = name.indexOf('.', Math.max(0, name.length - longestExtension));
  while (dot !== -1) {
    const extension = name.slice(dot);
    // Some languages differ only by case, such as ".b" and ".B", so the written form is first.
    const language = byExtension.get(extension) ?? byExtension.get(extension.toLowerCase());
    if (language !== undefined) return language;
    dot = name.indexOf('.', dot + 1);
  }
  return undefined;
}
