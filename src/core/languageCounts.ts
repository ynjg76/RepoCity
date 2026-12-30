import { languageOf, type Language } from './building';
import { turnoverByCommit } from './eras';
import type { History } from './history';

export interface LanguageCount {
  readonly language: Language;
  readonly count: number;
}

/**
 * Returns a function that counts the living files of each language at a commit, most files first.
 * It goes from the commit it was last asked for to the next and looks only at the files that came
 * or went in between, so it is fast enough to call for every frame of a replay.
 */
export function createLanguageCounter(h: History): (commit: number) => readonly LanguageCount[] {
  const languages = h.files.map(({ path }) => languageOf(path));
  const turnovers = turnoverByCommit(h);
  const counts = new Map<Language, number>();
  let current = -1;

  function add(files: readonly number[], amount: number): void {
    for (const file of files) {
      const language = languages[file]!;
      counts.set(language, (counts.get(language) ?? 0) + amount);
    }
  }

  return (commit) => {
    for (; current < commit; current++) {
      const { added, removed } = turnovers[current + 1]!;
      add(added, 1);
      add(removed, -1);
    }
    for (; current > commit; current--) {
      const { added, removed } = turnovers[current]!;
      add(added, -1);
      add(removed, 1);
    }
    return [...counts]
      .filter(([, count]) => count > 0)
      .map(([language, count]) => ({ language, count }))
      .sort((a, b) => b.count - a.count || (a.language.name < b.language.name ? -1 : 1));
  };
}
