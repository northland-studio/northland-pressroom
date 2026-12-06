import { describe, expect, it } from 'vitest'
import {
  addElement,
  addPage,
  addRegion,
  canRedo,
  canUndo,
  deleteElement,
  deletePage,
  deleteRegion,
  duplicatePage,
  groupElements,
  moveElement,
  movePage,
  redo,
  renamePage,
  ungroupElements,
  undo,
  updateElement,
  updateRegion
} from './operations'
import { createEmptyProject } from './project'
import type {
  PublicationElement,
  PublicationPage,
  PublicationProject,
  PublicationRegion
} from './types'

function region(overrides: Partial<PublicationRegion> = {}): PublicationRegion {
  return {
    id: 'reg_1',
    type: 'agent_workspace',
    name: '头条工作区',
    x: 0,
    y: 0,
    width: 800,
    height: 600,
    locked: false,
    ...overrides
  }
}

function element(overrides: Partial<PublicationElement> = {}): PublicationElement {
  return {
    id: 'el_1',
    type: 'Text',
    x: 10,
    y: 10,
    width: 200,
    height: 40,
    rotation: 0,
    zIndex: 1,
    visible: true,
    locked: false,
    content: '标题',
    style: {},
    regionId: 'reg_1',
    sourceRef: null,
    ...overrides
  }
}

function pageOf(project: PublicationProject, pageId?: string): PublicationPage {
  const page = pageId === undefined ? project.pages[0] : project.pages.find((p) => p.id === pageId)
  if (!page) throw new Error(`缺少页面 ${pageId ?? 'page_1'}`)
  return page
}

function projectWithRegion(): PublicationProject {
  const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
  const added = addRegion(base, region(), 'manual')
  expect(added.changed).toBe(true)
  return added.project
}

