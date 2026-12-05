# xuanjian.top 接入改造交接文档

> 面向对象：负责改造 `H:\chengxuyuanma\guanwang`（xuanjian.top 官网）的 Agent / 开发者
> 来源：Northland Pressroom（北域出版工坊）桌面端，`xuanjian-version` 分支
> 状态：本文档只描述**需要官网侧新增/调整**的内容；Pressroom 侧实现由本仓库负责
> 最后核对：2026-12-05（对生产站点做过真实调用验证）

---

## 0. 结论摘要

Pressroom 桌面端需要五类能力：**OAuth 登录、投稿检索、RAG 纯检索、资产上传、发布**。

| 能力           | 现状                                                                 | 需要官网改造                                                           |
| -------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| OAuth 2.0 登录 | **已可用**（公共客户端 + PKCE 已实测通过）                           | 仅需在 `lib/oauth.js` 增加 6 个 scope                                  |
| scope 校验     | 只有 `/api/cdn/*` 校验 scope，普通路由不看 scope                     | **新增 `requireScope` 中间件**并挂到新端点                             |
| 投稿中心       | 只有 Wiki 词条投稿（`wiki_submissions`），字段不含图片/附件/来源链接 | **新建独立投稿表 + API + 前台投稿页**（不加审核流）                    |
| RAG            | 只有人格化问答（`/api/faq/ask`、`/api/qqbot/rag/ask`）               | **新增纯检索 `POST /api/rag/retrieve`**（复用 `lib/rag/retriever.js`） |
| 资产           | `POST /api/upload/token`（七牛直传）已可用，OAuth 令牌可直接用       | 建议新增 `kind='pressroom'` + `assets:write` 校验（可选）              |
| 发布           | `POST /api/posts`（`type=daily`）已可用                              | **零改造复用**（期号写标题，正文=文字摘要 + 整版 PNG）                 |

改造原则：**不复制用户体系、不重复实现 Wiki/RAG、不破坏现有接口语义、新增 API 必须有明确理由**。

---

## 1. 已验证的现有能力（实测记录）

以下均已对生产站点 `https://xuanjian.top` 实际调用验证：

1. **OAuth 公共客户端 + PKCE 全流程通过**
   - 已注册客户端：`client_id = northland-pressroom`（`oauth_clients.id = 7`，公共客户端，无 `client_secret`）
   - `redirect_uris`：`pressroom://oauth/callback`、`http://127.0.0.1:17666/oauth/callback`
   - `allowed_scopes`：目前仅 `read:user read:member`（受限于 `lib/oauth.js` 的 `SCOPES` 声明，见第 2 节）
   - 实测链路：`POST /api/oauth/authorize`（带用户 JWT + `code_challenge` S256）→ `POST /api/oauth/token`（`code_verifier`）→ `GET /api/oauth/userinfo` / `GET /api/oauth/member` → `refresh_token` 轮换 → `POST /api/oauth/revoke` 全部成功
   - `access_token` 有效期 7200 秒，`refresh_token` 30 天一次性轮换

2. **OAuth `access_token` 可直接用于普通路由，无需改造鉴权**
   - `lib/oauth.js` 的 `issueAccessToken()` 与站内登录 JWT 使用**同一个 `JWT_SECRET`**、都带 `userId`
   - `lib/permissions/auth-context.js` 的 `buildAuthContext()` 只验签 + 按 `userId` 实时计算权限
   - 实测：携带 OAuth `access_token` 调用 `GET /api/wiki/submissions/mine`（`authMiddleware`）成功

3. **发布链路可用**：`POST /api/posts`，`type='daily'`，需要 `level >= 1` 或 `content.daily.publish` 权限点；成功返回 `201 { message, postId }`；`type=daily` 会向全体用户发通知。

4. **资产链路可用**：`POST /api/upload/token` 返回七牛直传凭证；`EXT_WHITELIST` 已包含 `png/jpg/jpeg/webp/gif/pdf/...`；图片上限 5MB、其他 20MB。

