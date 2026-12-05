import { describe, expect, it } from 'vitest'
import {
  createEmptyProject,
  getPage,
  parseProject,
  serializeProject,
  validateProject
} from './project'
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
  it('createEmptyProject 产出合法项目，默认一页', () => {
    const project = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    const result = validateProject(project)
    expect(result.ok).toBe(true)
    expect(project.metadata.status).toBe('draft')
    expect(project.agentState.status).toBe('idle')
    expect(project.pages).toHaveLength(1)
    expect(project.pages[0]?.name).toBe('第 1 页')
  })

  it('createEmptyProject 支持指定页数与画布', () => {
    const project = createEmptyProject({
      publicationType: 'xuanjian-weekly',
      title: '第 86 期',
      pageCount: 3,
      canvas: { width: 800, height: 1200, unit: 'px' }
    })
    expect(project.pages).toHaveLength(3)
    expect(project.pages[2]?.canvas).toEqual({ width: 800, height: 1200, unit: 'px' })
    expect(getPage(project)?.id).toBe('page_1')
    expect(getPage(project, 'page_3')?.name).toBe('第 3 页')
    expect(getPage(project, 'page_missing')).toBeUndefined()
  })

  it('serialize → parse 往返一致', () => {
    const project = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    project.pages[0]?.elements.push(textElement())
    const parsed = parseProject(serializeProject(project))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.pages[0]?.elements).toHaveLength(1)
      expect(parsed.value.id).toBe(project.id)
    }
  })

  it('parseProject 迁移 version 1 单页文件', () => {
    const legacy = {
      format: 'northland-pressroom/xpress',
      version: 1,
      savedAt: '2026-12-05T00:00:00.000Z',
      project: {
        id: 'proj_legacy',
        publicationType: 'xuanjian-weekly',
        title: '玄剑周报',
        canvas: { width: 2480, height: 3508, unit: 'px', dpi: 300 },
        regions: [
          {
            id: 'reg_1',
            type: 'agent_workspace',
            name: '头条工作区',
            x: 0,
            y: 0,
            width: 800,
            height: 600,
            locked: false
          }
        ],
        elements: [textElement({ regionId: 'reg_1' })],
        assets: [],
        metadata: {
          publicationType: 'xuanjian-weekly',
          title: '玄剑周报',
          status: 'draft',
          version: 1,
          createdAt: '2026-12-05T00:00:00.000Z',
          updatedAt: '2026-12-05T00:00:00.000Z'
        },
        sourceRefs: [],
        agentState: { status: 'idle', updatedAt: '2026-12-05T00:00:00.000Z' },
        history: {
          entries: [
            {
              id: 'hist_1',
              at: '2026-12-05T00:00:00.000Z',
              source: 'manual',
              label: '新建 Text 元素',
              before: { elements: [], regions: [] },
              after: { elements: [textElement({ regionId: 'reg_1' })], regions: [] }
            }
          ],
          cursor: 0
        },
        checks: [],
        createdAt: '2026-12-05T00:00:00.000Z',
        updatedAt: '2026-12-05T00:00:00.000Z'
      }
    }

    const parsed = parseProject(JSON.stringify(legacy))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.pages).toHaveLength(1)
    expect(parsed.value.pages[0]?.id).toBe('page_1')
    expect(parsed.value.pages[0]?.name).toBe('第 1 页')
    expect(parsed.value.pages[0]?.canvas.width).toBe(2480)
    expect(parsed.value.pages[0]?.elements).toHaveLength(1)
    expect(parsed.value.pages[0]?.regions).toHaveLength(1)
    expect(parsed.value.history.entries[0]?.before.pageId).toBe('page_1')
    expect(parsed.value.history.entries[0]?.after.pageId).toBe('page_1')
    expect(validateProject(parsed.value).ok).toBe(true)
  })

  it('parseProject 容忍历史快照里的非法字号（丢弃该字段而不是拒绝整个文件）', () => {
    const project = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
    project.pages[0]?.elements.push(textElement({ style: { fontSize: 0, lineHeight: -1 } }))
    const file = JSON.parse(serializeProject(project)) as {
      project: { history: { entries: Array<Record<string, unknown>> } }
    }
    const broken = textElement({ style: { fontSize: 0, color: '#000000' } })
    file.project.history.entries.push({
      id: 'hist_broken',
      at: '2026-12-05T00:00:00.000Z',
      source: 'manual',
      label: '修改 Text 元素',
      before: { pageId: 'page_1', elements: [broken], regions: [] },
      after: { pageId: 'page_1', elements: [broken], regions: [] }
    })

    const parsed = parseProject(JSON.stringify(file))

    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const entry = parsed.value.history.entries.at(-1)
    expect(entry?.after.elements[0]?.style.fontSize).toBeUndefined()
    expect(entry?.after.elements[0]?.style.color).toBe('#000000')
    expect(parsed.value.pages[0]?.elements[0]?.style.fontSize).toBeUndefined()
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
    delete project.pages
    const result = validateProject(project)
    expect(result.ok).toBe(false)
  })
})
