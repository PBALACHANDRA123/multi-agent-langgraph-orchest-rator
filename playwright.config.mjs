import {defineConfig, devices} from '@playwright/test';

const PORT = process.env.E2E_PORT || '8124';
const BASE = process.env.E2E_BASE_URL || `http://127.0.0.1:${PORT}`;
const KEY = process.env.E2E_API_KEY || 'e2e-test-key-0123456789';
if (!process.env.E2E_BASE_URL) process.env.E2E_API_KEY = KEY;

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: BASE,
    headless: true,
    launchOptions: {executablePath: process.env.CHROME_BIN || undefined},
    trace: 'off',
  },
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: `APP_DB=/tmp/relay-e2e.sqlite3 AUTO_MIGRATE=1 PORT=${PORT} HOST=127.0.0.1 PUBLIC_MODE=true API_KEY=${process.env.E2E_API_KEY || 'e2e-test-key-0123456789'} RATE_LIMIT=100 DEMO_RATE_LIMIT=100 node server.mjs`,
    url: `${BASE}/health`,
    reuseExistingServer: false,
    timeout: 30000,
  },
  projects: [
    {name: 'chromium', use: {...devices['Desktop Chrome']}},
    {name: 'mobile', use: {...devices['Pixel 5']}},
  ],
});
