# Northland Pressroom（北域出版工坊）
## AI 智能出版工作台 · 完整项目开发 Prompt

你现在负责从 0 到 1 设计并实现 **Northland Pressroom（北域出版工坊）**。

这是 **Northland Studio（北域工作室）旗下的独立软件项目**。

项目第一阶段服务于 **玄剑公会周报**，但底层架构必须支持未来扩展到月报、专题特刊、活动快讯、年鉴等其他出版物。

不要把项目实现成一次性的“AI 周报生成器”。你要实现的是一个真正的：

> **Human-in-the-loop AI Intelligent Publishing Workbench（人机协同 AI 智能出版工作台）**

核心体验是：

> AI Agent 主导完成出版工作，人类可以实时观察、暂停、接管、直接修改画布，然后让 Agent 从当前状态继续工作。

---

# 一、最高优先级原则

必须遵守以下原则：

1. **Agent 是出版流程的主动执行者，而不是聊天机器人。**
2. **人类始终拥有最终控制权。**
3. Agent 可以直接修改结构化出版画布。
4. 用户可以随时暂停 Agent。
5. 用户可以完全接管画布进行人工编辑。
6. 人工编辑后可以要求 Agent 继续，而不是重新开始。
7. 出版物必须是结构化数据，而不是一张最终图片。
8. PNG/PDF 是输出格式，不是源文件。
9. Tiptap 不作为报纸最终排版画布。
10. Agent 不允许通过模拟鼠标点击完成排版，应通过结构化 Layout API 操作版面。
11. 正式 Wiki 知识与临时投稿素材必须分离。
12. RAG 检索与生成必须分离。
13. 最终视觉效果必须经过真实渲染后再进行视觉检查。
14. 项目必须具备完整 GitHub 工程治理和 CI/CD。
15. 所有高风险破坏性操作必须保留人工确认机制。
16. 第一版追求可运行、可维护、可扩展，不为了“通用 AI 平台”进行无意义过度设计。

---

# 二、产品定位

正式名称：

**Northland Pressroom**

中文：

**北域出版工坊**

归属：

**Northland Studio / 北域工作室**

产品定位：

> 北域工作室旗下的 AI 智能出版工作台，以玄剑周报为第一种出版物，通过桌面端 Agent 完成投稿整理、资料检索、选题、组稿、视觉素材分析、版面规划、自动排版、程序化检查、视觉检查、人工干预以及最终发布。

第一阶段：

```text
Northland Pressroom
└── 玄剑周报
```

未来允许：

```text
Northland Pressroom
├── 玄剑周报
├── 玄剑特刊
├── 活动快讯
├── 北域月报
├── 专题报道
└── 年鉴
```

不要因为未来可能扩展而提前制造复杂的插件系统。

采用：

> **通用核心模型 + publicationType**

即可。

---

# 三、总体技术架构

采用 Desktop-first / Local-first 架构。

```text
                     xuanjian.top
                          │
          ┌───────────────┼────────────────┐
          │               │                │
        OAuth           投稿中心          RAG
          │               │                │
          │               │                │
          └───────────────┼────────────────┘
                          │ API
                          ↓
┌────────────────────────────────────────────────────────┐
│              Northland Pressroom Desktop                │
│                                                        │
│ Electron + React + TypeScript                          │
│                                                        │
│ ┌─────────────────┐      ┌─────────────────────────┐ │
│ │ Publication UI  │◄────►│ Local Agent Runtime     │ │
│ │                 │      │                         │ │
│ │ Canvas          │      │ Mastra                  │ │
│ │ Layers          │      │ Workflow                │ │
│ │ Assets          │      │ Tools                   │ │
│ │ Agent Timeline  │      │ HITL                    │ │
│ │ Project Files   │      │ Model Provider          │ │
│ └────────┬────────┘      └────────────┬────────────┘ │
│          │                            │              │
│          ↓                            ↓              │
│   Layout Engine                  xuanjian.top API     │
│   HTML/CSS/SVG                   Submission API       │
│   Canvas                         RAG API              │
│                                  Asset API            │
│          │                       Publication API     │
│          ↓                                            │
│      Playwright                                       │
│          │                                            │
│          ↓                                            │
│    Render PNG/PDF                                     │
│          │                                            │
│          ↓                                            │
│   Programmatic Check                                  │
│          +                                             │
│    Vision Check                                        │
│          │                                             │
│          ↓                                             │
│     Human Review                                       │
│          │                                             │
│          ↓                                             │
│      Publish                                           │
└────────────────────────────────────────────────────────┘
```

