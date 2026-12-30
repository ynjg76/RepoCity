import { defineConfig } from 'vite';

/** Bundles the `repo-city` command into one file for Node, which the GitHub Action runs. */
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'src/extractor/bin.ts',
    outDir: 'action',
    // The folder also holds publish.sh.
    emptyOutDir: false,
    target: 'node22',
    rolldownOptions: { output: { entryFileNames: 'repo-city.js' } },
  },
});
