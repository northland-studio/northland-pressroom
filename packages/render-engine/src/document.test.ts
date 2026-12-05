import { describe, expect, it } from 'vitest'
import type {
  PublicationAsset,
  PublicationElement,
  PublicationMetadata,
  PublicationPage,
  PublicationProject,
  PublicationRegion
} from '@pressroom/publication-schema'
import { buildMultiPageDocument, buildRenderedDocument } from './document'

const AT = '2026-01-01T00:00:00.000Z'

function element(overrides: Partial<PublicationElement> = {}): PublicationElement {
  return {
    id: 'el_1',
    type: 'Text',
    x: 10,
    y: 20,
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

function region(overrides: Partial<PublicationRegion> = {}): PublicationRegion {
  return {
    id: 'region_1',
    type: 'agent_workspace',
    name: '头版工作区',
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    locked: false,
    ...overrides
  }
}

function page(overrides: Partial<PublicationPage> = {}): PublicationPage {
  return {
    id: 'page_1',
    name: '第 1 页',
    canvas: { width: 800, height: 1200, unit: 'px' },
    regions: [],
    elements: [],
    ...overrides
  }
}

const DEFAULT_METADATA: PublicationMetadata = {
  publicationType: 'xuanjian-weekly',
  title: '第 86 期',
  issue: '第 86 期',
  date: '2026-12-05',
  status: 'draft',
  version: 1,
  createdAt: AT,
  updatedAt: AT
}

function project(
  input: {
    pages?: PublicationPage[]
    assets?: PublicationAsset[]
    metadata?: PublicationMetadata
  } = {}
): PublicationProject {
  return {
    id: 'proj_1',
    publicationType: 'xuanjian-weekly',
    title: '第 86 期',
    pages: input.pages ?? [page()],
    assets: input.assets ?? [],
    metadata: input.metadata ?? DEFAULT_METADATA,
    sourceRefs: [],
    agentState: { status: 'idle', updatedAt: AT },
    history: { entries: [], cursor: -1 },
    checks: [],
    createdAt: AT,
    updatedAt: AT
  }
}

describe('buildRenderedDocument', () => {
  it('根页面尺寸等于 canvas，且是独立 HTML 文档', () => {
    const doc = buildRenderedDocument(project())
    expect(doc.width).toBe(800)
    expect(doc.height).toBe(1200)
    expect(doc.html.startsWith('<!doctype html>')).toBe(true)
    expect(doc.html).toContain(
      '<div class="page" style="position: relative; overflow: hidden; background: #fff; width: 800px; height: 1200px;">'
    )
    expect(doc.html).not.toContain('<link')
    expect(doc.html).not.toContain('<script')
  })

  it('不渲染区域轮廓', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            regions: [region(), region({ id: 'region_2', name: '报头静态区', type: 'static' })]
          })
        ]
      })
    )
    expect(doc.html).not.toContain('region_1')
    expect(doc.html).not.toContain('region_2')
    expect(doc.html).not.toContain('头版工作区')
    expect(doc.html).not.toContain('报头静态区')
    expect(doc.html).not.toContain('outline')
  })

  it('跳过 visible === false 的元素', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            elements: [
              element({ id: 'el_visible', content: '可见内容' }),
              element({ id: 'el_hidden', content: '隐藏内容', visible: false })
            ]
          })
        ]
      })
    )
    expect(doc.html).toContain('可见内容')
    expect(doc.html).not.toContain('隐藏内容')
    expect(doc.html).not.toContain('el_hidden')
  })

  it('style 属性包含定位、旋转、层级与透明度', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            elements: [
              element({
                id: 'el_rotated',
                x: 30,
                y: 40,
                width: 120,
                height: 60,
                rotation: 15,
                zIndex: 7,
                style: { opacity: 0.5, fontSize: 24, color: '#112233' }
              })
            ]
          })
        ]
      })
    )
    const style = styleOf(doc.html, 'el_rotated')
    expect(style).toContain('position: absolute')
    expect(style).toContain('left: 30px')
    expect(style).toContain('top: 40px')
    expect(style).toContain('width: 120px')
    expect(style).toContain('height: 60px')
    expect(style).toContain('transform: rotate(15deg)')
    expect(style).toContain('z-index: 7')
    expect(style).toContain('opacity: 0.5')
    expect(style).toContain('font-size: 24px')
    expect(style).toContain('color: #112233')
  })

  it('转义文本里的 HTML 特殊字符', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [page({ elements: [element({ content: `<script>alert("x")</script> & '引号'` })] })]
      })
    )
    expect(doc.html).not.toContain('<script>')
    expect(doc.html).toContain(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;引号&#39;'
    )
  })

  it('RichText 只放行白名单排版标签', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            elements: [
              element({
                type: 'RichText',
                content: '<b>粗</b><i>斜</i><u>下划线</u><br><p>段</p><img src=x onerror=alert(1)>'
              })
            ]
          })
        ]
      })
    )
    expect(doc.html).toContain('<b>粗</b><i>斜</i><u>下划线</u><br><p>段</p>')
    expect(doc.html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('PageNumber / DateField / IssueNumber 从 metadata 解析', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            elements: [
              element({ id: 'el_page', type: 'PageNumber', content: '' }),
              element({ id: 'el_date', type: 'DateField', content: '占位日期' }),
              element({ id: 'el_issue', type: 'IssueNumber', content: '占位期号' })
            ]
          })
        ]
      })
    )
    expect(doc.html).toContain('>1</div>')
    expect(doc.html).toContain('>2026-12-05</div>')
    expect(doc.html).toContain('>第 86 期</div>')
    expect(doc.html).not.toContain('占位日期')
    expect(doc.html).not.toContain('占位期号')
  })

  it('metadata 缺失时回退到元素 content', () => {
    const doc = buildRenderedDocument(
      project({
        metadata: {
          publicationType: 'xuanjian-weekly',
          title: '第 86 期',
          status: 'draft',
          version: 1,
          createdAt: AT,
          updatedAt: AT
        },
        pages: [
          page({
            elements: [
              element({ id: 'el_date', type: 'DateField', content: '占位日期' }),
              element({ id: 'el_issue', type: 'IssueNumber', content: '占位期号' })
            ]
          })
        ]
      })
    )
    expect(doc.html).toContain('>占位日期</div>')
    expect(doc.html).toContain('>占位期号</div>')
  })

  it('Shape 输出背景、边框与圆角', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            elements: [
              element({
                id: 'el_shape',
                type: 'Shape',
                content: '',
                style: {
                  backgroundColor: '#eeeeee',
                  borderColor: '#ff0000',
                  borderWidth: 2,
                  borderRadius: 8
                }
              })
            ]
          })
        ]
      })
    )
    const style = styleOf(doc.html, 'el_shape')
    expect(style).toContain('background-color: #eeeeee')
    expect(style).toContain('border: 2px solid #ff0000')
    expect(style).toContain('border-radius: 8px')
  })

  it('Divider 输出 1–2px 的 borderColor 线条', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            elements: [
              element({
                id: 'el_divider',
                type: 'Divider',
                width: 600,
                height: 20,
                content: '',
                style: { borderColor: '#333333' }
              })
            ]
          })
        ]
      })
    )
    expect(styleOf(doc.html, 'el_divider')).toContain('border-top: 2px solid #333333')
  })

  it('Image 使用 objectFit，Group 不产生可见内容', () => {
    const doc = buildRenderedDocument(
      project({
        assets: [{ id: 'asset_1', type: 'image', name: '头图', uri: 'file:///tmp/head.png' }],
        pages: [
          page({
            elements: [
              element({
                id: 'el_image',
                type: 'Image',
                content: 'asset_1',
                style: { objectFit: 'cover' }
              }),
              element({ id: 'el_group', type: 'Group', content: '', children: ['el_image'] })
            ]
          })
        ]
      })
    )
    expect(doc.html).toContain('<img class="el el-image"')
    expect(doc.html).toContain('src="file:///tmp/head.png"')
    expect(styleOf(doc.html, 'el_image')).toContain('object-fit: cover')
    const groupStyle = styleOf(doc.html, 'el_group')
    expect(groupStyle).not.toContain('background-color')
    expect(groupStyle).not.toContain('border:')
    expect(groupStyle).not.toContain('border-radius')
  })

  it('背景图铺满页面并支持透明度', () => {
    const doc = buildRenderedDocument(
      project({
        pages: [
          page({
            background: {
              id: 'bg_1',
              uri: 'file:///tmp/bg.png',
              width: 800,
              height: 1200,
              opacity: 0.4
            }
          })
        ]
      })
    )
    expect(doc.html).toContain('<img class="page-background" src="file:///tmp/bg.png"')
    expect(doc.html).toContain('z-index: 0')
    expect(doc.html).toContain('opacity: 0.4')
  })

  it('两次构建产出完全相同的 HTML，且不修改项目', () => {
    const input = project({
      pages: [
        page({
          regions: [region()],
          elements: [
            element({ id: 'el_a', content: 'A', zIndex: 2 }),
            element({ id: 'el_b', content: 'B', zIndex: 1, rotation: -3 })
          ]
        })
      ]
    })
    const snapshot = structuredClone(input)
    const first = buildRenderedDocument(input)
    const second = buildRenderedDocument(input)
    expect(second.html).toBe(first.html)
    expect(input).toEqual(snapshot)
    expect(first.html.indexOf('el_b')).toBeLessThan(first.html.indexOf('el_a'))
  })

  it('pageId 指定渲染哪一页，页面不存在时报错', () => {
    const target = project({
      pages: [
        page({ id: 'page_1', elements: [element({ id: 'el_p1', content: '第一页' })] }),
        page({
          id: 'page_2',
          name: '第 2 页',
          canvas: { width: 600, height: 900, unit: 'px' },
          elements: [element({ id: 'el_p2', content: '第二页' })]
        })
      ]
    })

    const first = buildRenderedDocument(target)
    expect(first.html).toContain('第一页')
    expect(first.html).not.toContain('第二页')

    const second = buildRenderedDocument(target, 'page_2')
    expect(second.html).toContain('第二页')
    expect(second.html).not.toContain('第一页')
    expect(second.width).toBe(600)
    expect(second.height).toBe(900)

    expect(() => buildRenderedDocument(target, 'page_missing')).toThrow('page_missing')
  })
})

