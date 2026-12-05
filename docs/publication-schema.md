# Publication Schema

> 包：`@pressroom/publication-schema`（`packages/publication-schema`）
> 入口：`src/index.ts`，导出 `types` / `schema` / `project` / `operations`
> 依赖：`@pressroom/shared`（`Result` / `createId` / `nowIso`）、`zod`
> 总体边界见 [architecture.md](./architecture.md) 第五节；本包只定义数据与结构化变更，不做几何校验（见 [layout-engine.md](./layout-engine.md)）

出版物是结构化数据（`.xpress`），PNG/PDF 只是输出格式。元素坐标单位与 `canvas.unit` 一致（第一版固定 `px`）。

项目是**多页**的：画布、底图、区域与元素都挂在 `pages[]` 的每一页上，项目级只保留资产、元数据、来源引用、Agent 状态、历史与检查结果。

---

## 一、PublicationProject

| 字段              | 类型                  | 必填 | 说明                                                                               |
| ----------------- | --------------------- | ---- | ---------------------------------------------------------------------------------- |
| `id`              | `string`              | 是   | `createId('proj')` 生成                                                            |
| `publicationType` | `string`              | 是   | 出版物类型（如 `xuanjian-weekly`）；第一版不建插件系统                             |
| `title`           | `string`              | 是   | 标题                                                                               |
| `issue`           | `string`              | 否   | 期号；`createEmptyProject` 时与 `metadata.issue` 同值，operations 不维护两者一致性 |
| `pages`           | `PublicationPage[]`   | 是   | 页面列表，至少一页                                                                 |
| `assets`          | `PublicationAsset[]`  | 是   | 资产（图/文件）                                                                    |
| `metadata`        | `PublicationMetadata` | 是   | 出版元数据                                                                         |
| `sourceRefs`      | `SourceReference[]`   | 是   | 来源引用（投稿 / RAG / 资产 / 手工）                                               |
| `agentState`      | `AgentState`          | 是   | Agent 运行状态                                                                     |
| `history`         | `ProjectHistory`      | 是   | 变更历史（快照 + 游标）                                                            |
| `checks`          | `CheckResult[]`       | 是   | 检查结果（程序化 / 视觉）                                                          |
| `createdAt`       | `string`              | 是   | ISO 时间（`nowIso()`）                                                             |
| `updatedAt`       | `string`              | 是   | ISO 时间；每次 operations 提交与 undo/redo 都会刷新                                |

### 1.0 PublicationPage

| 字段         | 类型                   | 必填 | 说明                     |
| ------------ | ---------------------- | ---- | ------------------------ |
| `id`         | `string`               | 是   | 非空；`createId('page')` |
| `name`       | `string`               | 是   | 页面名称（可为空串）     |
| `canvas`     | `Canvas`               | 是   | 该页画布尺寸与单位       |
| `background` | `BackgroundAsset`      | 否   | 该页底图                 |
| `regions`    | `PublicationRegion[]`  | 是   | 该页区域                 |
| `elements`   | `PublicationElement[]` | 是   | 该页元素                 |

`getPage(project, pageId?)` 取页面：`pageId` 缺省返回第一页，找不到返回 `undefined`。

### 1.1 Canvas

| 字段     | 类型           | 必填 | 约束  |
| -------- | -------------- | ---- | ----- |
| `width`  | `number`       | 是   | `> 0` |
| `height` | `number`       | 是   | `> 0` |
| `unit`   | `'px' \| 'mm'` | 是   | —     |
| `dpi`    | `number`       | 否   | `> 0` |

`DEFAULT_CANVAS = { width: 2480, height: 3508, unit: 'px', dpi: 300 }`（A4 @ 300dpi）。

### 1.2 BackgroundAsset

