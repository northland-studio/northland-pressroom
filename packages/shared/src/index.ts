export type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E }

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value }
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error }
}

let counter = 0

/** 稳定的本地 id：前缀 + 时间戳 + 递增序号 + 随机片段，避免同毫秒碰撞 */
export function createId(prefix: string): string {
  counter = (counter + 1) % 1_000_000
  const time = Date.now().toString(36)
  const seq = counter.toString(36)
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${time}${seq}${rand}`
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
