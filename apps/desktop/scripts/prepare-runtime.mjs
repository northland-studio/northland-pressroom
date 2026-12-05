/**
 * 打包前准备随安装包携带的渲染运行时：
 *
 * - 把 playwright / playwright-core 复制到 build/runtime/node_modules（不进 asar）；
 * - 把 Chromium 下载到 build/runtime/browsers。
 *
 * 主进程启动时通过 PLAYWRIGHT_BROWSERS_PATH 与 setPlaywrightModulePath 接管。
 */
import { spawnSync } from 'node:child_process'
import { cp, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(desktop, 'package.json'))
const runtimeDir = join(desktop, 'build', 'runtime')
const modulesDir = join(runtimeDir, 'node_modules')
const browsersDir = join(runtimeDir, 'browsers')

await rm(runtimeDir, { recursive: true, force: true })
await mkdir(modulesDir, { recursive: true })

const playwrightDir = dirname(require.resolve('playwright/package.json'))
const playwrightCoreDir = dirname(
  createRequire(join(playwrightDir, 'package.json')).resolve('playwright-core/package.json')
)

for (const [name, source] of [
  ['playwright', playwrightDir],
  ['playwright-core', playwrightCoreDir]
]) {
  const target = join(modulesDir, name)
  await cp(source, target, { recursive: true, dereference: true })
  // 复制时会把 pnpm 的软链展开成嵌套副本：删掉，统一用同级目录解析
  await rm(join(target, 'node_modules'), { recursive: true, force: true })
  console.warn(`[runtime] ${name} ← ${source}`)
}

const cli = join(playwrightDir, 'cli.js')
// 渲染始终以 headless 启动：只需要 headless shell，不必带完整 Chromium（约省 350MB）
const install = spawnSync(process.execPath, [cli, 'install', 'chromium', '--only-shell'], {
  stdio: 'inherit',
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersDir }
})
if (install.status !== 0) {
  console.error('[runtime] Chromium 下载失败')
  process.exit(install.status ?? 1)
}

console.warn(`[runtime] 完成：${runtimeDir}`)