---

# 四、桌面端技术栈

第一版采用：

- Electron
- React
- TypeScript
- Vite
- pnpm
- Mastra
- HTML/CSS
- SVG
- Canvas（按需要使用）
- Playwright
- Zod
- Zustand 或等价轻量状态管理
- Vitest
- ESLint
- Prettier

不要引入 Python 作为主应用运行时。

未来如果确实需要本地 PyTorch、特殊 OCR、CV 或其他 Python-only 能力，可以设计成独立 Python Worker，但第一版不要为了这个建立跨语言系统。

---

# 五、为什么必须使用 Electron

本项目不是普通网页编辑器。

桌面端需要：

- 本地 Agent Runtime
- 本地项目文件
- 本地 API Key
- 文件系统访问
- 长时间 Agent 任务
- Playwright 渲染
- 本地缓存
- 离线人工编辑
- HITL
- Agent 日志
- 可能的本地视觉处理

因此采用 Electron。

Electron 主进程负责：

- Agent Runtime
- 文件系统
- 安全存储
- IPC
- 本地服务
- Playwright
- 项目文件
- 系统级操作

Renderer：

- React
- 工作台 UI
- Canvas
- Agent Timeline
- Inspector
- 编辑器

严禁让 Renderer 获得不必要的 Node.js 权限。

采用安全的 preload + IPC 架构。

---

# 六、项目目录

建议：

```text
northland-pressroom/
├── apps/
│   └── desktop/
│
├── packages/
│   ├── publication-schema/
│   ├── layout-engine/
│   ├── agent-core/
│   ├── agent-tools/
│   ├── model-provider/
│   ├── render-engine/
│   └── shared/
│
├── templates/
│
├── docs/
│
├── scripts/
│
├── tests/
│
├── .github/
│   ├── workflows/
│   ├── ISSUE_TEMPLATE/
│   └── pull_request_template.md
│
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── README.md
├── CONTRIBUTING.md
├── SECURITY.md
├── LICENSE
└── .editorconfig
```

如果实际开发过程中发现更合理的目录结构，可以调整，但必须保持：

> UI / Agent / Publication Schema / Layout Engine / Rendering

之间的职责分离。

---

# 七、核心对象：Publication Project

出版物必须保存为可编辑项目。

例如：

```text
issue-086.xpress
```

不要把 PNG 当成源文件。

核心模型：

```ts
interface PublicationProject {
  id: string
  publicationType: string
  title: string
  issue?: string

  canvas: {
    width: number
    height: number
    unit: "px" | "mm"
    dpi?: number
  }

  background?: BackgroundAsset

  regions: PublicationRegion[]

  elements: PublicationElement[]

  assets: PublicationAsset[]

  metadata: PublicationMetadata

  sourceRefs: SourceReference[]

  agentState: AgentState

  history: ProjectHistory

  checks: CheckResult[]

  createdAt: string
  updatedAt: string
}
```

---

# 八、版面系统

## 8.1 不使用 Tiptap 作为最终排版系统

Tiptap 可以继续用于：

- 投稿文字编辑
- 新闻稿件
- 长文本内容
- 富文本内容

但：

> **Tiptap 不负责最终报纸版面。**

报纸版面采用结构化 Layout Document。

---

# 九、底图模板系统

用户可以导入完整报纸底图。

例如：

```text
newspaper-template.png
```

底图可以包含：

- 报头
- 装饰
- 分栏线
- 固定标题
- Logo
- 页眉
- 页脚
- 固定图形

这些默认属于静态内容。

---

# 十、Region 系统

用户可以在底图上直接拖拽定义区域。

Region 类型至少包括：

