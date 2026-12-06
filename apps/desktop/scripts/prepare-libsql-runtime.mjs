/**
 * 打包前准备随安装包携带的 LibSQL 运行时：
 *
 * - 把 `@libsql/client` 及其依赖（含平台原生包）铺平成 build/runtime/node_modules；
 * - 运行时放在 resources/runtime（不进 asar），主进程通过 libsql-runtime.ts 接管解析，
 *   避免原生 .node 模块在 asar 里无法加载的问题。
 */
import { existsSync, readFileSync } from 'node:fs'
import { cp, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const modulesDir = join(desktop, 'build', 'runtime', 'node_modules')

const copied = new Set()

/** 向上找 node_modules/<name>：pnpm 把同一包的依赖放在同一层 node_modules 里 */
function findSibling(name, fromDir) {
  let dir = fromDir
  while (true) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/**
 * 包目录 = 入口文件向上第一个「package.json 的 name 与请求一致」的目录。
 * 不能只找任意 package.json：`@libsql/client` 的 lib-cjs 目录里就带了一份同名子 manifest。
 *
 * `require.resolve` 失败时（部分包只导出 import 条件）退回同级 node_modules 目录。
 */
function resolvePackage(name, requireFrom, parentDir) {
  let dir
  try {
    dir = dirname(requireFrom.resolve(name))
  } catch (error) {
    const sibling = findSibling(name, parentDir)
    if (sibling === undefined) throw error
    dir = sibling
  }

  while (true) {
    const manifestPath = join(dir, 'package.json')
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      if (manifest.name === name) return { dir, manifest }
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error(`找不到 ${name} 的 package.json`)
}

async function stage(name, fromDir) {
  if (copied.has(name)) return
  copied.add(name)
  const target = join(modulesDir, name)
  await rm(target, { recursive: true, force: true })
  await mkdir(dirname(target), { recursive: true })
  await cp(fromDir, target, { recursive: true, dereference: true })
  // 复制会把 pnpm 软链展开成嵌套副本：删掉，统一用同级目录解析
  await rm(join(target, 'node_modules'), { recursive: true, force: true })
  console.warn(`[libsql] ${name} ← ${fromDir}`)
}

/** 依赖必须从父包目录解析（pnpm 严格布局：desktop 下看不到传递依赖） */
async function stageWithDeps(name, requireFrom, parentDir) {
  const { dir, manifest } = resolvePackage(name, requireFrom, parentDir)
  await stage(name, dir)

  const childRequire = createRequire(join(dir, 'package.json'))
  const deps = { ...(manifest.dependencies ?? {}), ...(manifest.optionalDependencies ?? {}) }
  for (const dep of Object.keys(deps)) {
    if (dep.startsWith('@types/')) continue
    try {
      await stageWithDeps(dep, childRequire, dir)
    } catch (error) {
      // 可选依赖（例如其它平台的原生包）装不上就跳过
      console.warn(`[libsql] 跳过 ${dep}：${String(error.message).split('\n')[0]}`)
    }
  }
}

/** 自检：铺平后的目录必须能像运行时那样解析并真正建库 */
async function verify() {
  const stagedRequire = createRequire(join(modulesDir, '@libsql', 'client', 'package.json'))
  const { createClient } = stagedRequire('@libsql/client')
  const client = createClient({ url: ':memory:' })
  await client.execute('CREATE TABLE probe (id INTEGER PRIMARY KEY)')
  client.close()
  console.warn('[libsql] 自检通过：铺平目录可解析并可建库')
}

await mkdir(modulesDir, { recursive: true })
await stageWithDeps('@libsql/client', createRequire(join(desktop, 'package.json')), desktop)
await verify()
console.warn(`[libsql] 完成：${modulesDir}（${copied.size} 个包）`)
