/**
 * Measures the built site with React's history, the longest of the gallery, in the installed
 * Google Chrome: `npm run bench -- [runs]`. A window opens for each run. Leave the computer alone
 * meanwhile, since anything else that runs shows in the numbers.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium, type Page } from '@playwright/test';
import { build, preview } from 'vite';

const HISTORY = 'public/gallery/facebook--react.json.gz';
const PORT = 5197;
const REACT = `http://localhost:${PORT}/#/facebook/react`;
const WINDOW = { width: 1440, height: 900 };
/** 25 Mbit/s and 40 ms, as on home broadband. */
const BROADBAND = {
  offline: false,
  latency: 40,
  downloadThroughput: 25_000_000 / 8,
  uploadThroughput: 25_000_000 / 8,
};
/** On a screen with 60 pictures a second, a frame that takes longer has missed at least one. */
const MISSED_MS = 25;
/** A replay takes 20 seconds. */
const REPLAY_LIMIT_MS = 40_000;
const DEFAULT_RUNS = 3;

export interface FrameTimes {
  readonly frames: number;
  readonly median: number;
  readonly p95: number;
  readonly longest: number;
  readonly missed: number;
}

/** Sums up when the frames of a replay were drawn, in milliseconds. */
export function summarize(drawnAt: readonly number[]): FrameTimes {
  const times = drawnAt.slice(1).map((at, i) => at - drawnAt[i]!);
  if (times.length === 0) throw new Error('No frames were drawn');
  const sorted = [...times].sort((a, b) => a - b);
  const share = (part: number) => sorted[Math.ceil(part * sorted.length) - 1]!;
  return {
    frames: times.length,
    median: share(0.5),
    p95: share(0.95),
    longest: share(1),
    missed: times.filter((time) => time > MISSED_MS).length,
  };
}

/** The compressed size of a folder's scripts, in bytes. */
export function scriptSize(dir: string): number {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.js'))
    .reduce((sum, name) => sum + gzipSync(readFileSync(join(dir, name))).length, 0);
}

/** Opens React's link with an empty cache. Returns the milliseconds until its city is drawn. */
async function timeFirstCity(page: Page): Promise<number> {
  const network = await page.context().newCDPSession(page);
  await network.send('Network.enable');
  await network.send('Network.emulateNetworkConditions', BROADBAND);
  await page.goto(REACT);
  await page.waitForSelector('main[data-screen="city"]');
  // The city is drawn in the frame after it is put on the page.
  return page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    return performance.now();
  });
}

/** Plays the whole history and returns when each frame was drawn, in milliseconds. */
async function replay(page: Page): Promise<readonly number[]> {
  await page.getByRole('button', { name: 'Play' }).click();
  return page.evaluate(async (limit) => {
    const button = document.querySelector('.play')!;
    const drawnAt: number[] = [];
    do {
      drawnAt.push(await new Promise<number>(requestAnimationFrame));
      if (drawnAt.at(-1)! - drawnAt[0]! > limit) throw new Error('The replay did not end');
    } while (button.textContent === 'Pause');
    return drawnAt;
  }, REPLAY_LIMIT_MS);
}

/** Pictures per second of the screen that the window is on, timed while nothing is drawn. */
async function refreshRate(page: Page): Promise<number> {
  const drawnAt = await page.evaluate(async () => {
    const drawnAt: number[] = [];
    while (drawnAt.length < 120) drawnAt.push(await new Promise<number>(requestAnimationFrame));
    return drawnAt;
  });
  return 1000 / summarize(drawnAt).median;
}

async function measure(): Promise<string> {
  const load = loadavg()[0]!;
  const browser = await chromium.launch({ channel: 'chrome', headless: false });
  try {
    const page = await browser.newPage({ viewport: WINDOW, deviceScaleFactor: 2 });
    const rate = await refreshRate(page);
    const firstCity = await timeFirstCity(page);
    const { frames, median, p95, longest, missed } = summarize(await replay(page));
    return [
      `first city ${Math.round(firstCity)} ms`,
      `${frames} frames`,
      `median ${median.toFixed(1)} ms`,
      `95% within ${p95.toFixed(1)} ms`,
      `longest ${longest.toFixed(1)} ms`,
      `missed ${missed} (${((100 * missed) / frames).toFixed(2)}%)`,
      `screen ${rate.toFixed(0)} Hz`,
      `Chrome ${browser.version()}`,
      `load ${load.toFixed(1)}`,
    ].join(', ');
  } finally {
    await browser.close();
  }
}

async function main([runsText = String(DEFAULT_RUNS)]: readonly string[]): Promise<void> {
  const runs = Number(runsText);
  if (!Number.isInteger(runs) || runs < 1) throw new Error('Usage: npm run bench -- [runs]');
  if (!existsSync(HISTORY)) {
    throw new Error(`${HISTORY} is missing. Run "npm run gallery" first, which makes it.`);
  }
  await build({ logLevel: 'error' });
  console.log(`${cpus()[0]!.model}, ${WINDOW.width}x${WINDOW.height} at 2x`);
  console.log(`JavaScript: ${(scriptSize('dist/assets') / 1000).toFixed(1)} KB compressed`);
  const server = await preview({ preview: { port: PORT, strictPort: true }, logLevel: 'warn' });
  try {
    for (let run = 1; run <= runs; run++) console.log(`Run ${run}: ${await measure()}`);
  } finally {
    await server.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