| 字段      | 类型     | 必填 | 约束    |
| --------- | -------- | ---- | ------- |
| `id`      | `string` | 是   | 非空    |
| `uri`     | `string` | 是   | 非空    |
| `width`   | `number` | 是   | `> 0`   |
| `height`  | `number` | 是   | `> 0`   |
| `opacity` | `number` | 否   | `0 ~ 1` |

### 1.3 PublicationRegion

| 字段     | 类型         | 必填 | 约束     |
| -------- | ------------ | ---- | -------- |
| `id`     | `string`     | 是   | 非空     |
| `type`   | `RegionType` | 是   | 见第二节 |
| `name`   | `string`     | 是   | 可为空串 |
| `x`      | `number`     | 是   | —        |
| `y`      | `number`     | 是   | —        |
| `width`  | `number`     | 是   | `> 0`    |
| `height` | `number`     | 是   | `> 0`    |
| `locked` | `boolean`    | 是   | —        |

### 1.4 PublicationElement

每个元素必带下列字段（`children` 仅 `Group` 使用）：

| 字段        | 类型             | 必填 | 约束 / 说明                                   |
| ----------- | ---------------- | ---- | --------------------------------------------- |
| `id`        | `string`         | 是   | 非空                                          |
| `type`      | `ElementType`    | 是   | 见第三节                                      |
| `x`         | `number`         | 是   | —                                             |
| `y`         | `number`         | 是   | —                                             |
| `width`     | `number`         | 是   | `> 0`                                         |
| `height`    | `number`         | 是   | `> 0`                                         |
| `rotation`  | `number`         | 是   | 度；`0` 表示未旋转                            |
| `zIndex`    | `number`         | 是   | 整数                                          |
| `visible`   | `boolean`        | 是   | 隐藏元素不参与渲染类检查                      |
| `locked`    | `boolean`        | 是   | 锁定元素 Agent 不可修改                       |
| `content`   | `string`         | 是   | 文本内容 / 图片引用（资产 id 或 URI）/ 页码等 |
| `style`     | `ElementStyle`   | 是   | 可为空对象 `{}`                               |
| `regionId`  | `string \| null` | 是   | 归属区域；`null` 表示未归属                   |
| `sourceRef` | `string \| null` | 是   | 指向 `sourceRefs[].id`；`null` 表示无来源     |
| `children`  | `string[]`       | 否   | `Group` 专用：子元素 id 列表                  |

`ElementStyle` 全部字段可选：

| 字段              | 类型                                         | 约束    |
| ----------------- | -------------------------------------------- | ------- |
| `fontFamily`      | `string`                                     | —       |
| `fontSize`        | `number`                                     | `> 0`   |
| `fontWeight`      | `number`                                     | —       |
| `lineHeight`      | `number`                                     | `> 0`   |
| `letterSpacing`   | `number`                                     | —       |
| `textAlign`       | `'left' \| 'center' \| 'right' \| 'justify'` | —       |
| `color`           | `string`                                     | —       |
| `backgroundColor` | `string`                                     | —       |
| `borderColor`     | `string`                                     | —       |
| `borderWidth`     | `number`                                     | `>= 0`  |
| `borderRadius`    | `number`                                     | `>= 0`  |
| `opacity`         | `number`                                     | `0 ~ 1` |
| `objectFit`       | `'cover' \| 'contain' \| 'fill'`             | —       |

### 1.5 PublicationAsset

| 字段        | 类型                | 必填 | 约束           |
| ----------- | ------------------- | ---- | -------------- |
| `id`        | `string`            | 是   | 非空           |
| `type`      | `'image' \| 'file'` | 是   | —              |
| `name`      | `string`            | 是   | —              |
| `uri`       | `string`            | 是   | 非空           |
| `mimeType`  | `string`            | 否   | —              |
| `size`      | `number`            | 否   | `>= 0`         |
| `width`     | `number`            | 否   | `> 0`          |
| `height`    | `number`            | 否   | `> 0`          |
| `sourceRef` | `string \| null`    | 否   | 资产级来源引用 |

### 1.6 SourceReference

