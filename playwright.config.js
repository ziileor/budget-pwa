import { defineConfig, devices } from '@playwright/test';

const iphone = devices['iPhone 13'];

const shared = {
  baseURL: 'http://127.0.0.1:4173',
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  locale: 'zh-TW',
  timezoneId: 'Asia/Taipei',
  userAgent: iphone.userAgent,
  serviceWorkers: 'allow',
  colorScheme: 'light',
  reducedMotion: 'reduce',
};

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  timeout: 120000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: process.env.PW_JSON_REPORT || 'docs/test-results/playwright-report.json' }],
  ],
  globalSetup: './tests/global-setup.js',
  globalTeardown: './tests/global-teardown.js',
  outputDir: 'playwright-output',
  use: shared,
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'python3 -m http.server 4173 --bind 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 15000,
  },
});
