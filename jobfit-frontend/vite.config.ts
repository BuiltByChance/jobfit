import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

// Keep PDF.js support files and their licenses local, including offline JAR builds.
function pdfAssets(): Plugin {
  return {
    name: 'jobfit-local-pdf-assets',
    apply: 'build',
    buildStart() {
      const dist = join(import.meta.dirname, 'node_modules', 'pdfjs-dist')
      for (const folder of ['cmaps', 'standard_fonts']) {
        for (const name of readdirSync(join(dist, folder))) {
          this.emitFile({
            type: 'asset',
            fileName: 'assets/pdfdata/' + folder + '/' + name,
            source: readFileSync(join(dist, folder, name)),
          })
        }
      }
      for (const name of ['pdfjs-dist', 'fflate']) {
        this.emitFile({
          type: 'asset',
          fileName: 'assets/pdfdata/' + name + '-LICENSE.txt',
          source: readFileSync(join(import.meta.dirname, 'node_modules', name, 'LICENSE')),
        })
      }
    },
  }
}

const proxy = {
  '/api': { target: process.env.JOBFIT_API || 'http://127.0.0.1:8080' },
}
export default defineConfig({
  plugins: [vue(), pdfAssets()],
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
