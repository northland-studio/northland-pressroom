/**
 * 程序化检查（REQUIRE 第 23 节）。
 *
 * 与视觉检查严格分离：这里只做能由结构化数据判定的检查，不做任何 I/O、
 * 不访问网络、不读取渲染结果。所有函数都是纯函数，不修改传入的 project。
 *
 * 多页：每个检查函数接受项目或单个页面。项目级数据（assets / sourceRefs / metadata）
 * 只有在传入项目时才可用；直接传入页面时，来源引用与元数据类检查跳过。
 * `runProgrammaticChecks(project)` 对每一页各跑一遍 14 类检查，结果带 `pageId`。
 *
 * 约定：
 * - 几何/渲染类检查（bounds / overflow / element_collision / locked_region_violation /
 *   text_overflow）只检查可见元素，隐藏元素不参与渲染。
 * - 引用与内容类检查（region_boundary / missing_asset / broken_image /
 *   invalid_page_number / invalid_source_reference）对所有元素生效。
 */

import type {
  CheckResult,
  CheckSeverity,
  ElementType,
  PublicationAsset,
  PublicationElement,
  PublicationMetadata,
  PublicationPage,
  PublicationProject,
  PublicationRegion,
  SourceReference
} from '@pressroom/publication-schema'
import { createId, isNonEmptyString, nowIso } from '@pressroom/shared'
import {
  bottom,
  contains,
  elementRegion,
  intersectionArea,
  intersects,
  right,
  toBox
} from './geometry'
import type { Box } from './geometry'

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
  | 'text_too_small'
  | 'sparse_region'

/** 检查目标：整个项目（取第一页 + 项目级数据）或单个页面 */
export type CheckTarget = PublicationProject | PublicationPage

export type ProgrammaticCheck = (target: CheckTarget) => CheckResult[]

interface CheckContext {
  page: PublicationPage
  assets: PublicationAsset[]
  /** 传入页面时为 null：来源引用是项目级数据，无法判定 */
  sourceRefs: SourceReference[] | null
  metadata: PublicationMetadata | null
  issue: string | undefined
}

type PageCheck = (context: CheckContext) => CheckResult[]

/** 碰撞容差：重叠面积小于等于该值视为贴边，不算碰撞 */
const COLLISION_AREA_TOLERANCE = 4
/** 文本溢出容差：估算高度超出框高不足该值不报告 */
const TEXT_OVERFLOW_TOLERANCE = 4
const DEFAULT_FONT_SIZE = 16
const DEFAULT_LINE_HEIGHT = 1.5
/** 字宽系数：中文出版场景按全角字符估算，每个字约占 1em */
const CHAR_WIDTH_RATIO = 1

const TEXT_ELEMENT_TYPES: readonly ElementType[] = ['Text', 'RichText', 'Caption']

/** 会渲染出文字的元素类型（程序字段同样按字号判定） */
const SIZED_TEXT_ELEMENT_TYPES: readonly ElementType[] = [
  'Text',
  'RichText',
  'Caption',
  'PageNumber',
  'DateField',
  'IssueNumber'
]

/** 最小字号 = 画布宽度 ÷ 该系数（2480px 画布约 31px），低于它印出来基本看不清 */
const MIN_FONT_SIZE_DIVISOR = 80
/** Agent 工作区的最低填充率：元素覆盖面积占比低于它视为「太空旷」 */
const MIN_REGION_FILL_RATIO = 0.25

const IMAGE_EXTENSIONS: readonly string[] = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.avif',
  '.tif',
  '.tiff'
]

const VALID_STATUSES: readonly string[] = [
  'draft',
  'review',
  'approved',
  'published',
  'unpublished'
]

/** createId 生成的资产 id 形如 asset_xxx：只有字母数字下划线连字符 */
const ASSET_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/

const EMPTY_PAGE: PublicationPage = {
  id: 'page_empty',
  name: '',
  canvas: { width: 0, height: 0, unit: 'px' },
  regions: [],
  elements: []
}

interface CheckInit {
  kind: ProgrammaticCheckKind
  severity: CheckSeverity
  message: string
  elementIds?: string[]
  regionIds?: string[]
}