5. **RAG 检索内核可用但未对外暴露纯检索接口**：`lib/rag/retriever.js` 导出 `retrieve(question, opts)`，返回 `{ final, diagnostics }`；`final[]` 元素含 `chunkId / pageId / ordinal / headingPath / text / charLen / slug / title / categoryPath / updatedAt / rrfScore / sourceRanks`。对外只有 `lib/rag/ask.js` 驱动的问答接口。

---

## 2. 改造项一：新增 6 个 OAuth scope（必须最先做）

**为什么**：客户端注册/更新时 `allowed_scopes` 会被 `oauth.ALL_SCOPES` 过滤（`routes/oauth.js` 第 469、502 行），未声明的 scope 会被静默丢弃。

**改哪里**：`lib/oauth.js` 的 `SCOPES`（约第 22 行）

```js
const SCOPES = {
  'read:user': '读取你的官网基础资料（昵称、头像、等级、称号）',
  'read:member': '查询你是否为公会成员及绑定的游戏 ID',
  'cdn:read': '获取公会 CDN 资源的临时访问凭证（下载启动器/游戏文件）',
  // ===== 新增：Northland Pressroom =====
  'submissions:read': '读取投稿中心的投稿内容（标题、正文、作者、图片、附件、来源链接）',
  'rag:read': '调用 Wiki 知识库纯检索接口（只返回片段，不生成回答）',
  'assets:read': '读取站点素材列表',
  'assets:write': '上传素材（图片、PDF 等）到站点 CDN',
  'publication:read': '读取已发布出版物的元数据',
  'publication:write': '发布 / 更新 / 下架出版物（周报）'
}
```

**改完后**更新客户端（管理员令牌）：

```bash
curl -X PUT https://xuanjian.top/api/oauth/clients/7 \
  -H "Authorization: Bearer <管理员令牌>" \
  -H "Content-Type: application/json" \
  -d '{
    "allowed_scopes": ["read:user","read:member","submissions:read","rag:read","assets:read","assets:write","publication:read","publication:write"]
  }'
```

> 也可以用幂等脚本：`node scripts/register-oauth-clients.js clients.json`。
> 客户端必须重新走一次授权（`scope` 参数带上新 scope）才能拿到含新 scope 的令牌。

---

## 3. 改造项二：新增 `requireScope` 中间件

**为什么**：OAuth 令牌能进所有 `authMiddleware` 路由，但站点只在 `/api/cdn/*` 校验 scope。Pressroom 的新端点必须按 scope 收口，否则任何登录用户都能读全部投稿。

**新增文件** `middleware/scope.js`：

```js
/**
 * OAuth scope 校验中间件。
 * 仅对 OAuth 令牌（typ === 'oauth_access'）生效；站内登录 JWT 不受 scope 限制，保持现有行为。
 * 必须挂在 authMiddleware 之后（authMiddleware 负责身份与实时权限）。
 */
const { extractToken, verifyToken } = require('../lib/permissions/auth-context')

function requireScope(...scopes) {
  return (req, res, next) => {
    const decoded = verifyToken(extractToken(req))
    if (!decoded) return res.status(401).json({ error: 'missing_token' })
    if (decoded.typ !== 'oauth_access') return next()

    const granted = String(decoded.scope || '')
      .split(/[\s,+]+/)
      .filter(Boolean)
    const missing = scopes.filter((s) => !granted.includes(s))
    if (missing.length) {
      return res.status(403).json({
        error: 'insufficient_scope',
        error_description: '缺少 scope：' + missing.join(' ')
      })
    }
    next()
  }
}

module.exports = { requireScope }
```

**用法**：

```js
router.get('/', authMiddleware, requireScope('submissions:read'), handler)
```