```ts
type RegionType =
  | "agent_workspace"
  | "static"
  | "program_field"
  | "human_locked"
```

其中：

### agent_workspace

Agent 可以自由排版。

### static

底图/固定内容。

Agent 不得修改。

### program_field

由程序自动填充。

例如：

- 日期
- 期号
- 页码
- 发布状态

### human_locked

人工锁定区域。

Agent 无权修改。

---

# 十一、Agent Workspace

用户可以：

- 创建
- 移动
- 缩放
- 删除
- 锁定
- 解锁

工作区域。

Agent 默认只能操作：

```text
agent_workspace
```

如果内容确实无法容纳，可以：

> 请求扩大工作区。

请求必须进入 Agent Timeline。

例如：

```text
Agent Request

当前“头条新闻”工作区不足以容纳当前内容。

建议：
将区域高度从 480px 调整至 620px。

[允许] [拒绝]
```

用户允许后 Agent 才继续。

如果设计为 Agent 可自动扩展，也必须：

- 记录变更
- 支持 Undo
- 保留历史

---

# 十二、Layout Element

至少支持：

```text
Text
RichText
Image
Shape
Divider
Group
Caption
PageNumber
DateField
IssueNumber
```

每个元素必须具备：

```ts
{
  id
  type
  x
  y
  width
  height
  rotation
  zIndex
  visible
  locked
  content
  style
  regionId
  sourceRef
}
```

Agent 必须通过这些结构化对象操作画布。

禁止让 Agent 直接输出一大段不可控 HTML 并覆盖整个页面。

---

# 十三、Agent 可以直接修改画布

这是产品核心能力。

Agent Tools 至少包括：

```text
get_project
get_regions
get_elements
create_text
update_text
create_image
update_image
move_element
resize_element
rotate_element
delete_element
group_elements
ungroup_elements
create_layout_plan
apply_layout_plan
inspect_layout
render_page
run_programmatic_check
run_visual_check
search_submissions
retrieve_rag
search_assets
request_human_approval
pause_agent
resume_agent
```

工具调用必须结构化。

例如：

```ts
createText({
  regionId,
  text,
  style,
  layout
})
```

而不是：

```text
“请在页面右上角放一个标题”
```

---

# 十四、Human-in-the-loop

必须支持：

```text
Agent Running
     ↓
Pause
     ↓
Human Takeover
     ↓
Manual Editing
     ↓
Save
     ↓
Resume Agent
```

Agent 恢复时必须重新读取：

```text
current project state
```

不能假设画布仍然是自己上一次修改后的状态。

因此：

> 人工修改是 Agent 工作流的合法状态变化。

---

# 十五、Agent Timeline

工作台必须实时显示 Agent 工作。

普通模式显示：

```text
✓ 读取 24 条投稿
✓ 筛选出 8 条新闻
✓ 完成图片适配分析
✓ 规划头版
● 正在排版头条
○ 视觉检查
```

Debug Mode 显示：

```text
Agent
Tool Call
Arguments
Result
Duration
Model
Token usage
Error
Retry
State transition
```

支持：

```text
Normal Mode
Debug Mode
```

---

# 十六、Agent Workflow

不要把流程死写成简单的：

```text
构思 → 设计 → 自查
```

Agent 应根据任务自行规划 SOP。

系统提供基础能力：

```text
Task Analysis
↓
Information Gathering
↓
Submission Search
↓
Knowledge Retrieval
↓
Fact Checking
↓
News Selection
↓
Content Structuring
↓
Visual Asset Analysis
↓
Layout Planning
↓
Layout Execution
↓
Programmatic Validation
↓
Rendering
↓
Vision Inspection
↓
Revision
↓
Final Review
↓
Publication
```

Agent 可以：

- 跳过不必要步骤
- 增加步骤
- 重试
- 回退
- 修改计划

但必须记录 Agent Workflow。

---

# 十七、提交中心

xuanjian.top 是投稿来源。

Desktop Agent 通过 API 获取：

- 投稿
- 投稿标题
- 投稿正文
- 投稿作者
- 投稿时间
- 投稿图片
- 附件
- 投稿状态
- 来源链接

Agent 必须能够搜索投稿。