function createCheck(pageId: string, init: CheckInit): CheckResult {
  const check: CheckResult = {
    id: createId('chk'),
    kind: init.kind,
    severity: init.severity,
    source: 'programmatic',
    message: init.message,
    pageId,
    createdAt: nowIso()
  }
  if (init.elementIds && init.elementIds.length > 0) check.elementIds = init.elementIds
  if (init.regionIds && init.regionIds.length > 0) check.regionIds = init.regionIds
  return check
}

function isProject(target: CheckTarget): target is PublicationProject {
  return 'pages' in target
}

function contextOf(target: CheckTarget): CheckContext {
  if (isProject(target)) {
    return {
      page: target.pages[0] ?? EMPTY_PAGE,
      assets: target.assets,
      sourceRefs: target.sourceRefs,
      metadata: target.metadata,
      issue: target.issue
    }
  }
  return { page: target, assets: [], sourceRefs: null, metadata: null, issue: undefined }
}

function label(element: PublicationElement): string {
  return `元素 ${element.id}（${element.type}）`
}

function visibleElements(page: PublicationPage): PublicationElement[] {
  return page.elements.filter((element) => element.visible)
}

function canvasBox(page: PublicationPage): Box {
  return { x: 0, y: 0, width: page.canvas.width, height: page.canvas.height }
}

/** inner 相对 outer 的溢出描述（仅返回大于 0 的方向） */
function overflowDirections(inner: Box, outer: Box): string[] {
  const parts: string[] = []
  const left = outer.x - inner.x
  const top = outer.y - inner.y
  const rightOver = right(inner) - right(outer)
  const bottomOver = bottom(inner) - bottom(outer)
  if (left > 0) parts.push(`左侧溢出 ${Math.round(left)}px`)
  if (top > 0) parts.push(`上方溢出 ${Math.round(top)}px`)
  if (rightOver > 0) parts.push(`右侧溢出 ${Math.round(rightOver)}px`)
  if (bottomOver > 0) parts.push(`下方溢出 ${Math.round(bottomOver)}px`)
  return parts
}

/** 元素是否占据该区域：按归属关系或几何相交判定 */
function occupiesRegion(element: PublicationElement, region: PublicationRegion): boolean {
  return element.regionId === region.id || intersects(toBox(region), toBox(element))
}

function isProtectedRegion(region: PublicationRegion): boolean {
  return region.locked || region.type === 'static' || region.type === 'human_locked'
}

function isGroupPair(a: PublicationElement, b: PublicationElement): boolean {
  if (a.type === 'Group' && (a.children ?? []).includes(b.id)) return true
  if (b.type === 'Group' && (b.children ?? []).includes(a.id)) return true
  return false
}

function looksLikeAssetId(content: string): boolean {
  return ASSET_ID_PATTERN.test(content.trim())
}

/**
 * 只做形态判断，不发起任何网络或文件请求。
 * 自定义协议（asset:// 之类）一律判为不可用：渲染进程 CSP 会拒绝加载，插进去就是空白图。
 */
