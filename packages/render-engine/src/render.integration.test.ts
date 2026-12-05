import { mkdtemp, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addElement, addRegion, createEmptyProject } from '@pressroom/publication-schema'
import { describe, expect, it } from 'vitest'
import { renderProject } from './playwright-renderer'

/**
 * 真实渲染集成测试（需要 Playwright + Chromium）。
 * 默认跳过，设置 PRESSROOM_RENDER_E2E=1 后运行：
 *   $env:PRESSROOM_RENDER_E2E='1'; pnpm vitest run packages/render-engine
 */
const enabled = process.env['PRESSROOM_RENDER_E2E'] === '1'

describe.skipIf(!enabled)('render-engine integration', () => {
  it('把结构化项目真实渲染为 PNG', async () => {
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
})
