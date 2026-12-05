import { XuanjianApiError } from './errors'
import type {
  AuthorizeUrlInput,
  MemberStatus,
  PublishInput,
  PublishResult,
  RagResult,
  SiteUser,
  Submission,
  SubmissionPage,
  SubmissionQuery,
  TokenSet,
  UploadTicket
} from './types'

export const DEFAULT_BASE_URL = 'https://xuanjian.top'
export const DEFAULT_CLIENT_ID = 'northland-pressroom'
export const DEFAULT_REDIRECT_URI = 'http://127.0.0.1:17666/oauth/callback'

/** Pressroom 需要的 scope（站点侧需在 lib/oauth.js 声明后客户端才能申请到） */
export const PRESSROOM_SCOPES = [
  'read:user',
  'read:member',
  'submissions:read',
  'rag:read',
  'assets:read',
  'assets:write',
  'publication:read',
  'publication:write'
] as const

export interface XuanjianClientOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  token?: string
  body?: unknown
  query?: Record<string, string | number | undefined>
  signal?: AbortSignal
}

export class XuanjianClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: XuanjianClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  // ------------------------------------------------------------------ OAuth

  /** 生成浏览器授权地址（桌面端用系统浏览器打开） */
  createAuthorizationUrl(input: AuthorizeUrlInput): string {
    const params = new URLSearchParams({
      client_id: input.clientId,
      redirect_uri: input.redirectUri,
      response_type: 'code',
      scope: input.scopes.join(' '),
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: input.codeChallengeMethod ?? 'S256'
    })
    return `${this.baseUrl}/api/oauth/authorize?${params.toString()}`
  }

  async exchangeCode(input: {
    code: string
    clientId: string
    redirectUri: string
    codeVerifier: string
    signal?: AbortSignal
  }): Promise<TokenSet> {
    const data = await this.request<{
      access_token: string
      refresh_token?: string
      expires_in: number
      scope: string
      token_type: string
    }>({
      method: 'POST',
      path: '/api/oauth/token',
      body: {
        grant_type: 'authorization_code',
        code: input.code,
        client_id: input.clientId,
        redirect_uri: input.redirectUri,
        code_verifier: input.codeVerifier
      },
      signal: input.signal
    })
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      scope: data.scope,
      tokenType: data.token_type,
      obtainedAt: Date.now()
    }
  }

  async refresh(input: {
    refreshToken: string
    clientId: string
    signal?: AbortSignal
  }): Promise<TokenSet> {
    const data = await this.request<{
      access_token: string
      refresh_token?: string
      expires_in: number
      scope: string
      token_type: string
    }>({
      method: 'POST',
      path: '/api/oauth/token',
      body: {
        grant_type: 'refresh_token',
        refresh_token: input.refreshToken,
        client_id: input.clientId
      },
      signal: input.signal
    })
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      scope: data.scope,
      tokenType: data.token_type,
      obtainedAt: Date.now()
    }
  }

  async revoke(input: { refreshToken: string; clientId: string }): Promise<void> {
    await this.request({
      method: 'POST',
      path: '/api/oauth/revoke',
      body: { refresh_token: input.refreshToken, client_id: input.clientId }
    })
  }

  async getUserInfo(token: string, signal?: AbortSignal): Promise<SiteUser> {
    const data = await this.request<{
      user: {
        id: number
        username: string
        nickname: string
        avatar?: string
        level?: number
        title?: string
        contribution?: number
        is_member?: boolean
        game_id?: string
      }
    }>({ path: '/api/oauth/userinfo', token, signal })
    return {
      id: data.user.id,
      username: data.user.username,
      nickname: data.user.nickname,
      avatar: data.user.avatar,
      level: data.user.level,
      title: data.user.title,
      contribution: data.user.contribution,
      isMember: data.user.is_member,
      gameId: data.user.game_id
    }
  }

  async getMember(token: string, signal?: AbortSignal): Promise<MemberStatus> {
    const data = await this.request<{
      is_member: boolean
      reason?: string
      game_id?: string
      nickname?: string
      level?: number
    }>({ path: '/api/oauth/member', token, signal })
    return {
      isMember: data.is_member,
      reason: data.reason,
      gameId: data.game_id,
      nickname: data.nickname,
      level: data.level
    }
  }

  // ------------------------------------------------------------- Submissions

  /** 投稿检索（需要 submissions:read）。投稿视为 potentially unreliable source */
  async searchSubmissions(
    token: string,
    query: SubmissionQuery = {},
    signal?: AbortSignal
  ): Promise<SubmissionPage> {
    const data = await this.request<{
      items: Submission[]
      page: number
      limit: number
      total: number
    }>({
      path: '/api/submissions',
      token,
      query: {
        q: query.q,
        status: query.status,
        from: query.from,
        to: query.to,
        page: query.page,
        limit: query.limit,
        sort: query.sort
      },
      signal
    })
    return { items: data.items, page: data.page, limit: data.limit, total: data.total }
  }

  async getSubmission(token: string, id: number, signal?: AbortSignal): Promise<Submission> {
    return this.request<Submission>({ path: `/api/submissions/${id}`, token, signal })
  }

  // -------------------------------------------------------------------- RAG

  /** 纯检索（需要 rag:read）。不调用人格化问答，检索与生成分离 */
  async retrieveRag(
    token: string,
    query: string,
    topK = 8,
    signal?: AbortSignal
  ): Promise<RagResult[]> {
    const data = await this.request<{ results: RagResult[] }>({
      method: 'POST',
      path: '/api/rag/retrieve',
      token,
      body: { query, topK },
      signal
    })
    return data.results
  }

  // ----------------------------------------------------------------- Assets

  /** 七牛直传凭证（需要 assets:write） */
  async createUploadTicket(
    token: string,
    filename: string,
    kind = 'pressroom',
    signal?: AbortSignal
  ): Promise<UploadTicket> {
    const data = await this.request<{
      uploadToken: string
      key: string
      url: string
      domain: string
      uploadUrl: string
      kind: string
      maxSizeMB: number
    }>({
      method: 'POST',
      path: '/api/upload/token',
      token,
      body: { kind, filename },
      signal
    })
    return {
      uploadToken: data.uploadToken,
      key: data.key,
      url: data.url,
      domain: data.domain,
      uploadUrl: data.uploadUrl,
      kind: data.kind,
      maxSizeMB: data.maxSizeMB
    }
  }

  /** 七牛直传：把二进制内容上传到凭证指定的 key，成功后返回可访问 URL */
  async uploadToQiniu(
    ticket: UploadTicket,
    content: Uint8Array,
    filename: string,
    signal?: AbortSignal
  ): Promise<string> {
    const bytes = new Uint8Array(content.byteLength)
    bytes.set(content)
    const form = new FormData()
    form.append('token', ticket.uploadToken)
    form.append('key', ticket.key)
    form.append('file', new Blob([bytes]), filename)

    const response = await this.fetchImpl(ticket.uploadUrl, {
      method: 'POST',
      body: form,
      signal
    })
    if (!response.ok) {
      const text = await response.text()
      throw new XuanjianApiError(response.status, 'upload_failed', text.slice(0, 200))
    }
    return ticket.url
  }

  // ------------------------------------------------------------ Publication
  /** 发布周报：复用现有日报发布接口（type=daily） */
  async publishPost(
    token: string,
    input: PublishInput,
    signal?: AbortSignal
  ): Promise<PublishResult> {
    const data = await this.request<{ postId: number }>({
      method: 'POST',
      path: '/api/posts',
      token,
      body: {
        title: input.title,
        content: input.content,
        type: 'daily',
        tags: input.tags ?? '',
        images: input.images
      },
      signal
    })
    return { postId: data.postId }
  }

  /** 重发：更新已发布帖子 */
  async updatePost(
    token: string,
    postId: number,
    input: PublishInput,
    signal?: AbortSignal
  ): Promise<void> {
    await this.request({
      method: 'PUT',
      path: `/api/posts/${postId}`,
      token,
      body: {
        title: input.title,
        content: input.content,
        tags: input.tags ?? '',
        images: input.images
      },
      signal
    })
  }

  /** 下架：站点现有实现为物理删除，调用方必须先人工确认 */
  async deletePost(token: string, postId: number, signal?: AbortSignal): Promise<void> {
    await this.request({ method: 'DELETE', path: `/api/posts/${postId}`, token, signal })
  }

  // ------------------------------------------------------------------ 内部

  private async request<T>(options: RequestOptions & { path: string }): Promise<T> {
    const url = new URL(this.baseUrl + options.path)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }

    const headers: Record<string, string> = { Accept: 'application/json' }
    if (options.token) headers['Authorization'] = `Bearer ${options.token}`
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const signal = options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal

    try {
      const response = await this.fetchImpl(url.toString(), {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal
      })

      const text = await response.text()
      const parsed: unknown = text ? safeJsonParse(text) : undefined

      if (!response.ok) {
        throw toApiError(response.status, parsed, text)
      }
      return parsed as T
    } finally {
      clearTimeout(timer)
    }
  }
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function toApiError(status: number, parsed: unknown, raw: string): XuanjianApiError {
  const body = (parsed ?? {}) as { error?: unknown; error_description?: unknown; message?: unknown }
  const code = typeof body.error === 'string' ? body.error : `http_${status}`
  const description =
    typeof body.error_description === 'string'
      ? body.error_description
      : typeof body.message === 'string'
        ? body.message
        : raw.slice(0, 200)
  return new XuanjianApiError(status, code, `${status} ${code}: ${description}`)
}
