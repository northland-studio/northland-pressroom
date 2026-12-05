# 贡献指南

## 工作流

```text
Issue → Branch → Implementation → Local Tests → Commit → Push → PR → CI → Review → Merge
```

- 分支：`feature/*`、`fix/*`、`refactor/*`；`main` 为普适版，`xuanjian-version` 为玄剑版。
- 禁止直接在 `main` / `xuanjian-version` 上做未经检查的大规模修改。
- CI 失败时不得合并，也不得在 CI 失败的情况下声称任务完成。

## 提交前自检

```bash
pnpm lint
pnpm -r --if-present typecheck
pnpm test
pnpm build
```

## Commit Message

使用清晰规范，例如：

```text
feat: initialize electron workspace
feat: add publication schema
feat: implement layout engine
feat: add agent runtime
feat: add submission integration
fix: prevent locked region mutation
test: add layout validation tests
docs: document agent architecture
ci: add electron build workflow
```

禁止 `update` / `fix` / `test` / `aaa` / `final` / `final2` 之类无信息量的消息。

## Pull Request

PR 必须说明：What changed / Why / How tested / Potential risks / Screenshots（UI 变更）。
涉及 Agent、Layout、Publishing、Authentication 时必须补充对应测试说明。

## 代码红线

- Renderer 不得获得不必要的 Node.js 权限；跨进程能力一律走 preload 白名单 IPC。
- Agent 不得通过模拟鼠标点击排版，只能调用结构化 Layout API。
- Agent 不得输出整页 HTML 覆盖版面。
- 不得把 API Key、OAuth Secret、用户数据提交到仓库或 CI artifact。
- 不得静默吞掉错误；Tool 失败必须记录 tool / error / input / timestamp / retryCount / resolution。
- 正式 Wiki 知识与投稿素材不得混入同一检索库。
