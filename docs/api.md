# API 契约

本文档分两部分：**桌面端 IPC 契约**（Renderer ↔ Main）与 **xuanjian.top HTTP 契约**（`packages/site-xuanjian` 实际消费的端点）。总体边界见 [architecture.md](./architecture.md)。

---

## 一、桌面端 IPC

契约定义在 `apps/desktop/src/shared/ipc.ts`（`PressroomApi` + `IPC`），主进程实现在 `apps/desktop/src/main/ipc.ts`，Renderer 只通过 `apps/desktop/src/preload/index.ts` 暴露的 `window.pressroom` 调用。

### 1.1 通道一览

方向：`→` = Renderer → Main（`ipcRenderer.invoke` / `ipcMain.handle`）；`←` = Main → Renderer（`webContents.send` / `ipcRenderer.on`）。

#### project

| 通道（`IPC` 键）     | 通道名                 | 方向 | 载荷                                                         | 返回                                                   | 状态   |
| -------------------- | ---------------------- | ---- | ------------------------------------------------------------ | ------------------------------------------------------ | ------ |
| `projectCreate`      | `project:create`       | →    | `{ publicationType: string; title: string; issue?: string }` | `ProjectFile`（取消保存对话框时实际返回 `null`）       | 已实现 |
| `projectOpen`        | `project:open`         | →    | —                                                            | `ProjectFile \| null`（取消对话框返回 `null`）         | 已实现 |
| `projectOpenPath`    | `project:open-path`    | →    | `filePath: string`                                           | `ProjectFile`                                          | 已实现 |
| `projectSave`        | `project:save`         | →    | `project: PublicationProject, filePath?: string`             | `ProjectFile`（未给路径且取消对话框时实际返回 `null`） | 已实现 |
| `projectExportPng`   | `project:export-png`   | →    | `project: PublicationProject`                                | `{ filePaths: string[] } \| null`                      | 已实现 |
| `projectExportPdf`   | `project:export-pdf`   | →    | `project: PublicationProject`                                | `{ filePath: string } \| null`                         | 已实现 |
| `projectPreviewHtml` | `project:preview-html` | →    | `project: PublicationProject, pageId?: string`               | `{ html: string; width: number; height: number }`      | 已实现 |

`ProjectFile = { filePath: string; project: PublicationProject }`。导出与预览走 `@pressroom/render-engine`：

- `projectPreviewHtml` 用 `buildRenderedDocument(project, pageId)`（不落盘，`pageId` 缺省第一页）。
- `projectExportPng` 先弹**目录**选择框，再用 `renderAllPagesPng(project, dir, baseName)` 每页写一个文件（`<issue>-p1.png`、`<issue>-p2.png`…），返回全部路径。
- `projectExportPdf` 弹保存对话框，用 `renderProject({ project, format: 'pdf', outDir, fileName })` 把**所有页**渲染成一份多页 PDF。
- 导出前统一经过 `inlineLocalImages(project)`（逐页内联底图与图片框）。

`project:open` / `project:open-path` 会把 version 1 的单页 `.xpress` 自动迁移成单页项目（见 [publication-schema.md](./publication-schema.md) 第四节）。

#### settings

| 通道（`IPC` 键）      | 通道名                   | 方向 | 载荷             | 返回             | 状态   |
| --------------------- | ------------------------ | ---- | ---------------- | ---------------- | ------ |
| `settingsGetProvider` | `settings:get-provider`  | →    | —                | `ProviderConfig` | 已实现 |
| `settingsSetApiKey`   | `settings:set-api-key`   | →    | `apiKey: string` | `void`           | 已实现 |
| `settingsClearApiKey` | `settings:clear-api-key` | →    | —                | `void`           | 已实现 |

`ProviderConfig = { provider: string; textModel: string; visionModel: string; hasApiKey: boolean }`；当前默认值 `deepseek` / `deepseek-chat` / `deepseek-flash`。`settingsSetApiKey` 对空字符串抛 `API Key 不能为空`。**只返回 `hasApiKey` 布尔值，密钥本身永不通过 IPC 回到 Renderer。**

#### agent

