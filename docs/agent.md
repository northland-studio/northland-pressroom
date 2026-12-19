# Agent 设计与运行说明

> Northland Pressroom 的 Agent 是出版流程的主动执行者，不是聊天机器人。
> 它通过结构化工具修改版面数据，人类可以随时暂停、接管、直接改画布，再让它从当前状态继续。

## 一、组成

| 包                                    | 职责                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `@pressroom/agent-mastra`             | 基于 Mastra 的运行时：角色 Agent、工具适配、审批桥接、出版工作流        |
| `@pressroom/agent-core`               | 排版 skill、工具预算 `AgentBudget`、时间线事件类型 `AgentTimelineEvent` |
| `@pressroom/agent-tools`              | 34 个结构化工具 + `ToolContext` 契约                                    |
| `@pressroom/model-provider`           | `ModelProvider` 抽象 + `DeepSeekProvider`（文本 / 结构化 / 视觉）       |
| `apps/desktop/src/main/agent-host.ts` | 主进程宿主：权威项目状态、事件推送、与站点/渲染/检查的桥接              |

## 二、运行模式

设置页「运行模式」二选一（`settings.agent.mode`）：

- **总编辑自由编排（`agent`）**：总编辑 Agent 作为 supervisor，可把任务委派给采编 Agent（素材与写作）与美术排版 Agent（版面），可跳过 / 回退任意环节。
- **标准出版流程（`workflow`）**：Mastra workflow 固定四步——`plan`（总编辑判定是否需要素材）→ `research`（可按计划跳过）→ `layout`（美术排版）→ `review`（`suspend` 等待人工审阅，`resume` 后收尾）。

两种模式共用同一套工具、同一套 skill 与同一条时间线。

## 三、运行时与工具

- 工具由 `createMastraTools()` 把 `AgentToolDefinition` 适配成 Mastra `createTool`：入参 schema 原样复用，工具执行前后发 `tool` 时间线事件，异常原样抛出交给 Mastra 处理。
- 项目状态由宿主持有，`getContext()` 每次工具执行都重新读取；暂停 / 人工接管期间的编辑不会被快照覆盖。
- 模型通过 `MastraModelConfig` 直连 OpenAI 兼容端点（DeepSeek）；思考模式与推理强度走 `providerOptions.deepseek`（`thinking` + 驼峰 `reasoningEffort`）。
- 时间线事件由 Mastra stream chunk 映射而来（`chunkToTimelineEvent`）：`tool-call` / `tool-result` / `tool-call-approval` / `tool-call-suspended` / `step-start` / `step-finish` / `error`。
- 工具失败不静默吞错：一定产生 `error` 事件并交回模型，由模型决定重试、换工具或请求人工处理。

## 四、预算

`AgentBudget`（`DEFAULT_BUDGET`）是 `ToolContext` 的契约字段；`maxSteps` 同时作为 Mastra 的 `maxSteps` 上限：

| 项              | 默认   | 说明                                     |
| --------------- | ------ | ---------------------------------------- |
| `maxSteps`      | 40     | 单次 Run 的最大工具步数（设置页默认 80） |
| `maxIterations` | 5      | 视觉自检 / 修订最大轮次                  |
| `tokenBudget`   | 400000 | 累计 token 上限                          |
| `visionBudget`  | 5      | 视觉模型调用上限                         |
| `retryLimit`    | 2      | 单个工具的最大重试次数                   |

步数耗尽时 Mastra 结束本次运行，Timeline 里写明原因，不会无限循环。

## 五、工具（`AGENT_TOOLS`）

读：`get_project`、`get_regions`、`get_elements`、`get_element`、`inspect_layout`

写：`create_page`、`create_text`、`update_text`、`create_image`、`update_image`、`move_element`、`resize_element`、`rotate_element`、`delete_element`、`group_elements`、`ungroup_elements`、`reorder_element`、`create_region`、`update_region`、`delete_region`、`set_page_background`、`set_project_meta`

版面与检查：`create_layout_plan`、`apply_layout_plan`、`render_page`、`run_programmatic_check`、`run_visual_check`

信息：`search_submissions`、`retrieve_rag`、`search_assets`、`list_field_tokens`

控制：`request_human_approval`、`pause_agent`、`resume_agent`

约定：

