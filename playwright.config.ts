import fs from 'node:fs';
import { defineConfig, chromium } from '@playwright/test';

function resolveExecutablePath(): string | undefined {
  for (const envVar of [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, process.env.CHROME_PATH]) {
    if (envVar && fs.existsSync(envVar)) {
      return envVar;
    }
  }
  try {
    const pwPath = chromium.executablePath();
    if (pwPath && fs.existsSync(pwPath)) {
      return undefined;
    }
  } catch {
    // ignore if Playwright browser is not installed
  }
  for (const candidate of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const executablePath = resolveExecutablePath();

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
  },
  webServer: {
    command: 'PORT=4173 TEST_MODE=1 AI_MODEL=fake node dist/server/server/index.js',
    url: 'http://127.0.0.1:4173/health',
    reuseExistingServer: false,
    timeout: 15000,
  },
});
