import { mkdtemp, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addElement,
  addPage,
  addRegion,
  createEmptyProject,
  type PublicationProject
} from '@pressroom/publication-schema'
import { describe, expect, it } from 'vitest'
import { renderAllPagesPng, renderProject } from './playwright-renderer'

/**
 * 真实渲染集成测试（需要 Playwright + Chromium）。
 * 默认跳过，设置 PRESSROOM_RENDER_E2E=1 后运行：
 *   $env:PRESSROOM_RENDER_E2E='1'; pnpm vitest run packages/render-engine
 */
const enabled = process.env['PRESSROOM_RENDER_E2E'] === '1'

function buildProject(): PublicationProject {
  let project = createEmptyProject({
    publicationType: 'xuanjian-weekly',
    title: '玄剑周报',
    issue: 'issue-086',
    canvas: { width: 800, height: 1200, unit: 'px' }
  })
  project = addRegion(
    project,
    {
      id: 'reg_1',
      type: 'agent_workspace',
      name: '头条',
      x: 40,
      y: 40,
      width: 720,
      height: 400,
      locked: false
    },
    'manual'
  ).project
  project = addElement(
    project,
    {
      id: 'el_1',
      type: 'Text',
      x: 60,
      y: 60,
      width: 600,
      height: 80,
      rotation: 0,
      zIndex: 1,
      visible: true,
      locked: false,
      content: '玄剑周报 第 86 期',
      style: { fontSize: 48, fontWeight: 700, color: '#0A1B33' },
      regionId: 'reg_1',
      sourceRef: null
    },
    'manual'
  ).project
  return project
}

describe.skipIf(!enabled)('render-engine integration', () => {
  it('把结构化项目真实渲染为 PNG', async () => {
    const project = buildProject()
    const outDir = await mkdtemp(join(tmpdir(), 'pressroom-render-'))
    const result = await renderProject({
      project,
      format: 'png',
      outDir,
      fileName: 'issue-086.png'
    })

    expect(result.format).toBe('png')
    expect(result.width).toBe(800)
    expect(result.height).toBe(1200)
    const info = await stat(result.filePath)
    expect(info.size).toBe(result.bytes)
    expect(info.size).toBeGreaterThan(1000)
  }, 120_000)

  it('多页项目：每页一个 PNG，PDF 为一份多页文档', async () => {
    const first = buildProject()
    const secondId = addPage(first).project.pages[1]!.id
    const project = addElement(
      first,
      {
        id: 'el_2',
        type: 'Text',
        x: 60,
        y: 60,
        width: 600,
        height: 80,
        rotation: 0,
        zIndex: 1,
        visible: true,
        locked: false,
        content: '第二页',
        style: { fontSize: 48, fontWeight: 700, color: '#0A1B33' },
        regionId: null,
        sourceRef: null
      },
      'manual',
      secondId
    ).project

    const outDir = await mkdtemp(join(tmpdir(), 'pressroom-render-multi-'))
    const pngs = await renderAllPagesPng(project, outDir, 'issue-086')
    expect(pngs).toHaveLength(2)
    expect(pngs[0]?.filePath.endsWith('issue-086-p1.png')).toBe(true)
    expect(pngs[1]?.filePath.endsWith('issue-086-p2.png')).toBe(true)
    for (const png of pngs) {
      expect((await stat(png.filePath)).size).toBe(png.bytes)
    }

    const pdf = await renderProject({
      project,
      format: 'pdf',
      outDir,
      fileName: 'issue-086.pdf'
    })
    expect(pdf.format).toBe('pdf')
    expect((await stat(pdf.filePath)).size).toBe(pdf.bytes)
  }, 180_000)
})