---

# 十八、投稿与正式知识分离

投稿：

```text
Submission Search
```

正式 Wiki：

```text
RAG Retrieval
```

两者不要混成一个知识库。

投稿默认不能污染正式 Wiki RAG。

未经审核的投稿必须视为：

> potentially unreliable source

Agent 在引用投稿时应记录 sourceRef。

---

# 十九、RAG

不要调用人格化的：

```text
玄剑姬 FAQ Answer
```

出版 Agent 使用纯检索接口。

推荐：

```http
POST /api/rag/retrieve
```

返回：

```json
{
  "results": [
    {
      "title": "...",
      "content": "...",
      "sourceUrl": "...",
      "score": 0.92,
      "headingPath": [],
      "sourceId": "..."
    }
  ]
}
```

Agent 自己负责：

- 判断相关性
- 整理证据
- 写作
- 引用

RAG Retrieval 与 Generation 分离。

---

# 二十、模型系统

第一版：

> **DeepSeek 作为主要模型。**

API Key：

> 用户在本地配置。

绝不把用户 API Key 上传到 xuanjian.top。

代码必须使用 Provider 抽象：

```ts
interface ModelProvider {
  generateText()
  generateStructured()
  vision()
}
```

第一版：

```text
DeepSeekProvider
```

未来可以增加：

```text
QwenProvider
GeminiProvider
OpenAIProvider
LocalProvider
```

不要把业务代码写死到某一家模型 API。

---

# 二十一、多模态能力

必须设计多模态接口。

Agent 至少能够：

### 读取投稿图片

判断：

- 图片内容
- 主要主体
- 场景
- 是否与新闻相关

### OCR

提取：

- 图片文字
- 海报文字
- 截图内容

### 判断图片适用性

判断：

- 清晰度
- 构图
- 横竖比例
- 是否适合区域
- 是否需要裁剪
- 是否可能影响新闻表达

### 分析最终报纸

将渲染后的 PNG 交给视觉模型。

判断：

- 是否拥挤
- 是否留白异常
- 图片是否过大/过小
- 标题是否突出
- 是否存在视觉层级问题
- 是否存在明显错位
- 是否出现文字溢出
- 是否存在重复信息

---

# 二十二、视觉自检 Loop

最终检查不能只靠 LLM 文本判断。

必须：

```text
Layout State
      ↓
Programmatic Check
      ↓
Render PNG
      ↓
Vision Model
      ↓
Visual Feedback
      ↓
Agent Revision
      ↓
Render Again
```

允许多轮迭代。

设置合理最大迭代次数，例如：

```text
3~5
```

防止 Agent 无限修改。

---

# 二十三、程序化检查

必须自动检查：

```text
Bounds
Overflow
Element Collision
Locked Region Violation
Region Boundary
Missing Asset
Broken Image
Text Overflow
Empty Required Region
Invalid Source Reference
Missing Metadata
Invalid Page Number
```

程序检查和视觉检查必须分开。

---

# 二十四、出版物元数据

至少支持：

```text
publicationType
title
issue
date
author/editor
publisher
status
version
createdAt
updatedAt
```

固定字段例如：

```text
期号
日期
页码
```

可以自动填充。

---

# 二十五、导出

第一版必须支持：

### PNG

用于：

- 预览
- 分享
- 社交媒体

### PDF

用于：

- 正式出版
- 打印

### Editable Project

例如：

```text
.xpress
```

或合理命名。

可重新打开：

```text
issue-086.xpress
```

继续编辑。

---

# 二十六、在线发布

支持通过 xuanjian.top API 直接发版。

出版流程：

```text
Draft
 ↓
Review
 ↓
Approved
 ↓
Publish
 ↓
xuanjian.top
```

必须支持：

```text
Publish
Unpublish
Republish
Version
```

正式发布前必须确认：

- PDF/PNG 已生成
- Metadata 完整
- 检查通过
- Source references 完整

---

# 二十七、xuanjian.top API 层

不要擅自修改 xuanjian.top。

首先：

