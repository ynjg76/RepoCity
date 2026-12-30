import { splitEras, type Era } from '../../core/eras';
import type { History } from '../../core/history';
import { layoutEra, type Layout } from '../../core/layout';

export interface EraLayout {
  readonly era: Era;
  /** Centered on x = 0, z = 0, so that a growing city grows around the middle of the table. */
  readonly layout: Layout;
}

export type WorkerReply =
  | { readonly kind: 'done'; readonly layouts: readonly EraLayout[] }
  | { readonly kind: 'too-large'; readonly detail: string };

self.addEventListener('message', ({ data }: MessageEvent<History>) => {
  self.postMessage(reply(data));
});

function reply(h: History): WorkerReply {
  try {
    const layouts = splitEras(h).map((era) => ({ era, layout: centered(layoutEra(h, era)) }));
    return { kind: 'done', layouts };
  } catch (error) {
    // Anything else reaches the page as the worker's error.
    if (isLimit(error)) return { kind: 'too-large', detail: error.message };
    throw error;
  }
}

/** Whether layoutEra found the city too large. A stack overflow is a RangeError as well. */
function isLimit(error: unknown): error is RangeError {
  return error instanceof RangeError && error.message.startsWith('A city holds at most');
}

function centered({ plots, districts, width, depth }: Layout): Layout {
  const move = <T extends { readonly x: number; readonly z: number }>(item: T): T => ({
    ...item,
    x: item.x - width / 2,
    z: item.z - depth / 2,
  });
  return { plots: plots.map(move), districts: districts.map(move), width, depth };
}
