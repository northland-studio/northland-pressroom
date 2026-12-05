import { describe, expect, it } from 'vitest'
import {
  addElement,
  addRegion,
  canRedo,
  canUndo,
  deleteElement,
  deleteRegion,
  groupElements,
  moveElement,
  redo,
  ungroupElements,
  undo,
  updateRegion
} from './operations'
import { createEmptyProject } from './project'
import type { PublicationElement, PublicationProject, PublicationRegion } from './types'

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

function projectWithRegion(): PublicationProject {
  const base = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
  const added = addRegion(base, region(), 'manual')
  expect(added.changed).toBe(true)
  return added.project
}

describe('publication-schema operations', () => {
  it('人工操作写入 history 并可 undo / redo', () => {
    let project = projectWithRegion()
    project = addElement(project, element(), 'manual').project
    expect(project.elements).toHaveLength(1)
    expect(canUndo(project)).toBe(true)

    const undone = undo(project)
    expect(undone.project.elements).toHaveLength(0)
    expect(canRedo(undone.project)).toBe(true)

    const redone = redo(undone.project)
    expect(redone.project.elements).toHaveLength(1)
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
    const groupId = grouped.project.elements.find((e) => e.type === 'Group')!.id

    const moved = moveElement(
      grouped.project,
      groupId,
      grouped.project.elements[0]!.x + 50,
      0,
      'manual'
    )
    const childB = moved.project.elements.find((e) => e.id === 'el_b')!
    expect(childB.x).toBe(150)

    const ungrouped = ungroupElements(moved.project, groupId, 'manual')
    expect(ungrouped.project.elements.some((e) => e.type === 'Group')).toBe(false)
    expect(ungrouped.project.elements).toHaveLength(2)
  })

  it('Agent 可以删除自己工作区内的元素', () => {
    let project = projectWithRegion()
    project = addElement(project, element(), 'manual').project
    const removed = deleteElement(project, 'el_1', 'agent')
    expect(removed.changed).toBe(true)
    expect(removed.project.elements).toHaveLength(0)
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
    const groupId = grouped.project.elements.find((e) => e.type === 'Group')!.id
    const deleted = deleteElement(grouped.project, groupId, 'manual')
    expect(deleted.project.elements).toHaveLength(0)
  })
})
