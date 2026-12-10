import {defineConfig, devices} from '@playwright/test';

const PORT = process.env.E2E_PORT || '8124';
const BASE = process.env.E2E_BASE_URL || `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: BASE,
    headless: true,
    trace: 'off',
  },
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: `APP_DB=/tmp/relay-e2e.sqlite3 PORT=${PORT} HOST=127.0.0.1 node server.mjs`,
    url: `${BASE}/health`,
    reuseExistingServer: false,
    timeout: 30000,
  },
  projects: [
    {name: 'chromium', use: {...devices['Desktop Chrome']}},
    {name: 'mobile', use: {...devices['Pixel 5']}},
  ],
});
