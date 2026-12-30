import { describe, expect, it } from 'vitest';
import { drawCity } from '../../scripts/draw-city';
import { DELETED } from '../../src/core/history';
import { historyOf } from '../core/histories';

const EMPTY_PLOT = '#cdeccd';
const count = (svg: string, text: string): number => svg.split(text).length - 1;

describe('drawCity', () => {
  const history = historyOf(2, [
    ['src/a.ts', [0, 1]],
    ['src/b.ts', [0, 1], [1, DELETED]],
    ['c.py', [1, 1]],
  ]);

  it('draws living files in their language color and the rest as empty plots', () => {
    const { svg, summary } = drawCity(history, 1);
    expect(count(svg, 'fill="#3178c6"')).toBe(1);
    expect(count(svg, 'fill="#3572A5"')).toBe(1);
    expect(count(svg, `fill="${EMPTY_PLOT}"`)).toBe(1);
    expect(summary).toContain('plots: 3');
    expect(summary).toContain('living files: 2');
    expect(summary).toContain('plots occupied: 66.7%');
  });

  it('draws the city as it was at an earlier commit', () => {
    const { svg } = drawCity(history, 0);
    expect(count(svg, 'fill="#3178c6"')).toBe(2);
    expect(count(svg, 'fill="#3572A5"')).toBe(0);
  });

  it('escapes text from the repo and drops characters XML forbids', () => {
    const { svg } = drawCity(historyOf(1, [['<b x="1">&\u0001/</title><script>', [0, 1]]]), 0);
    expect(svg).not.toContain('<b');
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('\u0001');
    expect(svg).toContain('&lt;b x=&quot;1&quot;&gt;&amp;\ufffd/&lt;/title&gt;');
  });

  it('draws a commit without files', () => {
    const { summary } = drawCity(historyOf(1, []), 0);
    expect(summary).toContain('plots occupied: 0.0%');
  });
});
