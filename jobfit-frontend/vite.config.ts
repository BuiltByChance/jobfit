import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const proxy = {
  '/api': { target: process.env.JOBFIT_API || 'http://127.0.0.1:8080' },
}
export default defineConfig({
  plugins: [vue()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/unit/setup.ts'],
    include: ['tests/unit/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,vue,tsx}'],
      exclude: ['src/main.ts', 'src/types.ts'],
    },
  },
})
