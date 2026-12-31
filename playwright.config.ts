import { defineConfig, devices } from '@playwright/test';
import { DEV_SITE, SITE } from './tests/e2e/sites';

const portOf = (site: string) => new URL(site).port;

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: Boolean(process.env['CI']),
  // Without a graphics card the processor draws the cities, which keeps several cores busy.
  workers: 2,
  use: { ...devices['Desktop Chrome'], baseURL: SITE },
  webServer: [
    {
      command: `npm run build && npm run preview -- --port ${portOf(SITE)} --strictPort`,
      url: SITE,
    },
    { command: `npm run dev -- --port ${portOf(DEV_SITE)} --strictPort`, url: DEV_SITE },
  ],
});