| 通道（`IPC` 键） | 通道名          | 方向 | 载荷                                        | 返回                            | 状态              |
| ---------------- | --------------- | ---- | ------------------------------------------- | ------------------------------- | ----------------- |
| `agentStart`     | `agent:start`   | →    | `project: PublicationProject, goal: string` | `{ runId: string }`             | 尚未实现          |
| `agentPause`     | `agent:pause`   | →    | —                                           | `void`                          | 尚未实现          |
| `agentResume`    | `agent:resume`  | →    | `project: PublicationProject`               | `void`                          | 尚未实现          |
| `agentStop`      | `agent:stop`    | →    | —                                           | `void`                          | 尚未实现          |
| `agentApprove`   | `agent:approve` | →    | `requestId: string, approved: boolean`      | `void`                          | 尚未实现          |
| `agentEvent`     | `agent:event`   | ←    | `AgentTimelineEvent`                        | —（`onEvent` 返回取消订阅函数） | 仅 preload 侧订阅 |

五个 `agent:*` 请求通道在 `ipc.ts` 中用 `notImplemented(channel)` 注册，调用即抛 `[pressroom] <channel> 尚未实现`（Agent Runtime 属于后续 Phase）。`agent:event` 是推送通道：preload 的 `agent.onEvent(listener)` 已实现订阅与退订，但主进程目前没有任何地方发送该事件——`emitToRenderer()` 已定义却未被调用（`void emitToRenderer`）。

`AgentTimelineEvent = { id; at; kind: 'step' | 'tool' | 'model' | 'error' | 'approval' | 'state'; title; detail?; status?: 'pending' | 'running' | 'done' | 'skipped' | 'failed'; raw? }`。

#### checks

| 通道（`IPC` 键）        | 通道名                    | 方向 | 载荷                          | 返回            | 状态   |
| ----------------------- | ------------------------- | ---- | ----------------------------- | --------------- | ------ |
| `checksRunProgrammatic` | `checks:run-programmatic` | →    | `project: PublicationProject` | `CheckResult[]` | 已实现 |

直接调用 `runProgrammaticChecks(project)`，对项目里的每一页各跑一遍 12 类检查，结果带 `pageId`，详见 [layout-engine.md](./layout-engine.md)。无网络 I/O。

#### publish

| 通道（`IPC` 键）   | 通道名              | 方向 | 载荷                          | 返回                                                                  | 状态   |
| ------------------ | ------------------- | ---- | ----------------------------- | --------------------------------------------------------------------- | ------ |
| `publishIssue`     | `publish:issue`     | →    | `project: PublicationProject` | `{ postId: number; imageUrl: string; blockingChecks: CheckResult[] }` | 已实现 |
| `publishUnpublish` | `publish:unpublish` | →    | `postId: number`              | `void`                                                                | 已实现 |

`publish:issue` 流程：先跑程序化检查（覆盖全部页），若存在 `severity === 'error'` 的结果，或 `metadata.title` / `metadata.issue` 缺失，直接返回 `{ postId: 0, imageUrl: '', blockingChecks }` 且**不发布**；否则把整版渲染为 PNG 到临时目录 → 上传站点 CDN → `site.publish({ title, content, tags: '周报', images: [imageUrl] })`。标题拼为 `${metadata.title} ${metadata.issue}（${metadata.date ?? 今天}）`，正文为固定摘要（首行「本期由 Northland Pressroom 生成。」，随后按存在情况追加期号 / 编辑 / 发布）。需要已登录 xuanjian.top；返回值不写回 `project.metadata.publishedPostId`，由调用方自行记录。

#### site