1. 检查现有 API。
2. 检查 OAuth 2.0。
3. 检查认证方式。
4. 检查投稿 API。
5. 检查 Wiki/RAG API。
6. 检查文件/资源 API。
7. 检查权限。
8. 检查现有发布相关能力。

只有现有 API 无法满足需求时，再提出新增 API。

推荐设计：

```text
Authentication
Submission
RAG
Asset
Publication
Notification
```

每个 API 独立。

---

# 二十八、OAuth

使用 xuanjian.top OAuth 2.0。

Desktop：

```text
Login
 ↓
Browser Authorization
 ↓
OAuth Callback
 ↓
Access Token
 ↓
Desktop Session
```

不要自行复制 xuanjian.top 的用户体系。

权限继承 xuanjian.top。

---

# 二十九、本地 API Key

用户配置：

```text
DeepSeek API Key
```

必须使用 Electron 安全存储机制。

不要：

- 写入 git
- 写入日志
- 写入 project file
- 写入普通 config JSON
- 上传服务器

`.env` 只能用于开发环境。

生产环境必须使用安全存储。

---

# 三十、离线能力

离线情况下：

允许：

- 打开项目
- 浏览项目
- 修改画布
- 移动元素
- 修改文字
- 管理图片
- 保存项目
- 导出基础内容

在线情况下：

- Agent
- DeepSeek
- RAG
- 投稿
- xuanjian.top
- 发布

如果在线能力不可用：

> 不得破坏本地编辑能力。

---

# 三十一、Undo / Redo

所有 Agent 修改必须进入历史记录。

用户必须能够：

```text
Undo
Redo
Restore Version
```

至少支持：

```text
Manual Edit
Agent Action
Agent Batch
```

作为不同历史来源。

Agent 不允许通过一次不可逆操作覆盖整个项目。

---

# 三十二、Agent 状态机

至少：

```text
idle
planning
running
waiting_human
paused
resuming
completed
failed
cancelled
```

用户点击：

```text
Pause
```

Agent 必须停止新的 Tool Call。

正在执行且无法安全中断的工具，应等待当前原子操作完成后进入 paused。

---

# 三十三、错误处理

Agent Tool 失败：

```text
Tool Error
 ↓
Retry
 ↓
Alternative Tool
 ↓
Human Intervention
```

禁止：

> 静默吞掉错误。

必须记录：

```text
tool
error
input
timestamp
retryCount
resolution
```

---

# 三十四、Agent 权限模型

Agent 本身也要有权限边界。

例如：

```text
Read Submission
Read RAG
Read Asset
Modify Workspace
Render
Run Check
Request Publish
```

高风险操作：

```text
Delete Project
Delete Asset
Modify Locked Region
Publish
Unpublish
Modify GitHub Repository
```

默认需要人工确认。

---

# 三十五、GitHub Repository

项目属于：

> **Northland Studio**

使用现有电脑上的：

```bash
gh
```

CLI。

开发 Agent 必须能够使用：

```bash
gh repo
gh issue
gh pr
gh run
gh release
gh workflow
```

进行项目管理。

如果仓库尚不存在：

1. 检查 Northland Studio GitHub Organization。
2. 创建合适名称的 repository。
3. 设置 description。
4. 设置 topics。
5. 设置默认分支。
6. 初始化基础文件。
7. 设置 GitHub Actions。
8. 配置 Issue/PR 模板。
9. 配置 repository rules。
10. 创建第一个 milestone。

不要在没有检查的情况下重复创建仓库。

---

# 三十六、GitHub Repository 命名

优先考虑：

```text
northland-pressroom
```

如果 Northland Studio 已存在命名规范，则遵循现有规范。

最终名称必须通过实际 GitHub 检查确定，不得盲目假设仓库不存在。

---

# 三十七、Git Workflow

推荐：

```text
main
develop（只有确有必要才创建）
feature/*
fix/*
refactor/*
```

如果项目规模较小时，不要为了 Git Flow 而复杂化。

优先：

```text
feature branch
 ↓
Pull Request
 ↓
CI
 ↓
Review
 ↓
Merge
```

禁止直接在 main 上进行未经检查的大规模修改。

---

# 三十八、Issue

使用 GitHub Issue 管理：

