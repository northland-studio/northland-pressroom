# Agent 设计与运行说明

> Northland Pressroom 的 Agent 是出版流程的主动执行者，不是聊天机器人。
> 它通过结构化工具修改版面数据，人类可以随时暂停、接管、直接改画布，再让它从当前状态继续。

## 一、组成

| 包                                    | 职责                                                              |
| ------------------------------------- | ----------------------------------------------------------------- |
| `@pressroom/agent-core`               | 状态机、Run 记录、预算、`AgentRuntime` 主循环                     |
| `@pressroom/agent-tools`              | 25 个结构化工具 + `ToolContext` 契约                              |
| `@pressroom/model-provider`           | `ModelProvider` 抽象 + `DeepSeekProvider`（文本 / 结构化 / 视觉） |
| `apps/desktop/src/main/agent-host.ts` | 主进程宿主：权威项目状态、事件推送、与站点/渲染/检查的桥接        |

## 二、状态机

```text
idle → planning → running ⇄ waiting_human
                      ↓  ↑
                    paused → resuming → running
running → completed | failed | cancelled
```

- 迁移必须经过 `assertTransition`，非法迁移直接抛错。
- `Pause` 置位后，Agent 在下一个迭代边界停止发起新的 Tool Call；不可安全中断的工具等当前原子操作完成。
- `waiting_human` 用于审批等待；审批返回后仅在状态仍合法时回到 `running`。
- `paused` 视为人工接管（`isHumanControlled`），Agent 不得修改画布。

## 三、主循环

每一轮：

1. `ctx.getProject()` **重新读取**权威项目状态（人工修改是合法状态变化）。
2. `provider.generateStructured()` 取得下一个动作：`{ thought, step, tool, input, done }`。
3. 校验工具存在、用工具自身的 zod schema 校验 `input`。
4. 执行工具，记录 `ToolCallRecord`（tool / input / result 或 error / startedAt / durationMs / retryCount / resolution）。
5. 写入 Timeline 事件（`step` / `tool` / `model` / `error` / `approval` / `state`）。

系统提示词写明 15 步 SOP（任务分析 → 信息收集 → 投稿检索 → 知识检索 → 事实核查 → 新闻筛选 → 内容结构化 → 视觉素材分析 → 版面规划 → 版面执行 → 程序化校验 → 渲染 → 视觉检查 → 修订 → 终审），Agent 可以跳过、新增、重试，但每一步都必须写进 `step` 字段。

工具失败处理链路固定为：**Tool Error → Retry（`budget.retryLimit`）→ 交回模型换工具 → Human Intervention**。禁止静默吞错，失败一定产生 `error` 事件。

## 四、预算

`AgentBudget`（`DEFAULT_BUDGET`）：

| 项              | 默认   | 说明                    |
| --------------- | ------ | ----------------------- |
| `maxSteps`      | 40     | 单次 Run 的最大工具步数 |
| `maxIterations` | 5      | 视觉自检 / 修订最大轮次 |
| `tokenBudget`   | 400000 | 累计 token 上限         |
| `visionBudget`  | 5      | 视觉模型调用上限        |
| `retryLimit`    | 2      | 单个工具的最大重试次数  |

预算耗尽时 Agent 进入 `completed` 并在 Timeline 里写明原因，不会无限循环。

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
- 审批：Runtime 生成 `appr_*` id、进入 `waiting_human`、发出 `approval` 事件（`raw.id`）；Renderer 展示「允许 / 拒绝」，通过 `agent:approve` 回传。
- 所有 Agent 修改都进入 `history`，来源标记为 `agent` / `agent_batch`，可 Undo / Redo / 版本对比。

## 九、可观测性

每次 Run 保存 `AgentRun`：`runId`、`projectId`、`startedAt` / `completedAt`、`status`、`steps`、`toolCalls`、`modelCalls`、`humanInterventions`、`errors`、`finalChanges`。
Normal Mode 只显示进度；Debug Mode 额外显示工具入参、返回、耗时、模型与 token、错误与重试、状态迁移。

## 十、模型

- 第一版 `DeepSeekProvider`：文本/结构化默认 `deepseek-chat`，视觉默认 `deepseek-flash`。
- API Key 由用户在应用内配置，存 Electron 安全存储（系统凭据管理器）；不写 git、日志、项目文件，不上传任何服务器。
- 业务代码只依赖 `ModelProvider`；新增厂商时实现该接口即可，不改 Agent 与工具。