| 通道（`IPC` 键）        | 通道名                    | 方向 | 载荷                                                                  | 返回                 | 状态   |
| ----------------------- | ------------------------- | ---- | --------------------------------------------------------------------- | -------------------- | ------ |
| `siteIsLoggedIn`        | `site:is-logged-in`       | →    | —                                                                     | `boolean`            | 已实现 |
| `siteLogin`             | `site:login`              | →    | —                                                                     | `SiteUser`           | 已实现 |
| `siteLogout`            | `site:logout`             | →    | —                                                                     | `void`               | 已实现 |
| `siteGetUser`           | `site:get-user`           | →    | —                                                                     | `SiteUser \| null`   | 已实现 |
| `siteSearchSubmissions` | `site:search-submissions` | →    | `query: SubmissionQuery`                                              | `SubmissionPage`     | 已实现 |
| `siteRetrieveRag`       | `site:retrieve-rag`       | →    | `query: string, topK?: number`                                        | `RagResult[]`        | 已实现 |
| `siteUploadFile`        | `site:upload-file`        | →    | `filePath: string, filename?: string`                                 | `{ url: string }`    | 已实现 |
| `sitePublish`           | `site:publish`            | →    | `{ title: string; content: string; tags?: string; images: string[] }` | `{ postId: number }` | 已实现 |
| `siteUnpublish`         | `site:unpublish`          | →    | `postId: number`                                                      | `void`               | 已实现 |

全部由 `SiteSession`（`apps/desktop/src/main/site-session.ts`）实现；未登录时 `requireToken()` 抛 `尚未登录 xuanjian.top`。`SiteSession.getMember()` 存在但**没有对应的 IPC 通道**，Renderer 无法调用。

### 1.2 安全模型

- **进程隔离**：`BrowserWindow` 的 `webPreferences` 为 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`、`webSecurity: true`；Renderer 不获得 Node.js 权限，文件系统、密钥、网络、渲染全部经 IPC。
- **preload 白名单**：`preload/index.ts` 只用 `contextBridge.exposeInMainWorld('pressroom', api)` 暴露 `PressroomApi` 中列出的方法，不暴露 `ipcRenderer` 本身，因此 Renderer 无法调用未列出的通道。preload 产物由 `resolvePreload()` 在 `../preload/index.{mjs,js,cjs}` 中定位，缺失则启动失败。
- **外链**：`setWindowOpenHandler` 一律 `deny` 并改用 `shell.openExternal(url)` 交给系统浏览器（OAuth 授权页走这里）。
- **密钥与令牌**：模型 API Key 与 OAuth 令牌写入 `app.getPath('userData')/secrets.json`，值为 `safeStorage.encryptString(...)` 的 base64 密文；`safeStorage.isEncryptionAvailable()` 为 `false` 时抛 `系统安全存储不可用，无法保存 API Key`，拒绝明文落盘。API Key 不写日志、不写项目文件、不上传站点。
- **项目文件原子写入**：`saveProjectFile()` 在目标同目录写 `.{uuid}.tmp` → 把现有文件 `rename` 为 `<file>.bak`（首次保存时目标不存在，忽略失败）→ 把临时文件 `rename` 覆盖目标，避免崩溃损坏项目；`loadProjectFile()` 用 `parseProject()` 校验，失败抛 `项目文件无法解析：<原因>`。

---

## 二、xuanjian.top HTTP 契约

> 包：`@pressroom/site-xuanjian`（`packages/site-xuanjian`），入口 `src/index.ts` 导出 `types` / `errors` / `pkce` / `client`
> 站点侧仍需新增/调整的内容见 [xuanjian-integration.md](./xuanjian-integration.md)；本节只列客户端**已经实现并调用**的端点

### 2.1 基础

| 常量                   | 值                                                                        |
| ---------------------- | ------------------------------------------------------------------------- |
| `DEFAULT_BASE_URL`     | `https://xuanjian.top`（构造时去掉尾部 `/`）                              |
| `DEFAULT_CLIENT_ID`    | `northland-pressroom`（公共客户端，无 secret）                            |
| `DEFAULT_REDIRECT_URI` | `http://127.0.0.1:17666/oauth/callback`                                   |
| 默认超时               | `30_000 ms`（`AbortController`；外部 `signal` 用 `AbortSignal.any` 合并） |

`new XuanjianClient({ baseUrl?, fetchImpl?, timeoutMs? })`。请求统一带 `Accept: application/json`；有令牌时 `Authorization: Bearer <token>`；有 body 时 `Content-Type: application/json`；`query` 中值为 `undefined` 的键不写入 URL。

### 2.2 OAuth 2.0（公共客户端 + PKCE）

