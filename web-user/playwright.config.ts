import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/real-backend.spec.ts',
  outputDir: '../target/browser-tests',
  workers: 1,
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:56731',
    channel: process.env.PLAYWRIGHT_CHANNEL,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm exec vite preview --host 127.0.0.1 --port 56731 --strictPort',
    url: 'http://127.0.0.1:56731',
    reuseExistingServer: false,
  },
});