- 每个工具先检查 `ctx.shouldStop()`，为真时返回 `{ ok: false, reason: 'agent_stopped' }`。
- 版面相关的工具（读 / 写 / 巡检 / 渲染）都接受可选 `page_id`，缺省第一页；页面不存在时返回 `{ ok: false, reason: '页面 X 不存在' }`。
- 写操作一律走 `publication-schema` 的 operations（`source: 'agent'`，布局方案用 `'agent_batch'`，并把 `page_id` 透传成 `pageId`）；`changed === false` 时返回 `{ ok: false, reason }`，不抛异常。
- Agent 可以通过 `create_region` / `update_region` / `delete_region` 调整区域（锁定与类型限制由 operations 校验）；空间不足时仍优先 `create_page` 扩版。
- Agent **可以新建页面**（`create_page`：默认生成整页工作区，或 `copy_regions_from_page_id` 复用某页区域结构、不带元素），但**不能**复制 / 删除 / 移动 / 重命名页面，operations 层对这些动作仍然拒绝 Agent 来源；Agent 新建的页面只能包含未锁定的 `agent_workspace` 区域，且不能直接带入元素。
- 文字样式可完整调整：`fontFamily`（CSS 字体族）、`fontSize`、`fontWeight`、`letterSpacing`、`lineHeight`、`textStrokeWidth` / `textStrokeColor`（描边）、`textAlign`、`color`、`backgroundColor`、`borderColor` / `borderWidth` / `borderRadius`、`opacity`；图片另有 `objectFit` 与 `imageScale`。`create_layout_plan` 的条目与 `apply_layout_plan` 的 spec 同样支持这些字段。
- `list_field_tokens` 返回文本可用的程序字段变量（日期、星期、农历 `{lunar}` / `{lunarYear}` / `{lunarMonth}` / `{lunarDay}`、生肖 `{shengxiao}`、节气 `{jieqi}` 等）及示例，Agent 不确定时应先调用它。
- `search_submissions` 额外返回 `images[]`（从投稿 `files[]` 里筛出的可直接插图地址，含 `url` / `name` / `width` / `height`），可直接作为 `create_image` 或布局方案条目的 `uri`。
- 素材新鲜度：`search_submissions` 默认只返回最近 `max_age_days`（缺省 7）天内的投稿，无时间戳的投稿按陈旧处理；需要历史素材时必须显式传 `include_stale`，返回里带 `staleExcluded` 与 `notice`。`retrieve_rag` 返回 `usage: 'background_only'`，知识库内容只能当背景资料，不得当作当日新闻条目。
- `get_project` 返回页面摘要（`pageCount` 与每页 `id` / `name` / `canvas` / 区域数 / 元素数），Agent 先读摘要再决定操作哪一页。
- `run_programmatic_check` 覆盖项目里的每一页，结果带 `pageId`。
- 需要人工确认的工具：`delete_element`、`delete_region`、`request_human_approval`，以及 `apply_layout_plan`（当方案中任一元素超出所属区域时）。
- `run_visual_check` 先真实渲染指定页的 PNG（宿主提供 `renderForVision` 时会等比缩到长边 1568px 再转 data URL），交给视觉模型并要求返回结构化 JSON（拥挤 / 留白 / 图片大小 / 标题突出 / 层级 / 错位 / 文字溢出 / 重复信息）；视觉请求强制关闭思考模式、输出预算 2000 token，解析失败会重试一次，仍失败则发 `error` 事件并返回 `vision_report_invalid`。
- 渲染前主进程会把本地与远程图片统一内联成 data URL（`inlineLocalImages`），避免 Playwright 在 `about:blank` 源下加载失败导致渲染出空白图。
- 运行结束时宿主会生成一条 `raw.summary = true` 的 `state` 事件，用中文总结本次工具调用 / 版面编辑 / 错误数量，渲染层把它显示为总结气泡。

## 六、写入边界

- Agent 只能修改 `agent_workspace` 区域内、且未锁定的元素。
- `static`、`program_field`、`human_locked` 区域与任何 `locked` 元素一律拒绝，返回拒绝原因。
- 没有 `regionId` 的元素视为越界，Agent 不得创建。
- 写入只在 `page_id` 指向的那一页内解析区域与元素；跨页的 `regionId` 不成立。
- 页面结构：Agent 只能新增页面；复制 / 删除 / 移动 / 重命名只能由人工完成。
- 越界时不抛异常，而是把原因交回模型，由模型决定换工具或请求人工处理。

## 七、来源与引用

- 投稿是 **potentially unreliable source**：引用时登记 `SourceReference`，`reliability: 'unverified'`。
- RAG / 素材库命中登记为 `verified`。
- 投稿检索（Submission Search）与正式知识检索（RAG Retrieval）严格分离，投稿不进入 RAG 索引。
- 检索与生成分离：Agent 自己判断相关性、整理证据、写作、引用。

## 八、HITL

