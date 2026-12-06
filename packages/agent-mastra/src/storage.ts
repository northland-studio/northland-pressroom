/**
 * Agent 内部执行状态数据库（本地 LibSQL 文件）。
 *
 * 边界：
 * - 只保存 Agent 的执行状态、挂起快照与审批记录，**不保存出版物内容**——出版物仍然只存在于 `.xpress`；
 * - 只允许本地 `file:` 地址，绝不连接远端库，Agent 状态不会被上传到任何站点；
 * - 数据库放在调用方给定的目录（桌面端是 Electron 的 userData），不写安装目录，也不写项目目录。
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LibSQLStore } from '@mastra/libsql'

export const AGENT_STATE_DIR_NAME = 'agent-state'
export const AGENT_STATE_DB_NAME = 'agent-state.db'
export const AGENT_STATE_STORE_ID = 'pressroom-agent-state'

/** 记录当前生效的数据库文件名：损坏重建后指向新文件 */
const POINTER_FILE = 'agent-state.current'

/** 只允许本地文件库：`:memory:` 仅供测试使用 */
export function assertLocalStorageUrl(url: string): void {
  if (url === ':memory:' || url.startsWith('file:')) return
  throw new Error(`Agent 状态库只允许本地文件，收到：${url}`)
}

export function toLocalFileUrl(filePath: string): string {
  const url = `file:${filePath}`
  assertLocalStorageUrl(url)
  return url
}

export interface AgentStorageHandle {
  url: string
  storage: LibSQLStore
  /** 损坏数据库留下的取证副本（存在则说明本次换用了新库） */
  quarantined: string[]
  close(): Promise<void>
}

export interface OpenAgentStorageOptions {
  /** 状态目录（桌面端：userData/agent-state） */
  dir: string
  fileName?: string
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function readPointer(dir: string): string | undefined {
  const file = join(dir, POINTER_FILE)
  if (!existsSync(file)) return undefined
  try {
    const name = readFileSync(file, 'utf8').trim()
    return name.length > 0 ? name : undefined
  } catch {
    return undefined
  }
}

function writePointer(dir: string, name: string): void {
  writeFileSync(join(dir, POINTER_FILE), name, 'utf8')
}

async function openAt(dir: string, fileName: string): Promise<AgentStorageHandle> {
  const filePath = join(dir, fileName)
  const url = toLocalFileUrl(filePath)
  const storage = new LibSQLStore({ id: AGENT_STATE_STORE_ID, url })
  try {
    await storage.init()
  } catch (error) {
    // 先释放句柄：Windows 下文件被占用时既不能改名也不能删除
    await storage.close().catch(() => undefined)
    throw error
  }

  // 本地数据保护：仅当前用户可读写（Windows 下由 userData 目录 ACL 兜底）
  try {
    chmodSync(filePath, 0o600)
  } catch {
    // 某些文件系统不支持，忽略
  }

  return { url, storage, quarantined: [], close: () => storage.close() }
}

/**
 * 打开（或创建）本地 Agent 状态库。
 *
 * 异常退出恢复：数据库损坏 / 无法初始化时，保留一份取证副本并换用新库文件
 * （原文件可能被进程占用，Windows 下无法改名或删除），保证应用仍可启动。
 * 当前生效的库文件名记在 `agent-state.current`，后续启动沿用新库。
 */
export async function openAgentStorage(
  options: OpenAgentStorageOptions
): Promise<AgentStorageHandle> {
  const dir = options.dir
  mkdirSync(dir, { recursive: true })
  const preferred = options.fileName ?? AGENT_STATE_DB_NAME
  const active = readPointer(dir) ?? preferred

  try {
    return await openAt(dir, active)
  } catch (error) {
    const name = `agent-state-${stamp()}.db`
    const quarantined: string[] = []
    const source = join(dir, active)
    if (existsSync(source)) {
      const copy = `${source}.corrupt-${stamp()}`
      try {
        copyFileSync(source, copy)
        quarantined.push(copy)
      } catch {
        // 取证副本失败不致命
      }
    }
    try {
      writePointer(dir, name)
      const handle = await openAt(dir, name)
      return { ...handle, quarantined }
    } catch {
      throw error
    }
  }
}