| 字段          | 类型                | 必填 | 说明                                      |
| ------------- | ------------------- | ---- | ----------------------------------------- |
| `id`          | `string`            | 是   | 非空                                      |
| `kind`        | `SourceKind`        | 是   | `submission` / `rag` / `asset` / `manual` |
| `title`       | `string`            | 是   | —                                         |
| `url`         | `string`            | 否   | 来源地址                                  |
| `sourceId`    | `string`            | 否   | 站点侧 id（如 RAG `chunkId`、投稿 id）    |
| `excerpt`     | `string`            | 否   | 摘录                                      |
| `reliability` | `SourceReliability` | 是   | `unverified`（投稿默认）/ `verified`      |
| `retrievedAt` | `string`            | 是   | 检索时间                                  |

### 1.7 PublicationMetadata

| 字段                | 类型                | 必填 | 说明                                                                  |
| ------------------- | ------------------- | ---- | --------------------------------------------------------------------- |
| `publicationType`   | `string`            | 是   | 非空                                                                  |
| `title`             | `string`            | 是   | —                                                                     |
| `issue`             | `string`            | 否   | 期号                                                                  |
| `date`              | `string`            | 否   | 出版日期                                                              |
| `author`            | `string`            | 否   | —                                                                     |
| `editor`            | `string`            | 否   | —                                                                     |
| `publisher`         | `string`            | 否   | —                                                                     |
| `status`            | `PublicationStatus` | 是   | `draft` / `review` / `approved` / `published` / `unpublished`         |
| `version`           | `number`            | 是   | 整数，`>= 1`                                                          |
| `publishedPostId`   | `number`            | 否   | 正整数；站点侧已发布记录 id（xuanjian.top `posts.id`），用于重发/下架 |
| `publishedAt`       | `string`            | 否   | —                                                                     |
| `publishedImageUrl` | `string`            | 否   | 站点 CDN 上的整版 PNG 地址                                            |
| `createdAt`         | `string`            | 是   | —                                                                     |
| `updatedAt`         | `string`            | 是   | —                                                                     |

### 1.8 AgentState

| 字段          | 类型          | 必填 | 说明                    |
| ------------- | ------------- | ---- | ----------------------- |
| `status`      | `AgentStatus` | 是   | 见第四节                |
| `runId`       | `string`      | 否   | 当前 Run id             |
| `currentStep` | `string`      | 否   | 当前步骤说明            |
| `plan`        | `string[]`    | 否   | Agent 自规划的 SOP 步骤 |
| `updatedAt`   | `string`      | 是   | —                       |

### 1.9 History / Snapshot / CheckResult

| 类型              | 字段                                                                                                                                   | 说明                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `ProjectSnapshot` | `pageId: string`、`elements: PublicationElement[]`、`regions: PublicationRegion[]`、`pages?: PublicationPage[]`                        | 元素 / 区域类变更只快照所属页面；页面结构变更额外记录整份 `pages`，供 undo / redo 还原结构 |
| `HistoryEntry`    | `id`、`at`、`source: HistorySource`、`label`、`before: ProjectSnapshot`、`after: ProjectSnapshot`                                      | `id` 由 `createId('hist')` 生成                                                            |
| `ProjectHistory`  | `entries: HistoryEntry[]`、`cursor: number`                                                                                            | `cursor` 为整数且 `>= -1`；`-1` 表示初始状态                                               |
| `CheckResult`     | `id`、`kind: string`、`severity: CheckSeverity`、`source: CheckSource`、`message`、`pageId?`、`elementIds?`、`regionIds?`、`createdAt` | `pageId` 标记结果所属页面；`elementIds` / `regionIds` 仅在非空时写入                       |

枚举：

