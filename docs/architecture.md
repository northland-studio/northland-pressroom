# Northland Pressroom 架构设计

> 人机协同 AI 智能出版工作台（Human-in-the-loop AI Intelligent Publishing Workbench）
> 归属：Northland Studio / 北域工作室

本文档在写大量代码之前确定系统边界与职责划分。实现与本文档冲突时，先更新本文档再改代码。

---

## 一、产品边界

- Agent 是出版流程的主动执行者，不是聊天机器人。
- 人类始终拥有最终控制权：可暂停、接管、直接改画布，再让 Agent 从**当前状态**继续。
- 出版物是结构化数据（`.xpress`），PNG/PDF 只是输出格式。
- Tiptap 只用于投稿/长文本编辑，**不负责最终报纸版面**。
- Agent 只能通过结构化 Layout API 操作版面，不允许输出一大段 HTML 覆盖整页。
- 正式 Wiki 知识（RAG）与临时投稿素材（Submission Search）严格分离。
- 最终视觉效果必须真实渲染后再做视觉检查。

## 二、分支策略

| 分支               | 定位                                 | 远端能力                                                                   |
| ------------------ | ------------------------------------ | -------------------------------------------------------------------------- |
| `main`             | 普适版：面向所有用户的本地出版工作台 | **无**：不登录、不接任何站点；投稿=本地文件夹，RAG=本地文档，发布=本地导出 |
| `xuanjian-version` | 玄剑版：服务玄剑周报                 | OAuth 2.0 + 投稿中心 + RAG + 资产 + 发布，全部对接 xuanjian.top            |

实现顺序：先完成 `xuanjian-version`，再把站点相关能力收敛到 `SiteProvider` 接口并从 `main` 移除，得到普适版。
两版共用 Publication Schema、Layout Engine、Agent Runtime、Render Engine 与 UI 骨架。

## 三、进程与职责

```text
┌────────────────────────────── Electron ──────────────────────────────┐
│                                                                      │
│  Renderer (React + Zustand)                                          │
│   ├─ Publication Canvas（区域 / 元素 / 图层 / 选中 / 拖拽缩放）        │
│   ├─ Assets / Submissions / Sources 面板                             │
│   ├─ Agent Timeline（Normal / Debug）                                │
│   ├─ Inspector / Layers / Pages / Checks / History / Preview         │
│   └─ Agent 控制栏（Run/Pause/Resume/Stop/TakeOver/Continue/Undo）     │
│        │  preload（contextBridge，仅暴露白名单 IPC）                   │
│        ▼                                                             │
│  Main Process (Node)                                                 │
│   ├─ Agent Runtime（Mastra workflow + tools + HITL + 预算控制）       │
│   ├─ Agent State Store（userData/agent-state：LibSQL + 运行日志）     │
│   ├─ Project Store（.xpress 原子写入、版本、恢复）                    │
│   ├─ Layout Engine（结构化版面操作与校验）                            │
│   ├─ Render Engine（HTML/CSS/SVG → Playwright → PNG/PDF）            │
│   ├─ Secure Storage（模型 API Key、OAuth 令牌）                       │
│   └─ Site Provider（xuanjian.top / 本地）                             │
└──────────────────────────────────────────────────────────────────────┘
```

- Renderer **不获得** Node.js 权限；所有文件系统、密钥、网络、渲染能力经 IPC 调用。
- 长时间 Agent 任务在主进程执行，Renderer 只订阅事件流（Timeline）。

## 四、Workspace 结构

```text
northland-pressroom/
├── apps/desktop/                Electron 应用（main / preload / renderer）
├── packages/
│   ├── publication-schema/      PublicationProject 模型、zod 校验、.xpress 序列化
│   ├── layout-engine/           几何、区域约束、布局计划、程序化检查
│   ├── agent-core/              排版 skill、工具预算、时间线事件类型
│   ├── agent-mastra/            基于 Mastra 的多 Agent 运行时（角色 Agent / 工具适配 / 审批 / 工作流）
│   ├── agent-tools/             结构化工具定义与实现（create_text / apply_layout_plan / …）
│   ├── model-provider/          ModelProvider 抽象 + DeepSeekProvider
│   ├── render-engine/           页面 HTML 生成 + Playwright 渲染 PNG/PDF
│   └── shared/                  Result、id、时间等通用工具
├── templates/                   报纸底图与模板
├── docs/
├── scripts/
├── tests/
└── .github/
```