function isPlausibleImageReference(content: string): boolean {
  const value = content.trim().toLowerCase()
  if (value.length === 0) return false
  // 协议名至少两个字符，避免把 Windows 盘符（C:\...）当成协议
  if (/^[a-z][a-z0-9+.-]+:/.test(value)) {
    return (
      value.startsWith('http://') ||
      value.startsWith('https://') ||
      value.startsWith('data:image/') ||
      value.startsWith('file://')
    )
  }
  const path = value.split(/[?#]/)[0] ?? ''
  return IMAGE_EXTENSIONS.some((extension) => path.endsWith(extension))
}

/** 确定性文本高度估算：按宽度与字号推算每行字数，再乘行高 */
function estimateTextHeight(element: PublicationElement): number {
  const fontSize = element.style.fontSize ?? DEFAULT_FONT_SIZE
  const lineHeight = element.style.lineHeight ?? DEFAULT_LINE_HEIGHT
  const advance = fontSize * CHAR_WIDTH_RATIO + (element.style.letterSpacing ?? 0)
  const charsPerLine = Math.max(1, Math.floor(element.width / advance))
  const lines = element.content
    .split('\n')
    .reduce(
      (total, paragraph) => total + Math.max(1, Math.ceil(paragraph.length / charsPerLine)),
      0
    )
  return lines * fontSize * lineHeight
}

// ------------------------------------------------------------------ 1 bounds

const checkBoundsOnPage: PageCheck = ({ page }) => {
  const canvas = canvasBox(page)
  const results: CheckResult[] = []
  for (const element of visibleElements(page)) {
    const box = toBox(element)
    if (contains(canvas, box)) continue
    const parts = overflowDirections(box, canvas)
    results.push(
      createCheck(page.id, {
        kind: 'bounds',
        severity: 'error',
        message: `${label(element)}超出画布边界：${parts.join('、')}`,
        elementIds: [element.id]
      })
    )
  }
  return results
}

// ---------------------------------------------------------------- 2 overflow

const checkOverflowOnPage: PageCheck = ({ page }) => {
  const results: CheckResult[] = []
  for (const element of visibleElements(page)) {
    const region = elementRegion(element, page.regions)
    if (!region) continue
    const box = toBox(element)
    const regionBox = toBox(region)
    if (contains(regionBox, box)) continue
    const parts = overflowDirections(box, regionBox)
    results.push(
      createCheck(page.id, {
        kind: 'overflow',
        severity: 'error',
        message: `${label(element)}超出所属区域「${region.name}」：${parts.join('、')}`,
        elementIds: [element.id],
        regionIds: [region.id]
      })
    )
  }
  return results
}

// ---------------------------------------------------------- 3 region_boundary

const checkRegionBoundaryOnPage: PageCheck = ({ page }) => {
  const regionIds = new Set(page.regions.map((region) => region.id))
  const results: CheckResult[] = []
  for (const element of page.elements) {
    if (element.regionId === null || regionIds.has(element.regionId)) continue
    results.push(
      createCheck(page.id, {
        kind: 'region_boundary',
        severity: 'error',
        message: `${label(element)}归属的区域 ${element.regionId} 不存在`,
        elementIds: [element.id],
        regionIds: [element.regionId]
      })
    )
  }
  return results
}

// ------------------------------------------------------- 4 element_collision

const checkElementCollisionOnPage: PageCheck = ({ page }) => {
  const elements = visibleElements(page)
  const results: CheckResult[] = []
  for (const [index, a] of elements.entries()) {
    for (const b of elements.slice(index + 1)) {
      // 编组与其子元素天然重叠，不算碰撞
      if (isGroupPair(a, b)) continue
      // Divider 是装饰性分隔线，允许压在内容之上
      if (a.type === 'Divider' || b.type === 'Divider') continue
      const area = intersectionArea(toBox(a), toBox(b))
      if (area <= COLLISION_AREA_TOLERANCE) continue
      const elementIds = [a.id, b.id].sort()
      results.push(
        createCheck(page.id, {
          kind: 'element_collision',
          severity: 'error',
          message: `${label(a)}与${label(b)}重叠约 ${Math.round(area)}px²`,
          elementIds
        })
      )
    }
  }
  return results
}

// ------------------------------------------------ 5 locked_region_violation

const checkLockedRegionViolationOnPage: PageCheck = ({ page }) => {
  const protectedRegions = page.regions.filter(isProtectedRegion)
  const results: CheckResult[] = []
  for (const element of visibleElements(page)) {
    if (element.locked) continue
    const hit = protectedRegions.filter((region) => occupiesRegion(element, region))
    if (hit.length === 0) continue
    const names = hit.map((region) => `「${region.name}」`).join('、')
    results.push(
      createCheck(page.id, {
        kind: 'locked_region_violation',
        severity: 'error',
        message: `${label(element)}位于受保护区域${names}内且未锁定，Agent 不应修改该内容`,
        elementIds: [element.id],
        regionIds: hit.map((region) => region.id)
      })
    )
  }
  return results
}

// ------------------------------------------------------------ 6 missing_asset

const checkMissingAssetOnPage: PageCheck = ({ page, assets }) => {
  const assetIds = new Set(assets.map((asset) => asset.id))
  const results: CheckResult[] = []
  for (const element of page.elements) {
    if (element.type !== 'Image') continue
    const content = element.content.trim()
    if (content.length === 0) {
      results.push(
        createCheck(page.id, {
          kind: 'missing_asset',
          severity: 'error',
          message: `${label(element)}未指定图片资源`,
          elementIds: [element.id]
        })
      )
      continue
    }
    // 形如资产 id 的内容视为资产引用，必须能在 project.assets 中找到
    if (looksLikeAssetId(content) && !assetIds.has(content)) {
      results.push(
        createCheck(page.id, {
          kind: 'missing_asset',
          severity: 'error',
          message: `${label(element)}引用的资产 ${content} 不存在`,
          elementIds: [element.id]
        })
      )
    }
  }
  return results
}

// ------------------------------------------------------------ 7 broken_image

const checkBrokenImageOnPage: PageCheck = ({ page, assets }) => {
  const assetIds = new Set(assets.map((asset) => asset.id))
  const results: CheckResult[] = []
  for (const element of page.elements) {
    if (element.type !== 'Image') continue
    const content = element.content.trim()
    if (content.length === 0) continue
    // 空内容与资产 id 引用由 missing_asset 负责，避免重复报告
    if (assetIds.has(content) || looksLikeAssetId(content)) continue
    if (isPlausibleImageReference(content)) continue
    results.push(
      createCheck(page.id, {
        kind: 'broken_image',
        severity: 'error',
        message: `${label(element)}的内容「${content}」不是可用的图片引用`,
        elementIds: [element.id]
      })
    )
  }
  return results
}

// ----------------------------------------------------------- 8 text_overflow

const checkTextOverflowOnPage: PageCheck = ({ page }) => {
  const results: CheckResult[] = []
  for (const element of visibleElements(page)) {
    if (!TEXT_ELEMENT_TYPES.includes(element.type)) continue
    if (element.content.trim().length === 0) continue
    const estimated = estimateTextHeight(element)
    if (estimated - element.height <= TEXT_OVERFLOW_TOLERANCE) continue
    results.push(
      createCheck(page.id, {
        kind: 'text_overflow',
        severity: 'warning',
        message: `${label(element)}估算高度 ${Math.round(estimated)}px 超出框高 ${element.height}px`,
        elementIds: [element.id]
      })
    )
  }
  return results
}

// -------------------------------------------------- 9 empty_required_region

const checkEmptyRequiredRegionOnPage: PageCheck = ({ page }) => {
  const elements = visibleElements(page)
  const results: CheckResult[] = []
  for (const region of page.regions) {
    if (region.type !== 'agent_workspace') continue
    if (elements.some((element) => occupiesRegion(element, region))) continue
    results.push(
      createCheck(page.id, {
        kind: 'empty_required_region',
        severity: 'warning',
        message: `Agent 工作区「${region.name}」内没有可见元素`,
        regionIds: [region.id]
      })
    )
  }
  return results
}

// ---------------------------------------------- 10 invalid_source_reference

const checkInvalidSourceReferenceOnPage: PageCheck = ({ page, assets, sourceRefs }) => {
  // 只给了页面时无法判断引用是否悬空，跳过
  if (sourceRefs === null) return []
  const known = new Set(sourceRefs.map((ref) => ref.id))
  const used = new Set<string>()
  const results: CheckResult[] = []
  for (const element of page.elements) {
    if (element.sourceRef === null) continue
    if (known.has(element.sourceRef)) {
      used.add(element.sourceRef)
      continue
    }
    results.push(
      createCheck(page.id, {
        kind: 'invalid_source_reference',
        severity: 'error',
        message: `${label(element)}引用的来源 ${element.sourceRef} 不存在`,
        elementIds: [element.id]
      })
    )
  }
  // 资产上的来源引用同样算作「被引用」，避免误报未引用来源
  for (const asset of assets) {
    if (asset.sourceRef) used.add(asset.sourceRef)
  }
  for (const ref of sourceRefs) {
    if (used.has(ref.id)) continue
    results.push(
      createCheck(page.id, {
        kind: 'invalid_source_reference',
        severity: 'info',
        message: `来源「${ref.title}」（${ref.id}）未被任何元素引用`
      })
    )
  }
  return results
}

// --------------------------------------------------------- 11 missing_metadata

const checkMissingMetadataOnPage: PageCheck = ({ page, metadata, issue }) => {
  // 元数据是项目级数据，只给了页面时跳过
  if (metadata === null) return []
  const results: CheckResult[] = []
  const missing: string[] = []
  if (!isNonEmptyString(metadata.publicationType)) missing.push('metadata.publicationType')
  if (!isNonEmptyString(metadata.title)) missing.push('metadata.title')
  if (issue !== undefined && !isNonEmptyString(metadata.issue)) missing.push('metadata.issue')
  if (missing.length > 0) {
    results.push(
      createCheck(page.id, {
        kind: 'missing_metadata',
        severity: 'warning',
        message: `缺少必填元数据：${missing.join('、')}`
      })
    )
  }
  const status: string = metadata.status
  if (!VALID_STATUSES.includes(status)) {
    results.push(
      createCheck(page.id, {
        kind: 'missing_metadata',
        severity: 'warning',
        message: `metadata.status「${status}」不是合法状态（${VALID_STATUSES.join('|')}）`
      })
    )
  }
  return results
}

// ------------------------------------------------------ 12 invalid_page_number

const checkInvalidPageNumberOnPage: PageCheck = ({ page }) => {
  const results: CheckResult[] = []
  for (const element of page.elements) {
    if (element.type !== 'PageNumber') continue
    if (POSITIVE_INTEGER_PATTERN.test(element.content.trim())) continue
    results.push(
      createCheck(page.id, {
        kind: 'invalid_page_number',
        severity: 'error',
        message: `${label(element)}的内容「${element.content}」不是正整数`,
        elementIds: [element.id]
      })
    )
  }
  return results
}

// ---------------------------------------------------------- 13 text_too_small

const checkTextTooSmallOnPage: PageCheck = ({ page }) => {
  const results: CheckResult[] = []
  if (page.canvas.width <= 0) return results
  const minimum = page.canvas.width / MIN_FONT_SIZE_DIVISOR
  for (const element of visibleElements(page)) {
    if (!SIZED_TEXT_ELEMENT_TYPES.includes(element.type)) continue
    if (element.content.trim().length === 0) continue
    const fontSize = element.style.fontSize ?? DEFAULT_FONT_SIZE
    if (fontSize >= minimum) continue
    results.push(
      createCheck(page.id, {
        kind: 'text_too_small',
        severity: 'warning',
        message: `${label(element)}字号 ${Math.round(fontSize)}px 小于该版面最小字号 ${Math.round(
          minimum
        )}px（画布宽 ${page.canvas.width}px ÷ ${MIN_FONT_SIZE_DIVISOR}）`,
        elementIds: [element.id]
      })
    )
  }
  return results
}

// ------------------------------------------------------------ 14 sparse_region

const checkSparseRegionOnPage: PageCheck = ({ page }) => {
  const elements = visibleElements(page)
  const results: CheckResult[] = []
  for (const region of page.regions) {
    if (region.type !== 'agent_workspace') continue
    const regionBox = toBox(region)
    const regionArea = regionBox.width * regionBox.height
    if (regionArea <= 0) continue
    const occupants = elements.filter((element) => occupiesRegion(element, region))
    // 完全空白的区域由 empty_required_region 报告，这里不重复
    if (occupants.length === 0) continue
    const covered = occupants.reduce(
      (sum, element) => sum + intersectionArea(regionBox, toBox(element)),
      0
    )
    const ratio = Math.min(1, covered / regionArea)
    if (ratio >= MIN_REGION_FILL_RATIO) continue
    results.push(
      createCheck(page.id, {
        kind: 'sparse_region',
        severity: 'warning',
        message: `Agent 工作区「${region.name}」填充率仅 ${Math.round(
          ratio * 100
        )}%，低于 ${Math.round(MIN_REGION_FILL_RATIO * 100)}%：内容太少或元素太小`,
        regionIds: [region.id]
      })
    )
  }
  return results
}

// ------------------------------------------------------------------- 汇总

const PAGE_CHECKS: readonly PageCheck[] = [
  checkBoundsOnPage,
  checkOverflowOnPage,
  checkRegionBoundaryOnPage,
  checkElementCollisionOnPage,
  checkLockedRegionViolationOnPage,
  checkMissingAssetOnPage,
  checkBrokenImageOnPage,
  checkTextOverflowOnPage,
  checkEmptyRequiredRegionOnPage,
  checkInvalidSourceReferenceOnPage,
  checkMissingMetadataOnPage,
  checkInvalidPageNumberOnPage,
  checkTextTooSmallOnPage,
  checkSparseRegionOnPage
]

export function checkBounds(target: CheckTarget): CheckResult[] {
  return checkBoundsOnPage(contextOf(target))
}

export function checkOverflow(target: CheckTarget): CheckResult[] {
  return checkOverflowOnPage(contextOf(target))
}

export function checkRegionBoundary(target: CheckTarget): CheckResult[] {
  return checkRegionBoundaryOnPage(contextOf(target))
}

export function checkElementCollision(target: CheckTarget): CheckResult[] {
  return checkElementCollisionOnPage(contextOf(target))
}

export function checkLockedRegionViolation(target: CheckTarget): CheckResult[] {
  return checkLockedRegionViolationOnPage(contextOf(target))
}

export function checkMissingAsset(target: CheckTarget): CheckResult[] {
  return checkMissingAssetOnPage(contextOf(target))
}

export function checkBrokenImage(target: CheckTarget): CheckResult[] {
  return checkBrokenImageOnPage(contextOf(target))
}

export function checkTextOverflow(target: CheckTarget): CheckResult[] {
  return checkTextOverflowOnPage(contextOf(target))
}

export function checkEmptyRequiredRegion(target: CheckTarget): CheckResult[] {
  return checkEmptyRequiredRegionOnPage(contextOf(target))
}

export function checkInvalidSourceReference(target: CheckTarget): CheckResult[] {
  return checkInvalidSourceReferenceOnPage(contextOf(target))
}

export function checkMissingMetadata(target: CheckTarget): CheckResult[] {
  return checkMissingMetadataOnPage(contextOf(target))
}

export function checkInvalidPageNumber(target: CheckTarget): CheckResult[] {
  return checkInvalidPageNumberOnPage(contextOf(target))
}

export function checkTextTooSmall(target: CheckTarget): CheckResult[] {
  return checkTextTooSmallOnPage(contextOf(target))
}

export function checkSparseRegion(target: CheckTarget): CheckResult[] {
  return checkSparseRegionOnPage(contextOf(target))
}

export const PROGRAMMATIC_CHECKS: readonly ProgrammaticCheck[] = [
  checkBounds,
  checkOverflow,
  checkRegionBoundary,
  checkElementCollision,
  checkLockedRegionViolation,
  checkMissingAsset,
  checkBrokenImage,
  checkTextOverflow,
  checkEmptyRequiredRegion,
  checkInvalidSourceReference,
  checkMissingMetadata,
  checkInvalidPageNumber,
  checkTextTooSmall,
  checkSparseRegion
]

function compareChecks(a: CheckResult, b: CheckResult): number {
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1
  const elementA = a.elementIds?.[0] ?? ''
  const elementB = b.elementIds?.[0] ?? ''
  if (elementA !== elementB) return elementA < elementB ? -1 : 1
  const regionA = a.regionIds?.[0] ?? ''
  const regionB = b.regionIds?.[0] ?? ''
  if (regionA !== regionB) return regionA < regionB ? -1 : 1
  if (a.message === b.message) return 0
  return a.message < b.message ? -1 : 1
}

function runPageChecks(context: CheckContext): CheckResult[] {
  return PAGE_CHECKS.flatMap((check) => check(context)).sort(compareChecks)
}

/**
 * 对每一页各跑一遍 14 类检查；结果按页面顺序排列，页内按
 * kind → 首个元素 id → 首个区域 id → message 稳定排序。
 */
export function runProgrammaticChecks(project: PublicationProject): CheckResult[] {
  return project.pages.flatMap((page) =>
    runPageChecks({
      page,
      assets: project.assets,
      sourceRefs: project.sourceRefs,
      metadata: project.metadata,
      issue: project.issue
    })
  )
}