| 枚举                | 取值                                                          |
| ------------------- | ------------------------------------------------------------- |
| `HistorySource`     | `manual` / `agent` / `agent_batch`                            |
| `CheckSeverity`     | `error` / `warning` / `info`                                  |
| `CheckSource`       | `programmatic` / `vision`                                     |
| `SourceKind`        | `submission` / `rag` / `asset` / `manual`                     |
| `SourceReliability` | `unverified` / `verified`                                     |
| `PublicationStatus` | `draft` / `review` / `approved` / `published` / `unpublished` |

---

## 二、RegionType 语义与 Agent 权限

| 类型              | 语义                                 | Agent（`agent` / `agent_batch`）可做什么                                                                   | 人工（`manual`） |
| ----------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------- |
| `agent_workspace` | Agent 的可写工作区                   | 区域未锁定时：可新建 / 修改 / 删除该区域；可在区域内新建、修改、移动、缩放、旋转、删除、编组**未锁定**元素 | 全部允许         |
| `static`          | 静态底图内容（报头、底纹、固定版式） | 一律拒绝：`区域「X」为静态底图内容，Agent 不得修改`                                                        | 全部允许         |
| `program_field`   | 由程序自动填充（页码、日期、期号等） | 一律拒绝：`区域「X」由程序自动填充，Agent 不得修改`                                                        | 全部允许         |
| `human_locked`    | 人工锁定区域                         | 一律拒绝：`区域「X」为人工锁定区域，Agent 无权修改`                                                        | 全部允许         |

补充规则：

- 任何 `locked: true` 的区域（无论 `type`）Agent 都不得写入，理由为 `区域「X」已锁定`。
- 空间不足时 Agent 不能自行扩区或改区，必须发请求进入 Timeline 等待人工允许（见 [architecture.md](./architecture.md) 第五、七节）。
- 写入边界只看 `regionId`，不做几何判定；几何越界由 [layout-engine.md](./layout-engine.md) 的检查负责。

---

## 三、ElementType 与 AgentStatus

### 3.1 ElementType

| 类型          | 用途                             | layout-engine 中的特殊处理                           |
| ------------- | -------------------------------- | ---------------------------------------------------- |
| `Text`        | 纯文本                           | 参与 `text_overflow`                                 |
| `RichText`    | 富文本（Tiptap 产出）            | 参与 `text_overflow`                                 |
| `Image`       | 图片，`content` 为资产 id 或 URI | 参与 `missing_asset` / `broken_image`                |
| `Shape`       | 形状                             | —                                                    |
| `Divider`     | 装饰性分隔线                     | `element_collision` 中被排除                         |
| `Group`       | 编组，`children` 存子元素 id     | 与其子元素之间不算碰撞                               |
| `Caption`     | 图注                             | 参与 `text_overflow`                                 |
| `PageNumber`  | 页码                             | 参与 `invalid_page_number`（`content` 必须是正整数） |
| `DateField`   | 日期字段                         | —                                                    |
| `IssueNumber` | 期号字段                         | —                                                    |

### 3.2 AgentStatus

`idle` / `planning` / `running` / `waiting_human` / `paused` / `resuming` / `completed` / `failed` / `cancelled`

---

## 四、`.xpress` 文件封装与校验

文件是 UTF-8 JSON，外层封装固定四个字段：

```json
{
  "format": "northland-pressroom/xpress",
  "version": 2,
  "savedAt": "2026-12-05T00:00:00.000Z",
  "project": { "id": "proj_...", "...": "PublicationProject" }
}
```