> 注意：`auth-context.js` 目前只把 `userId` 等挂到 `req`，不保留 token 里的 `scope` / `client_id`。
> 如果不想在中间件里二次验签，可以在 `attach(req, ctx)` 里加 `req.tokenScope = decoded.scope`、`req.oauthClientId = decoded.client_id`，再让 `requireScope` 读 `req.tokenScope`（更省一次验签）。

---

## 4. 改造项三：投稿中心（新建独立表 + API + 前台投稿页）

**定位**：周报素材来源。**与 Wiki 词条投稿（`wiki_submissions`）完全分离**，也**不得进入 RAG 索引**（RAG 只索引已发布 Wiki 页面）。
**不加审核流**：投稿提交即可被 Pressroom 读取；Pressroom 侧把投稿视为 potentially unreliable source，并在引用时记录 sourceRef。

### 4.1 迁移文件

新增 `migrations/140_pressroom_submissions.js`（140+ 编号为待分配区间，遵循 `migrations/README.md` 约定：导出 `{ id, name, up, down }`、必须幂等）：

```js
/**
 * 140 — Northland Pressroom 投稿中心
 *
 * 与 wiki_submissions 完全独立：投稿是周报素材，不进入 Wiki，也不进入 RAG 索引。
 * 不设审核流：status 只有 submitted / withdrawn。
 */
module.exports = {
  id: 140,
  name: 'pressroom-submissions',

  async up(db) {
    await db.exec(`
            CREATE TABLE IF NOT EXISTS pressroom_submissions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                author_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL,
                tags TEXT NOT NULL DEFAULT '',
                source_url TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'submitted'
                    CHECK (status IN ('submitted','withdrawn')),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS pressroom_submission_files (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                submission_id INTEGER NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('image','attachment')),
                url TEXT NOT NULL,
                name TEXT NOT NULL DEFAULT '',
                mime_type TEXT NOT NULL DEFAULT '',
                size INTEGER NOT NULL DEFAULT 0,
                width INTEGER,
                height INTEGER,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_pr_submissions_author
                ON pressroom_submissions(author_id, created_at);
            CREATE INDEX IF NOT EXISTS idx_pr_submissions_created
                ON pressroom_submissions(created_at);
            CREATE INDEX IF NOT EXISTS idx_pr_submission_files_sub
                ON pressroom_submission_files(submission_id);
        `)
  },

  async down(db) {
    await db.exec(`
            DROP TABLE IF EXISTS pressroom_submission_files;
            DROP TABLE IF EXISTS pressroom_submissions;
        `)
  }
}
```

> 搜索先用 `LIKE` + `created_at` 索引即可（周报量级小）。若后续投稿量上来，再按 Wiki 的做法加 FTS5 虚表（参考 `scripts/migrate-wiki-review.js` / `lib/wiki.js`）。
> 执行：`node migrations/run.js --backup`。

### 4.2 路由

新增 `routes/submissions.js`，在 `server.js` 挂载：

```js
app.use('/api/submissions', require('./routes/submissions'))
```

端点：

| 方法     | 路径                    | 鉴权                                                  | 说明                                                     |
| -------- | ----------------------- | ----------------------------------------------------- | -------------------------------------------------------- |
| `POST`   | `/api/submissions`      | `authMiddleware`                                      | 登录用户提交投稿                                         |
| `GET`    | `/api/submissions/mine` | `authMiddleware`                                      | 我的投稿                                                 |
| `GET`    | `/api/submissions`      | `authMiddleware` + `requireScope('submissions:read')` | **Pressroom 检索入口**：关键词/作者/时间/状态筛选 + 分页 |
| `GET`    | `/api/submissions/:id`  | `authMiddleware` + `requireScope('submissions:read')` | 投稿详情（含文件）                                       |
| `DELETE` | `/api/submissions/:id`  | `authMiddleware`                                      | 本人撤回（`status = 'withdrawn'`，不物理删除）           |

**请求 / 响应契约**（Pressroom 依赖此形状，请勿随意改字段名）：