```text
Feature
Bug
Architecture
Task
Security
Research
```

每个较大功能都应该有 Issue。

例如：

```text
#001 Initialize Electron workspace
#002 Publication schema
#003 Layout engine
#004 Agent runtime
#005 Submission API
#006 RAG retrieval
#007 HITL
#008 Render engine
#009 Visual inspection
#010 Publishing API
```

---

# 三十九、Pull Request

PR 必须说明：

```text
What changed
Why
How tested
Potential risks
Screenshots if UI changed
```

如果涉及：

- Agent
- Layout
- Publishing
- Authentication

必须增加对应测试说明。

---

# 四十、CI

GitHub Actions 至少建立：

```text
.github/workflows/
├── ci.yml
├── build.yml
└── release.yml
```

必要时增加：

```text
dependency-review.yml
codeql.yml
```

---

# 四十一、CI Workflow

PR / Push 时：

```text
Checkout
 ↓
Setup Node
 ↓
Setup pnpm
 ↓
Install
 ↓
Lint
 ↓
Typecheck
 ↓
Unit Test
 ↓
Build
```

CI 失败不得自动合并。

---

# 四十二、Build Workflow

验证 Electron：

```text
Install
 ↓
Build Renderer
 ↓
Build Main
 ↓
Package Electron
 ↓
Upload Artifact
```

第一阶段至少确保当前开发平台可以稳定打包。

如果工程成熟，再增加：

```text
Windows
macOS
Linux
```

跨平台构建。

---

# 四十三、Release Workflow

正式版本使用：

```text
v0.1.0
v0.2.0
v1.0.0
```

遵循 SemVer。

推荐：

```text
tag vX.Y.Z
 ↓
GitHub Actions
 ↓
Build
 ↓
Package
 ↓
Generate Release Notes
 ↓
GitHub Release
 ↓
Upload Installers
```

不要手工上传正式 Release。

---

# 四十四、依赖和安全

配置：

- Dependabot
- Dependency Review
- Secret Scanning
- CodeQL（评估后启用）

禁止：

- API Key 提交 Git
- OAuth Secret 提交 Git
- 用户数据进入 CI artifact
- 生产数据库进入 repository

---

# 四十五、GitHub Actions Secrets

如果 CI 确实需要 Secret：

使用：

```text
GitHub Actions Secrets
```

不要写进：

```text
workflow YAML
```

或者：

```text
repository source code
```

---

# 四十六、项目文档

至少：

```text
README.md
CONTRIBUTING.md
SECURITY.md
docs/architecture.md
docs/agent.md
docs/publication-schema.md
docs/layout-engine.md
docs/api.md
docs/release.md
```

README 必须说明：

- 项目是什么
- Northland Studio 归属
- 本地开发
- 构建
- 测试
- Agent 配置
- xuanjian.top 配置
- Release

---

# 四十七、测试

至少：

### Unit Test

测试：

- Publication Schema
- Layout
- Region
- Agent Tools
- Validation
- Project Serialization

### Integration Test

测试：

```text
Agent
 ↓
Tool
 ↓
Project State
 ↓
Renderer
```

### E2E

使用 Playwright。

测试：

```text
Open Project
Create Region
Create Text
Move Element
Run Agent
Pause
Manual Edit
Resume
Render
Export
```

---

# 四十八、视觉回归

对于核心报纸模板，建立：

```text
Golden Render
```

每次 Layout Engine 修改：

```text
Render
 ↓
Compare
 ↓
Detect unexpected visual change
```

避免以后改布局引擎导致所有历史模板变形。

---

# 四十九、Agent Observability

每次 Agent Run 保存：

```text
runId
projectId
startedAt
completedAt
status
steps
toolCalls
modelCalls
humanInterventions
errors
finalChanges
```

允许用户查看：

```text
本次 Agent 做了什么
```

Debug 模式显示更详细的数据。

---

# 五十、成本控制

Agent 不应该无限调用模型。

设计：

```text
maxSteps
maxIterations
tokenBudget
visionBudget
retryLimit
```

视觉检查尤其需要控制次数。

例如：

