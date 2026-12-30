import { decodeHistory, HistoryError, type History } from '../../core/history';

const MB = 1024 * 1024;
const DEFAULT_MAX_BYTES = 100 * MB;
const MAX_COMPRESSED_BYTES = 30 * MB;

type Reader = ReadableStreamDefaultReader<Uint8Array>;

/**
 * Reads a history file, gzipped or already unzipped by the host. Throws `HistoryError` for a
 * bad or oversized file, and the stream's own error if `body` fails.
 */
export async function readHistory(
  body: ReadableStream<Uint8Array>,
  maxBytes: number = DEFAULT_MAX_BYTES,
): Promise<History> {
  const source = body.getReader();
  const head = await readHead(source);
  // Sniffed from the bytes, since headers do not say whether the browser unzipped the file.
  const gzipped = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
  const input = resume(source, head, gzipped ? MAX_COMPRESSED_BYTES : Infinity);
  const output = gzipped ? input.stream.pipeThrough(gunzip()) : input.stream;
  try {
    return decodeHistory(await readText(output.getReader(), maxBytes));
  } catch (error) {
    // Cancelled directly: a pipe passes cancellation back late, after reading further.
    cancel(source);
    // A failed source also fails the decompressor, so its own error takes priority.
    throw input.failure() ?? error;
  }
}

function gunzip() {
  // The DOM types describe its input more broadly than a byte stream's pipe accepts.
  return new DecompressionStream('gzip') as TransformStream<Uint8Array, Uint8Array>;
}

/** Reads until there are at least the two bytes that identify gzip, or no more. */
async function readHead(source: Reader): Promise<Uint8Array> {
  let head = new Uint8Array();
  while (head.length < 2) {
    const { done, value } = await source.read();
    if (done) break;
    head = new Uint8Array([...head, ...value]);
  }
  return head;
}

/** A stream of `head` then the rest of `source`, which fails past `limit` bytes. */
function resume(source: Reader, head: Uint8Array, limit: number) {
  let pending: Uint8Array | undefined = head.length > 0 ? head : undefined;
  let size = 0;
  let failure: unknown;

  async function next(): Promise<Uint8Array | undefined> {
    const chunk = pending ?? (await source.read()).value;
    pending = undefined;
    size += chunk?.length ?? 0;
    if (size > limit) {
      cancel(source);
      throw new HistoryError('too-large', `History file is over ${limit} bytes`);
    }
    return chunk;
  }

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await next();
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      } catch (error) {
        failure = error;
        throw error;
      }
    },
    cancel: (reason) => source.cancel(reason),
  });
  return { stream, failure: () => failure };
}

/** Collects `output` as strict UTF-8, stopping once it passes `maxBytes`. */
async function readText(output: Reader, maxBytes: number): Promise<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await output.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > maxBytes) {
        throw new HistoryError('too-large', `History is over ${maxBytes} bytes`);
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    cancel(output);
    if (error instanceof HistoryError) throw error;
    throw new HistoryError('malformed', 'History file is not valid gzip or UTF-8');
  }
}

/** Stops a stream that will not be read further. Its own failure no longer matters. */
function cancel(reader: Reader): void {
  reader.cancel().catch(() => {});
}
