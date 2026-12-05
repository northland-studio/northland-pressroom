import { shell } from 'electron'
import {
  DEFAULT_CLIENT_ID,
  DEFAULT_REDIRECT_URI,
  PRESSROOM_SCOPES,
  XuanjianClient,
  type MemberStatus,
  type RagResult,
  type SiteUser,
  type SubmissionPage,
  type SubmissionQuery,
  type TokenSet
} from '@pressroom/site-xuanjian'
import { runAuthorizationCodeFlow } from './oauth-flow'
import { clearOAuthTokens, getOAuthTokens, setOAuthTokens, type StoredTokens } from './secure-store'

const REFRESH_MARGIN_MS = 60_000

/** 站点会话：负责登录、令牌刷新与资源调用；令牌只存系统凭据管理器 */
export class SiteSession {
  private readonly client: XuanjianClient

  constructor(client = new XuanjianClient()) {
    this.client = client
  }

  async isLoggedIn(): Promise<boolean> {
    return (await getOAuthTokens()) !== null
  }

  async login(): Promise<SiteUser> {
    const tokens = await runAuthorizationCodeFlow({
      client: this.client,
      clientId: DEFAULT_CLIENT_ID,
      redirectUri: DEFAULT_REDIRECT_URI,
      scopes: [...PRESSROOM_SCOPES],
      openExternal: (url) => shell.openExternal(url)
    })
    await this.persist(tokens)
    return this.client.getUserInfo(tokens.accessToken)
  }

  async logout(): Promise<void> {
    const stored = await getOAuthTokens()
    if (stored?.refreshToken) {
      try {
        await this.client.revoke({ refreshToken: stored.refreshToken, clientId: DEFAULT_CLIENT_ID })
      } catch {
        // 吊销失败不阻塞本地登出
      }
    }
    await clearOAuthTokens()
  }

  async getUser(): Promise<SiteUser | null> {
    const token = await this.getAccessToken()
    if (!token) return null
    return this.client.getUserInfo(token)
  }

  async getMember(): Promise<MemberStatus | null> {
    const token = await this.getAccessToken()
    if (!token) return null
    return this.client.getMember(token)
  }

  async searchSubmissions(query: SubmissionQuery): Promise<SubmissionPage> {
    return this.client.searchSubmissions(await this.requireToken(), query)
  }

  async retrieveRag(query: string, topK?: number): Promise<RagResult[]> {
    return this.client.retrieveRag(await this.requireToken(), query, topK)
  }

  /** 上传本地文件到站点 CDN，返回可访问 URL */
  async uploadFile(filePath: string, filename: string, content: Uint8Array): Promise<string> {
    const token = await this.requireToken()
    const ticket = await this.client.createUploadTicket(token, filename)
    return this.client.uploadToQiniu(ticket, content, filename)
  }

  async publish(input: {
    title: string
    content: string
    tags?: string
    images: string[]
  }): Promise<{
    postId: number
  }> {
    return this.client.publishPost(await this.requireToken(), input)
  }

  async unpublish(postId: number): Promise<void> {
    await this.client.deletePost(await this.requireToken(), postId)
  }

  // ------------------------------------------------------------------ 内部

  private async persist(tokens: TokenSet): Promise<void> {
    const stored: StoredTokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.obtainedAt + tokens.expiresIn * 1000,
      scope: tokens.scope
    }
    await setOAuthTokens(stored)
  }

  /** 取可用令牌，过期前自动刷新（refresh_token 一次性轮换） */
  private async getAccessToken(): Promise<string | null> {
    const stored = await getOAuthTokens()
    if (!stored) return null
    if (Date.now() < stored.expiresAt - REFRESH_MARGIN_MS) return stored.accessToken
    if (!stored.refreshToken) {
      await clearOAuthTokens()
      return null
    }
    const refreshed = await this.client.refresh({
      refreshToken: stored.refreshToken,
      clientId: DEFAULT_CLIENT_ID
    })
    await this.persist(refreshed)
    return refreshed.accessToken
  }

  private async requireToken(): Promise<string> {
    const token = await this.getAccessToken()
    if (!token) throw new Error('尚未登录 xuanjian.top')
    return token
  }
}
