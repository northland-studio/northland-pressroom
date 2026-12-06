import { createId, nowIso } from '@pressroom/shared'
import { DEFAULT_CANVAS, createEmptyPage } from './project'
import type {
  BackgroundAsset,
  Canvas,
  HistorySource,
  ProjectSnapshot,
  PublicationElement,
  PublicationPage,
  PublicationProject,
  PublicationRegion
} from './types'

/**
 * 结构化版面操作。
 *
 * - 所有修改都通过这些函数进入项目，Agent 与人工共用同一套 API。
 * - 元素 / 区域类操作都带可选的末尾 `pageId`，缺省作用于第一页。
 * - 每次成功修改都会写入 history（来源 manual / agent / agent_batch），支持 undo / redo。
 * - Agent（source !== 'manual'）只能操作 agent_workspace 区域内的未锁定元素；
 *   static / human_locked / 已锁定区域一律拒绝，必须先请求人工批准。
 * - 页面结构：Agent 可以新增页面（内容不足时扩版），但复制 / 删除 / 移动 / 重命名仍属人工权限。
 */

export interface OperationResult {
  project: PublicationProject
  changed: boolean
  reason?: string
}

/** 新建页面时的可选内容；缺省沿用最后一页的画布尺寸 */
export interface PageDraft {
  id?: string
  name?: string
  canvas?: Canvas
  background?: BackgroundAsset
  regions?: PublicationRegion[]
  elements?: PublicationElement[]
}

const AGENT_SOURCES: HistorySource[] = ['agent', 'agent_batch']

const AGENT_PAGE_REASON = '页面结构属于人工权限，Agent 不得复制、删除、移动或重命名页面'

function isAgent(source: HistorySource): boolean {
  return AGENT_SOURCES.includes(source)
}

function pageOf(project: PublicationProject, pageId?: string): PublicationPage | undefined {
  if (pageId === undefined) return project.pages[0]
  return project.pages.find((page) => page.id === pageId)
}

function missingPageReason(pageId?: string): string {
  if (pageId === undefined) return '项目没有页面'
  return `页面 ${pageId} 不存在`
}

function snapshot(page: PublicationPage): ProjectSnapshot {
  return {
    pageId: page.id,
    elements: structuredClone(page.elements),
    regions: structuredClone(page.regions)
  }
}

/** 页面结构变更的快照：整份页面列表一起记录 */
function pagesSnapshot(pages: PublicationPage[], pageId: string): ProjectSnapshot {
  return { pageId, elements: [], regions: [], pages: structuredClone(pages) }
}

function withSnapshot(project: PublicationProject, next: ProjectSnapshot): PublicationPage[] {
  if (next.pages) return structuredClone(next.pages)
  return project.pages.map((page) =>
    page.id === next.pageId
      ? {
          ...page,
          elements: structuredClone(next.elements),
          regions: structuredClone(next.regions)
        }
      : page
  )
}

function commit(
  project: PublicationProject,
  before: ProjectSnapshot,
  after: ProjectSnapshot,
  source: HistorySource,
  label: string
): PublicationProject {
  const entries = project.history.entries.slice(0, project.history.cursor + 1)
  entries.push({
    id: createId('hist'),
    at: nowIso(),
    source,
    label,
    before,
    after
  })
  return {
    ...project,
    pages: withSnapshot(project, after),
    history: { entries, cursor: entries.length - 1 },
    updatedAt: nowIso()
  }
}

function unchanged(project: PublicationProject, reason: string): OperationResult {
  return { project, changed: false, reason }
}

function findElement(page: PublicationPage, id: string): PublicationElement | undefined {
  return page.elements.find((e) => e.id === id)
}

function findRegion(page: PublicationPage, id: string): PublicationRegion | undefined {
  return page.regions.find((r) => r.id === id)
}

/** Agent 写入边界检查：返回拒绝原因，null 表示允许 */
function agentBlockReason(
  page: PublicationPage,
  element: PublicationElement | undefined,
  region: PublicationRegion | undefined
): string | null {
  if (region) {
    if (region.locked) return `区域「${region.name}」已锁定`
    if (region.type === 'static') return `区域「${region.name}」为静态底图内容，Agent 不得修改`
    if (region.type === 'human_locked')
      return `区域「${region.name}」为人工锁定区域，Agent 无权修改`
    if (region.type === 'program_field')
      return `区域「${region.name}」由程序自动填充，Agent 不得修改`
    if (region.type !== 'agent_workspace') return `区域「${region.name}」不是 Agent 工作区`
    return null
  }
  if (!element) return null
  if (element.locked) return `元素 ${element.id} 已锁定`
  if (!element.regionId) return '元素未归属任何区域，Agent 只能在 agent_workspace 内操作'
  const owner = findRegion(page, element.regionId)
  if (!owner) return `元素 ${element.id} 归属的区域不存在`
  return agentBlockReason(page, undefined, owner)
}

