import { defineConfig } from '@playwright/test'
import tour, { tourServer } from './playwright.tour.config'

// Retire all initial pool connections during a short, silent rehearsal pause.
// Only this test JVM gets these settings. The normal launchers keep their defaults.
export default defineConfig({
  ...tour,
  testDir: './tests/tour-idle',
  outputDir: 'test-results/tour-idle',
  timeout: 75000,
  webServer: {
    ...tourServer,
    env: {
      ...tourServer.env,
      JAVA_TOOL_OPTIONS: [
        '-Dspring.datasource.hikari.minimum-idle=0',
        '-Dspring.datasource.hikari.maximum-pool-size=2',
        '-Dspring.datasource.hikari.max-lifetime=30000',
        '-Dspring.datasource.hikari.idle-timeout=10000',
      ].join(' '),
    },
  },
})
