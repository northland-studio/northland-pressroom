import { describe, expect, it } from 'vitest'
import {
  addElement,
  addPage,
  addRegion,
  createEmptyProject,
  type PublicationElement,
  type PublicationPage,
  type PublicationProject,
  type PublicationRegion,
  type PublicationStatus,
  type SourceReference
} from '@pressroom/publication-schema'
import {
  checkBounds,
  checkBrokenImage,
  checkElementCollision,
  checkEmptyRequiredRegion,
  checkInvalidPageNumber,
  checkInvalidSourceReference,
  checkLockedRegionViolation,
  checkMissingAsset,
  checkMissingMetadata,
  checkOverflow,
  checkRegionBoundary,
  checkSparseRegion,
  checkTextOverflow,
  checkTextTooSmall,
  runProgrammaticChecks
} from './checks'

const ALL_KINDS = [
  'bounds',
  'broken_image',
  'element_collision',
  'empty_required_region',
  'invalid_page_number',
  'invalid_source_reference',
  'locked_region_violation',
  'missing_asset',
  'missing_metadata',
  'overflow',
  'region_boundary',
  'sparse_region',
  'text_overflow',
  'text_too_small'
]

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

function sourceRef(overrides: Partial<SourceReference> = {}): SourceReference {
  return {
    id: 'src_1',
    kind: 'submission',
    title: '投稿 A',
    reliability: 'unverified',
    retrievedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

function build(regions: PublicationRegion[], elements: PublicationElement[]): PublicationProject {
  let project = createEmptyProject({ publicationType: 'xuanjian-weekly', title: '第 86 期' })
  for (const item of regions) project = addRegion(project, item, 'manual').project
  for (const item of elements) project = addElement(project, item, 'manual').project
  return project
}

function elementIdsOf(results: { elementIds?: string[] }[]): string[] {
  return results.map((result) => result.elementIds?.[0] ?? '').sort()
}

/** 一个把 12 类问题全部踩到的工程 */
function brokenProject(): PublicationProject {
  const project = build(
    [
      region({ id: 'reg_ws', name: '头条工作区' }),
      region({
        id: 'reg_static',
        type: 'static',
        name: '底图区',
        x: 900,
        y: 0,
        width: 800,
        height: 600
      }),
      region({ id: 'reg_empty', name: '副栏工作区', x: 0, y: 700, width: 800, height: 600 })
    ],
    [
      element({ id: 'el_oob', regionId: null, x: 2400, y: 10, width: 200, height: 40 }),
      element({ id: 'el_over', regionId: 'reg_ws', x: 700, y: 10, width: 200, height: 40 }),
      element({
        id: 'el_dangling',
        regionId: 'reg_missing',
        x: 10,
        y: 100,
        width: 100,
        height: 40
      }),
      element({ id: 'el_a', regionId: 'reg_static', x: 950, y: 10, width: 200, height: 200 }),
      element({ id: 'el_b', regionId: 'reg_static', x: 1000, y: 60, width: 200, height: 200 }),
      element({
        id: 'el_long',
        regionId: 'reg_ws',
        x: 10,
        y: 200,
        width: 100,
        height: 20,
        content: '北域出版工坊'.repeat(10)
      }),
      element({
        id: 'el_img_empty',
        type: 'Image',
        regionId: 'reg_ws',
        x: 300,
        y: 300,
        width: 100,
        height: 100,
        content: ''
      }),
      element({
        id: 'el_img_broken',
        type: 'Image',
        regionId: 'reg_ws',
        x: 500,
        y: 300,
        width: 100,
        height: 100,
        content: 'assets/cover.pdf'
      }),
      element({
        id: 'el_page',
        type: 'PageNumber',
        regionId: 'reg_ws',
        x: 10,
        y: 400,
        width: 100,
        height: 40,
        content: 'abc'
      }),
      element({
        id: 'el_src',
        regionId: 'reg_ws',
        x: 200,
        y: 400,
        width: 100,
        height: 40,
        sourceRef: 'src_missing'
      })
    ]
  )
  return {
    ...project,
    sourceRefs: [sourceRef({ id: 'src_unused' })],
    metadata: { ...project.metadata, title: '', status: 'archived' as PublicationStatus }
  }
}

describe('layout-engine programmatic checks', () => {
  it('干净的工程不产生任何检查结果', () => {
    const project = build(
      [region()],
      [
        // 字号不小于画布最小字号，且元素覆盖面积超过工作区的 25%
        element({ width: 760, height: 200, style: { fontSize: 48 } }),
        element({
          id: 'el_img',
          type: 'Image',
          x: 300,
          y: 210,
          width: 200,
          height: 200,
          content: 'https://example.com/cover.png'
        }),
        element({
          id: 'el_page',
          type: 'PageNumber',
          x: 10,
          y: 420,
          width: 100,
          height: 40,
          content: '12',
          style: { fontSize: 48 }
        })
      ]
    )
    expect(runProgrammaticChecks(project)).toEqual([])
  })

  it('text_too_small：字号低于画布最小字号', () => {
    const project = build(
      [region()],
      [
        element({ id: 'el_small', style: { fontSize: 20 } }),
        element({ id: 'el_ok', x: 10, y: 300, style: { fontSize: 48 } }),
        element({ id: 'el_img', type: 'Image', x: 300, y: 300, content: 'https://a.com/b.png' })
      ]
    )
    const results = checkTextTooSmall(project)
    expect(elementIdsOf(results)).toEqual(['el_small'])
    expect(results[0]?.severity).toBe('warning')
    expect(results[0]?.message).toContain('最小字号')
  })

  it('sparse_region：Agent 工作区填充率过低', () => {
    const sparse = build([region()], [element({ width: 200, height: 40, style: { fontSize: 48 } })])
    const results = checkSparseRegion(sparse)
    expect(results).toHaveLength(1)
    expect(results[0]?.kind).toBe('sparse_region')
    expect(results[0]?.severity).toBe('warning')
    expect(results[0]?.regionIds).toEqual(['reg_1'])

    const filled = build(
      [region()],
      [element({ width: 760, height: 300, style: { fontSize: 48 } })]
    )
    expect(checkSparseRegion(filled)).toEqual([])

    // 完全空白的区域由 empty_required_region 负责，不重复报告
    expect(checkSparseRegion(build([region()], []))).toEqual([])
  })

  it('bounds：元素超出画布', () => {
    const project = build(
      [region()],
      [element({ id: 'el_oob', regionId: null, x: 2400, y: 10, width: 200, height: 40 })]
    )
    const results = checkBounds(project)
    expect(results).toHaveLength(1)
    expect(results[0]?.kind).toBe('bounds')
    expect(results[0]?.severity).toBe('error')
    expect(results[0]?.source).toBe('programmatic')
    expect(results[0]?.message).toContain('右侧溢出 120px')
    expect(checkOverflow(project)).toEqual([])
  })

  it('overflow：元素超出所属区域', () => {
    const project = build([region()], [element({ id: 'el_over', x: 700, y: 10, width: 200 })])
    const results = checkOverflow(project)
    expect(results).toHaveLength(1)
    expect(results[0]?.kind).toBe('overflow')
    expect(results[0]?.severity).toBe('error')
    expect(results[0]?.regionIds).toEqual(['reg_1'])
    expect(checkBounds(project)).toEqual([])
  })

  it('region_boundary：regionId 指向不存在的区域', () => {
    const project = build([region()], [element({ id: 'el_dangling', regionId: 'reg_missing' })])
    const results = checkRegionBoundary(project)
    expect(results).toHaveLength(1)
    expect(results[0]?.kind).toBe('region_boundary')
    expect(results[0]?.severity).toBe('error')
    expect(results[0]?.regionIds).toEqual(['reg_missing'])
  })

  it('element_collision：两个可见元素重叠', () => {
    const project = build(
      [region()],
      [
        element({ id: 'el_a', x: 10, y: 10, width: 200, height: 200 }),
        element({ id: 'el_b', x: 100, y: 100, width: 200, height: 200 })
      ]
    )
    const results = checkElementCollision(project)
    expect(results).toHaveLength(1)
    expect(results[0]?.kind).toBe('element_collision')
    expect(results[0]?.severity).toBe('error')
    expect(results[0]?.elementIds).toEqual(['el_a', 'el_b'])
  })

  it('element_collision：忽略编组父子与 Divider 装饰线', () => {
    const grouped = build(
      [region()],
      [
        element({ id: 'el_a', x: 10, y: 10, width: 100, height: 100 }),
        element({ id: 'el_b', x: 50, y: 50, width: 100, height: 100 }),
        element({
          id: 'el_group',
          type: 'Group',
          x: 10,
          y: 10,
          width: 140,
          height: 140,
          content: '',
          children: ['el_a', 'el_b']
        })
      ]
    )
    // 只剩 el_a 与 el_b 这一对，编组与子元素之间不算碰撞
    expect(checkElementCollision(grouped)).toHaveLength(1)

    const withDivider = build(
      [region()],
      [
        element({ id: 'el_text' }),
        element({ id: 'el_divider', type: 'Divider', x: 10, y: 30, width: 200, height: 2 })
      ]
    )
    expect(checkElementCollision(withDivider)).toEqual([])
  })

  it('locked_region_violation：static / human_locked / 已锁定区域内的未锁定元素', () => {
    const inStatic = build([region({ type: 'static', name: '底图区' })], [element()])
    expect(checkLockedRegionViolation(inStatic).map((r) => r.kind)).toEqual([
      'locked_region_violation'
    ])
    expect(checkLockedRegionViolation(inStatic)[0]?.severity).toBe('error')

    const inHumanLocked = build([region({ type: 'human_locked', name: '人工区' })], [element()])
    expect(checkLockedRegionViolation(inHumanLocked)).toHaveLength(1)

    const inLockedFlag = build([region({ locked: true })], [element()])
    expect(checkLockedRegionViolation(inLockedFlag)).toHaveLength(1)

    const lockedElement = build([region({ type: 'static' })], [element({ locked: true })])
    expect(checkLockedRegionViolation(lockedElement)).toEqual([])

    const hiddenElement = build([region({ type: 'static' })], [element({ visible: false })])
    expect(checkLockedRegionViolation(hiddenElement)).toEqual([])
  })

  it('missing_asset：图片内容为空或引用不存在的资产', () => {
    const project = build(
      [region()],
      [
        element({ id: 'el_empty', type: 'Image', content: '' }),
        element({ id: 'el_dangling', type: 'Image', x: 300, y: 10, content: 'asset_missing' })
      ]
    )
    const results = checkMissingAsset(project)
    expect(results).toHaveLength(2)
    expect(results.every((result) => result.severity === 'error')).toBe(true)
    expect(elementIdsOf(results)).toEqual(['el_dangling', 'el_empty'])

    const withAsset = {
      ...project,
      assets: [{ id: 'asset_missing', type: 'image' as const, name: '封面', uri: 'file:///a.png' }]
    }
    expect(elementIdsOf(checkMissingAsset(withAsset))).toEqual(['el_empty'])
  })

  it('broken_image：内容不是可用的图片引用', () => {
    const project = build(
      [region()],
      [
        element({ id: 'el_bad', type: 'Image', content: 'assets/cover.pdf' }),
        element({ id: 'el_http', type: 'Image', x: 300, y: 10, content: 'https://a.com/b.png' }),
        element({
          id: 'el_data',
          type: 'Image',
          x: 600,
          y: 10,
          content: 'data:image/png;base64,AA'
        }),
        element({ id: 'el_rel', type: 'Image', x: 10, y: 300, content: './cover.jpg' })
      ]
    )
    const results = checkBrokenImage(project)
    expect(results).toHaveLength(1)
    expect(results[0]?.kind).toBe('broken_image')
    expect(results[0]?.severity).toBe('error')
    expect(results[0]?.elementIds).toEqual(['el_bad'])
  })

  it('broken_image：自定义协议（asset://）即使带图片扩展名也判为不可用', () => {
    const project = build(
      [region()],
      [
        element({ id: 'el_asset', type: 'Image', content: 'asset://NORTHLAND.png' }),
        element({ id: 'el_file', type: 'Image', x: 300, y: 10, content: 'file:///C:/a.png' }),
        element({ id: 'el_drive', type: 'Image', x: 600, y: 10, content: 'C:\\images\\a.png' })
      ]
    )
    const results = checkBrokenImage(project)
    expect(results.map((item) => item.elementIds?.join())).toEqual(['el_asset'])
  })

  it('text_overflow：估算高度超出框高', () => {
    const project = build(
      [region()],
      [
        element({
          id: 'el_long',
          width: 100,
          height: 20,
          content: '北域出版工坊'.repeat(10)
        }),
        element({
          id: 'el_lines',
          x: 300,
          y: 10,
          width: 200,
          height: 40,
          content: '第一段\n第二段'
        }),
        element({ id: 'el_fit', x: 10, y: 300, width: 200, height: 80 })
      ]
    )
    const results = checkTextOverflow(project)
    expect(elementIdsOf(results)).toEqual(['el_lines', 'el_long'])
    expect(results.every((result) => result.severity === 'warning')).toBe(true)
  })

  it('empty_required_region：Agent 工作区没有可见元素', () => {
    const empty = build([region()], [])
    const results = checkEmptyRequiredRegion(empty)
    expect(results).toHaveLength(1)
    expect(results[0]?.kind).toBe('empty_required_region')
    expect(results[0]?.severity).toBe('warning')
    expect(results[0]?.regionIds).toEqual(['reg_1'])

    const filled = build([region()], [element()])
    expect(checkEmptyRequiredRegion(filled)).toEqual([])
  })

  it('invalid_source_reference：悬空引用报 error，未被引用的来源报 info', () => {
    const base = build([region()], [element({ sourceRef: 'src_missing' })])
    const project = { ...base, sourceRefs: [sourceRef()] }
    const results = checkInvalidSourceReference(project)
    expect(results.filter((result) => result.severity === 'error')).toHaveLength(1)
    expect(results.filter((result) => result.severity === 'info')).toHaveLength(1)

    const referenced = { ...base, sourceRefs: [sourceRef({ id: 'src_missing' })] }
    expect(checkInvalidSourceReference(referenced)).toEqual([])
  })

  it('missing_metadata：必填元数据缺失或状态非法', () => {
    const base = build([region()], [element()])
    expect(checkMissingMetadata(base)).toEqual([])

    const blankTitle = { ...base, metadata: { ...base.metadata, title: '   ' } }
    expect(checkMissingMetadata(blankTitle)[0]?.message).toContain('metadata.title')

    const badStatus = {
      ...base,
      metadata: { ...base.metadata, status: 'archived' as PublicationStatus }
    }
    expect(checkMissingMetadata(badStatus)[0]?.message).toContain('metadata.status')

    const withIssue = createEmptyProject({
      publicationType: 'xuanjian-weekly',
      title: '第 86 期',
      issue: '第 86 期'
    })
    const issueMissing = { ...withIssue, metadata: { ...withIssue.metadata, issue: undefined } }
    expect(checkMissingMetadata(issueMissing)[0]?.message).toContain('metadata.issue')
    expect(checkMissingMetadata(issueMissing)[0]?.severity).toBe('warning')
  })

  it('invalid_page_number：页码不是正整数', () => {
    const project = build(
      [region()],
      [
        element({ id: 'el_zero', type: 'PageNumber', width: 80, content: '0' }),
        element({
          id: 'el_text',
          type: 'PageNumber',
          x: 120,
          y: 10,
          width: 80,
          content: '第 1 页'
        }),
        element({ id: 'el_ok', type: 'PageNumber', x: 240, y: 10, width: 80, content: '12' })
      ]
    )
    const results = checkInvalidPageNumber(project)
    expect(elementIdsOf(results)).toEqual(['el_text', 'el_zero'])
    expect(results.every((result) => result.severity === 'error')).toBe(true)
  })

  it('问题工程触发全部 14 类检查', () => {
    const kinds = runProgrammaticChecks(brokenProject()).map((check) => check.kind)
    expect([...new Set(kinds)]).toEqual(ALL_KINDS)
  })

  it('每一页各跑一遍检查，结果带 pageId', () => {
    const first = build(
      [region()],
      [element({ id: 'el_oob', regionId: null, x: 2400, y: 10, width: 200, height: 40 })]
    )
    const withSecond = addPage(first).project
    const secondId = withSecond.pages[1]!.id
    const project = addElement(
      withSecond,
      element({ id: 'el_page', type: 'PageNumber', regionId: null, content: 'abc' }),
      'manual',
      secondId
    ).project

    const results = runProgrammaticChecks(project)
    const byPage = (pageId: string) => results.filter((check) => check.pageId === pageId)
    expect(byPage('page_1').map((check) => check.kind)).toEqual([
      'bounds',
      'empty_required_region',
      'text_too_small'
    ])
    expect(byPage(secondId).map((check) => check.kind)).toEqual([
      'invalid_page_number',
      'text_too_small'
    ])
    expect(results.every((check) => typeof check.pageId === 'string')).toBe(true)
  })

  it('单个检查函数既接受项目也接受页面', () => {
    const project = build(
      [region()],
      [element({ id: 'el_oob', regionId: null, x: 2400, y: 10, width: 200, height: 40 })]
    )
    const page: PublicationPage = project.pages[0]!
    expect(checkBounds(page)).toHaveLength(1)
    expect(checkBounds(page)[0]?.pageId).toBe(page.id)
    expect(checkBounds(project).map((check) => check.message)).toEqual(
      checkBounds(page).map((check) => check.message)
    )
    // 项目级数据缺失时跳过：只给页面无法判断来源引用与元数据
    expect(checkInvalidSourceReference(page)).toEqual([])
    expect(checkMissingMetadata(page)).toEqual([])
  })

  it('输出稳定排序、id 唯一且不修改输入工程', () => {
    const project = brokenProject()
    const before = JSON.stringify(project)
    const first = runProgrammaticChecks(project)
    const second = runProgrammaticChecks(project)

    expect(JSON.stringify(project)).toBe(before)
    expect(first.map((check) => `${check.kind}:${check.elementIds?.[0] ?? ''}`)).toEqual(
      second.map((check) => `${check.kind}:${check.elementIds?.[0] ?? ''}`)
    )
    expect(new Set(first.map((check) => check.id)).size).toBe(first.length)
    expect(first.every((check) => check.source === 'programmatic')).toBe(true)
    expect(first.every((check) => check.createdAt.length > 0)).toBe(true)
  })
})
