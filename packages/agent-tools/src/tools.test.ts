import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentBudget } from '@pressroom/agent-core'
import type { ModelProvider } from '@pressroom/model-provider'
import { addPage, createEmptyProject } from '@pressroom/publication-schema'
import type {
  OperationResult,
  PublicationElement,
  PublicationProject
} from '@pressroom/publication-schema'
import { beforeAll, describe, expect, it } from 'vitest'
import type { z } from 'zod'
import type { ApprovalRequest, SiteBridge, ToolContext, ToolEvent } from './context'
import { AGENT_TOOL_NAMES } from './registry'
import type { AgentToolDefinition, AgentToolName } from './registry'
import { AGENT_TOOLS } from './tools'

const BUDGET: AgentBudget = {
  maxSteps: 40,
  maxIterations: 5,
  tokenBudget: 400_000,
  visionBudget: 5,
  retryLimit: 2
}

const VISION_REPORT = {
  crowded: false,
  whitespaceIssues: false,
  imageSizingIssues: false,
  headlineProminent: true,
  hierarchyIssues: false,
  misalignment: false,
  textOverflow: false,
  duplicatedInfo: false,
  notes: ['版面均衡']
}

const SITE: SiteBridge = {
  searchSubmissions: async () => ({
    items: [
      {
        id: 'sub_1',
        title: '投稿一',
        url: 'https://example.com/1',
        content: '投稿正文',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ],
    total: 1
  }),
  retrieveRag: async () => [
    {
      title: '知识条目',
      content: '知识库正文',
      sourceUrl: 'https://wiki.example.com/1',
      score: 0.9,
      headingPath: ['第一章'],
      sourceId: 'rag_1'
    }
  ],
  searchAssets: async () => [
    { id: 'asset_1', name: '配图一', uri: 'https://cdn.example.com/1.png', width: 800, height: 450 }
  ]
}

const PROVIDER: ModelProvider = {
  id: 'fake',
  textModel: 'fake-text',
  visionModel: 'fake-vision',
  generateText: async () => ({ value: '', usage: { durationMs: 1, model: 'fake-text' } }),
  generateStructured: async () => {
    throw new Error('本测试不使用 generateStructured')
  },
  vision: async () => ({
    value: JSON.stringify(VISION_REPORT),
    usage: { durationMs: 1, model: 'fake-vision' }
  })
}

let outDir = ''

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'pressroom-agent-tools-'))
})

function createProject(): PublicationProject {
  const project = createEmptyProject({ publicationType: 'newspaper', title: '测试刊' })
  project.pages[0]?.regions.push(
    {
      id: 'r_agent',
      type: 'agent_workspace',
      name: '工作区',
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      locked: false
    },
    {
      id: 'r_locked',
      type: 'human_locked',
      name: '人工区',
      x: 0,
      y: 600,
      width: 800,
      height: 200,
      locked: false
    }
  )
  return project
}

/** 取第一页（或指定页）的元素 / 区域 */
function pageOf(project: PublicationProject, pageId?: string) {
  const page = pageId === undefined ? project.pages[0] : project.pages.find((p) => p.id === pageId)
  if (!page) throw new Error(`缺少页面 ${pageId ?? 'page_1'}`)
  return page
}

function createHarness() {
  let current = createProject()
  let approved = true
  let stopped = false
  let site: SiteBridge | null = null
  let reads = 0
  let commits = 0
  const events: ToolEvent[] = []
  const approvals: ApprovalRequest[] = []

  const ctx: ToolContext = {
    getProject: () => {
      reads += 1
      return current
    },
    commit: (result: OperationResult) => {
      commits += 1
      if (result.changed) current = result.project
    },
    checks: { run: () => [] },
    render: {
      buildDocument: (project, pageId) => ({
        html: '<html></html>',
        width: pageOf(project, pageId).canvas.width,
        height: pageOf(project, pageId).canvas.height
      }),
      render: async (project, format, dir, pageId) => {
        const filePath = join(dir, `page.${format}`)
        await writeFile(filePath, Buffer.from('fake-image-bytes'))
        return {
          filePath,
          width: pageOf(project, pageId).canvas.width,
          height: pageOf(project, pageId).canvas.height,
          bytes: 16
        }
      }
    },
    provider: PROVIDER,
    get site() {
      return site
    },
    requestApproval: async (request) => {
      approvals.push(request)
      return approved
    },
    emit: (event) => events.push(event),
    budget: BUDGET,
    shouldStop: () => stopped,
    outDir
  }

  return {
    ctx,
    events,
    approvals,
    getProject: () => current,
    replaceProject: (project: PublicationProject) => {
      current = project
    },
    setApproval: (value: boolean) => {
      approved = value
    },
    setSite: (value: SiteBridge | null) => {
      site = value
    },
    setStopped: (value: boolean) => {
      stopped = value
    },
    get reads() {
      return reads
    },
    get commits() {
      return commits
    }
  }
}