- 控制栏：`Run` / `Pause` / `Resume` / `Stop` / `Take Over` / `Undo Agent Changes`；待确认卡片与控制栏固定在 Agent 面板底部（时间线滚动不会把它们挤出可视区）。
- Agent 面板底部提供自然语言指令输入（Ctrl+Enter 发送）：指令作为 `agent.start(project, goal)` 的目标，Agent 在既有工具权限内自行完成（例如「把头条字号调大、换成衬线字体，并补一张投稿配图」）。
- `Take Over` 会先 `pause()` 并在界面上显示 `HUMAN CONTROL`；`Resume` 时主进程先接收 Renderer 的最新项目状态，再让 Agent 重新读取。
- 人工确认有三条真实通路，统一走 `agent:approve`：
  - Mastra 原生工具审批（`requireApproval`）：流里出现 `tool-call-approval`，宿主挂起等待决定，再 `approveToolCall` / `declineToolCall` 续跑；
  - 工具内部 `ctx.requestApproval`：宿主生成 `appr_*` id、发出 `approval` 事件（`raw.id`）并挂起；
  - 工作流 `review` 步骤：`suspend` 等待人工审阅，`resume` 时带上 `{ approved, note }`。
- 暂停 / 停止会中止流、取消 workflow run，并拒绝所有挂起的审批；等待期间被暂停的运行不会续跑。
- 应用退出时只释放数据库句柄（`dispose()`），**不取消**挂起的运行——挂起状态留给下次启动恢复（见第十节）。
- 所有 Agent 修改都进入 `history`，来源标记为 `agent` / `agent_batch`，可 Undo / Redo / 版本对比。

## 九、可观测性

时间线事件 `AgentTimelineEvent`（`kind: step | tool | model | error | approval | state`）由 Mastra stream chunk 与工具适配层产生。
Normal Mode 只显示进度；Debug Mode 额外显示 `raw`（工具入参、返回、模型与 token、错误、委派记录）。

思考过程：

- 主 Agent 的思考来自 `reasoning-start / reasoning-delta / reasoning-end`（或完整 `reasoning` 块、`providerMetadata` 里的推理字段），累积后发成 `raw.fold = true` 的 `model` 事件。
- 子 Agent（委派）的完整流通过 `tool-output` chunk 透传，宿主按 `agent + runId` 分组还原思考与输出，事件标题带子 Agent 名（`raw.delegated = true`）。

Token 用量：

- 宿主按运行累计 `raw.usage = true` 的 `state` 事件，`stats` 含 `rounds`（调用轮次，主 Agent + 子 Agent）、`promptTokens`、`completionTokens`、`totalTokens`、`reasoningTokens`、`cachedTokens`、`contextTokens`（最近一次上下文，缺失 usage 时按请求体字符数估算并标记 `estimated`）。
- Agent 面板底部统计条实时展示这些数据，结束总结事件的 `raw.stats.usage` 也会带上。

## 十、本地状态库与重启恢复

Agent 的执行状态、挂起快照与审批记录持久化在 **Electron userData 下的 `agent-state/`**，与出版物 `.xpress` 完全分离：

| 文件                  | 内容                                                               |
| --------------------- | ------------------------------------------------------------------ |
| `agent-state.db`      | Mastra LibSQL storage：workflow 快照、Agent 挂起运行、工具审批快照 |
| `journal.json`        | 运行日志（模式 / 目标 / 状态）与审批记录，含 `version` 字段        |
| `agent-state.current` | 当前生效的库文件名（损坏重建后指向新库）                           |

约束：

- 只允许本地 `file:` 地址（`assertLocalStorageUrl`），**绝不连接远端库，也不会上传到 xuanjian.top**；
- 库文件权限收紧到当前用户（`0o600`，Windows 由 userData 目录 ACL 兜底）；
- 版本迁移：`journal.json` 带版本号，版本高于当前应用时拒绝覆盖并退回内存存储；
- 异常退出恢复：数据库损坏时保留 `.corrupt-<时间戳>` 取证副本并换用新库；日志损坏时隔离后从空日志开始；
- 重启恢复：`agent:restore`（Agent 面板挂载时调用）把仍挂起的运行与待审批项重新挂回时间线——
  工作流审阅用 `createRun({ runId })` + `resumeStream` 续跑，工具审批用 `approveToolCall` / `declineToolCall`，
  工具内部审批因原运行已随进程退出而无法续跑，批准后重新开始一轮并让 Agent 重读项目状态；
  上次仍在 `running` 的运行标记为「中断」，不假装能续跑。
- 打包：`@libsql/client` 及其依赖（含平台原生包）铺平到 `resources/runtime/node_modules`（不进 asar），
  主进程用 `libsql-runtime.ts` 把模块 id 指到这份运行时，避开原生 `.node` 无法从 asar 加载的问题。

## 十一、模型

- Agent 运行时通过 `MastraModelConfig` 直连 OpenAI 兼容端点（DeepSeek）；工具侧的视觉检查仍走 `ModelProvider`（`DeepSeekProvider`，视觉默认 `deepseek-flash`）。
- API Key 由用户在应用内配置，存 Electron 安全存储（系统凭据管理器）；不写 git、日志、项目文件，不上传任何服务器。
- 新增厂商只需换 `MastraModelConfig`（`id` / `url` / `apiKey`），不改 Agent 与工具。