职责分离底线：**UI / Agent / Publication Schema / Layout Engine / Rendering** 互不越界。

## 五、Publication Schema

- 核心对象 `PublicationProject`：canvas、background、regions、elements、assets、metadata、sourceRefs、agentState、history、checks。
- 通用核心模型 + `publicationType`，第一版不建插件系统。
- Region 类型：`agent_workspace` / `static` / `program_field` / `human_locked`。
  - Agent 默认只能操作 `agent_workspace`；空间不足时必须发请求进入 Timeline 等待人工允许。
- Element 至少支持 Text / RichText / Image / Shape / Divider / Group / Caption / PageNumber / DateField / IssueNumber。
- 每个 Element 必带 `id/type/x/y/width/height/rotation/zIndex/visible/locked/content/style/regionId/sourceRef`。
- 第一版单页画布；`Pages` 面板展示页列表，为后续多页留位但不提前实现多页排版。

## 六、Layout Engine

- 所有版面修改都是对 `PublicationProject` 的结构化变更（create/update/move/resize/rotate/delete/group）。
- 变更必须写入 `history`，来源标记为 `manual` / `agent` / `agent_batch`，支持 Undo / Redo / Restore Version。
- 程序化检查（与视觉检查分离）覆盖：Bounds、Overflow、Element Collision、Locked Region Violation、Region Boundary、Missing Asset、Broken Image、Text Overflow、Empty Required Region、Invalid Source Reference、Missing Metadata、Invalid Page Number。

## 七、Agent Runtime

- 运行时基于 Mastra（`@mastra/core`）：角色 Agent（总编辑 / 采编 / 美术排版）+ 工具适配 + 原生审批 + 出版工作流。
- 两种运行模式：总编辑自由编排（supervisor 委派，可跳过 / 回退）与标准出版流程（`plan → research → layout → review`，审阅用 `suspend` / `resume`）。
- Pause / Stop 中止当前流并取消 workflow run，挂起的审批一并拒绝；Resume 必须重新读取当前 project state（人工修改是合法状态变化）。
- 工具失败链路：Tool Error → 交回模型（重试 / 换工具）→ Human Intervention，禁止静默吞错。
- 预算：`maxSteps / maxIterations / tokenBudget / visionBudget / retryLimit`，视觉自检最多 3~5 轮。
- 权限边界：Read Submission / Read RAG / Read Asset / Modify Workspace / Render / Run Check / Request Publish；
  高风险操作（删除项目、删除资产、改锁定区域、发布、下架、改仓库）默认人工确认。
- Agent 执行状态 / 挂起快照 / 审批记录持久化在 userData 下的本地 LibSQL（`agent-state/`），与 `.xpress` 分离，
  只允许本地 `file:` 地址、绝不外传；重启后可恢复挂起的运行与待审批项。

## 八、模型系统

```ts
interface ModelProvider {
  generateText()
  generateStructured()
  vision()
}
```

- 第一版 `DeepSeekProvider`：文本/结构化用 DeepSeek 文本模型，视觉用 `deepseek-flash`（OpenAI 兼容 chat completions 传图）。
- API Key 由用户在本地配置，存 Electron 安全存储；**绝不**上传站点、不写 git、不写日志、不写项目文件、不写普通 config JSON。
- 业务代码不得写死具体模型 API；未来可加 Qwen / Gemini / OpenAI / Local Provider。

## 九、站点集成（SiteProvider）

玄剑版通过 `SiteProvider` 访问 xuanjian.top，普适版使用本地实现（无远端）。

```ts
interface SiteProvider {
  auth: { login(); logout(); getAccessToken(); getUser() }
  submissions: { search(query) }
  rag: { retrieve(query) }
  assets: { list(); upload() }
  publication: { publish(); unpublish(); republish(); listVersions() }
}
```

约束：

