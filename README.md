# Northland Pressroom（北域出版工坊）

> 北域工作室（Northland Studio）旗下的 **人机协同 AI 智能出版工作台**。
> AI Agent 主导完成出版工作，人类可以实时观察、暂停、接管、直接修改画布，再让 Agent 从当前状态继续。

Northland Pressroom 不是"输入一句话生成一张报纸"，而是一个可观察、可干预、可编辑、可恢复、可审查、可发布的出版工作台。出版物是结构化数据（`.xpress`），PNG/PDF 只是输出格式。

## 分支

| 分支               | 说明                                                                        |
| ------------------ | --------------------------------------------------------------------------- |
| `main`             | 普适版：面向所有用户的本地出版工作台，不登录、不接任何站点                  |
| `xuanjian-version` | 玄剑版：服务玄剑周报，对接 xuanjian.top（OAuth / 投稿 / RAG / 资产 / 发布） |

站点接入相关说明见 `xuanjian-version` 分支的 README 与 `docs/xuanjian-integration.md`。

## 技术栈

Electron · React · TypeScript · Vite · pnpm · Mastra · HTML/CSS/SVG · Playwright · Zod · Zustand · Vitest · ESLint · Prettier

不引入 Python 作为主应用运行时。

## 本地开发

前置：Node.js ≥ 22、pnpm 10.33.2（`corepack enable`）。

```bash
pnpm install
pnpm dev          # 启动桌面端（apps/desktop 就绪后）
```

## 构建与测试

```bash
pnpm lint         # ESLint
pnpm -r typecheck # 各包 tsc --noEmit
pnpm test         # Vitest 单元测试
pnpm build        # 各包构建
```

## xuanjian.top 配置（仅 `xuanjian-version`）

- 认证：OAuth 2.0 公共客户端 + PKCE（S256），不复制站点用户体系，权限继承站点。
- `client_id`：`northland-pressroom`（已在生产注册，公共客户端无 secret）
- 回调地址：`pressroom://oauth/callback`、`http://127.0.0.1:17666/oauth/callback`
- scope：`read:user` `read:member` `submissions:read` `rag:read` `assets:read` `assets:write` `publication:read` `publication:write`
- 令牌存系统凭据管理器，不写明文配置文件。
- 站点侧需要新增/调整的内容见 [docs/xuanjian-integration.md](docs/xuanjian-integration.md)。

## Agent 配置

- Agent 运行时基于 Mastra（`@pressroom/agent-mastra`）：总编辑 / 采编 / 美术排版三个角色 Agent，可自由编排或走标准出版工作流。
- 模型通过 `MastraModelConfig` 直连 OpenAI 兼容端点（DeepSeek）；工具侧视觉检查仍走 `ModelProvider`（`deepseek-flash`）。
- API Key 由用户在应用内本地配置，存 Electron 安全存储。
- **绝不**把 API Key 写入 git、日志、项目文件、普通 config JSON，也不上传任何服务器。
- `.env` 仅用于开发环境。

## 目录

```text
apps/desktop/          Electron 应用（main / preload / renderer）
packages/
  publication-schema/  PublicationProject 模型、校验、.xpress 序列化
  layout-engine/       几何、区域约束、程序化检查
  agent-core/          排版 skill、工具预算、时间线事件类型
  agent-mastra/        基于 Mastra 的多 Agent 运行时
  agent-tools/         结构化 Agent 工具
  model-provider/      模型提供方抽象
  render-engine/       页面 HTML + Playwright 渲染
  shared/              通用工具
templates/             报纸底图与模板
docs/                  架构与模块文档
```

## 文档

- [docs/architecture.md](docs/architecture.md) — 总体架构与边界
- [docs/publication-schema.md](docs/publication-schema.md)
- [docs/layout-engine.md](docs/layout-engine.md)
- [docs/agent.md](docs/agent.md)
- [docs/api.md](docs/api.md)
- [docs/release.md](docs/release.md)

## Release

正式版本遵循 SemVer（`v0.1.0` / `v0.2.0` / `v1.0.0`）。推送 tag 后由 GitHub Actions 构建、打包并创建 Release，不手工上传正式 Release。

## 贡献与安全

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [SECURITY.md](SECURITY.md)

## License

MIT © Northland Studio（北域工作室）
