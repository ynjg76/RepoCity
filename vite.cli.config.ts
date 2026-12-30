import { defineConfig } from 'vite';

/** Bundles the `repo-city` command into one file for Node. */
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'src/extractor/bin.ts',
    outDir: 'dist-cli',
    target: 'node22',
    rolldownOptions: { output: { entryFileNames: 'cli.js' } },
  },
});