| 用途         | 方法 / 路径                | 客户端方法               | 请求                                                                                                                                   | 响应                                                                                                                                                            |
| ------------ | -------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 授权页       | `GET /api/oauth/authorize` | `createAuthorizationUrl` | query：`client_id`、`redirect_uri`、`response_type=code`、`scope`（空格分隔）、`state`、`code_challenge`、`code_challenge_method=S256` | 仅返回 URL，由系统浏览器打开                                                                                                                                    |
| 授权码换令牌 | `POST /api/oauth/token`    | `exchangeCode`           | body：`grant_type=authorization_code`、`code`、`client_id`、`redirect_uri`、`code_verifier`（**无 `client_secret`**）                  | `access_token` / `refresh_token?` / `expires_in` / `scope` / `token_type` → `TokenSet`                                                                          |
| 刷新         | `POST /api/oauth/token`    | `refresh`                | body：`grant_type=refresh_token`、`refresh_token`、`client_id`                                                                         | 同上                                                                                                                                                            |
| 吊销         | `POST /api/oauth/revoke`   | `revoke`                 | body：`refresh_token`、`client_id`                                                                                                     | —                                                                                                                                                               |
| 用户信息     | `GET /api/oauth/userinfo`  | `getUserInfo(token)`     | —                                                                                                                                      | `{ user: { id, username, nickname, avatar?, level?, title?, contribution?, is_member?, game_id? } }` → `SiteUser`（`is_member`→`isMember`、`game_id`→`gameId`） |
| 公会成员     | `GET /api/oauth/member`    | `getMember(token)`       | —                                                                                                                                      | `{ is_member, reason?, game_id?, nickname?, level? }` → `MemberStatus`                                                                                          |

`TokenSet = { accessToken; refreshToken?; expiresIn; scope; tokenType; obtainedAt }`。

PKCE 与 state（`src/pkce.ts`）：

- `generatePkce()`：`verifier = randomBytes(32).toString('base64url')`，`challenge = sha256(verifier).toString('base64url')`，`method: 'S256'`。
- `generateState()`：`randomBytes(16).toString('hex')`，回调时必须全等比对。

桌面端流程 `runAuthorizationCodeFlow()`（`apps/desktop/src/main/oauth-flow.ts`）：只接受 `http://127.0.0.1:<port>/...` 回环回调，否则抛错；本机起 HTTP 服务监听该端口 → `shell.openExternal` 打开授权页 → 校验 `error` / `state` / `code` → `exchangeCode`；默认超时 `180_000 ms`。`SiteSession` 在令牌过期前 `60_000 ms` 自动刷新（`refresh_token` 一次性轮换，刷新后覆盖本地存储），无 `refreshToken` 时清空本地令牌并视为未登录。

### 2.3 投稿检索

