import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const WORKSPACE_PACKAGES = [
  '@pressroom/shared',
  '@pressroom/publication-schema',
  '@pressroom/layout-engine',
  '@pressroom/agent-core',
  '@pressroom/agent-mastra',
  '@pressroom/agent-tools',
  '@pressroom/model-provider',
  '@pressroom/render-engine',
  '@pressroom/field-templates',
  '@pressroom/site-xuanjian'
]

// 打包后 asar 不含 node_modules：主进程用到的运行时依赖必须一起打进去，
// 否则安装到没有 node_modules 的机器上会 ERR_MODULE_NOT_FOUND。
const MAIN_BUNDLED_DEPS = ['zod']

export default defineConfig({
  main: {
    // workspace 包以 TS 源码形式导出，必须打进主进程，不能外部化给 Node 运行时
    plugins: [externalizeDepsPlugin({ exclude: [...WORKSPACE_PACKAGES, ...MAIN_BUNDLED_DEPS] })],
    resolve: {
      // ws 的可选原生依赖未安装时，Vite 会生成「导入即抛错」的占位模块，
      // 开发态主进程会直接启动失败；这里换成等价的纯 JS 实现
      alias: [
        { find: /^bufferutil$/, replacement: resolve(__dirname, 'src/main/stubs/bufferutil.cjs') },
        {
          find: /^utf-8-validate$/,
          replacement: resolve(__dirname, 'src/main/stubs/utf-8-validate.cjs')
        }
      ]
    },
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
