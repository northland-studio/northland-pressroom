import { describe, expect, it } from 'vitest'
import { createEmptyProject, parseProject, serializeProject, validateProject } from './project'
import type { PublicationElement } from './types'

function textElement(overrides: Partial<PublicationElement> = {}): PublicationElement {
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
    regionId: null,
    sourceRef: null,
    ...overrides
  }
}

describe('publication-schema', () => {
  it('createEmptyProject 产出合法项目', () => {
    const project = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    const result = validateProject(project)
    expect(result.ok).toBe(true)
    expect(project.metadata.status).toBe('draft')
    expect(project.agentState.status).toBe('idle')
  })

  it('serialize → parse 往返一致', () => {
    const project = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    project.elements.push(textElement())
    const parsed = parseProject(serializeProject(project))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.elements).toHaveLength(1)
      expect(parsed.value.id).toBe(project.id)
    }
  })

  it('parseProject 拒绝非法文件', () => {
    expect(parseProject('not json').ok).toBe(false)
    expect(parseProject(JSON.stringify({ format: 'other' })).ok).toBe(false)
  })

  it('validateProject 报告缺失字段', () => {
    const project = createEmptyProject({ publicationType: 'x', title: 'y' }) as unknown as Record<
      string,
      unknown
    >
    delete project.canvas
    const result = validateProject(project)
    expect(result.ok).toBe(false)
  })
})
