import type { LogLevel } from '../../../shared/ipc'

/**
 * 渲染层日志：统一转发给主进程写入 userData/logs。
 * 主进程不可用（例如纯浏览器调试）时静默降级到 console。
 */

function write(level: LogLevel, module: string, message: string, meta?: unknown): void {
  // 渲染层保留完整 console 输出，便于开发调试
  // eslint-disable-next-line no-console
  console[level === 'debug' ? 'log' : level](`[${module}] ${message}`, meta ?? '')
  try {
    void window.pressroom?.logs.write(level, module, message, meta)
  } catch {
    // 桥接不可用时仅保留 console
  }
}

export const logger = {
  debug: (module: string, message: string, meta?: unknown) => write('debug', module, message, meta),
  info: (module: string, message: string, meta?: unknown) => write('info', module, message, meta),
  warn: (module: string, message: string, meta?: unknown) => write('warn', module, message, meta),
  error: (module: string, message: string, meta?: unknown) => write('error', module, message, meta)
}

/** 捕获未处理异常与 Promise 拒绝，转发到主进程日志 */
export function installGlobalLogging(): void {
  window.addEventListener('error', (event) => {
    logger.error('renderer', '未捕获异常', {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      error: event.error instanceof Error ? event.error.stack : undefined
    })
  })
  window.addEventListener('unhandledrejection', (event) => {
    logger.error('renderer', '未处理的 Promise 拒绝', {
      reason: event.reason instanceof Error ? event.reason.stack : String(event.reason)
    })
  })
}
