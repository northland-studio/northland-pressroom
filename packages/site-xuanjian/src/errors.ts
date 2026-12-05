/** 站点 API 错误：保留 HTTP 状态与站点错误码，便于 Agent 决定重试或转人工 */
export class XuanjianApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'XuanjianApiError'
    this.status = status
    this.code = code
  }

  get isAuthError(): boolean {
    return this.status === 401
  }

  get isScopeError(): boolean {
    return this.status === 403 && this.code === 'insufficient_scope'
  }

  get isRetryable(): boolean {
    return this.status === 429 || this.status >= 500
  }
}
