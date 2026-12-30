import { describe, expect, it } from 'vitest';
import { fileLink, formatRoute, parseRepoInput, parseRoute } from '../../src/site/url';

const HASH = 'a1'.repeat(20);
const EXPRESS = { owner: 'expressjs', repo: 'express' };

describe('routes', () => {
  it('round-trips a repo, a commit, and the camera to 2 decimals', () => {
    const camera = { position: [-70.123, 58, 0.005], target: [1.5, 0, -0.001] } as const;
    const hash = formatRoute({ ...EXPRESS, at: HASH, camera });

    expect(hash).toBe(`#/expressjs/express?at=${HASH}&cam=-70.12,58,0.01,1.5,0,0`);
    expect(parseRoute(hash)).toEqual({
      ...EXPRESS,
      at: HASH,
      camera: { position: [-70.12, 58, 0.01], target: [1.5, 0, 0] },
    });
  });

  it('leaves out what is not there', () => {
    expect(formatRoute(EXPRESS)).toBe('#/expressjs/express');
    expect(parseRoute('#/expressjs/express')).toEqual(EXPRESS);
    expect(parseRoute('#/expressjs/express?at=&cam=')).toEqual(EXPRESS);
  });

  it('keeps the case of a hash, since the history decides what matches', () => {
    expect(parseRoute(`#/o/r?at=${HASH.toUpperCase()}`)?.at).toBe(HASH.toUpperCase());
  });

  it.each([
    '1,2,3,4,5',
    '1,2,3,4,5,6,7',
    '1,2,3,4,5,',
    '1,2,3,4,5,x',
    '1,2,3,4,5,NaN',
    '1,2,3,4,5,Infinity',
    '1,2,3,4,5,1e308',
    '1,2,3,4,5,0x10',
    '1,2, 3,4,5,6',
    `1,2,3,4,5,${'9'.repeat(400)}`,
  ])('drops the camera %s but keeps the rest', (cam) => {
    expect(parseRoute(`#/o/r?at=${HASH}&cam=${cam}`)).toEqual({ owner: 'o', repo: 'r', at: HASH });
  });

  it.each([
    '',
    '#',
    '#/',
    '#/foo',
    '#/a/',
    '#//b',
    '#/a/b/c',
    '#a/b',
    '#/../x',
    '#/a/..',
    '#/a/.',
    '#/%2e%2e/x',
    '#/a/%2E%2e',
    '#/a/b%2Fc',
    '#/a/%E0%A4%A',
    '#/%/b',
    '#/a b/c',
    '#/a/<b>',
  ])('finds no repo in %j', (hash) => {
    expect(parseRoute(hash)).toBeNull();
  });

  it('survives malformed percent-encoding in the values', () => {
    expect(parseRoute('#/o/r?at=%E0%A4%A&cam=%')).toMatchObject({ owner: 'o', repo: 'r' });
  });

  it('decodes names that something on the way has encoded', () => {
    expect(parseRoute('#/o/a%2Eb%5Fc')).toEqual({ owner: 'o', repo: 'a.b_c' });
  });
});

describe('parseRepoInput', () => {
  it.each([
    'o/r',
    '  o/r  ',
    'o/r/',
    'https://github.com/o/r',
    'http://www.github.com/o/r/',
    'https://GitHub.com/o/r.git',
    'https://github.com/o/r?tab=readme-ov-file#readme',
    'github.com/o/r/tree/main/src',
    'git@github.com:o/r.git',
    'ssh://git@github.com/o/r.git',
  ])('accepts %j', (text) => {
    expect(parseRepoInput(text)).toEqual({ owner: 'o', repo: 'r' });
  });

  it('accepts the characters that GitHub allows', () => {
    expect(parseRepoInput('a-b_c/.git-hub_x.js')).toEqual({ owner: 'a-b_c', repo: '.git-hub_x.js' });
  });

  it.each([
    '',
    'foo',
    'a/b/c',
    '../x',
    'x/..',
    'x/.',
    'o/.git',
    '/o/r',
    'o//r',
    'o r/x',
    'github.com/foo',
    'https://github.com/foo',
    'https://gitlab.com/o/r',
    'https://github.com.evil.example/o/r',
    'https://evil.example/github.com/o/r',
    'javascript:alert(1)//o/r',
    'o/r?x=1',
    'ö/r',
    'https://github.com/o/%2e%2e',
  ])('rejects %j', (text) => {
    expect(parseRepoInput(text)).toBeNull();
  });
});

describe('fileLink', () => {
  it('points at the file as it was at the commit, with every segment encoded', () => {
    expect(fileLink(EXPRESS, HASH, 'docs/a b/#1?%.md')).toBe(
      `https://github.com/expressjs/express/blob/${HASH}/docs/a%20b/%231%3F%25.md`,
    );
  });

  it.each(['../../../login', 'a/./b', 'a/..', 'broken\ud800.js'])('has no link for %j', (path) => {
    expect(fileLink(EXPRESS, HASH, path)).toBeNull();
  });
});