```http
GET /api/submissions?q=活动&status=submitted&from=2026-11-01&to=2026-12-05&page=1&limit=20&sort=latest
Authorization: Bearer <access_token>
```

```json
{
  "items": [
    {
      "id": 12,
      "title": "冬季建筑赛活动预告",
      "summary": "12 月 20 日开赛",
      "content": "正文（纯文本或 Markdown，Pressroom 会自行处理）",
      "tags": "活动,建筑",
      "status": "submitted",
      "sourceUrl": "https://xuanjian.top/posts/123",
      "author": {
        "id": 2,
        "username": "morzane",
        "nickname": "蓦然",
        "avatar": "https://cdn.xuanjian.top/..."
      },
      "files": [
        {
          "kind": "image",
          "url": "https://cdn.xuanjian.top/images/2/xxx.png",
          "name": "poster.png",
          "mimeType": "image/png",
          "size": 204800,
          "width": 1280,
          "height": 720
        },
        {
          "kind": "attachment",
          "url": "https://cdn.xuanjian.top/pressroom/2/xxx.pdf",
          "name": "规则.pdf",
          "mimeType": "application/pdf",
          "size": 1048576
        }
      ],
      "createdAt": "2026-12-01 20:15:00",
      "updatedAt": "2026-12-01 20:15:00"
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 37
}
```

```http
POST /api/submissions
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "title": "冬季建筑赛活动预告",
  "summary": "12 月 20 日开赛",
  "content": "正文……",
  "tags": "活动,建筑",
  "sourceUrl": "https://xuanjian.top/posts/123",
  "files": [
    { "kind": "image", "url": "https://cdn.xuanjian.top/images/2/xxx.png", "name": "poster.png", "mimeType": "image/png", "size": 204800 }
  ]
}
```

响应 `201 { "id": 12 }`；错误沿用站点约定 `{ "error": "中文原因" }`（400/401/403/404/429/500）。

实现要点：

- 时间用 `getLocalTimestamp()`（`database.js` 导出），格式 `YYYY-MM-DD HH:MM:SS`（UTC+8）。
- DB 访问用 `db.get / db.all / db.run / db.exec / db.transaction`（Promise）。
- 作者信息 `JOIN users` 取 `id/username/nickname/avatar`；不要返回 `password`、`email` 等字段。
- `files[].url` 必须是**可直接 HTTP 访问**的地址（七牛 CDN 域名），Pressroom 会直接拉取做视觉分析。
- 限制：`title` ≤ 120 字，`content` ≤ 20000 字，单投稿 `files` ≤ 20 个。
- 写审计（可选）：`oauth_audit_logs` 只记录 OAuth 事件，投稿动作如需审计请另建表或写日志。

### 4.3 前台投稿页

- 新增 `frontend/src/pages/Submissions.jsx`（列表 + 提交表单，图片/附件走 `frontend/src/api.js` 现有的七牛直传封装）
- `frontend/src/App.jsx` 增加 `<Route path="/submissions" element={<Submissions />} />`
- `frontend/src/components/Layout.jsx` 导航增加「投稿」入口
- 提交成功后跳转到我的投稿列表

> 不需要审核后台页面；如需运营查看，直接用 Pressroom 或 `GET /api/submissions`。

---

## 5. 改造项四：RAG 纯检索接口

**为什么**：Pressroom 的出版 Agent 自己做判断、整理证据、写作、引用，**不能调用人格化的玄剑姬问答接口**（`/api/faq/ask`、`/api/qqbot/rag/ask`）。检索与生成必须分离。

**新增文件** `routes/rag.js`：