// ---------------------------------------------------------------- Region

export function addRegion(
  project: PublicationProject,
  region: PublicationRegion,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  if (isAgent(source)) {
    const reason = agentBlockReason(page, undefined, region)
    if (reason) return unchanged(project, reason)
  }
  // 区域宽高必须为正：零尺寸区域会让 .xpress 无法再通过校验
  if (!(region.width > 0) || !(region.height > 0)) {
    return unchanged(project, '区域宽高必须大于 0')
  }
  const before = snapshot(page)
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: before.elements,
    regions: [...before.regions, structuredClone(region)]
  }
  return {
    project: commit(project, before, after, source, `新建区域「${region.name}」`),
    changed: true
  }
}

export function updateRegion(
  project: PublicationProject,
  regionId: string,
  patch: Partial<Omit<PublicationRegion, 'id'>>,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  const region = findRegion(page, regionId)
  if (!region) return unchanged(project, `区域 ${regionId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(page, undefined, region)
    if (reason) return unchanged(project, reason)
  }
  const nextWidth = patch.width ?? region.width
  const nextHeight = patch.height ?? region.height
  if (!(nextWidth > 0) || !(nextHeight > 0)) {
    return unchanged(project, '区域宽高必须大于 0')
  }
  const before = snapshot(page)
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: before.elements,
    regions: before.regions.map((r) => (r.id === regionId ? { ...r, ...patch } : r))
  }
  return {
    project: commit(project, before, after, source, `修改区域「${region.name}」`),
    changed: true
  }
}

export function deleteRegion(
  project: PublicationProject,
  regionId: string,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  const region = findRegion(page, regionId)
  if (!region) return unchanged(project, `区域 ${regionId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(page, undefined, region)
    if (reason) return unchanged(project, reason)
  }
  if (page.elements.some((e) => e.regionId === regionId)) {
    return unchanged(project, '区域内仍有元素，请先移除或迁移元素')
  }
  const before = snapshot(page)
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: before.elements,
    regions: before.regions.filter((r) => r.id !== regionId)
  }
  return {
    project: commit(project, before, after, source, `删除区域「${region.name}」`),
    changed: true
  }
}

// --------------------------------------------------------------- Element

/**
 * 写入前清理样式里的非法数值：字号 / 行高必须为正数。
 * 任何来源（UI 输入框被清空、Agent 传入 0）都不能把项目写成无法再打开的状态。
 */
function sanitizeStyle(style: PublicationElement['style']): PublicationElement['style'] {
  const next = { ...style }
  if (next.fontSize !== undefined && !(next.fontSize > 0)) delete next.fontSize
  if (next.lineHeight !== undefined && !(next.lineHeight > 0)) delete next.lineHeight
  return next
}

