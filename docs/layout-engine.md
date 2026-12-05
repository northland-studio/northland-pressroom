# Layout Engine

> 包：`@pressroom/layout-engine`（`packages/layout-engine`）
> 入口：`src/index.ts`，导出 `geometry` 与 `checks`
> 依赖：`@pressroom/publication-schema`（类型）、`@pressroom/shared`（`createId` / `nowIso` / `isNonEmptyString`）
> 数据模型见 [publication-schema.md](./publication-schema.md)；本包当前只实现几何工具与程序化检查，布局计划（layout plan）尚未实现

---

## 一、几何工具（`src/geometry.ts`）

```ts
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export function toBox(target: { x: number; y: number; width: number; height: number }): Box
export function right(box: Box): number
export function bottom(box: Box): number
export function contains(outer: Box, inner: Box): boolean
export function intersects(a: Box, b: Box): boolean
export function intersectionArea(a: Box, b: Box): number
export function elementRegion(
  element: PublicationElement,
  regions: PublicationRegion[]
): PublicationRegion | null
```

| 函数               | 语义                                                                           |
| ------------------ | ------------------------------------------------------------------------------ |
| `toBox`            | 从元素 / 区域 / 画布取出 `{ x, y, width, height }`                             |
| `right` / `bottom` | `x + width` / `y + height`                                                     |
| `contains`         | `inner` 是否**完全**落在 `outer` 内（贴边算包含）                              |
| `intersects`       | 两框是否严格相交（贴边不算相交）                                               |
| `intersectionArea` | 重叠面积；无重叠返回 `0`                                                       |
| `elementRegion`    | 只按 `element.regionId` 在 `regions` 中查找，找不到返回 `null`（不做几何判定） |

---

## 二、程序化检查 API（`src/checks.ts`）

```ts
export type ProgrammaticCheckKind =
  | 'bounds'
  | 'overflow'
  | 'region_boundary'
  | 'element_collision'
  | 'locked_region_violation'
  | 'missing_asset'
  | 'broken_image'
  | 'text_overflow'
  | 'empty_required_region'
  | 'invalid_source_reference'
  | 'missing_metadata'
  | 'invalid_page_number'

/** 检查目标：整个项目（取第一页 + 项目级数据）或单个页面 */
export type CheckTarget = PublicationProject | PublicationPage

export type ProgrammaticCheck = (target: CheckTarget) => CheckResult[]

export const PROGRAMMATIC_CHECKS: readonly ProgrammaticCheck[] // 上表顺序的 12 个函数

export function runProgrammaticChecks(project: PublicationProject): CheckResult[]
```

单个检查函数（全部导出，签名一致）：

| 函数                          | 产出 `kind`                |
| ----------------------------- | -------------------------- |
| `checkBounds`                 | `bounds`                   |
| `checkOverflow`               | `overflow`                 |
| `checkRegionBoundary`         | `region_boundary`          |
| `checkElementCollision`       | `element_collision`        |
| `checkLockedRegionViolation`  | `locked_region_violation`  |
| `checkMissingAsset`           | `missing_asset`            |
| `checkBrokenImage`            | `broken_image`             |
| `checkTextOverflow`           | `text_overflow`            |
| `checkEmptyRequiredRegion`    | `empty_required_region`    |
| `checkInvalidSourceReference` | `invalid_source_reference` |
| `checkMissingMetadata`        | `missing_metadata`         |
| `checkInvalidPageNumber`      | `invalid_page_number`      |

**多页语义**：

- 每个检查函数都接受项目或单个页面。传入项目时取第一页并带上项目级数据（`assets` / `sourceRefs` / `metadata` / `issue`）；只传页面时 `assets` 视为空，且 `invalid_source_reference` 与 `missing_metadata` 直接返回 `[]`（来源引用与元数据是项目级数据，缺了无法判定）。
- `runProgrammaticChecks(project)` 对 `project.pages` **每一页各跑一遍 12 类检查**，结果按页面顺序拼接、页内按 `kind` → `elementIds[0]` → `regionIds[0]` → `message` 字典序稳定排序。
- 每条 `CheckResult` 由 `createCheck()` 构造：`id = createId('chk')`、`source = 'programmatic'`、`pageId = page.id`、`createdAt = nowIso()`；`elementIds` / `regionIds` 仅在非空时写入。

---

## 三、12 类检查

