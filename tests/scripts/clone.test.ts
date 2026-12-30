import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { githubUrl, withClone } from '../../scripts/clone';
import { commit, root, useTempRepo, write } from '../extractor/gitRepo';
import { silentServer } from './silentServer';

useTempRepo();

describe('githubUrl', () => {
  it('is the https address of the repo', () => {
    expect(githubUrl('o/r')).toBe('https://github.com/o/r.git');
  });
});

describe('withClone', () => {
  it('hands over a bare clone, and deletes it afterward', async () => {
    write('a.js', 'x\n');
    commit();
    let clone = '';

    const inside = await withClone(pathToFileURL(join(root, 'repo')).href, async (dir) => {
      clone = dir;
      return readdirSync(dir);
    });

    expect(inside).toContain('HEAD');
    expect(inside).not.toContain('a.js');
    expect(() => readdirSync(clone)).toThrow('ENOENT');
  });

  it('stops a clone that takes too long, and deletes its folder', async () => {
    const server = await silentServer();
    const temporary = join(root, 'tmp');
    mkdirSync(temporary);
    vi.stubEnv('TMPDIR', temporary);

    const clone = withClone(server.url, async () => {}, 1000);

    await expect(clone).rejects.toThrow('git clone took longer than 1 s');
    expect(await server.hungUp()).toBeGreaterThan(0);
    expect(readdirSync(temporary)).toEqual([]);
    server.close();
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
    'deletes a half-made clone when stopped by %s',
    async (signal) => {
      // A server that never answers, so that the clone is still running when the signal comes.
      const server = createServer();
      const connected = once(server, 'connection');
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const { port } = server.address() as { port: number };
      const temporary = join(root, 'tmp');
      mkdirSync(temporary);
      const module = pathToFileURL(join(import.meta.dirname, '../../scripts/clone.ts')).href;
      const script = `import(${JSON.stringify(module)}).then((m) =>
        m.withClone('http://127.0.0.1:${port}/r.git', async () => {}))`;
      const child = spawn(process.execPath, ['--import', 'tsx', '-e', script], {
        env: { ...process.env, TMPDIR: temporary },
        stdio: 'ignore',
      });
      const [socket] = await connected;
      expect(readdirSync(temporary).filter((name) => name.startsWith('repo-city-'))).toHaveLength(1);

      // Git's own connection closes only once git is gone too.
      const hungUp = once(socket, 'close');
      socket.resume();
      child.kill(signal);
      const [status] = await once(child, 'exit');
      await hungUp;
      server.close();

      expect(status).toBe({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }[signal]);
      expect(readdirSync(temporary).filter((name) => name.startsWith('repo-city-'))).toEqual([]);
    },
  );
});
