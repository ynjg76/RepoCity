import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodeHistory, type History } from '../../../src/core/history';
import { readHistory } from '../../../src/site/data/readHistory';

const MB = 1024 * 1024;

const history: History = {
  repo: 'o/r',
  generatedAt: 1,
  commits: [{ hash: 'a'.repeat(40), time: 1 }],
  files: [{ path: 'héllo 🏙.ts', changes: [[0, 3]] }],
};
const json = new TextEncoder().encode(encodeHistory(history));
const gzipped = new Uint8Array(gzipSync(json));

/** A stream that hands out `bytes` in pieces and records how much was taken. */
function source(bytes: Uint8Array, chunkSize = bytes.length || 1) {
  const state = { read: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (state.read >= bytes.length) return controller.close();
        const chunk = bytes.slice(state.read, state.read + chunkSize);
        state.read += chunk.length;
        controller.enqueue(chunk);
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, state };
}

describe('readHistory', () => {
  it('loads gzipped input', async () => {
    await expect(readHistory(source(gzipped).stream)).resolves.toEqual(history);
  });

  it('loads input that is already plain JSON', async () => {
    await expect(readHistory(source(json).stream)).resolves.toEqual(history);
  });

  it('loads input that arrives one byte at a time', async () => {
    await expect(readHistory(source(gzipped, 1).stream)).resolves.toEqual(history);
    await expect(readHistory(source(json, 1).stream)).resolves.toEqual(history);
  });

  it('stops a file that expands enormously without reading the rest', async () => {
    // Unzips to 150 MB, past the default limit of 100 MB.
    const bomb = new Uint8Array(gzipSync(new Uint8Array(150 * MB)));
    // The source hands over 80% and then stalls for good, so only an early stop can finish.
    const given = bomb.slice(0, Math.floor(bomb.length * 0.8));
    const state = { sent: false, cancelled: false };
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (state.sent) return new Promise<never>(() => {});
          state.sent = true;
          controller.enqueue(given);
        },
        cancel() {
          state.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );

    await expect(readHistory(stream)).rejects.toMatchObject({ code: 'too-large' });

    expect(state.cancelled).toBe(true);
  });

  it('stops plain input past the limit and cancels it', async () => {
    const { stream, state } = source(new Uint8Array(10_000), 100);

    await expect(readHistory(stream, 500)).rejects.toMatchObject({ code: 'too-large' });

    expect(state.cancelled).toBe(true);
    expect(state.read).toBeLessThan(1000);
  });

  it('stops compressed input past 30 MB and cancels it', async () => {
    const stored = new Uint8Array(gzipSync(new Uint8Array(32 * MB), { level: 0 }));
    const { stream, state } = source(stored, 64 * 1024);

    await expect(readHistory(stream)).rejects.toMatchObject({ code: 'too-large' });

    expect(state.cancelled).toBe(true);
    expect(state.read).toBeLessThan(stored.length);
  });

  it.each([
    ['broken gzip data', new Uint8Array([0x1f, 0x8b, 1, 2, 3, 4, 5])],
    ['truncated gzip data', gzipped.slice(0, gzipped.length - 6)],
    ['trailing garbage after gzip data', new Uint8Array([...gzipped, 1, 2, 3, 4])],
    ['text that is not UTF-8', new Uint8Array([0x22, 0xff, 0x22])],
    ['an empty body', new Uint8Array()],
  ])('reports %s as malformed', async (_name, bytes) => {
    await expect(readHistory(source(bytes).stream)).rejects.toMatchObject({
      name: 'HistoryError',
      code: 'malformed',
    });
  });

  it.each([
    ['gzipped', gzipped],
    ['plain', json],
  ])('passes on a failure of the %s source unchanged', async (_name, bytes) => {
    const failure = new DOMException('stopped', 'AbortError');
    let sent = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent) return controller.error(failure);
          sent = true;
          controller.enqueue(bytes.slice(0, 5));
        },
      },
      { highWaterMark: 0 },
    );

    await expect(readHistory(stream)).rejects.toBe(failure);
  });
});
