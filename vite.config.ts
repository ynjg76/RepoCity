import { defineConfig, type Plugin } from 'vite';

/** What the page may load and connect to. Everything that is not listed is forbidden. */
const SECURITY_POLICY = Object.entries({
  'default-src': "'none'",
  'script-src': "'self'",
  'worker-src': "'self'",
  'style-src': "'self'",
  'font-src': "'self'",
  'img-src': "'self'",
  'connect-src': "'self' https://api.github.com https://raw.githubusercontent.com",
  'base-uri': "'none'",
  'form-action': "'none'",
})
  .map(([directive, sources]) => `${directive} ${sources}`)
  .join('; ');

/** Only for the built site: the dev server puts styles into the page while they are edited. */
const securityPolicy: Plugin = {
  name: 'security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: SECURITY_POLICY },
      // Ahead of everything that it is about.
      injectTo: 'head-prepend',
    },
  ],
};

export default defineConfig({
  plugins: [securityPolicy],
  // Relative asset URLs, so the site works under a GitHub Pages subpath.
  base: './',
});