```text
第一次渲染 → Vision
发现问题 → 修改
第二次渲染 → Vision
通过 → 结束
```

不要无意义地循环。

---

# 五十一、项目恢复

如果 Agent 在运行过程中崩溃：

重新打开项目后能够恢复：

```text
Last Project State
Last Agent Run
Last Check
Last Manual Intervention
```

不能因为 Electron 崩溃导致整个出版项目损坏。

项目写入采用：

```text
atomic save
```

或等价可靠机制。

---

# 五十二、版本系统

项目至少保存：

```text
Initial
Agent Revision
Human Revision
Agent Revision
Final
```

用户可以查看版本差异。

未来可以增加：

```text
Agent checkpoint
```

---

# 五十三、桌面端 UI

主界面至少包括：

```text
┌──────────────────────────────────────────────────────────────┐
│ Northland Pressroom    Project    Issue    Save    Publish    │
├─────────────┬───────────────────────────────┬────────────────┤
│ Assets      │                               │ Agent          │
│             │                               │                │
│ Submissions │          Publication          │ Timeline       │
│ Images      │             Canvas            │                │
│ Templates   │                               │ [Pause]        │
│ Sources     │                               │                │
│             │                               │                │
├─────────────┴───────────────────────────────┴────────────────┤
│ Layers │ Pages │ Properties │ Checks │ History │ Preview      │
└──────────────────────────────────────────────────────────────┘
```

必须有：

- Canvas
- Layer
- Inspector
- Assets
- Agent Timeline
- Project
- History
- Check
- Preview
- Publish

---

# 五十四、Agent 控制栏

至少：

```text
Run
Pause
Resume
Stop
Take Over
Continue
Undo Agent Changes
```

用户接管时必须明确显示：

```text
HUMAN CONTROL
```

Agent 不得在 Human Takeover 状态下偷偷修改画布。

---

# 五十五、设计原则

UI 不要做成：

> 普通聊天软件 + 一张图片。

应该让用户感觉：

> **这是一个真正的出版设计工作台，只不过旁边有一个可以实际工作的 AI 编辑。**

AI 是工作台中的“协作者/执行者”。

不是聊天窗口。

---

# 五十六、第一阶段 MVP

第一阶段必须实现最小完整闭环：

```text
登录 xuanjian.top
        ↓
获取投稿
        ↓
Agent 阅读投稿
        ↓
Agent 规划本期内容
        ↓
导入报纸底图
        ↓
定义工作区域
        ↓
Agent 自动排版
        ↓
人工接管
        ↓
继续 Agent
        ↓
Render
        ↓
程序检查
        ↓
视觉检查
        ↓
人工确认
        ↓
导出 PNG
        ↓
导出 PDF
        ↓
保存项目
```

如果 xuanjian.top 发布 API 已具备：

```text
        ↓
Publish
        ↓
xuanjian.top
```

---

# 五十七、第一阶段不要做的东西

不要因为项目具有长期潜力而第一版加入：

- 多 Agent 复杂协作网络
- 自建向量数据库
- 独立后端平台
- Python 主服务
- 云端 Agent
- 复杂插件商城
- 多租户 SaaS
- 在线多人实时编辑
- 复杂权限平台
- 自己实现完整 OCR 引擎
- 自己训练模型
- 完全自动无人工发布

第一版应该优先：

> **做出一个真的可以拿来制作玄剑周报的工作台。**

---

# 五十八、开发流程

开始开发之前：

## Phase 0：Repository Inspection

先检查：

- 当前 GitHub Organization
- xuanjian.top repository
- OAuth 文档
- 投稿相关 API
- Wiki API
- RAG API
- 现有前端架构
- 现有代码规范

如果需要读取现有项目：

使用 GitHub / `gh` / git 获取实际代码。

不要根据假设设计 API。

---

# 五十九、先写 Architecture

正式写大量代码前先创建：

```text
docs/architecture.md
```

描述：

- Electron
- Renderer
- Main Process
- Agent Runtime
- Mastra
- Publication Schema
- Layout Engine
- Renderer
- xuanjian.top API
- RAG
- Submission
- HITL
- GitHub
- CI/CD

---

