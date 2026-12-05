import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const WORKSPACE_PACKAGES = [
  '@pressroom/shared',
  '@pressroom/publication-schema',
  '@pressroom/layout-engine',
  '@pressroom/agent-core',
  '@pressroom/agent-tools',
  '@pressroom/model-provider',
  '@pressroom/render-engine',
  '@pressroom/field-templates',
  '@pressroom/site-xuanjian'
]

export default defineConfig({
  main: {
    // workspace 包以 TS 源码形式导出，必须打进主进程，不能外部化给 Node 运行时
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE_PACKAGES })],
    build: {
      lib: { entry: resolve(__dirname, 'src/main/index.ts') }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE_PACKAGES })],
    build: {
      lib: { entry: resolve(__dirname, 'src/preload/index.ts') }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/renderer/index.html')
      }
    }
  }
})
