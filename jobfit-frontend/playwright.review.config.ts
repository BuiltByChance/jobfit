import { defineConfig } from '@playwright/test'

// These pages must function without a frontend, a database or any network connectivity.
export default defineConfig({
  testDir: './tests/review',
  outputDir: 'test-results/review',
  workers: 1,
  timeout: 30000,
  use: {
    offline: true,
    locale: 'zh-CN',
    channel: process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
