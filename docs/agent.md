# Agent 设计与运行说明

> Northland Pressroom 的 Agent 是出版流程的主动执行者，不是聊天机器人。
> 它通过结构化工具修改版面数据，人类可以随时暂停、接管、直接改画布，再让它从当前状态继续。

## 一、组成

| 包                                    | 职责                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `@pressroom/agent-mastra`             | 基于 Mastra 的运行时：角色 Agent、工具适配、审批桥接、出版工作流           |
| `@pressroom/agent-core`               | 排版 skill、工具预算 `AgentBudget`、时间线事件类型 `AgentTimelineEvent`    |
| `@pressroom/agent-tools`              | 25 个结构化工具 + `ToolContext` 契约                                       |
| `@pressroom/model-provider`           | `ModelProvider` 抽象 + `DeepSeekProvider`（文本 / 结构化 / 视觉）          |
| `apps/desktop/src/main/agent-host.ts` | 主进程宿主：权威项目状态、事件推送、与站点/渲染/检查的桥接                 |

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

| 项              | 默认   | 说明                    |
| --------------- | ------ | ----------------------- |
| `maxSteps`      | 40     | 单次 Run 的最大工具步数（设置页默认 80） |
| `maxIterations` | 5      | 视觉自检 / 修订最大轮次 |
| `tokenBudget`   | 400000 | 累计 token 上限         |
| `visionBudget`  | 5      | 视觉模型调用上限        |
| `retryLimit`    | 2      | 单个工具的最大重试次数  |

步数耗尽时 Mastra 结束本次运行，Timeline 里写明原因，不会无限循环。

## 五、工具（`AGENT_TOOLS`）

读：`get_project`、`get_regions`、`get_elements`、`inspect_layout`

写：`create_text`、`update_text`、`create_image`、`update_image`、`move_element`、`resize_element`、`rotate_element`、`delete_element`、`group_elements`、`ungroup_elements`

版面与检查：`create_layout_plan`、`apply_layout_plan`、`render_page`、`run_programmatic_check`、`run_visual_check`

信息：`search_submissions`、`retrieve_rag`、`search_assets`

控制：`request_human_approval`、`pause_agent`、`resume_agent`

约定：

- 每个工具先检查 `ctx.shouldStop()`，为真时返回 `{ ok: false, reason: 'agent_stopped' }`。
- 版面相关的工具（读 / 写 / 巡检 / 渲染）都接受可选 `page_id`，缺省第一页；页面不存在时返回 `{ ok: false, reason: '页面 X 不存在' }`。
- 写操作一律走 `publication-schema` 的 operations（`source: 'agent'`，布局方案用 `'agent_batch'`，并把 `page_id` 透传成 `pageId`）；`changed === false` 时返回 `{ ok: false, reason }`，不抛异常。
- Agent **不能**新建区域、不能调整区域尺寸；空间不足时只能 `request_human_approval`。
- Agent **不能**新建、复制、删除、移动或重命名页面：页面结构属于人工权限，没有任何工具暴露这些动作，operations 层也会直接拒绝 Agent 来源。
- `get_project` 返回页面摘要（`pageCount` 与每页 `id` / `name` / `canvas` / 区域数 / 元素数），Agent 先读摘要再决定操作哪一页。
- `run_programmatic_check` 覆盖项目里的每一页，结果带 `pageId`。
- 需要人工确认的工具：`delete_element`、`request_human_approval`，以及 `apply_layout_plan`（当方案中任一元素超出所属区域时）。
- `run_visual_check` 先真实渲染指定页的 PNG，再把图片以 `data:image/png;base64,...` 交给视觉模型，要求返回结构化 JSON（拥挤 / 留白 / 图片大小 / 标题突出 / 层级 / 错位 / 文字溢出 / 重复信息）。

## 六、写入边界

- Agent 只能修改 `agent_workspace` 区域内、且未锁定的元素。
- `static`、`program_field`、`human_locked` 区域与任何 `locked` 元素一律拒绝，返回拒绝原因。
- 没有 `regionId` 的元素视为越界，Agent 不得创建。
- 写入只在 `page_id` 指向的那一页内解析区域与元素；跨页的 `regionId` 不成立。
- 页面结构（新增 / 复制 / 删除 / 移动 / 重命名）只能由人工完成。
- 越界时不抛异常，而是把原因交回模型，由模型决定换工具或请求人工处理。

## 七、来源与引用

- 投稿是 **potentially unreliable source**：引用时登记 `SourceReference`，`reliability: 'unverified'`。
- RAG / 素材库命中登记为 `verified`。
- 投稿检索（Submission Search）与正式知识检索（RAG Retrieval）严格分离，投稿不进入 RAG 索引。
- 检索与生成分离：Agent 自己判断相关性、整理证据、写作、引用。

## 八、HITL

- 控制栏：`Run` / `Pause` / `Resume` / `Stop` / `Take Over` / `Undo Agent Changes`。
- `Take Over` 会先 `pause()` 并在界面上显示 `HUMAN CONTROL`；`Resume` 时主进程先接收 Renderer 的最新项目状态，再让 Agent 重新读取。
- 人工确认有三条真实通路，统一走 `agent:approve`：
  - Mastra 原生工具审批（`requireApproval`）：流里出现 `tool-call-approval`，宿主挂起等待决定，再 `approveToolCall` / `declineToolCall` 续跑；
  - 工具内部 `ctx.requestApproval`：宿主生成 `appr_*` id、发出 `approval` 事件（`raw.id`）并挂起；
  - 工作流 `review` 步骤：`suspend` 等待人工审阅，`resume` 时带上 `{ approved, note }`。
- 暂停 / 停止会中止流、取消 workflow run，并拒绝所有挂起的审批；等待期间被暂停的运行不会续跑。
- 所有 Agent 修改都进入 `history`，来源标记为 `agent` / `agent_batch`，可 Undo / Redo / 版本对比。

## 九、可观测性

时间线事件 `AgentTimelineEvent`（`kind: step | tool | model | error | approval | state`）由 Mastra stream chunk 与工具适配层产生。
Normal Mode 只显示进度；Debug Mode 额外显示 `raw`（工具入参、返回、模型与 token、错误、委派记录）。
审批与挂起快照存在 Mastra storage；桌面端当前使用 `InMemoryStore`（不跨重启保留），LibSQL 文件存储待原生模块解包验证后再启用。

## 十、模型

- Agent 运行时通过 `MastraModelConfig` 直连 OpenAI 兼容端点（DeepSeek）；工具侧的视觉检查仍走 `ModelProvider`（`DeepSeekProvider`，视觉默认 `deepseek-flash`）。
- API Key 由用户在应用内配置，存 Electron 安全存储（系统凭据管理器）；不写 git、日志、项目文件，不上传任何服务器。
- 新增厂商只需换 `MastraModelConfig`（`id` / `url` / `apiKey`），不改 Agent 与工具。
