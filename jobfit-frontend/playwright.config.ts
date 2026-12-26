import { defineConfig } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'

// Isolate the browser and both servers from the working database and accounts.
process.env.JOBFIT_E2E_PASSWORD ??= randomUUID()
const api = 'http://127.0.0.1:18081'
const web = 'http://127.0.0.1:14173'
const proxy = process.env.JOBFIT_E2E_PROXY
const proxyUrl =
  proxy === 'nginx'
    ? 'https://127.0.0.1:18443'
    : proxy === 'caddy'
      ? 'https://127.0.0.1:18444'
      : undefined
const bundled = !!proxyUrl || process.env.JOBFIT_E2E_WEB === '1'
if (bundled && !existsSync('../jobfit-backend/target/web/jobfit.jar')) {
  throw new Error('Build the standalone package before testing it.')
}
const launch =
  process.platform === 'win32'
    ? '..\\Start-JobFit.cmd demo'
    : 'java -jar ../jobfit-backend/target/web/jobfit.jar'
const preview = {
  command: 'node node_modules/vite/bin/vite.js preview --port 14173',
  env: { JOBFIT_API: api },
  url: web,
  reuseExistingServer: false,
}
export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 30000,
  expect: { timeout: 6000 },
  use: {
    baseURL: proxyUrl ?? (bundled ? api : web),
    ignoreHTTPSErrors: !!proxyUrl,
    locale: 'zh-CN',
    channel: process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: bundled ? launch : 'java -jar ../jobfit-backend/target/jobfit-backend-1.0.0-SNAPSHOT.jar',
      url: api + '/api/jobs/options',
      env: {
        SPRING_PROFILES_ACTIVE: 'demo',
        JOBFIT_FIXTURES: 'true',
        JOBFIT_BOARD_FILE: '',
        SPRING_DATASOURCE_URL:
          'jdbc:h2:mem:jobfit_e2e;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1',
        SPRING_DATASOURCE_USERNAME: 'sa',
        SPRING_DATASOURCE_PASSWORD: '',
        JOBFIT_ADMIN_NAME: 'ui_admin',
        JOBFIT_ADMIN_PASSWORD: process.env.JOBFIT_E2E_PASSWORD,
        JOBFIT_BIND: '127.0.0.1',
        JOBFIT_PORT: '18081',
        JOBFIT_IMPORT_FILE: '',
        JOBFIT_SECURE_COOKIE: proxyUrl ? 'true' : 'false',
        SERVER_FORWARD_HEADERS_STRATEGY: proxyUrl ? 'native' : 'none',
      },
      timeout: 90000,
      reuseExistingServer: false,
    },
    ...(bundled ? [] : [preview]),
  ],
})
