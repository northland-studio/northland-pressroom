import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addPage, parseProject } from '@pressroom/publication-schema'
import {
  buildMultiPageDocument,
  buildRenderedDocument,
  renderAllPagesPng,
  renderProject
} from '@pressroom/render-engine'
import { describe, expect, it } from 'vitest'

/**
 * Golden Render 视觉回归。
 *
 * - 始终校验：模板第 1 页渲染出的 HTML 与记录的 SHA-256 一致（布局引擎改动会立刻暴露）。
 * - 设置 PRESSROOM_RENDER_E2E=1 时额外真实渲染：每页一个 PNG 与一份多页 PDF，
 *   校验尺寸并把产物写到 golden-renders/actual/。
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
  it('模板第 1 页渲染 HTML 与基线一致', async () => {
    const project = await loadTemplate()
    const page = project.pages[0]!
    const { html, width, height } = buildRenderedDocument(project, page.id)
    expect(width).toBe(page.canvas.width)
    expect(height).toBe(page.canvas.height)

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
    '真实渲染：每页一个 PNG，PDF 为一份多页文档',
    async () => {
      const template = await loadTemplate()
      const project = addPage(template, { name: '第 2 页' }).project
      await mkdir(actualDir, { recursive: true })

      const pngs = await renderAllPagesPng(project, actualDir, 'xuanjian-weekly')
      expect(pngs).toHaveLength(2)
      for (const [index, png] of pngs.entries()) {
        const canvas = project.pages[index]!.canvas
        expect(png.width).toBe(canvas.width)
        expect(png.height).toBe(canvas.height)
        expect(png.bytes).toBeGreaterThan(10_000)
        expect(png.filePath.endsWith(`xuanjian-weekly-p${index + 1}.png`)).toBe(true)
      }

      const pdf = await renderProject({
        project,
        format: 'pdf',
        outDir: actualDir,
        fileName: 'xuanjian-weekly.pdf'
      })
      expect(pdf.format).toBe('pdf')
      expect(pdf.bytes).toBeGreaterThan(10_000)

      const multi = buildMultiPageDocument(project)
      expect(multi.html).toContain('page-break-after: always')
    },
    240_000
  )
})
