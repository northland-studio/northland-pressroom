import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseProject } from '@pressroom/publication-schema'
import { buildRenderedDocument, renderProject } from '@pressroom/render-engine'
import { describe, expect, it } from 'vitest'

/**
 * Golden Render 视觉回归。
 *
 * - 始终校验：模板渲染出的 HTML 与记录的 SHA-256 一致（布局引擎改动会立刻暴露）。
 * - 设置 PRESSROOM_RENDER_E2E=1 时额外真实渲染 PNG，校验尺寸并把产物写到 golden-renders/actual/。
 *
 * 更新基线：删除 templates/xuanjian-weekly/golden.html.sha256 后运行本测试会重新生成。
 */

const here = dirname(fileURLToPath(import.meta.url))
const templatePath = join(here, '../templates/xuanjian-weekly/issue-template.xpress')
const goldenPath = join(here, '../templates/xuanjian-weekly/golden.html.sha256')
const actualDir = join(here, '../golden-renders/actual')

async function loadTemplate() {
  const parsed = parseProject(await readFile(templatePath, 'utf8'))
  if (!parsed.ok) throw new Error(`模板无法解析：${parsed.error}`)
  return parsed.value
}

describe('golden render', () => {
  it('模板渲染 HTML 与基线一致', async () => {
    const project = await loadTemplate()
    const { html, width, height } = buildRenderedDocument(project)
    expect(width).toBe(project.canvas.width)
    expect(height).toBe(project.canvas.height)

    const digest = createHash('sha256').update(html).digest('hex')
    let baseline: string | null = null
    try {
      baseline = (await readFile(goldenPath, 'utf8')).trim()
    } catch {
      baseline = null
    }

    if (!baseline) {
      await writeFile(goldenPath, `${digest}\n`, 'utf8')
      throw new Error('未找到基线，已生成新的 golden.html.sha256，请复核后提交')
    }
    expect(digest).toBe(baseline)
  })

  it.skipIf(process.env['PRESSROOM_RENDER_E2E'] !== '1')(
    '真实渲染 PNG 尺寸与画布一致',
    async () => {
      const project = await loadTemplate()
      await mkdir(actualDir, { recursive: true })
      const result = await renderProject({
        project,
        format: 'png',
        outDir: actualDir,
        fileName: 'xuanjian-weekly.png'
      })
      expect(result.width).toBe(project.canvas.width)
      expect(result.height).toBe(project.canvas.height)
      expect(result.bytes).toBeGreaterThan(10_000)
    },
    180_000
  )
})