```js
/**
 * Wiki 知识库纯检索接口（Northland Pressroom 使用）
 *
 * 只返回检索片段，不生成回答、不带人设、不带会话。
 * 复用 lib/rag/retriever.js（向量 + FTS + RRF 混合检索）。
 *
 * POST /api/rag/retrieve
 *   body: { query, topK? }
 *   鉴权：登录 + scope rag:read
 */
const express = require('express')
const router = express.Router()
const logger = require('../lib/logger')
const { authMiddleware } = require('../middleware/auth')
const { requireScope } = require('../middleware/scope')
const retriever = require('../lib/rag/retriever')

router.post('/retrieve', authMiddleware, requireScope('rag:read'), async (req, res) => {
  try {
    const body = req.body || {}
    const query = String(body.query || '').trim()
    if (!query) return res.status(400).json({ error: '缺少 query' })
    if (query.length > 1000) return res.status(400).json({ error: 'query 过长' })

    const topK = Math.min(Math.max(Number(body.topK) || 8, 1), 20)
    const { final } = await retriever.retrieve(query, { finalChunkCount: topK })

    res.json({
      results: final.map((c) => ({
        title: c.title,
        content: c.text,
        sourceUrl: `https://xuanjian.top/wiki/${c.slug}`,
        score: c.rrfScore,
        headingPath: c.headingPath,
        sourceId: String(c.chunkId)
      }))
    })
  } catch (e) {
    logger.error('RAG retrieve 错误: ' + e.message)
    res.status(500).json({ error: '检索失败' })
  }
})

module.exports = router
```

`server.js` 挂载：

```js
app.use('/api/rag', require('./routes/rag'))
```

要点：

- **不要**返回 `diagnostics`（含向量命中明细、参数、embedding 消耗），Pressroom 不需要，也不该暴露索引内部结构。
- `sourceUrl` 用 Wiki 页面地址 `https://xuanjian.top/wiki/<slug>`（前端路由 `/wiki/:slug`）。
- `retriever.retrieve()` 内部会调用 embedding 模型，**有成本**：给该端点加独立限流（例如每用户 30 次/分钟），并考虑复用 `lib/rag/config.js` 的预算/熔断设置。
- 索引来源保持"仅已发布 Wiki 页面"，**投稿不得进入索引**。

---

## 6. 改造项五：资产上传

**现状已可用**：`POST /api/upload/token`（`authMiddleware`）返回七牛直传凭证，OAuth 令牌可直接调用；`EXT_WHITELIST` 已含图片与 `pdf`。

**建议（可选）**：

1. `routes/upload.js` 的 `KINDS` 增加 `pressroom: { dir: 'pressroom', exts: EXT_WHITELIST }`。
2. 新增 `POST /api/upload/pressroom-token`，使用 `authMiddleware + requireScope('assets:write')`，避免影响官网前端现有上传。
3. 图片 5MB、PDF 20MB 的现有 `maxSizeMB()` 规则可直接复用。

Pressroom 侧上传流程与官网前端一致：请求 token → XHR 直传七牛 → 拿到 `url` → 写入投稿 `files[]` 或发布时的 `images[]`。

---

## 7. 发布（零改造复用）

**不要新建出版物模块。** 直接复用现有日报发布链路：

| 动作      | 端点                    | 说明                                                                                      |
| --------- | ----------------------- | ----------------------------------------------------------------------------------------- |
| Publish   | `POST /api/posts`       | body `{ title, content, type: 'daily', tags, images: [url] }` → `201 { message, postId }` |
| Republish | `PUT /api/posts/:id`    | 更新标题/正文/图片                                                                        |
| Unpublish | `DELETE /api/posts/:id` | 现有实现为**物理删除**，Pressroom 侧会二次确认                                            |

约定：

- **期号写标题**，例如 `玄剑周报 第 86 期（2026-12-05）`。
- **正文 = 文字摘要**（本期看点、期号、日期、编辑），**整版 PNG 放 `images` 数组**（`processImages()` 会原样保留 `http(s)://` 与 `/` 开头的地址）。
- PDF 只在本地导出，不上线。
- 权限：`level >= 1` 或 `content.daily.publish`；请确认周报编辑账号具备其一。
- **注意副作用**：`type='daily'` 会向全体用户发通知（`routes/posts.js` 中 `createNotification` 循环）。发布前请确认这是期望行为。
- 版本历史由 Pressroom 本地 `.xpress` 维护，站点不记录版本；`postId` 由 Pressroom 记在项目文件里。