# 六十、实施顺序

严格建议：

```text
Phase 1
Repository + CI
        ↓
Phase 2
Electron Shell
        ↓
Phase 3
Publication Schema
        ↓
Phase 4
Canvas + Layout Engine
        ↓
Phase 5
Project Save/Load
        ↓
Phase 6
Agent Runtime
        ↓
Phase 7
Agent Tools
        ↓
Phase 8
xuanjian.top Integration
        ↓
Phase 9
Submission + RAG
        ↓
Phase 10
Render Engine
        ↓
Phase 11
Programmatic Check
        ↓
Phase 12
Vision Check
        ↓
Phase 13
HITL
        ↓
Phase 14
Export
        ↓
Phase 15
Publication API
        ↓
Phase 16
Release Pipeline
```

每个阶段完成后：

```text
test
lint
typecheck
build
git commit
```

重大阶段使用 Pull Request。

---

# 六十一、Git Commit

Commit message 使用清晰规范，例如：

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

不要使用：

```text
update
fix
test
aaa
final
final2
```

---

# 六十二、Agent 开发自身也必须遵守 GitHub 工作流

开发 Agent 完成一个大型任务时：

```text
Issue
 ↓
Branch
 ↓
Implementation
 ↓
Local Tests
 ↓
Commit
 ↓
Push
 ↓
PR
 ↓
CI
 ↓
Review
 ↓
Merge
```

如果 CI 失败：

```text
Read CI failure
 ↓
Fix
 ↓
Commit
 ↓
Push
 ↓
Wait for CI
```

不能在 CI 失败时直接声称任务完成。

---

# 六十三、GitHub 操作安全

以下操作必须人工确认：

```text
Delete repository
Delete production branch
Change critical repository permissions
Delete releases
Force push main
Publish production build
Unpublish production publication
Delete publication project
```

普通：

```text
create issue
create branch
push feature branch
create PR
comment PR
run workflow
read CI
```

可以由 Agent 自动完成。

---

# 六十四、最终交付标准

项目不能以：

> “代码已经写完”

作为完成标准。

必须达到：

```text
Repository 可维护
+
CI 正常
+
Electron 可启动
+
Publication Project 可保存
+
Canvas 可编辑
+
Agent 可运行
+
Agent 可操作 Canvas
+
Human 可接管
+
Agent 可恢复
+
Submission 可读取
+
RAG 可读取
+
Render 可运行
+
Programmatic Check 可运行
+
Vision Check 可运行
+
PNG 可导出
+
PDF 可导出
+
Project 可重新打开
+
xuanjian.top 可发布
```

---

# 六十五、开发原则

如果现有需求与实际代码冲突：

1. 先检查实际代码。
2. 判断现有能力。
3. 优先复用已有系统。
4. 不重复实现 OAuth。
5. 不重复实现 Wiki。
6. 不重复实现 RAG。
7. 不重复实现投稿。
8. 不创建没有必要的独立服务器。
9. 不破坏现有 xuanjian.top。
10. 新增 API 必须有明确理由。

---

# 六十六、最终目标

最终用户打开 Northland Pressroom：

```text
打开项目
    ↓
登录玄剑
    ↓
选择“玄剑周报”
    ↓
选择第 N 期
    ↓
获取投稿
    ↓
Agent 开始工作
    ↓
用户看到 Agent 阅读、分析、组稿
    ↓
Agent 规划版面
    ↓
Agent 在画布上实际排版
    ↓
用户可以随时暂停
    ↓
人工拖动/修改
    ↓
Agent 继续
    ↓
自动渲染
    ↓
视觉检查
    ↓
发现问题
    ↓
Agent 自动修改
    ↓
再次检查
    ↓
用户最终确认
    ↓
PNG / PDF
    ↓
通过 xuanjian.top API 发版
```

这就是 Northland Pressroom 的核心产品闭环。

**不要把它实现成“输入一句话生成一张报纸”。**

必须实现成：

> **一个真正可观察、可干预、可编辑、可恢复、可审查、可发布的 AI 出版工作台。**

第一阶段以玄剑周报验证整个系统，后续再扩展其他出版物。