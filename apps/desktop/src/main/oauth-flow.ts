import { createServer, type Server } from 'node:http'
import {
  generatePkce,
  generateState,
  type TokenSet,
  type XuanjianClient
} from '@pressroom/site-xuanjian'

export interface AuthorizationFlowOptions {
  client: XuanjianClient
  clientId: string
  redirectUri: string
  scopes: string[]
  openExternal: (url: string) => Promise<void>
  timeoutMs?: number
}

const SUCCESS_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>登录成功</title>
<style>body{font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#F5F8FC;color:#0A1B33;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{background:#fff;border:1px solid #E3E9F2;border-radius:16px;padding:32px 40px;text-align:center;box-shadow:0 14px 30px rgba(10,27,51,.12)}
h1{font-size:20px;margin:0 0 8px}p{color:#3A4D66;margin:0}</style></head>
<body><div class="card"><h1>授权成功</h1><p>可以关闭此页面，返回 Northland Pressroom。</p></div></body></html>`

/**
 * 桌面端 OAuth 授权码流程（公共客户端 + PKCE）。
 *
 * 1. 本机回环监听 redirect_uri 指定的端口
 * 2. 系统浏览器打开授权页
 * 3. 回调校验 state 后用 code + code_verifier 换令牌
 */
export async function runAuthorizationCodeFlow(
  options: AuthorizationFlowOptions
): Promise<TokenSet> {
  const redirect = new URL(options.redirectUri)
  if (redirect.protocol !== 'http:' || redirect.hostname !== '127.0.0.1') {
    throw new Error('桌面端仅支持本机回环回调（http://127.0.0.1:<port>/...）')
  }

  const pkce = generatePkce()
  const state = generateState()
  const authorizeUrl = options.client.createAuthorizationUrl({
    clientId: options.clientId,
    redirectUri: options.redirectUri,
    scopes: options.scopes,
    state,
    codeChallenge: pkce.challenge
  })

  const code = await new Promise<string>((resolve, reject) => {
    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', options.redirectUri)
      if (url.pathname !== redirect.pathname) {
        res.writeHead(404).end()
        return
      }
      const error = url.searchParams.get('error')
      const returnedState = url.searchParams.get('state')
      const returnedCode = url.searchParams.get('code')

      if (error) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('授权被拒绝')
        cleanup(new Error(`授权失败：${error}`))
        return
      }
      if (returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('state 校验失败')
        cleanup(new Error('state 校验失败，疑似 CSRF'))
        return
      }
      if (!returnedCode) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('缺少 code')
        cleanup(new Error('回调缺少 code'))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(SUCCESS_PAGE)
      cleanup(null, returnedCode)
    })

    const timeout = setTimeout(
      () => cleanup(new Error('等待浏览器授权超时')),
      options.timeoutMs ?? 180_000
    )

    function cleanup(error: Error | null, value?: string): void {
      clearTimeout(timeout)
      server.close()
      if (error) reject(error)
      else if (value) resolve(value)
    }

    server.on('error', (error) => cleanup(error as Error))
    server.listen(Number(redirect.port), '127.0.0.1', () => {
      void options.openExternal(authorizeUrl).catch((error: Error) => cleanup(error))
    })
  })

  return options.client.exchangeCode({
    code,
    clientId: options.clientId,
    redirectUri: options.redirectUri,
    codeVerifier: pkce.verifier
  })
}