---

## 8. 文档与自测

改完后请执行：

```bash
node scripts/gen-api-docs.js          # 重新生成 docs/API.md（该文件禁止手工编辑）
node scripts/oauth-e2e.js "<管理员JWT>"  # OAuth 回归（25 项）
node migrations/run.js --dry-run      # 确认迁移待执行列表
node migrations/run.js --backup       # 执行迁移（自动备份）
```

同步更新 `docs/OAUTH.md`：第「当前已注册应用」表加入 `northland-pressroom`（公共 PKCE，回调两个，scope 8 个）。

---

## 9. 验收清单

```bash
TOKEN=<含新 scope 的 access_token>

# 1. scope 生效：缺少 submissions:read 应 403 insufficient_scope
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $TOKEN" \
  "https://xuanjian.top/api/submissions?limit=5"

# 2. 投稿检索（需要 submissions:read）
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://xuanjian.top/api/submissions?q=活动&limit=5"

# 3. RAG 纯检索（需要 rag:read），返回 results[].title/content/sourceUrl/score/headingPath/sourceId
curl -s -X POST https://xuanjian.top/api/rag/retrieve \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"贡献点怎么获得","topK":5}'

# 4. 资产上传凭证（需要 assets:write，若实现了 pressroom-token）
curl -s -X POST https://xuanjian.top/api/upload/pressroom-token \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"filename":"issue-086.png"}'

# 5. 发布（需要 level>=1 或 content.daily.publish）
curl -s -X POST https://xuanjian.top/api/posts \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"玄剑周报 第 86 期（2026-12-05）","content":"本期看点：……","type":"daily","tags":"周报","images":["https://cdn.xuanjian.top/pressroom/2/issue-086.png"]}'

# 6. 未带令牌应 401；OAuth 令牌应能正常通过 authMiddleware
curl -s -o /dev/null -w "%{http_code}\n" "https://xuanjian.top/api/submissions"
```

全部通过后，请在本文件末尾追加「改造完成记录」（日期、PR/commit、迁移编号、实测输出摘要），Pressroom 侧据此启用对应功能。

---

## 10. 禁止事项

- 不要复制用户体系、不要自建登录；权限一律继承站点。
- 不要把投稿写入 Wiki 或 RAG 索引；投稿与正式知识必须分离。
- 不要给公共客户端发 `client_secret`；不要把 `client_secret` / `access_token` 写进仓库。
- 不要放宽 `redirect_uri` 全等匹配；不要为桌面端开前缀/通配白名单。
- 不要让 `/api/rag/retrieve` 走 `lib/rag/ask.js`（那是人格化问答）。
- 不要修改 `migrations/run.js`（由 permissions-engineer 维护），只新增自己的编号文件。
- 不要物理删除投稿（用 `withdrawn` 状态）。
- 不要为周报新建出版物表（已决定复用 `posts`）。

---

## 11. Pressroom 侧对应实现（本仓库负责，供对照）

| 官网能力                              | Pressroom 侧位置                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------- |
| OAuth 登录（PKCE、state、刷新、吊销） | `apps/desktop` 主进程 `SiteProvider.auth`                                         |
| 投稿检索                              | `SiteProvider.submissions.search()` → Agent 工具 `search_submissions`             |
| RAG 检索                              | `SiteProvider.rag.retrieve()` → Agent 工具 `retrieve_rag`                         |
| 资产                                  | `SiteProvider.assets` → Agent 工具 `search_assets` / `create_image`               |
| 发布                                  | `SiteProvider.publication` → 发布前校验（PNG/PDF、Metadata、Checks、Source refs） |

Pressroom 侧严格遵守：模型 API Key 只存本地安全存储，**绝不**上传 xuanjian.top；投稿引用必须记录 `sourceRef`。
