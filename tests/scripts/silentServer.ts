import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';

/** A local server that takes connections and never answers, so that a clone from it hangs. */
export async function silentServer() {
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    socket.on('error', () => {});
    sockets.push(socket.resume());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/r.git`,
    /** Resolves once every connection has been closed, which takes git being gone. */
    async hungUp(): Promise<number> {
      await Promise.all(sockets.map((socket) => socket.closed || once(socket, 'close')));
      return sockets.length;
    },
    close: () => void server.close(),
  };
}