describe('publication-schema operations', () => {
  it('写入时丢弃非法的字号与行高，区域宽高必须为正', () => {
    const project = projectWithRegion()
    const added = addElement(project, element({ style: { fontSize: 0, lineHeight: -1 } }), 'manual')
    expect(added.changed).toBe(true)
    expect(pageOf(added.project).elements[0]?.style.fontSize).toBeUndefined()
    expect(pageOf(added.project).elements[0]?.style.lineHeight).toBeUndefined()

    const updated = updateElement(added.project, 'el_1', { style: { fontSize: 0 } }, 'manual')
    expect(updated.changed).toBe(true)
    expect(pageOf(updated.project).elements[0]?.style.fontSize).toBeUndefined()

    const zeroRegion = addRegion(project, region({ id: 'reg_zero', width: 0 }), 'manual')
    expect(zeroRegion.changed).toBe(false)
    expect(zeroRegion.reason).toContain('大于 0')

    const shrunk = updateRegion(project, 'reg_1', { height: 0 }, 'manual')
    expect(shrunk.changed).toBe(false)
    expect(shrunk.reason).toContain('大于 0')
  })

  it('人工操作写入 history 并可 undo / redo', () => {
    let project = projectWithRegion()
    project = addElement(project, element(), 'manual').project
    expect(pageOf(project).elements).toHaveLength(1)
    expect(canUndo(project)).toBe(true)

    const undone = undo(project)
    expect(pageOf(undone.project).elements).toHaveLength(0)
    expect(canRedo(undone.project)).toBe(true)

    const redone = redo(undone.project)
    expect(pageOf(redone.project).elements).toHaveLength(1)
  })

  it('Agent 只能在 agent_workspace 内操作', () => {
    let project = projectWithRegion()
    project = addRegion(
      project,
      region({ id: 'reg_2', type: 'human_locked', name: '人工区' }),
      'manual'
    ).project

    const blocked = addElement(project, element({ id: 'el_2', regionId: 'reg_2' }), 'agent')
    expect(blocked.changed).toBe(false)
    expect(blocked.reason).toContain('人工锁定')

    const noRegion = addElement(project, element({ id: 'el_3', regionId: null }), 'agent')
    expect(noRegion.changed).toBe(false)

    const allowed = addElement(project, element({ id: 'el_4' }), 'agent')
    expect(allowed.changed).toBe(true)
  })

  it('Agent 不能修改已锁定区域与锁定元素', () => {
    let project = projectWithRegion()
    project = updateRegion(project, 'reg_1', { locked: true }, 'manual').project
    const blockedRegion = updateRegion(project, 'reg_1', { height: 900 }, 'agent')
    expect(blockedRegion.changed).toBe(false)
    expect(blockedRegion.reason).toContain('已锁定')

    let project2 = projectWithRegion()
    project2 = addElement(project2, element({ locked: true }), 'manual').project
    const blockedElement = moveElement(project2, 'el_1', 100, 100, 'agent')
    expect(blockedElement.changed).toBe(false)
  })

  it('移动编组会带动子元素，解除编组保留子元素', () => {
    let project = projectWithRegion()
    project = addElement(project, element({ id: 'el_a' }), 'manual').project
    project = addElement(project, element({ id: 'el_b', x: 100, y: 100 }), 'manual').project
    const grouped = groupElements(project, ['el_a', 'el_b'], 'manual')
    expect(grouped.changed).toBe(true)
    const groupId = pageOf(grouped.project).elements.find((e) => e.type === 'Group')!.id

    const moved = moveElement(
      grouped.project,
      groupId,
      pageOf(grouped.project).elements[0]!.x + 50,
      0,
      'manual'
    )
    const childB = pageOf(moved.project).elements.find((e) => e.id === 'el_b')!
    expect(childB.x).toBe(150)

    const ungrouped = ungroupElements(moved.project, groupId, 'manual')
    expect(pageOf(ungrouped.project).elements.some((e) => e.type === 'Group')).toBe(false)
    expect(pageOf(ungrouped.project).elements).toHaveLength(2)
  })

  it('Agent 可以删除自己工作区内的元素', () => {
    let project = projectWithRegion()
    project = addElement(project, element(), 'manual').project
    const removed = deleteElement(project, 'el_1', 'agent')
    expect(removed.changed).toBe(true)
    expect(pageOf(removed.project).elements).toHaveLength(0)
  })

  it('区域内仍有元素时禁止删除区域', () => {
    let project = projectWithRegion()
    project = addElement(project, element(), 'manual').project
    const blocked = deleteRegion(project, 'reg_1', 'manual')
    expect(blocked.changed).toBe(false)
    expect(blocked.reason).toContain('元素')
  })

  it('删除编组会连带删除子元素', () => {
    let project = projectWithRegion()
    project = addElement(project, element({ id: 'el_a' }), 'manual').project
    project = addElement(project, element({ id: 'el_b', x: 100, y: 100 }), 'manual').project
    const grouped = groupElements(project, ['el_a', 'el_b'], 'manual')
    const groupId = pageOf(grouped.project).elements.find((e) => e.type === 'Group')!.id
    const deleted = deleteElement(grouped.project, groupId, 'manual')
    expect(pageOf(deleted.project).elements).toHaveLength(0)
  })

  it('缺省作用于第一页，pageId 指向其他页', () => {
    const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    const second = addPage(base).project
    const secondId = second.pages[1]!.id

    let project = addRegion(second, region(), 'manual', secondId).project
    project = addElement(project, element(), 'manual', secondId).project

    expect(pageOf(project).regions).toHaveLength(0)
    expect(pageOf(project, secondId).regions).toHaveLength(1)
    expect(pageOf(project, secondId).elements).toHaveLength(1)

    const missing = addElement(project, element({ id: 'el_x' }), 'manual', 'page_missing')
    expect(missing.changed).toBe(false)
    expect(missing.reason).toContain('page_missing')
  })

  it('undo / redo 只恢复快照所属页面', () => {
    const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    const withSecond = addPage(base).project
    const secondId = withSecond.pages[1]!.id
    let project = addRegion(withSecond, region(), 'manual').project
    project = addElement(project, element(), 'manual').project
    project = addElement(project, element({ id: 'el_p2' }), 'manual', secondId).project

    const undone = undo(project)
    expect(pageOf(undone.project, secondId).elements).toHaveLength(0)
    expect(pageOf(undone.project).elements).toHaveLength(1)

    const redone = redo(undone.project)
    expect(pageOf(redone.project, secondId).elements).toHaveLength(1)
  })

  it('新建 / 复制 / 移动 / 重命名 / 删除页面', () => {
    const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    let project = addRegion(base, region(), 'manual').project
    project = addElement(project, element(), 'manual').project

    const added = addPage(project, { name: '第二版' })
    expect(added.changed).toBe(true)
    expect(added.project.pages).toHaveLength(2)
    expect(added.project.pages[1]?.name).toBe('第二版')
    expect(added.project.pages[1]?.canvas).toEqual(project.pages[0]?.canvas)

    const duplicated = duplicatePage(added.project, 'page_1')
    expect(duplicated.changed).toBe(true)
    const copy = duplicated.project.pages[1]!
    expect(copy.elements).toHaveLength(1)
    expect(copy.regions).toHaveLength(1)
    // 复制出的区域与元素必须换新 id，并同步引用
    expect(copy.elements[0]?.id).not.toBe('el_1')
    expect(copy.regions[0]?.id).not.toBe('reg_1')
    expect(copy.elements[0]?.regionId).toBe(copy.regions[0]?.id)

    const moved = movePage(duplicated.project, copy.id, 0)
    expect(moved.project.pages[0]?.id).toBe(copy.id)

    const renamed = renamePage(moved.project, copy.id, '封面')
    expect(renamed.project.pages[0]?.name).toBe('封面')

    const deleted = deletePage(renamed.project, copy.id)
    expect(deleted.project.pages).toHaveLength(2)
    expect(deleted.project.pages.some((page) => page.id === copy.id)).toBe(false)

    const missing = deletePage(deleted.project, 'page_missing')
    expect(missing.changed).toBe(false)
  })

  it('Agent 可以新增页面，但复制 / 删除 / 移动 / 重命名仍被拒绝', () => {
    const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    for (const source of ['agent', 'agent_batch'] as const) {
      const added = addPage(base, undefined, source)
      expect(added.changed).toBe(true)
      expect(added.project.pages).toHaveLength(2)
      expect(duplicatePage(base, 'page_1', source).changed).toBe(false)
      expect(duplicatePage(base, 'page_1', source).reason).toContain('人工权限')
      expect(deletePage(base, 'page_1', source).changed).toBe(false)
      expect(renamePage(base, 'page_1', '改名', source).changed).toBe(false)
      expect(movePage(base, 'page_1', 0, source).changed).toBe(false)
    }
    expect(base.pages).toHaveLength(1)
    expect(base.history.entries).toHaveLength(0)
  })

  it('Agent 新建页面只能带未锁定的 agent_workspace 区域，且不能直接带入元素', () => {
    const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    const lockedRegion = addPage(base, undefined, 'agent').project
    expect(lockedRegion.pages).toHaveLength(2)

    const withStatic = addPage(
      base,
      {
        name: '违规页',
        regions: [
          { id: 'r1', type: 'static', name: '底图', x: 0, y: 0, width: 100, height: 100, locked: true }
        ]
      },
      'agent'
    )
    expect(withStatic.changed).toBe(false)
    expect(withStatic.reason).toContain('agent_workspace')

    const withElements = addPage(
      base,
      {
        name: '带元素',
        regions: [
          {
            id: 'r2',
            type: 'agent_workspace',
            name: '工作区',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            locked: false
          }
        ],
        elements: [
          {
            id: 'e1',
            type: 'Text',
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            rotation: 0,
            zIndex: 1,
            visible: true,
            locked: false,
            content: 'x',
            style: {},
            regionId: 'r2',
            sourceRef: null
          }
        ]
      },
      'agent'
    )
    expect(withElements.changed).toBe(false)
    expect(withElements.reason).toContain('不能直接带入元素')
  })

  it('至少保留一页', () => {
    const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    const blocked = deletePage(base, 'page_1')
    expect(blocked.changed).toBe(false)
    expect(blocked.reason).toContain('至少保留一页')
    expect(blocked.project.pages).toHaveLength(1)
  })

  it('页面结构变更可 undo / redo', () => {
    const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    const added = addPage(base, { name: '第二版' })
    expect(added.project.pages).toHaveLength(2)

    const undone = undo(added.project)
    expect(undone.project.pages).toHaveLength(1)

    const redone = redo(undone.project)
    expect(redone.project.pages).toHaveLength(2)
    expect(redone.project.pages[1]?.name).toBe('第二版')
  })
})
