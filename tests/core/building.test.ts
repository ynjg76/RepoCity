import { describe, expect, it } from 'vitest';
import { buildingHeight, languageOf } from '../../src/core/building';
import { BINARY } from '../../src/core/history';

describe('buildingHeight', () => {
  it.each([
    [100, 1.5],
    [6400, 12],
    [1_000_000, 12],
    [0, 0.2],
    [1, 0.2],
    [BINARY, 0.2],
  ])('%d lines is %d high', (lines, height) => {
    expect(buildingHeight(lines)).toBe(height);
  });
});

describe('languageOf', () => {
  it.each([
    ['a.ts', 'TypeScript'],
    ['a.h', 'C'],
    ['README.md', 'Markdown'],
    ['a.rs', 'Rust'],
    ['a.m', 'Objective-C'],
    ['a.pl', 'Perl'],
    ['a.cs', 'C#'],
    ['a.sql', 'SQL'],
    ['a.html', 'HTML'],
    ['a.json', 'JSON'],
    ['a.yml', 'YAML'],
    ['a.yaml', 'YAML'],
    ['a.php', 'PHP'],
    ['a.sol', 'Solidity'],
    ['a.gd', 'GDScript'],
    ['a.f', 'Fortran'],
    ['a.pp', 'Puppet'],
    ['go.mod', 'Go Module'],
    ['Dockerfile', 'Dockerfile'],
  ])('%s is %s', (path, name) => {
    expect(languageOf(path)).toMatchObject({ name, color: expect.stringMatching(/^#[0-9a-f]{6}$/i) });
  });

  it('gives the first language alphabetically when others share an extension', () => {
    expect(languageOf('a.asc').name).toBe('AGS Script');
  });

  it('looks only at the file name', () => {
    expect(languageOf('src.py/deep/Makefile').name).toBe('Makefile');
    expect(languageOf('src.py/LICENCE.zzz').name).toBe('Other');
  });

  it('prefers the exact file name to the extension', () => {
    expect(languageOf('CMakeLists.txt').name).toBe('CMake');
  });

  it('prefers the longest extension', () => {
    expect(languageOf('x.d.ts').name).toBe('TypeScript');
    expect(languageOf('x.blade.php').name).toBe('Blade');
  });

  it('matches extensions in any case, as written first', () => {
    expect(languageOf('A.TS').name).toBe('TypeScript');
    expect(languageOf('a.b').name).toBe('B');
    expect(languageOf('x.BLADE.php').name).toBe('Blade');
  });

  it.each(['a.txt', 'a.inc', 'a.spec', 'a.mod'])('%s is Other, since too many languages use it', (path) => {
    expect(languageOf(path).name).toBe('Other');
  });

  it.each(['a.zzz', 'a', '', 'a.', 'a/', 'a.constructor', '__proto__', 'constructor', 'a.__proto__'])(
    '%j is Other',
    (path) => {
      expect(languageOf(path)).toEqual({ name: 'Other', color: '#8b8b8b' });
    },
  );

  it('handles a name that is mostly dots quickly', () => {
    expect(languageOf(`${'.'.repeat(1_000_000)}ts`).name).toBe('TypeScript');
  });
});