| 函数                                            | 签名                                   | 说明                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createEmptyProject(input: CreateProjectInput)` | → `PublicationProject`                 | `input` = `{ publicationType, title, issue?, canvas?, pageCount? }`；`canvas` 缺省用 `DEFAULT_CANVAS`，`pageCount` 缺省 1；页面 id 为 `page_1`…`page_n`、名称为 `第 N 页`；`metadata.status = 'draft'`、`metadata.version = 1`、`agentState.status = 'idle'`、`history = { entries: [], cursor: -1 }` |
| `createEmptyPage(canvas, name, id?)`            | → `PublicationPage`                    | 空白页；`id` 缺省 `createId('page')`                                                                                                                                                                                                                                                                  |
| `getPage(project, pageId?)`                     | → `PublicationPage \| undefined`       | `pageId` 缺省第一页                                                                                                                                                                                                                                                                                   |
| `validateProject(project: unknown)`             | → `Result<PublicationProject, string>` | `publicationProjectSchema.safeParse`（`pages` 至少一页）；失败时错误为 `path: message`，多条以 `; ` 连接                                                                                                                                                                                              |
| `serializeProject(project)`                     | → `string`                             | `JSON.stringify(封装, null, 2)`，`version: 2`、`savedAt` 取 `nowIso()`；原子写入由调用方负责（见 [api.md](./api.md)）                                                                                                                                                                                 |
| `parseProject(text: string)`                    | → `Result<PublicationProject, string>` | 先 `JSON.parse`（失败报 `不是合法 JSON：…`）；`version: 2` 走 `xpressFileSchema`；`version: 1` 走 `legacyXpressFileSchema` 并迁移                                                                                                                                                                     |
| `migrateLegacyProject(legacy)`                  | → `PublicationProject`                 | version 1 → version 2：顶层 `canvas` / `background` / `regions` / `elements` 包进唯一一页（`id: 'page_1'`、`name: '第 1 页'`），历史快照补上 `pageId`                                                                                                                                                 |

`Result` 来自 `@pressroom/shared`：`{ ok: true; value: T } | { ok: false; error: E }`。

注意：`zod` 对象默认丢弃未声明字段，因此 `validateProject` / `parseProject` 的返回值不包含 schema 之外的字段——新增字段必须同时改 `types.ts` 与 `schema.ts`。

---

## 五、结构化操作（operations）

所有版面修改都通过这些函数进入项目，Agent 与人工共用同一套 API；函数不修改传入的 `project`（快照用 `structuredClone`），返回新的项目对象。

### 5.1 OperationResult

```ts
interface OperationResult {
  project: PublicationProject
  changed: boolean
  reason?: string // changed === false 时的拒绝原因
}
```

`changed === false` 时 `project` 原样返回、不写 history；调用方必须检查 `changed` 与 `reason`，不得静默吞掉拒绝原因。

### 5.2 函数一览

元素 / 区域类操作都带**可选的末尾 `pageId`**，缺省作用于第一页；页面不存在时返回 `页面 X 不存在`（缺省且项目没有页面时返回 `项目没有页面`）。

| 函数              | 签名                                                                        | 说明                                                                                                                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `addRegion`       | `(project, region: PublicationRegion, source, pageId?)` → `OperationResult` | Agent 只能新建未锁定的 `agent_workspace` 区域；label：`新建区域「name」`                                                                                                                                                    |
| `updateRegion`    | `(project, regionId, patch, source, pageId?)`                               | 区域不存在返回 `区域 X 不存在`；label：`修改区域「name」`                                                                                                                                                                   |
| `deleteRegion`    | `(project, regionId, source, pageId?)`                                      | 区域内仍有元素时一律拒绝（对 `manual` 也生效）：`区域内仍有元素，请先移除或迁移元素`；label：`删除区域「name」`                                                                                                             |
| `addElement`      | `(project, element: PublicationElement, source, pageId?)`                   | label：`新建 {type} 元素`                                                                                                                                                                                                   |
| `updateElement`   | `(project, elementId, patch, source, pageId?)`                              | 元素不存在返回 `元素 X 不存在`；label：`修改 {type} 元素`                                                                                                                                                                   |
| `moveElement`     | `(project, elementId, x, y, source, pageId?)`                               | 若为 `Group`，其 `children` 按同一位移 `(dx, dy)` 一起移动；label：`移动 {type} 元素`                                                                                                                                       |
| `resizeElement`   | `(project, elementId, width, height, source, pageId?)`                      | `width <= 0` 或 `height <= 0` 返回 `宽高必须大于 0`；其余转交 `updateElement`                                                                                                                                               |
| `rotateElement`   | `(project, elementId, rotation, source, pageId?)`                           | 转交 `updateElement`                                                                                                                                                                                                        |
| `deleteElement`   | `(project, elementId, source, pageId?)`                                     | 连同 `children` 一起删除，并从其他元素的 `children` 中剔除被删 id；label：`删除 {type} 元素`                                                                                                                                |
| `groupElements`   | `(project, elementIds: string[], source, pageId?)`                          | 少于 2 个返回 `至少需要两个元素才能编组`；新 `Group` 取成员包围盒、`zIndex = max + 1`、`regionId = members[0].regionId`、`sourceRef = null`、`locked = false`；Agent 要求**每个成员**都通过边界检查；label：`编组 N 个元素` |
| `ungroupElements` | `(project, groupId, source, pageId?)`                                       | 目标不存在或不是 `Group` 返回 `编组 X 不存在`；只删除 Group 元素、保留子元素；Agent 只检查 Group 元素自身；label：`解除编组`                                                                                                |
| `addPage`         | `(project, page?: PageDraft, source?)`                                      | `PageDraft = { id?, name?, canvas?, background?, regions?, elements? }`；缺省沿用最后一页画布、名称 `第 N 页`、id `createId('page')`；id 重复返回 `页面 X 已存在`；label：`新建页面「name」`                                |
| `duplicatePage`   | `(project, pageId, source?)`                                                | 复制页插到原页之后；区域与元素全部换新 id，并同步 `regionId` / `children` 引用；label：`复制页面「name」`                                                                                                                   |
| `deletePage`      | `(project, pageId, source?)`                                                | 只剩一页时拒绝：`至少保留一页，不能删除最后一页`；label：`删除页面「name」`                                                                                                                                                 |
| `renamePage`      | `(project, pageId, name, source?)`                                          | 空名称返回 `页面名称不能为空`，未变化返回 `页面名称没有变化`；label：`重命名页面「A」为「B」`                                                                                                                               |
| `movePage`        | `(project, pageId, index, source?)`                                         | `index` 夹到 `[0, pages.length - 1]`；位置不变返回 `页面已在目标位置`；label：`移动页面「name」`                                                                                                                            |
| `canUndo`         | `(project)` → `boolean`                                                     | `history.cursor >= 0`                                                                                                                                                                                                       |
| `canRedo`         | `(project)` → `boolean`                                                     | `history.cursor < history.entries.length - 1`                                                                                                                                                                               |
| `undo`            | `(project)` → `OperationResult`                                             | 无可撤销时返回 `没有可撤销的操作`                                                                                                                                                                                           |
| `redo`            | `(project)` → `OperationResult`                                             | 无可重做时返回 `没有可重做的操作`                                                                                                                                                                                           |

### 5.3 source 与 history

- `source: HistorySource` = `manual` / `agent` / `agent_batch`。`agent` 与 `agent_batch` 视为 Agent 来源（`isAgent()`），受写入边界约束；`manual` 不受约束。
- 每次成功修改写入一条 `HistoryEntry`：`{ id: createId('hist'), at: nowIso(), source, label, before, after }`。元素 / 区域类变更的 `before` / `after` 是**该页** `elements` + `regions` 的深拷贝并带 `pageId`；页面结构变更的快照额外带 `pages`（整份页面列表）。
- 提交时先截断 redo 分支：`entries = entries.slice(0, cursor + 1)`，再 push 新条目，`cursor = entries.length - 1`，并刷新 `project.updatedAt`。
- `history.cursor` 指向**最后一次已应用的条目**；`-1` 表示初始状态。
- `undo`：恢复 `entries[cursor].before`，`cursor - 1`；`redo`：恢复 `entries[cursor + 1].after`，`cursor + 1`。快照带 `pages` 时还原整份页面结构，否则只还原 `pageId` 那一页的 `elements` / `regions`。两者都刷新 `updatedAt`，**不新增** history 条目，也没有 `source` 参数，因此不经过 Agent 边界检查——Undo Agent Changes 由 UI 层决定何时调用。
- 历史覆盖每页的 `elements` / `regions` 与页面结构；`assets` / `metadata` / `sourceRefs` / `checks` / `agentState` 的变更不进入 history。

### 5.4 页面结构属于人工权限

`addPage` / `duplicatePage` / `deletePage` / `renamePage` / `movePage` 的 `source` 缺省为 `manual`；Agent 来源（`agent` / `agent_batch`）一律拒绝，理由固定为 `页面结构属于人工权限，Agent 不得新增、复制、删除、移动或重命名页面`，且不写 history。

### 5.5 阻止 Agent 写入的精确规则

`agentBlockReason(page, element, region)` 返回拒绝原因，`null` 表示允许。判定顺序：

区域维度（`addRegion` / `updateRegion` / `deleteRegion`，以及元素归属区域的递归判定）：

| 顺序 | 条件                                | 拒绝原因                                       |
| ---- | ----------------------------------- | ---------------------------------------------- |
| 1    | `region.locked === true`            | `区域「{name}」已锁定`                         |
| 2    | `region.type === 'static'`          | `区域「{name}」为静态底图内容，Agent 不得修改` |
| 3    | `region.type === 'human_locked'`    | `区域「{name}」为人工锁定区域，Agent 无权修改` |
| 4    | `region.type === 'program_field'`   | `区域「{name}」由程序自动填充，Agent 不得修改` |
| 5    | `region.type !== 'agent_workspace'` | `区域「{name}」不是 Agent 工作区`              |

元素维度（`addElement` / `updateElement` / `moveElement` / `deleteElement` / `groupElements` 成员 / `ungroupElements` 的 Group）：

| 顺序 | 条件                         | 拒绝原因                                                  |
| ---- | ---------------------------- | --------------------------------------------------------- |
| 1    | `element.locked === true`    | `元素 {id} 已锁定`                                        |
| 2    | `element.regionId` 为 `null` | `元素未归属任何区域，Agent 只能在 agent_workspace 内操作` |
| 3    | `regionId` 指向的区域不存在  | `元素 {id} 归属的区域不存在`                              |
| 4    | 归属区域命中上表任一条       | 对应区域拒绝原因                                          |

边界检查读取的是**变更前**的元素与区域状态（只看目标页）：`updateElement` 的 `patch` 若包含 `regionId` 或 `locked`，不会针对新值重新评估。几何越界、区域外溢不在此判定，由 [layout-engine.md](./layout-engine.md) 的程序化检查负责。

---

## 六、如何新增一种元素类型

1. `src/types.ts`：`ElementType` 联合类型增加新成员。
2. `src/schema.ts`：`elementTypeSchema`（`z.enum`）同步增加同一成员，否则 `validateProject` / `parseProject` 会拒绝该元素。
3. 字段只能复用 `content` / `style` / `children`；未在 schema 声明的字段会在校验时被丢弃，需要新字段就同时改 `types.ts` 与 `elementSchema`。
4. `packages/layout-engine/src/checks.ts`：确认新类型是否应进入 `TEXT_ELEMENT_TYPES`（`text_overflow`）、`missing_asset` / `broken_image`（当前仅 `Image`）、`invalid_page_number`（当前仅 `PageNumber`）、`element_collision` 的排除名单（当前为 `Divider` 与 Group 父子对）。
5. 若 Agent 需要创建该类型，在 `packages/agent-tools` 增加结构化工具，工具内部只能调用本包 `operations`（并把 `page_id` 透传成 `pageId`），不得直接改 `project.pages[].elements`。
6. 更新本文档第三节表格与 [layout-engine.md](./layout-engine.md) 的检查表，并补单元测试（`operations.test.ts` / `checks.test.ts`）。
