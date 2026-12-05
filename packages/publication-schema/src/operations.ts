import { createId, nowIso } from '@pressroom/shared'
import type {
  HistorySource,
  ProjectSnapshot,
  PublicationElement,
  PublicationProject,
  PublicationRegion
} from './types'

/**
 * 结构化版面操作。
 *
 * - 所有修改都通过这些函数进入项目，Agent 与人工共用同一套 API。
 * - 每次成功修改都会写入 history（来源 manual / agent / agent_batch），支持 undo / redo。
 * - Agent（source !== 'manual'）只能操作 agent_workspace 区域内的未锁定元素；
 *   static / human_locked / 已锁定区域一律拒绝，必须先请求人工批准。
 */

export interface OperationResult {
  project: PublicationProject
  changed: boolean
  reason?: string
}

const AGENT_SOURCES: HistorySource[] = ['agent', 'agent_batch']

function isAgent(source: HistorySource): boolean {
  return AGENT_SOURCES.includes(source)
}

function snapshot(project: PublicationProject): ProjectSnapshot {
  return {
    elements: structuredClone(project.elements),
    regions: structuredClone(project.regions)
  }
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
    elements: after.elements,
    regions: after.regions,
    history: { entries, cursor: entries.length - 1 },
    updatedAt: nowIso()
  }
}

function unchanged(project: PublicationProject, reason: string): OperationResult {
  return { project, changed: false, reason }
}

function findElement(project: PublicationProject, id: string): PublicationElement | undefined {
  return project.elements.find((e) => e.id === id)
}

function findRegion(project: PublicationProject, id: string): PublicationRegion | undefined {
  return project.regions.find((r) => r.id === id)
}

/** Agent 写入边界检查：返回拒绝原因，null 表示允许 */
function agentBlockReason(
  project: PublicationProject,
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
  const owner = findRegion(project, element.regionId)
  if (!owner) return `元素 ${element.id} 归属的区域不存在`
  return agentBlockReason(project, undefined, owner)
}

// ---------------------------------------------------------------- Region

export function addRegion(
  project: PublicationProject,
  region: PublicationRegion,
  source: HistorySource
): OperationResult {
  if (isAgent(source) && agentBlockReason(project, undefined, region)) {
    return unchanged(project, agentBlockReason(project, undefined, region)!)
  }
  const before = snapshot(project)
  const after: ProjectSnapshot = {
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
  source: HistorySource
): OperationResult {
  const region = findRegion(project, regionId)
  if (!region) return unchanged(project, `区域 ${regionId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(project, undefined, region)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(project)
  const after: ProjectSnapshot = {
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
  source: HistorySource
): OperationResult {
  const region = findRegion(project, regionId)
  if (!region) return unchanged(project, `区域 ${regionId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(project, undefined, region)
    if (reason) return unchanged(project, reason)
  }
  if (project.elements.some((e) => e.regionId === regionId)) {
    return unchanged(project, '区域内仍有元素，请先移除或迁移元素')
  }
  const before = snapshot(project)
  const after: ProjectSnapshot = {
    elements: before.elements,
    regions: before.regions.filter((r) => r.id !== regionId)
  }
  return {
    project: commit(project, before, after, source, `删除区域「${region.name}」`),
    changed: true
  }
}

// --------------------------------------------------------------- Element

export function addElement(
  project: PublicationProject,
  element: PublicationElement,
  source: HistorySource
): OperationResult {
  if (isAgent(source)) {
    const reason = agentBlockReason(project, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(project)
  const after: ProjectSnapshot = {
    elements: [...before.elements, structuredClone(element)],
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
  source: HistorySource
): OperationResult {
  const element = findElement(project, elementId)
  if (!element) return unchanged(project, `元素 ${elementId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(project, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(project)
  const after: ProjectSnapshot = {
    elements: before.elements.map((e) => (e.id === elementId ? { ...e, ...patch } : e)),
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
  source: HistorySource
): OperationResult {
  const element = findElement(project, elementId)
  if (!element) return unchanged(project, `元素 ${elementId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(project, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const dx = x - element.x
  const dy = y - element.y
  const before = snapshot(project)
  const groupChildren = new Set(element.children ?? [])
  const after: ProjectSnapshot = {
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
  source: HistorySource
): OperationResult {
  if (width <= 0 || height <= 0) return unchanged(project, '宽高必须大于 0')
  return updateElement(project, elementId, { width, height }, source)
}

export function rotateElement(
  project: PublicationProject,
  elementId: string,
  rotation: number,
  source: HistorySource
): OperationResult {
  return updateElement(project, elementId, { rotation }, source)
}

export function deleteElement(
  project: PublicationProject,
  elementId: string,
  source: HistorySource
): OperationResult {
  const element = findElement(project, elementId)
  if (!element) return unchanged(project, `元素 ${elementId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(project, element, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(project)
  const removed = new Set([elementId, ...(element.children ?? [])])
  const after: ProjectSnapshot = {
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
  source: HistorySource
): OperationResult {
  const members = project.elements.filter((e) => elementIds.includes(e.id))
  if (members.length < 2) return unchanged(project, '至少需要两个元素才能编组')
  if (isAgent(source)) {
    for (const member of members) {
      const reason = agentBlockReason(project, member, undefined)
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

  const before = snapshot(project)
  const after: ProjectSnapshot = {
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
  source: HistorySource
): OperationResult {
  const group = findElement(project, groupId)
  if (!group || group.type !== 'Group') return unchanged(project, `编组 ${groupId} 不存在`)
  if (isAgent(source)) {
    const reason = agentBlockReason(project, group, undefined)
    if (reason) return unchanged(project, reason)
  }
  const before = snapshot(project)
  const after: ProjectSnapshot = {
    elements: before.elements.filter((e) => e.id !== groupId),
    regions: before.regions
  }
  return { project: commit(project, before, after, source, '解除编组'), changed: true }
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
      elements: structuredClone(entry.before.elements),
      regions: structuredClone(entry.before.regions),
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
      elements: structuredClone(entry.after.elements),
      regions: structuredClone(entry.after.regions),
      history: { ...project.history, cursor: project.history.cursor + 1 },
      updatedAt: nowIso()
    },
    changed: true
  }
}
