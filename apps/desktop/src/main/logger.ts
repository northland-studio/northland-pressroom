import { appendFile, mkdir, readdir, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * 轻量日志系统。
 *
 * - 按天写入 userData/logs/app-YYYY-MM-DD.log
 * - 单文件超过 5MB 后追加序号，避免无限增长
 * - 启动后清理 14 天前的日志
 * - 写入串行排队，保证多模块并发时不出现半行
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const KEEP_DAYS = 14
const ROTATE_CHECK_INTERVAL = 60_000

export interface Logger {
  debug(message: string, meta?: unknown): void
  info(message: string, meta?: unknown): void
  warn(message: string, meta?: unknown): void
  error(message: string, meta?: unknown): void
}

let queue: Promise<void> = Promise.resolve()
let lastRotateCheck = 0
let cleanupStarted = false

export function logsDirectory(): string {
  return join(app.getPath('userData'), 'logs')
}

function dateStamp(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 当前应写入的日志文件；超过阈值时自动切换序号 */
export function currentLogPath(date = new Date()): string {
  return join(logsDirectory(), `app-${dateStamp(date)}.log`)
}

function serialize(meta: unknown): string {
  if (meta === undefined) return ''
  try {
    return (
      ' | ' +
      JSON.stringify(meta, (_key, value: unknown) => {
        if (value instanceof Error) {
          return { name: value.name, message: value.message, stack: value.stack }
        }
        return value
      })
    )
  } catch {
    return ' | [unserializable]'
  }
}

async function ensureDir(): Promise<void> {
  await mkdir(logsDirectory(), { recursive: true })
}

async function cleanupOldLogs(): Promise<void> {
  try {
    const files = await readdir(logsDirectory())
    const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000
    for (const file of files) {
      if (!file.endsWith('.log')) continue
      const full = join(logsDirectory(), file)
      try {
        const info = await stat(full)
        if (info.mtimeMs < cutoff) await unlink(full)
      } catch {
        // 单个文件清理失败忽略
      }
    }
  } catch {
    // 日志目录还不存在
  }
}

/** 超过大小阈值时把当前文件改名为带时间戳的历史文件 */
async function rotateIfNeeded(): Promise<void> {
  const now = Date.now()
  if (now - lastRotateCheck < ROTATE_CHECK_INTERVAL) return
  lastRotateCheck = now
  const target = currentLogPath()
  try {
    const info = await stat(target)
    if (info.size < MAX_FILE_BYTES) return
    await rename(target, join(logsDirectory(), `app-${dateStamp()}-${now}.log`))
  } catch {
    // 文件尚不存在或改名失败
  }
}

async function writeLine(
  level: LogLevel,
  module: string,
  message: string,
  meta?: unknown
): Promise<void> {
  const line = `${new Date().toISOString()} [${level}] [${module}] ${message}${serialize(meta)}\n`
  try {
    await ensureDir()
    if (!cleanupStarted) {
      cleanupStarted = true
      void cleanupOldLogs()
    }
    await rotateIfNeeded()
    await appendFile(currentLogPath(), line, 'utf8')
  } catch {
    // 日志写入失败不能影响主流程
  }
}

function emit(level: LogLevel, module: string, message: string, meta?: unknown): void {
  const prefix = `[${module}] ${message}`
  if (level === 'error') console.error(prefix, meta ?? '')
  else if (level === 'warn') console.warn(prefix, meta ?? '')
  else process.stdout.write(`${new Date().toISOString()} [${level}] ${prefix}${serialize(meta)}\n`)

  queue = queue.then(() => writeLine(level, module, message, meta)).catch(() => undefined)
}

/** 创建带模块标签的 logger；写入目录在首次写入时才解析，避免 app 未就绪 */
export function createLogger(module: string): Logger {
  return {
    debug: (message, meta) => emit('debug', module, message, meta),
    info: (message, meta) => emit('info', module, message, meta),
    warn: (message, meta) => emit('warn', module, message, meta),
    error: (message, meta) => emit('error', module, message, meta)
  }
}