- 使用 xuanjian.top OAuth 2.0（公共客户端 + PKCE），不复制其用户体系，权限继承站点。
- 投稿与正式 Wiki 分离：投稿走 Submission Search（视为 potentially unreliable source，引用必须记 sourceRef）；Wiki 走纯检索 `POST /api/rag/retrieve`，**不调用人格化问答接口**。
- 检索与生成分离：Agent 自己判断相关性、整理证据、写作、引用。
- 不擅自修改 xuanjian.top；只有现有 API 无法满足时才提出新增 API（见 `docs/xuanjian-integration.md`）。

## 十、渲染与检查

```text
Layout State → Programmatic Check → Render PNG → Vision Model → Visual Feedback → Agent Revision → Render Again
```

- 渲染由 Playwright 真实输出 PNG/PDF，视觉检查必须基于渲染结果而非 LLM 文本判断。
- 导出：PNG（预览/分享）、PDF（正式出版/打印）、`.xpress`（可继续编辑）。
- 核心模板建立 Golden Render 做视觉回归，避免布局引擎改动导致历史模板变形。

## 十一、资源存储与日志

- **项目文件纯自包含**：保存 `.xpress` 时把所有本地图片（底图、图片元素、素材）读取并转成 `data:<mime>;base64,...` 内联，不再依赖 `.assets` 目录；加载时仍兼容旧项目的相对路径与 `file://`。
- **Skill 与字体统一放在 userData**：`skills/` 与 `fonts/` 允许用户拖拽 / 从资源管理器导入；安装目录下的 `resources/skills`、`resources/fonts` 作为只读补充源合并展示。字体导入后用 `FontFace` + `file://` 动态注册，系统字体优先走 `queryLocalFonts`，回退到主进程扫描并映射中文族名（宋体 / 仿宋 / 黑体 / 楷体等）。
- **日志**：主进程 `logger.ts` 按天写入 `userData/logs/app-YYYY-MM-DD.log`（单文件 5MB 轮转，保留 14 天），渲染层通过 `logs:write` IPC 转发未捕获异常；设置页「界面」可一键打开日志目录。
- **近期文件**：最多 10 条存于 `settings.json` 的 `recentFiles`，不写入项目文件。

## 十二、HITL 与恢复

- 控制栏：Run / Pause / Resume / Stop / Take Over / Continue / Undo Agent Changes。
- Take Over 状态必须显式显示 `HUMAN CONTROL`，Agent 不得偷改画布。
- 项目写入采用原子保存；崩溃后重新打开可恢复 Last Project State / Last Agent Run / Last Check / Last Manual Intervention。
- 版本至少保留 Initial / Agent Revision / Human Revision / Final，可查看差异。

## 十三、离线能力

- 离线可用：打开项目、浏览、修改画布、移动元素、改文字、管理图片、保存、基础导出。
- 在线才可用：Agent、模型、RAG、投稿、站点、发布。在线能力不可用时不得破坏本地编辑。

## 十四、工程治理

- 仓库：`northland-studio/northland-pressroom`；GitHub 操作使用 `gh` CLI。
- 分支：`main`（普适版）、`xuanjian-version`（玄剑版）、`feature/*`、`fix/*`、`refactor/*`；不引入不必要的 Git Flow。
- Issue 类型：Feature / Bug / Architecture / Task / Security / Research。
- PR 必须说明 What changed / Why / How tested / Potential risks / Screenshots；涉及 Agent、Layout、Publishing、Authentication 必须补测试说明。
- CI：`ci.yml`（lint → typecheck → test → build）、`build.yml`（Electron 打包）、`release.yml`（tag → build → GitHub Release），辅以 dependency-review、CodeQL、Dependabot。
- 禁止：API Key / OAuth Secret 入库、用户数据进 CI artifact、生产数据库进仓库。
- 高风险操作（删仓库、删生产分支、改关键权限、删 Release、force push main、生产发布/下架、删项目）必须人工确认。

## 十五、实施顺序

Phase 1 Repository + CI → 2 Electron Shell → 3 Publication Schema → 4 Canvas + Layout Engine → 5 Project Save/Load → 6 Agent Runtime → 7 Agent Tools → 8 站点集成 → 9 Submission + RAG → 10 Render Engine → 11 Programmatic Check → 12 Vision Check → 13 HITL → 14 Export → 15 Publication API → 16 Release Pipeline。

每个阶段完成后执行：test → lint → typecheck → build → git commit；重大阶段走 Pull Request。