export function addElement(
  project: PublicationProject,
  element: PublicationElement,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  if (isAgent(source)) {
    const reason = agentBlockReason(page, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(page)
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: [
      ...before.elements,
      structuredClone({ ...element, style: sanitizeStyle(element.style) })
    ],
    regions: before.regions
  }
  return {
    project: commit(project, before, after, source, `新建 ${element.type} 元素`),
    changed: true
  }
}

export function updateElement(
  project: PublicationProject,
  elementId: string,
  patch: Partial<Omit<PublicationElement, 'id'>>,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  const element = findElement(page, elementId)
  if (!element) return unchanged(project, `元素 ${elementId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(page, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(page)
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: before.elements.map((e) =>
      e.id === elementId ? { ...e, ...patch, style: sanitizeStyle(patch.style ?? e.style) } : e
    ),
    regions: before.regions
  }
  return {
    project: commit(project, before, after, source, `修改 ${element.type} 元素`),
    changed: true
  }
}

export function moveElement(
  project: PublicationProject,
  elementId: string,
  x: number,
  y: number,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  const element = findElement(page, elementId)
  if (!element) return unchanged(project, `元素 ${elementId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(page, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const dx = x - element.x
  const dy = y - element.y
  const before = snapshot(page)
  const groupChildren = new Set(element.children ?? [])
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: before.elements.map((e) => {
      if (e.id === elementId) return { ...e, x, y }
      if (groupChildren.has(e.id)) return { ...e, x: e.x + dx, y: e.y + dy }
      return e
    }),
    regions: before.regions
  }
  return {
    project: commit(project, before, after, source, `移动 ${element.type} 元素`),
    changed: true
  }
}

export function resizeElement(
  project: PublicationProject,
  elementId: string,
  width: number,
  height: number,
  source: HistorySource,
  pageId?: string
): OperationResult {
  if (width <= 0 || height <= 0) return unchanged(project, '宽高必须大于 0')
  return updateElement(project, elementId, { width, height }, source, pageId)
}

export function rotateElement(
  project: PublicationProject,
  elementId: string,
  rotation: number,
  source: HistorySource,
  pageId?: string
): OperationResult {
  return updateElement(project, elementId, { rotation }, source, pageId)
}

export function deleteElement(
  project: PublicationProject,
  elementId: string,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  const element = findElement(page, elementId)
  if (!element) return unchanged(project, `元素 ${elementId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(page, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(page)
  const removed = new Set([elementId, ...(element.children ?? [])])
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: before.elements
      .filter((e) => !removed.has(e.id))
      .map((e) =>
        e.children ? { ...e, children: e.children.filter((id) => !removed.has(id)) } : e
      ),
    regions: before.regions
  }
  return {
    project: commit(project, before, after, source, `删除 ${element.type} 元素`),
    changed: true
  }
}

export function groupElements(
  project: PublicationProject,
  elementIds: string[],
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  const members = page.elements.filter((e) => elementIds.includes(e.id))
  if (members.length < 2) return unchanged(project, '至少需要两个元素才能编组')
  if (isAgent(source)) {
    for (const member of members) {
      const reason = agentBlockReason(page, member, undefined)
      if (reason) return unchanged(project, reason)
    }
  }
  const minX = Math.min(...members.map((m) => m.x))
  const minY = Math.min(...members.map((m) => m.y))
  const maxX = Math.max(...members.map((m) => m.x + m.width))
  const maxY = Math.max(...members.map((m) => m.y + m.height))

  const group: PublicationElement = {
    id: createId('el'),
    type: 'Group',
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    rotation: 0,
    zIndex: Math.max(...members.map((m) => m.zIndex)) + 1,
    visible: true,
    locked: false,
    content: '',
    style: {},
    regionId: members[0]?.regionId ?? null,
    sourceRef: null,
    children: members.map((m) => m.id)
  }

  const before = snapshot(page)
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: [...before.elements, group],
    regions: before.regions
  }
  return {
    project: commit(project, before, after, source, `编组 ${members.length} 个元素`),
    changed: true
  }
}

export function ungroupElements(
  project: PublicationProject,
  groupId: string,
  source: HistorySource,
  pageId?: string
): OperationResult {
  const page = pageOf(project, pageId)
  if (!page) return unchanged(project, missingPageReason(pageId))
  const group = findElement(page, groupId)
  if (!group || group.type !== 'Group') return unchanged(project, `编组 ${groupId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(page, group, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(page)
  const after: ProjectSnapshot = {
    pageId: page.id,
    elements: before.elements.filter((e) => e.id !== groupId),
    regions: before.regions
  }
  return { project: commit(project, before, after, source, '解除编组'), changed: true }
}

// ------------------------------------------------------------------ Page

/** 复制一页：区域与元素全部换新 id，并同步 regionId / children 引用 */
function clonePage(page: PublicationPage, id: string, name: string): PublicationPage {
  const regionIds = new Map(page.regions.map((region) => [region.id, createId('reg')]))
  const elementIds = new Map(page.elements.map((element) => [element.id, createId('el')]))
  const clone: PublicationPage = {
    id,
    name,
    canvas: { ...page.canvas },
    regions: page.regions.map((region) => ({
      ...structuredClone(region),
      id: regionIds.get(region.id) ?? region.id
    })),
    elements: page.elements.map((element) => {
      const copy = structuredClone(element)
      copy.id = elementIds.get(element.id) ?? element.id
      if (copy.regionId !== null) copy.regionId = regionIds.get(copy.regionId) ?? copy.regionId
      if (copy.children) {
        copy.children = copy.children.map((child) => elementIds.get(child) ?? child)
      }
      return copy
    })
  }
  if (page.background) clone.background = structuredClone(page.background)
  return clone
}

function commitPages(
  project: PublicationProject,
  pageId: string,
  nextPages: PublicationPage[],
  source: HistorySource,
  label: string
): OperationResult {
  const before = pagesSnapshot(project.pages, pageId)
  const after = pagesSnapshot(nextPages, pageId)
  return { project: commit(project, before, after, source, label), changed: true }
}

export function addPage(
  project: PublicationProject,
  page?: PageDraft,
  source: HistorySource = 'manual'
): OperationResult {
  const id = page?.id ?? createId('page')
  if (project.pages.some((existing) => existing.id === id)) {
    return unchanged(project, `页面 ${id} 已存在`)
  }
  const canvas = page?.canvas ?? project.pages[project.pages.length - 1]?.canvas ?? DEFAULT_CANVAS
  const next: PublicationPage = {
    ...createEmptyPage(canvas, page?.name ?? `第 ${project.pages.length + 1} 页`, id),
    regions: structuredClone(page?.regions ?? []),
    elements: structuredClone(page?.elements ?? [])
  }
  if (page?.background) next.background = structuredClone(page.background)
  // Agent 新增页面时只允许带 agent_workspace 区域：不允许借新页面绕过区域权限
  if (isAgent(source)) {
    const blocked = next.regions.find(
      (region) => region.type !== 'agent_workspace' || region.locked
    )
    if (blocked) {
      return unchanged(project, `Agent 新建页面只能包含未锁定的 agent_workspace 区域（${blocked.name}）`)
    }
    if (next.elements.length > 0) {
      return unchanged(project, 'Agent 新建页面时不能直接带入元素，请创建后再用排版工具填充')
    }
  }
  return commitPages(project, next.id, [...project.pages, next], source, `新建页面「${next.name}」`)
}

export function duplicatePage(
  project: PublicationProject,
  pageId: string,
  source: HistorySource = 'manual'
): OperationResult {
  if (isAgent(source)) return unchanged(project, AGENT_PAGE_REASON)
  const page = project.pages.find((candidate) => candidate.id === pageId)
  if (!page) return unchanged(project, `页面 ${pageId} 不存在`)
  const index = project.pages.indexOf(page)
  const copy = clonePage(page, createId('page'), `${page.name} 副本`)
  const nextPages = [...project.pages]
  nextPages.splice(index + 1, 0, copy)
  return commitPages(project, copy.id, nextPages, source, `复制页面「${page.name}」`)
}

export function deletePage(
  project: PublicationProject,
  pageId: string,
  source: HistorySource = 'manual'
): OperationResult {
  if (isAgent(source)) return unchanged(project, AGENT_PAGE_REASON)
  const page = project.pages.find((candidate) => candidate.id === pageId)
  if (!page) return unchanged(project, `页面 ${pageId} 不存在`)
  if (project.pages.length <= 1) return unchanged(project, '至少保留一页，不能删除最后一页')
  return commitPages(
    project,
    pageId,
    project.pages.filter((candidate) => candidate.id !== pageId),
    source,
    `删除页面「${page.name}」`
  )
}

export function renamePage(
  project: PublicationProject,
  pageId: string,
  name: string,
  source: HistorySource = 'manual'
): OperationResult {
  if (isAgent(source)) return unchanged(project, AGENT_PAGE_REASON)
  const page = project.pages.find((candidate) => candidate.id === pageId)
  if (!page) return unchanged(project, `页面 ${pageId} 不存在`)
  const trimmed = name.trim()
  if (trimmed.length === 0) return unchanged(project, '页面名称不能为空')
  if (trimmed === page.name) return unchanged(project, '页面名称没有变化')
  const nextPages = project.pages.map((candidate) =>
    candidate.id === pageId ? { ...candidate, name: trimmed } : candidate
  )
  return commitPages(
    project,
    pageId,
    nextPages,
    source,
    `重命名页面「${page.name}」为「${trimmed}」`
  )
}

export function movePage(
  project: PublicationProject,
  pageId: string,
  index: number,
  source: HistorySource = 'manual'
): OperationResult {
  if (isAgent(source)) return unchanged(project, AGENT_PAGE_REASON)
  const from = project.pages.findIndex((candidate) => candidate.id === pageId)
  if (from < 0) return unchanged(project, `页面 ${pageId} 不存在`)
  const to = Math.min(Math.max(Math.trunc(index), 0), project.pages.length - 1)
  if (to === from) return unchanged(project, '页面已在目标位置')
  const page = project.pages[from]!
  const nextPages = [...project.pages]
  nextPages.splice(from, 1)
  nextPages.splice(to, 0, page)
  return commitPages(project, pageId, nextPages, source, `移动页面「${page.name}」`)
}

// ------------------------------------------------------------ Undo / Redo

export function canUndo(project: PublicationProject): boolean {
  return project.history.cursor >= 0
}

export function canRedo(project: PublicationProject): boolean {
  return project.history.cursor < project.history.entries.length - 1
}

export function undo(project: PublicationProject): OperationResult {
  if (!canUndo(project)) return unchanged(project, '没有可撤销的操作')
  const entry = project.history.entries[project.history.cursor]!
  return {
    project: {
      ...project,
      pages: withSnapshot(project, entry.before),
      history: { ...project.history, cursor: project.history.cursor - 1 },
      updatedAt: nowIso()
    },
    changed: true
  }
}

export function redo(project: PublicationProject): OperationResult {
  if (!canRedo(project)) return unchanged(project, '没有可重做的操作')
  const entry = project.history.entries[project.history.cursor + 1]!
  return {
    project: {
      ...project,
      pages: withSnapshot(project, entry.after),
      history: { ...project.history, cursor: project.history.cursor + 1 },
      updatedAt: nowIso()
    },
    changed: true
  }
}
