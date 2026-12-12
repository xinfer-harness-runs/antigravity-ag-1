import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: {
      executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    },
  },
  webServer: {
    command: 'PORT=4173 TEST_MODE=1 node dist/server/server/index.js',
    url: 'http://127.0.0.1:4173/health',
    reuseExistingServer: false,
    timeout: 15000,
  },
});
