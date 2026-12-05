import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const packageEntry = (name: string): string => resolve(__dirname, `packages/${name}/src/index.ts`)

export default defineConfig({
  resolve: {
    alias: {
      '@pressroom/shared': packageEntry('shared'),
      '@pressroom/publication-schema': packageEntry('publication-schema'),
      '@pressroom/layout-engine': packageEntry('layout-engine'),
      '@pressroom/agent-core': packageEntry('agent-core'),
      '@pressroom/agent-tools': packageEntry('agent-tools'),
      '@pressroom/model-provider': packageEntry('model-provider'),
      '@pressroom/render-engine': packageEntry('render-engine'),
      '@pressroom/site-xuanjian': packageEntry('site-xuanjian')
    }
  },
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/out/**'],
    reporters: ['default']
  }
})
