import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentBudget } from '@pressroom/agent-core'
import type { ModelProvider } from '@pressroom/model-provider'
import { createEmptyProject } from '@pressroom/publication-schema'
import type {
  OperationResult,
  PublicationElement,
  PublicationProject
} from '@pressroom/publication-schema'
import { beforeAll, describe, expect, it } from 'vitest'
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
    items: [{ id: 'sub_1', title: '投稿一', url: 'https://example.com/1', content: '投稿正文' }],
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
  project.regions.push(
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
      buildDocument: (project) => ({
        html: '<html></html>',
        width: project.canvas.width,
        height: project.canvas.height
      }),
      render: async (project, format, dir) => {
        const filePath = join(dir, `page.${format}`)
        await writeFile(filePath, Buffer.from('fake-image-bytes'))
        return {
          filePath,
          width: project.canvas.width,
          height: project.canvas.height,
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

function firstElement(project: PublicationProject): PublicationElement {
  const element = project.elements[0]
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
    expect(harness.getProject().elements).toHaveLength(0)
  })

  it('create_text 在 agent_workspace 内成功并写入 history', async () => {
    const harness = createHarness()
    const result = await toolOf('create_text').execute(
      { regionId: 'r_agent', text: '头版标题' },
      harness.ctx
    )
    expect(result).toMatchObject({ ok: true })
    const project = harness.getProject()
    expect(project.elements).toHaveLength(1)
    expect(firstElement(project).content).toBe('头版标题')
    expect(project.history.entries).toHaveLength(1)
    expect(project.history.entries[0]?.source).toBe('agent')
  })

  it('delete_element 先请求批准，被拒绝时拒绝删除', async () => {
    const harness = createHarness()
    await toolOf('create_text').execute({ regionId: 'r_agent', text: '待删除' }, harness.ctx)
    const elementId = firstElement(harness.getProject()).id

    harness.setApproval(false)
    const denied = await toolOf('delete_element').execute({ elementId }, harness.ctx)
    expect(denied).toEqual({ ok: false, reason: 'approval_denied' })
    expect(harness.approvals).toHaveLength(1)
    expect(harness.getProject().elements).toHaveLength(1)

    harness.setApproval(true)
    const approved = await toolOf('delete_element').execute({ elementId }, harness.ctx)
    expect(approved).toMatchObject({ ok: true })
    expect(harness.approvals).toHaveLength(2)
    expect(harness.getProject().elements).toHaveLength(0)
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
    expect(harness.getProject().elements).toHaveLength(0)
    expect(harness.getProject().regions.find((region) => region.id === 'r_agent')?.height).toBe(600)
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
    expect(project.elements).toHaveLength(2)
    expect(project.history.entries.every((entry) => entry.source === 'agent_batch')).toBe(true)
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