| #   | `kind`                     | severity         | 触发条件                                                                                                                                                                     | 作用范围        |
| --- | -------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1   | `bounds`                   | `error`          | 元素未完全落在该页画布框 `(0, 0, canvas.width, canvas.height)` 内；message 给出各方向溢出像素                                                                                | 仅可见元素      |
| 2   | `overflow`                 | `error`          | 元素有归属区域（按 `regionId` 查到）且未完全落在该区域内；无归属区域的元素跳过                                                                                               | 仅可见元素      |
| 3   | `region_boundary`          | `error`          | `element.regionId !== null` 且该 id 不在**同一页**的 `regions` 中                                                                                                            | 全部元素        |
| 4   | `element_collision`        | `error`          | 同页两个可见元素重叠面积 `> COLLISION_AREA_TOLERANCE`（4 px²）；Group 与其子元素对、任意一方为 `Divider` 的对被排除；`elementIds` 升序排列                                   | 仅可见元素      |
| 5   | `locked_region_violation`  | `error`          | 未锁定（`locked === false`）的可见元素占据受保护区域（`locked` / `static` / `human_locked`）                                                                                 | 仅可见元素      |
| 6   | `missing_asset`            | `error`          | `Image` 元素 `content` 为空；或 `content` 形如资产 id（`/^[A-Za-z0-9_-]+$/`）但不在 `project.assets` 中                                                                      | 全部元素        |
| 7   | `broken_image`             | `error`          | `Image` 元素 `content` 非空、不是资产 id 形态、且不是可用的图片引用（`http://` / `https://` / `data:image/` / `file://` 前缀，或去掉 `?`/`#` 后以图片扩展名结尾）            | 全部元素        |
| 8   | `text_overflow`            | `warning`        | `Text` / `RichText` / `Caption` 可见元素非空文本，估算高度 − 框高 `> TEXT_OVERFLOW_TOLERANCE`（4 px）                                                                        | 仅可见元素      |
| 9   | `empty_required_region`    | `warning`        | `agent_workspace` 区域内没有任何可见元素占据                                                                                                                                 | 区域级          |
| 10  | `invalid_source_reference` | `error` / `info` | 元素 `sourceRef` 指向不存在的 `sourceRefs[].id` → `error`；`sourceRefs` 中未被任何元素或资产引用 → `info`                                                                    | 全部元素 + 资产 |
| 11  | `missing_metadata`         | `warning`        | `metadata.publicationType` 或 `metadata.title` 为空；`project.issue` 已定义但 `metadata.issue` 为空；`metadata.status` 不在 `draft/review/approved/published/unpublished` 内 | 项目级          |
| 12  | `invalid_page_number`      | `error`          | `PageNumber` 元素 `content` 不匹配 `/^[1-9]\d*$/`（必须正整数）                                                                                                              | 全部元素        |

区域与元素都按页隔离：跨页的 `regionId` 视为悬空（`region_boundary`），跨页元素之间不做碰撞判定。`missing_metadata` 属于项目级检查，会在每一页各产出一条带 `pageId` 的结果。

可用的图片扩展名（`IMAGE_EXTENSIONS`）：`.png` `.jpg` `.jpeg` `.gif` `.webp` `.bmp` `.svg` `.avif` `.tif` `.tiff`。

---

## 四、设计取舍

- **只对可见元素做几何/渲染类检查**：`bounds` / `overflow` / `element_collision` / `locked_region_violation` / `text_overflow` 只遍历 `visible === true` 的元素，因为隐藏元素不参与渲染。引用与内容类检查（`region_boundary` / `missing_asset` / `broken_image` / `invalid_page_number` / `invalid_source_reference`）对全部元素生效，避免隐藏元素里的坏引用被漏掉。
- **资产 id 与 URI 分开处理**：`ASSET_ID_PATTERN = /^[A-Za-z0-9_-]+$/`（`createId('asset_…')` 天然满足）。形如 id 的 `content` 视为资产引用，必须能在 `project.assets` 中找到，否则报 `missing_asset`；其余内容交给 `broken_image` 只做形态判断。空内容只由 `missing_asset` 报告，`broken_image` 跳过，避免重复。
- **图片引用只做形态判断，不发请求**：`isPlausibleImageReference()` 只看前缀与扩展名，不访问网络、不读文件、不解码图片。图片是否真的可加载由渲染与视觉检查负责。
- **碰撞排除项**：Group 与其 `children` 之间的天然重叠不算碰撞；`Divider` 是装饰性分隔线，允许压在内容之上；重叠面积 `≤ 4 px²` 视为贴边，不算碰撞。
- **区域归属按 `regionId` 或几何相交**：`occupiesRegion(element, region) = element.regionId === region.id || intersects(toBox(region), toBox(element))`，用于 `locked_region_violation` 与 `empty_required_region`，因此"没写 `regionId` 但压在区域上"的元素也会被捕获。注意这与 [publication-schema.md](./publication-schema.md) 中 Agent 写入边界（只按 `regionId` 判定）口径不同：写入放行不代表检查通过。
- **文本溢出是启发式估算**：`estimateTextHeight()` 取 `style.fontSize ?? 16`、`style.lineHeight ?? 1.5`、字宽系数 `CHAR_WIDTH_RATIO = 1`（中文出版场景按全角字符 1em 估算），`advance = fontSize * 1 + (letterSpacing ?? 0)`，每行字数 `max(1, floor(width / advance))`，按 `\n` 分段、每段至少 1 行，总高度 `lines * fontSize * lineHeight`。超出框高超过 4 px 才报 `warning`。真实排版以渲染结果为准。
- **纯函数**：所有检查不修改传入的 `project` / `page`（`checks.test.ts` 断言序列化前后一致），不写文件、不读文件、不访问网络、不读取渲染产物。
- **按页隔离**：区域与元素都在页面内解析，跨页引用不会被误判为同一页的内容；`CheckResult.pageId` 让 UI 与 Agent 能把问题定位回具体页面。

---

## 五、与视觉检查的边界

程序化检查与视觉检查**严格分离**：

- 本包只产出 `source: 'programmatic'` 的 `CheckResult`，只依据结构化数据判定，**不执行任何网络 I/O、不读取渲染结果**。
- 视觉检查（`source: 'vision'`）必须基于 Render Engine 真实渲染出的 PNG，由模型判断；流程为 `Layout State → Programmatic Check → Render PNG → Vision Model → Visual Feedback → Agent Revision → Render Again`（见 [architecture.md](./architecture.md) 第十节）。
- 两者共用 `CheckResult` 结构（`kind` / `severity` / `source` / `elementIds` / `regionIds`），由 `source` 字段区分；程序化检查的 12 个 `kind` 不覆盖视觉问题（如配色、层级观感、图文协调）。
