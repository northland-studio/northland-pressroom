import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_CLIENT_ID, PRESSROOM_SCOPES, XuanjianClient } from './client'
import { XuanjianApiError } from './errors'
import { generatePkce, generateState } from './pkce'

interface Recorded {
  url: string
  init: RequestInit
}

function fakeFetch(responder: (recorded: Recorded) => { status?: number; body: unknown }): {
  fetchImpl: typeof fetch
  calls: Recorded[]
} {
  const calls: Recorded[] = []
  const fetchImpl = vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    const recorded = { url: String(url), init }
    calls.push(recorded)
    const { status = 200, body } = responder(recorded)
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' }
    })
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

describe('site-xuanjian pkce', () => {
  it('verifier 与 challenge 不同且为 base64url', () => {
    const pair = generatePkce()
    expect(pair.method).toBe('S256')
    expect(pair.verifier).not.toBe(pair.challenge)
    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(pair.challenge).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('state 每次不同', () => {
    expect(generateState()).not.toBe(generateState())
  })
})

describe('site-xuanjian client', () => {
  it('授权地址包含 PKCE 与 scope', () => {
    const client = new XuanjianClient({ baseUrl: 'https://xuanjian.top' })
    const pair = generatePkce()
    const url = new URL(
      client.createAuthorizationUrl({
        clientId: DEFAULT_CLIENT_ID,
        redirectUri: 'http://127.0.0.1:17666/oauth/callback',
        scopes: [...PRESSROOM_SCOPES],
        state: 'abc',
        codeChallenge: pair.challenge
      })
    )
    expect(url.pathname).toBe('/api/oauth/authorize')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('scope')).toContain('submissions:read')
  })

  it('授权码换取令牌', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      body: {
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 7200,
        scope: 'read:user read:member',
        token_type: 'Bearer'
      }
    }))
    const client = new XuanjianClient({ fetchImpl })
    const tokens = await client.exchangeCode({
      code: 'code',
      clientId: DEFAULT_CLIENT_ID,
      redirectUri: 'http://127.0.0.1:17666/oauth/callback',
      codeVerifier: 'verifier'
    })
    expect(tokens.accessToken).toBe('at')
    expect(tokens.refreshToken).toBe('rt')
    expect(calls[0]?.url).toBe('https://xuanjian.top/api/oauth/token')
    const body = JSON.parse(String(calls[0]?.init.body))
    expect(body.grant_type).toBe('authorization_code')
    expect(body.code_verifier).toBe('verifier')
    expect(body.client_secret).toBeUndefined()
  })

  it('投稿检索带查询参数与令牌', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      body: { items: [], page: 1, limit: 20, total: 0 }
    }))
    const client = new XuanjianClient({ fetchImpl })
    const page = await client.searchSubmissions('token', { q: '活动', limit: 5, page: 2 })
    expect(page.total).toBe(0)
    const url = new URL(calls[0]!.url)
    expect(url.pathname).toBe('/api/submissions')
    expect(url.searchParams.get('q')).toBe('活动')
    expect(url.searchParams.get('limit')).toBe('5')
    expect((calls[0]?.init.headers as Record<string, string>)['Authorization']).toBe('Bearer token')
  })

  it('RAG 纯检索返回 results', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      body: {
        results: [
          {
            title: '贡献点',
            content: '……',
            sourceUrl: 'https://xuanjian.top/wiki/points',
            score: 0.9,
            headingPath: ['经济'],
            sourceId: '12'
          }
        ]
      }
    }))
    const client = new XuanjianClient({ fetchImpl })
    const results = await client.retrieveRag('token', '贡献点怎么获得', 5)
    expect(results).toHaveLength(1)
    expect(results[0]?.sourceUrl).toContain('/wiki/')
    const body = JSON.parse(String(calls[0]?.init.body))
    expect(body).toEqual({ query: '贡献点怎么获得', topK: 5 })
  })

  it('发布走日报接口', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { message: '发布成功', postId: 42 } }))
    const client = new XuanjianClient({ fetchImpl })
    const result = await client.publishPost('token', {
      title: '玄剑周报 第 86 期',
      content: '本期看点',
      images: ['https://cdn.xuanjian.top/a.png']
    })
    expect(result.postId).toBe(42)
    const body = JSON.parse(String(calls[0]?.init.body))
    expect(body.type).toBe('daily')
    expect(body.images).toEqual(['https://cdn.xuanjian.top/a.png'])
  })

  it('错误保留状态码与站点错误码，且不泄露令牌', async () => {
    const { fetchImpl } = fakeFetch(() => ({
      status: 403,
      body: { error: 'insufficient_scope', error_description: '缺少 scope：rag:read' }
    }))
    const client = new XuanjianClient({ fetchImpl })
    await expect(client.retrieveRag('secret-token', 'x')).rejects.toBeInstanceOf(XuanjianApiError)
    try {
      await client.retrieveRag('secret-token', 'x')
    } catch (error) {
      const apiError = error as XuanjianApiError
      expect(apiError.status).toBe(403)
      expect(apiError.code).toBe('insufficient_scope')
      expect(apiError.isScopeError).toBe(true)
      expect(apiError.message).not.toContain('secret-token')
    }
  })

  it('429 视为可重试', async () => {
    const { fetchImpl } = fakeFetch(() => ({ status: 429, body: { error: 'rate_limited' } }))
    const client = new XuanjianClient({ fetchImpl })
    try {
      await client.searchSubmissions('token')
      expect.unreachable()
    } catch (error) {
      expect((error as XuanjianApiError).isRetryable).toBe(true)
    }
  })
})