function toolOf(name: AgentToolName): AgentToolDefinition {
  const tool = AGENT_TOOLS.find((candidate) => candidate.name === name)
  if (!tool) throw new Error(`缺少工具 ${name}`)
  return tool
}

function firstElement(project: PublicationProject, pageId?: string): PublicationElement {
  const element = pageOf(project, pageId).elements[0]
  if (!element) throw new Error('项目里没有元素')
  return element
}

describe('agent tools', () => {
  it('覆盖 registry 中的每个工具名', () => {
    expect(AGENT_TOOLS.map((tool) => tool.name).sort()).toEqual([...AGENT_TOOL_NAMES].sort())
  })

  it('Agent 不能在 human_locked 区域创建元素', async () => {
    const harness = createHarness()
    const result = await toolOf('create_text').execute(
      { regionId: 'r_locked', text: '越权写入' },
      harness.ctx
    )
    expect(result).toMatchObject({ ok: false })
    expect((result as { reason: string }).reason).toContain('人工锁定')
    expect(pageOf(harness.getProject()).elements).toHaveLength(0)
  })

  it('create_text 在 agent_workspace 内成功并写入 history', async () => {
    const harness = createHarness()
    const result = await toolOf('create_text').execute(
      { regionId: 'r_agent', text: '头版标题' },
      harness.ctx
    )
    expect(result).toMatchObject({ ok: true })
    const project = harness.getProject()
    expect(pageOf(project).elements).toHaveLength(1)
    expect(firstElement(project).content).toBe('头版标题')
    expect(project.history.entries).toHaveLength(1)
    expect(project.history.entries[0]?.source).toBe('agent')
  })

  it('create_text / update_text 可以调整字体族与字距等完整样式', async () => {
    const harness = createHarness()
    await toolOf('create_text').execute(
      {
        regionId: 'r_agent',
        text: '衬线标题',
        style: { fontFamily: '"Noto Serif SC", serif', letterSpacing: 2, backgroundColor: '#f5f5f5' }
      },
      harness.ctx
    )
    expect(firstElement(harness.getProject()).style).toMatchObject({
      fontFamily: '"Noto Serif SC", serif',
      letterSpacing: 2,
      backgroundColor: '#f5f5f5'
    })

    const elementId = firstElement(harness.getProject()).id
    await toolOf('update_text').execute(
      { elementId, style: { fontFamily: 'SimSun', borderWidth: 2, borderColor: '#0a1b33' } },
      harness.ctx
    )
    expect(firstElement(harness.getProject()).style).toMatchObject({
      fontFamily: 'SimSun',
      borderWidth: 2,
      borderColor: '#0a1b33'
    })
  })

  it('create_page 新增带 agent_workspace 的页面，并可复用某页区域结构', async () => {
    const harness = createHarness()
    const created = await toolOf('create_page').execute({ name: '第二版' }, harness.ctx)
    expect(created).toMatchObject({ ok: true, name: '第二版' })

    const project = harness.getProject()
    expect(project.pages).toHaveLength(2)
    const page = project.pages[1]!
    expect(page.elements).toHaveLength(0)
    expect(page.regions).toHaveLength(1)
    expect(page.regions[0]).toMatchObject({ type: 'agent_workspace', locked: false })

    // 新页的工作区可以直接排版
    const regionId = page.regions[0]!.id
    const placed = await toolOf('create_text').execute(
      { page_id: page.id, regionId, text: '第二版标题' },
      harness.ctx
    )
    expect(placed).toMatchObject({ ok: true })

    const copied = await toolOf('create_page').execute(
      { name: '第三版', copy_regions_from_page_id: page.id },
      harness.ctx
    )
    expect(copied).toMatchObject({ ok: true })
    const third = harness.getProject().pages[2]!
    expect(third.regions[0]?.type).toBe('agent_workspace')
    // 复用区域结构不带元素
    expect(third.elements).toHaveLength(0)
  })

  it('create_image 支持填充模式与框内缩放比例', async () => {
    const harness = createHarness()
    const result = await toolOf('create_image').execute(
      {
        regionId: 'r_agent',
        uri: 'https://cdn.xuanjian.top/pressroom/a.png',
        style: { objectFit: 'contain', imageScale: 150 }
      },
      harness.ctx
    )
    expect(result).toMatchObject({ ok: true })
    expect(firstElement(harness.getProject()).style).toMatchObject({
      objectFit: 'contain',
      imageScale: 150
    })

    // 越界比例由入参 schema 拦截（运行时由 Mastra 在调用前校验）
    const schema = toolOf('create_image').input as z.ZodTypeAny
    expect(
      schema.safeParse({
        regionId: 'r_agent',
        uri: 'https://cdn.xuanjian.top/pressroom/b.png',
        style: { imageScale: 900 }
      }).success
    ).toBe(false)
  })

  it('create_image / apply_layout_plan 拒绝 asset:// 之类的自定义协议', async () => {
    const harness = createHarness()
    const rejected = await toolOf('create_image').execute(
      { regionId: 'r_agent', uri: 'asset://NORTHLAND.png' },
      harness.ctx
    )
    expect(rejected).toMatchObject({ ok: false })
    expect((rejected as { reason: string }).reason).toContain('图片地址不可用')
    expect(pageOf(harness.getProject()).elements).toHaveLength(0)

    const plan = await toolOf('apply_layout_plan').execute(
      {
        specs: [
          {
            regionId: 'r_agent',
            type: 'Image',
            content: 'asset://NORTHLAND.png',
            x: 0,
            y: 0,
            width: 200,
            height: 200
          }
        ]
      },
      harness.ctx
    )
    expect(plan).toMatchObject({ ok: false })
    expect(pageOf(harness.getProject()).elements).toHaveLength(0)
  })

  it('search_submissions 提取可直接插图的图片地址', async () => {
    const harness = createHarness()
    harness.setSite({
      ...SITE,
      searchSubmissions: async () => ({
        total: 1,
        items: [
          {
            id: 'sub_9',
            title: '带图投稿',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            files: [
              {
                kind: 'image',
                url: 'https://cdn.xuanjian.top/pressroom/a.png',
                name: 'a.png',
                mimeType: 'image/png',
                size: 1024,
                width: 800,
                height: 600
              },
              {
                kind: 'attachment',
                url: 'https://cdn.xuanjian.top/pressroom/b.pdf',
                name: 'b.pdf',
                mimeType: 'application/pdf',
                size: 2048
              }
            ]
          }
        ]
      })
    })

    const result = (await toolOf('search_submissions').execute({}, harness.ctx)) as {
      ok: boolean
      images: { url: string; name?: string }[]
    }
    expect(result.ok).toBe(true)
    expect(result.images).toHaveLength(1)
    expect(result.images[0]).toMatchObject({
      url: 'https://cdn.xuanjian.top/pressroom/a.png',
      name: 'a.png'
    })
  })

  it('delete_element 先请求批准，被拒绝时拒绝删除', async () => {
    const harness = createHarness()
    await toolOf('create_text').execute({ regionId: 'r_agent', text: '待删除' }, harness.ctx)
    const elementId = firstElement(harness.getProject()).id

    harness.setApproval(false)
    const denied = await toolOf('delete_element').execute({ elementId }, harness.ctx)
    expect(denied).toEqual({ ok: false, reason: 'approval_denied' })
    expect(harness.approvals).toHaveLength(1)
    expect(pageOf(harness.getProject()).elements).toHaveLength(1)

    harness.setApproval(true)
    const approved = await toolOf('delete_element').execute({ elementId }, harness.ctx)
    expect(approved).toMatchObject({ ok: true })
    expect(harness.approvals).toHaveLength(2)
    expect(pageOf(harness.getProject()).elements).toHaveLength(0)
  })

  it('search_submissions：站点未连接返回 ok:false，连接后登记 unverified 引用', async () => {
    const harness = createHarness()
    const offline = await toolOf('search_submissions').execute({ q: '新闻' }, harness.ctx)
    expect(offline).toEqual({ ok: false, reason: '站点未连接' })

    harness.setSite(SITE)
    const online = await toolOf('search_submissions').execute({ q: '新闻' }, harness.ctx)
    expect(online).toMatchObject({ ok: true, total: 1 })
    const refs = harness.getProject().sourceRefs
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ kind: 'submission', reliability: 'unverified' })
  })

  it('search_submissions 默认过滤超过一周的陈旧投稿', async () => {
    const harness = createHarness()
    const stale = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const fresh = new Date().toISOString()
    harness.setSite({
      ...SITE,
      searchSubmissions: async () => ({
        total: 2,
        items: [
          { id: 'old', title: '旧投稿', createdAt: stale, updatedAt: stale },
          { id: 'new', title: '新投稿', createdAt: fresh, updatedAt: fresh }
        ]
      })
    })

    const filtered = (await toolOf('search_submissions').execute({}, harness.ctx)) as {
      ok: boolean
      items: { id: string }[]
      staleExcluded: number
    }
    expect(filtered.ok).toBe(true)
    expect(filtered.items.map((item) => item.id)).toEqual(['new'])
    expect(filtered.staleExcluded).toBe(1)
    expect(harness.getProject().sourceRefs).toHaveLength(1)

    const withStale = (await toolOf('search_submissions').execute(
      { include_stale: true },
      harness.ctx
    )) as { items: { id: string }[] }
    expect(withStale.items.map((item) => item.id)).toEqual(['old', 'new'])
  })

  it('retrieve_rag 登记 verified 引用', async () => {
    const harness = createHarness()
    harness.setSite(SITE)
    const result = await toolOf('retrieve_rag').execute({ query: '出版规范' }, harness.ctx)
    expect(result).toMatchObject({ ok: true })
    expect(harness.getProject().sourceRefs[0]).toMatchObject({
      kind: 'rag',
      reliability: 'verified'
    })
  })

  it('create_image 登记素材与来源引用', async () => {
    const harness = createHarness()
    const result = await toolOf('create_image').execute(
      {
        regionId: 'r_agent',
        uri: 'https://cdn.example.com/1.png',
        source: { kind: 'submission', title: '投稿配图', sourceId: 'sub_1' }
      },
      harness.ctx
    )
    expect(result).toMatchObject({ ok: true })
    const project = harness.getProject()
    expect(project.assets).toHaveLength(1)
    expect(project.assets[0]?.uri).toBe('https://cdn.example.com/1.png')
    expect(project.sourceRefs[0]).toMatchObject({ kind: 'submission', reliability: 'unverified' })
    expect(firstElement(project).sourceRef).toBe(project.sourceRefs[0]?.id)
  })

  it('create_layout_plan 容忍别名与未知 kind，不再整次失败', async () => {
    const harness = createHarness()
    const result = (await toolOf('create_layout_plan').execute(
      {
        regionId: 'r_agent',
        // 模型常把 items 写成 specs，把 kind 写成 title / lead / paragraph
        specs: [
          { type: 'title', text: '头条' },
          { kind: 'lead', content: '导语' },
          { role: 'paragraph', content: '正文' },
          { kind: 'unknown_kind', content: '丢弃' }
        ]
      },
      harness.ctx
    )) as { ok: boolean; plan: { specs: unknown[]; droppedItems: number } }

    expect(result.ok).toBe(true)
    expect(result.plan.specs).toHaveLength(3)
    expect(result.plan.droppedItems).toBe(1)
  })

  it('create_layout_plan 全部 kind 无法识别时返回可执行的失败原因', async () => {
    const harness = createHarness()
    const result = await toolOf('create_layout_plan').execute(
      { regionId: 'r_agent', items: [{ kind: 'banner' }] },
      harness.ctx
    )
    expect(result).toMatchObject({ ok: false })
    expect((result as { reason: string }).reason).toContain('headline')
  })

  it('apply_layout_plan 接受 plan.specs 原样回传', async () => {
    const harness = createHarness()
    const plan = (await toolOf('create_layout_plan').execute(
      { regionId: 'r_agent', items: [{ kind: 'headline', content: '标题' }] },
      harness.ctx
    )) as { plan: { specs: unknown[] } }

    const applied = await toolOf('apply_layout_plan').execute({ plan }, harness.ctx)
    expect(applied).toMatchObject({ ok: true })
    expect(pageOf(harness.getProject()).elements).toHaveLength(1)
  })

  it('create_image 拒绝不可用的图片地址，source.kind 归一到 manual', async () => {
    const harness = createHarness()
    const rejected = await toolOf('create_image').execute(
      { regionId: 'r_agent', uri: 'svg:', name: '假图' },
      harness.ctx
    )
    expect(rejected).toMatchObject({ ok: false })
    expect((rejected as { reason: string }).reason).toContain('图片地址不可用')
    expect(pageOf(harness.getProject()).elements).toHaveLength(0)

    const accepted = await toolOf('create_image').execute(
      {
        regionId: 'r_agent',
        uri: 'https://cdn.example.com/1.png',
        source: { kind: 'agent_generated', title: '生成图' }
      },
      harness.ctx
    )
    expect(accepted).toMatchObject({ ok: true })
    expect(harness.getProject().sourceRefs[0]).toMatchObject({ kind: 'manual' })
  })

  it('apply_layout_plan 跳过不可用的图片规格', async () => {
    const harness = createHarness()
    const result = (await toolOf('apply_layout_plan').execute(
      {
        specs: [
          {
            regionId: 'r_agent',
            type: 'Image',
            content: 'svg:',
            x: 0,
            y: 0,
            width: 400,
            height: 300
          },
          {
            regionId: 'r_agent',
            type: 'Text',
            content: '正文',
            x: 0,
            y: 320,
            width: 400,
            height: 100
          }
        ]
      },
      harness.ctx
    )) as { ok: boolean; created: string[]; skippedImageSpecs: number }

    expect(result.ok).toBe(true)
    expect(result.skippedImageSpecs).toBe(1)
    expect(pageOf(harness.getProject()).elements).toHaveLength(1)
    expect(firstElement(harness.getProject()).type).toBe('Text')
  })

  it('create_layout_plan 按画布推导字号、支持多栏并返回填充率', async () => {
    const harness = createHarness()
    const canvasWidth = pageOf(harness.getProject()).canvas.width
    const minimum = Math.ceil(canvasWidth / 80)

    const result = (await toolOf('create_layout_plan').execute(
      {
        regionId: 'r_agent',
        columns: 2,
        items: [
          { kind: 'headline', content: '头条' },
          { kind: 'body', content: '正文一' },
          { kind: 'body', content: '正文二' },
          { kind: 'caption', content: '图注' }
        ]
      },
      harness.ctx
    )) as {
      ok: boolean
      plan: {
        columns: number
        fillRatio: number
        specs: Array<{ x: number; width: number; style: { fontSize?: number } }>
      }
    }

    expect(result.ok).toBe(true)
    expect(result.plan.columns).toBe(2)
    expect(new Set(result.plan.specs.map((spec) => spec.x)).size).toBe(2)
    expect(result.plan.fillRatio).toBeGreaterThan(0.5)
    for (const spec of result.plan.specs) {
      if (spec.style.fontSize !== undefined) {
        expect(spec.style.fontSize).toBeGreaterThanOrEqual(minimum)
      }
    }
  })

  it('apply_layout_plan 把过小的字号抬到画布最小字号', async () => {
    const harness = createHarness()
    const canvasWidth = pageOf(harness.getProject()).canvas.width

    const result = await toolOf('apply_layout_plan').execute(
      {
        specs: [
          {
            regionId: 'r_agent',
            type: 'Text',
            content: '标题',
            x: 0,
            y: 0,
            width: 400,
            height: 100,
            style: { fontSize: 12 }
          }
        ]
      },
      harness.ctx
    )

    expect(result).toMatchObject({ ok: true })
    expect(firstElement(harness.getProject()).style.fontSize).toBe(Math.ceil(canvasWidth / 80))
  })

  it('apply_layout_plan 溢出时只能请求人工批准，不得修改区域', async () => {
    const harness = createHarness()
    const result = await toolOf('apply_layout_plan').execute(
      {
        specs: [
          {
            regionId: 'r_agent',
            type: 'Text',
            content: '溢出',
            x: 0,
            y: 500,
            width: 800,
            height: 400
          }
        ]
      },
      harness.ctx
    )
    expect(result).toMatchObject({
      ok: false,
      reason: 'region_overflow',
      requiresRegionResize: true
    })
    expect(harness.approvals).toHaveLength(1)
    expect(pageOf(harness.getProject()).elements).toHaveLength(0)
    expect(
      pageOf(harness.getProject()).regions.find((region) => region.id === 'r_agent')?.height
    ).toBe(600)
  })

  it('apply_layout_plan 在区域内时批量创建元素', async () => {
    const harness = createHarness()
    const result = await toolOf('apply_layout_plan').execute(
      {
        specs: [
          {
            regionId: 'r_agent',
            type: 'Text',
            content: '标题',
            x: 0,
            y: 0,
            width: 800,
            height: 120
          },
          {
            regionId: 'r_agent',
            type: 'Image',
            content: 'https://cdn.example.com/1.png',
            x: 0,
            y: 140,
            width: 800,
            height: 400
          }
        ]
      },
      harness.ctx
    )
    expect(result).toMatchObject({ ok: true })
    const project = harness.getProject()
    expect(pageOf(project).elements).toHaveLength(2)
    expect(project.history.entries.every((entry) => entry.source === 'agent_batch')).toBe(true)
  })

  it('page_id 指定页面，缺省第一页，页面不存在时拒绝', async () => {
    const harness = createHarness()
    const withSecond = addPage(harness.getProject()).project
    const secondId = withSecond.pages[1]!.id
    harness.replaceProject(withSecond)

    // 第二页没有任何区域
    const onSecond = await toolOf('create_text').execute(
      { page_id: secondId, regionId: 'r_agent', text: '第二页标题' },
      harness.ctx
    )
    expect(onSecond).toMatchObject({ ok: false })
    expect((onSecond as { reason: string }).reason).toContain('不存在')

    const onFirst = await toolOf('create_text').execute(
      { regionId: 'r_agent', text: '头版标题' },
      harness.ctx
    )
    expect(onFirst).toMatchObject({ ok: true })
    expect(pageOf(harness.getProject()).elements).toHaveLength(1)
    expect(pageOf(harness.getProject(), secondId).elements).toHaveLength(0)

    const missing = await toolOf('get_regions').execute({ page_id: 'page_missing' }, harness.ctx)
    expect(missing).toEqual({ ok: false, reason: '页面 page_missing 不存在' })
  })

  it('get_project 返回页面摘要', async () => {
    const harness = createHarness()
    const project = addPage(harness.getProject()).project
    harness.replaceProject(project)
    const view = (await toolOf('get_project').execute({}, harness.ctx)) as {
      pageCount: number
      pages: { id: string; name: string; regions: number; elements: number }[]
      counts: { pages: number; regions: number; elements: number }
    }
    expect(view.pageCount).toBe(2)
    expect(view.pages[0]).toMatchObject({ id: 'page_1', name: '第 1 页', regions: 2, elements: 0 })
    expect(view.pages[1]?.id).toBe(project.pages[1]?.id)
    expect(view.counts).toMatchObject({ pages: 2, regions: 2, elements: 0 })
  })

  it('run_visual_check 渲染 PNG 并校验视觉模型 JSON', async () => {
    const harness = createHarness()
    const result = await toolOf('run_visual_check').execute({}, harness.ctx)
    expect(result).toMatchObject({ ok: true })
    expect((result as { report: typeof VISION_REPORT }).report.headlineProminent).toBe(true)
    expect(harness.events.some((event) => event.kind === 'model')).toBe(true)
  })

  it('读取类工具总是重新读取当前项目', async () => {
    const harness = createHarness()
    const before = harness.reads
    await toolOf('get_regions').execute({}, harness.ctx)
    expect(harness.reads).toBeGreaterThan(before)

    harness.replaceProject({ ...harness.getProject(), title: '改名后的刊物' })
    const view = await toolOf('get_project').execute({}, harness.ctx)
    expect(view).toMatchObject({ title: '改名后的刊物' })
  })

  it('shouldStop 为 true 时所有工具短路', async () => {
    const harness = createHarness()
    harness.setStopped(true)
    for (const tool of AGENT_TOOLS) {
      const result = await tool.execute({}, harness.ctx)
      expect(result).toEqual({ ok: false, reason: 'agent_stopped' })
    }
    expect(harness.commits).toBe(0)
    expect(harness.events).toHaveLength(0)
    expect(harness.approvals).toHaveLength(0)
  })
})
