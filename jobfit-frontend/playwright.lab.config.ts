import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

if (!existsSync('../jobfit-backend/target/web/jobfit.jar'))
  throw new Error('Build the standalone package before testing the preview.')

const baseURL = 'http://127.0.0.1:18082'
const python = process.platform === 'win32' ? 'python' : 'python3'
export default defineConfig({
  testDir: './tests/lab',
  outputDir: 'test-results/lab',
  workers: 1,
  timeout: 30000,
  expect: { timeout: 6000 },
  use: {
    baseURL,
    locale: 'zh-CN',
    channel: process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: python + ' -B -X utf8 ../jobfit-retrieval/preview.py --demo --memory',
    url: baseURL + '/api/jobs/options',
    reuseExistingServer: false,
    timeout: 90000,
  },
})