| 方法 / 路径                | 客户端方法                        | 说明                                                                                                                     |
| -------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/submissions`     | `searchSubmissions(token, query)` | query：`q`、`status`、`from`、`to`、`page`、`limit`、`sort`（`latest` / `oldest`）；返回 `{ items, page, limit, total }` |
| `GET /api/submissions/:id` | `getSubmission(token, id)`        | 客户端已实现，**尚未接入 `SiteSession` 与 IPC**                                                                          |

`Submission = { id; title; summary; content; tags; status; sourceUrl?; author: SubmissionAuthor; files: SubmissionFile[]; createdAt; updatedAt }`；`SubmissionFile = { kind: 'image' | 'attachment'; url; name; mimeType; size; width?; height? }`。投稿视为 potentially unreliable source，引用时必须记录 `sourceRef`（见 [publication-schema.md](./publication-schema.md)）。

### 2.4 RAG 纯检索

| 方法 / 路径              | 客户端方法                          | 说明                                                     |
| ------------------------ | ----------------------------------- | -------------------------------------------------------- |
| `POST /api/rag/retrieve` | `retrieveRag(token, query, topK=8)` | body：`{ query, topK }`；返回 `{ results: RagResult[] }` |

`RagResult = { title; content; sourceUrl; score; headingPath: string[]; sourceId }`。只做检索，不调用人格化问答接口（`/api/faq/ask`、`/api/qqbot/rag/ask`），检索与生成分离。

### 2.5 资产上传（上传凭证 + 七牛直传）

| 步骤 | 方法 / 路径               | 客户端方法                                              | 说明                                                                                                                                 |
| ---- | ------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | `POST /api/upload/token`  | `createUploadTicket(token, filename, kind='pressroom')` | body：`{ kind, filename }`；返回 `{ uploadToken, key, url, domain, uploadUrl, kind, maxSizeMB }` → `UploadTicket`                    |
| 2    | `POST <ticket.uploadUrl>` | `uploadToQiniu(ticket, content, filename)`              | `FormData`：`token`、`key`、`file`；成功后返回 `ticket.url`；失败抛 `XuanjianApiError(status, 'upload_failed', 响应文本前 200 字符)` |

主进程 `site:upload-file` 先 `readFile(filePath)` 再走这两步；`publish:issue` 上传的是渲染出的整版 PNG。

### 2.6 发布 / 更新 / 下架

| 动作 | 方法 / 路径                 | 客户端方法                         | 请求体                                                              | 响应         |
| ---- | --------------------------- | ---------------------------------- | ------------------------------------------------------------------- | ------------ |
| 发布 | `POST /api/posts`           | `publishPost(token, input)`        | `{ title, content, type: 'daily', tags: input.tags ?? '', images }` | `{ postId }` |
| 重发 | `PUT /api/posts/:postId`    | `updatePost(token, postId, input)` | `{ title, content, tags, images }`（不带 `type`）                   | —            |
| 下架 | `DELETE /api/posts/:postId` | `deletePost(token, postId)`        | —                                                                   | —            |

`PublishInput = { title; content; tags?; images: string[] }`。周报复用站点日报链路（`type='daily'`）；`updatePost` 客户端已实现但**尚未接入 `SiteSession` 与 IPC**。站点侧 `DELETE` 为物理删除，调用方必须先人工确认。

### 2.7 错误形状

```ts
class XuanjianApiError extends Error {
  readonly status: number
  readonly code: string
  get isAuthError(): boolean // status === 401
  get isScopeError(): boolean // status === 403 && code === 'insufficient_scope'
  get isRetryable(): boolean // status === 429 || status >= 500
}
```

- `code` 取响应体 `error` 字段（字符串），缺失时为 `http_${status}`。
- `message` 形如 `${status} ${code}: ${description}`；`description` 优先取 `error_description`，其次 `message`，否则取响应文本前 200 字符。
- 错误消息不包含令牌（`client.test.ts` 断言）。
- `isRetryable` 供 Agent 决定重试或转人工；`isAuthError` 触发重新登录，`isScopeError` 说明站点未授予所需 scope。

### 2.8 所需 scope

`PRESSROOM_SCOPES`（`src/client.ts`，共 8 个）：

| scope               | 用途                     | 当前客户端是否调用对应端点                  |
| ------------------- | ------------------------ | ------------------------------------------- |
| `read:user`         | 读取官网基础资料         | 是（`/api/oauth/userinfo`）                 |
| `read:member`       | 查询公会成员状态         | 是（`/api/oauth/member`，仅 `SiteSession`） |
| `submissions:read`  | 投稿检索                 | 是（`/api/submissions`）                    |
| `rag:read`          | Wiki 知识库纯检索        | 是（`/api/rag/retrieve`）                   |
| `assets:read`       | 读取站点素材列表         | 否（无对应端点调用）                        |
| `assets:write`      | 上传素材到站点 CDN       | 是（`/api/upload/token`）                   |
| `publication:read`  | 读取已发布出版物元数据   | 否（无对应端点调用）                        |
| `publication:write` | 发布 / 更新 / 下架出版物 | 是（`/api/posts`）                          |

站点侧目前只有 `/api/cdn/*` 校验 scope，普通路由不看 scope；`requireScope` 中间件与投稿表、RAG 纯检索接口都属于**站点侧待新增**内容，详见 [xuanjian-integration.md](./xuanjian-integration.md)。发布另需站点权限 `level >= 1` 或 `content.daily.publish`。