describe('buildMultiPageDocument', () => {
  const multi = project({
    pages: [
      page({ id: 'page_1', elements: [element({ id: 'el_p1', content: '第一页' })] }),
      page({
        id: 'page_2',
        name: '第 2 页',
        canvas: { width: 600, height: 900, unit: 'px' },
        elements: [element({ id: 'el_p2', content: '第二页' })]
      })
    ]
  })

  it('包含每一页，页间带分页符，尺寸取最大画布', () => {
    const doc = buildMultiPageDocument(multi)
    expect(doc.html).toContain('第一页')
    expect(doc.html).toContain('第二页')
    expect(doc.html.match(/class="page-block"/g)).toHaveLength(2)
    expect(doc.html).toContain('page-break-after: always')
    // 只有非尾页带分页符，避免导出 PDF 出现空白尾页
    expect(doc.html.match(/page-break-after: always/g)).toHaveLength(1)
    expect(doc.width).toBe(800)
    expect(doc.height).toBe(1200)
  })

  it('单页项目退化为一份单页文档', () => {
    const doc = buildMultiPageDocument(project())
    expect(doc.html).not.toContain('page-break-after: always')
    expect(doc.width).toBe(800)
    expect(doc.height).toBe(1200)
  })
})

function styleOf(html: string, elementId: string): string {
  const marker = `data-element-id="${elementId}"`
  const start = html.indexOf(marker)
  expect(start).toBeGreaterThan(-1)
  const open = html.indexOf('style="', start)
  const close = html.indexOf('"', open + 'style="'.length)
  return html.slice(open + 'style="'.length, close)
}
