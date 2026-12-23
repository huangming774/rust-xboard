import { defineConfig } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:17001';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/real-backend.spec.ts',
  outputDir: '../target/browser-tests-real',
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
  },
});
