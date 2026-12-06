/**
 * 打包后的 LibSQL 运行时接管。
 *
 * asar 里不带 node_modules，而 `@libsql/client` 是运行时 `require` 进来的
 * （`@mastra/libsql` 用 `createRequire(import.meta.url)` 加载），原生 `.node` 模块
 * 也无法从 asar 内加载。因此打包时把整套依赖铺平到 `resources/runtime/node_modules`，
 * 这里把 `@libsql/client` 这个模块 id 指到那份运行时上。
 *
 * 开发态没有这份目录时什么都不做，沿用 workspace 的 node_modules。
 */
import { existsSync } from 'node:fs'
import Module from 'node:module'
import { createRequire } from 'node:module'
import { join } from 'node:path'

let installed = false

export function configureLibsqlRuntime(resourcesPath: string): boolean {
  if (installed) return true
  const runtimeModules = join(resourcesPath, 'runtime', 'node_modules')
  const clientManifest = join(runtimeModules, '@libsql', 'client', 'package.json')
  if (!existsSync(clientManifest)) return false

  let entry: string
  try {
    entry = createRequire(clientManifest).resolve('@libsql/client')
  } catch (error) {
    console.error('[libsql] 随包运行时无法解析 @libsql/client', error)
    return false
  }

  const overrides = new Map<string, string>([['@libsql/client', entry]])
  const target = Module as unknown as {
    _resolveFilename: (request: string, ...rest: unknown[]) => string
  }
  const original = target._resolveFilename
  target._resolveFilename = function patched(request: string, ...rest: unknown[]): string {
    return overrides.get(request) ?? original.call(this, request, ...rest)
  }

  installed = true
  console.warn('[libsql] 使用随包运行时', entry)
  return true
}
