import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const port = 18085
const baseURL = 'http://127.0.0.1:' + port
const cwd = resolve('..')
const jar = ['tour', 'web']
  .map((folder) => 'jobfit-backend/target/' + folder + '/jobfit.jar')
  .find((file) => existsSync(resolve(cwd, file)))
if (!jar) throw new Error('Build JobFit before replaying the tour.')

// The Windows test runs the shipped launcher. On other systems use the same fixtures
// without picking up an import, database URL or bootstrap account from the shell.
const channel = process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined)
const command =
  process.platform === 'win32'
    ? '.\\Start-JobFitTour.cmd test'
    : [
        'java -jar ' + jar,
        '--spring.config.location=classpath:/ --spring.profiles.active=demo',
        '--jobfit.guided-demo=true',
        '--server.address=127.0.0.1 --server.port=' + port,
        '--server.servlet.session.cookie.name=JOBFIT_TOUR_TEST_SESSION',
        '"--spring.datasource.url=jdbc:h2:mem:jobfit_tour;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"',
        '--spring.flyway.locations=classpath:db/migration,filesystem:demo/tour/db',
      ].join(' ')
if (process.platform !== 'win32') {
  for (const key of Object.keys(process.env)) {
    if (/^(SPRING_|JOBFIT_)/i.test(key)) delete process.env[key]
  }
}

export const tourServer = {
  cwd,
  command,
  env: { CI: 'true' },
  url: baseURL + '/api/jobs/options',
  reuseExistingServer: false,
  timeout: 60000,
}

export default defineConfig({
  testDir: './tests/tour',
  outputDir: 'test-results/tour',
  workers: 1,
  timeout: 45000,
  expect: { timeout: 6000 },
  use: {
    baseURL,
    locale: 'zh-CN',
    channel,
    actionTimeout: 7000,
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  webServer: tourServer,
})
