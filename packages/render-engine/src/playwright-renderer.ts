/**
 * 真实渲染：结构化项目 → HTML → Playwright(chromium) → PNG / PDF。
 *
 * playwright 走动态导入，且用变量说明符加载，这样包在没有安装 playwright 时
 * 依然可以 typecheck 与单元测试；只有真正渲染时才需要它。
 */
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { buildRenderedDocument } from './document'
import type { RenderFormat, RenderRequest, RenderResult } from './types'

interface PlaywrightPage {
  setViewportSize(size: { width: number; height: number }): void
  setContent(html: string, options?: { waitUntil?: 'load' }): Promise<void>
  screenshot(options: { path: string; fullPage?: boolean }): Promise<unknown>
  pdf(options: {
    path: string
    width?: string
    height?: string
    printBackground?: boolean
  }): Promise<unknown>
}

interface PlaywrightBrowser {
  newPage(options?: { deviceScaleFactor?: number }): Promise<PlaywrightPage>
  close(): Promise<void>
}

interface PlaywrightModule {
  chromium: {
    launch(options?: { headless?: boolean }): Promise<PlaywrightBrowser>
  }
}

const PLAYWRIGHT_SPECIFIER = 'playwright'

async function loadPlaywright(): Promise<PlaywrightModule> {
  let mod: PlaywrightModule
  try {
    mod = (await import(PLAYWRIGHT_SPECIFIER)) as unknown as PlaywrightModule
  } catch (cause) {
    throw new Error(
      '无法加载 playwright，真实渲染前请先安装：' +
        'pnpm --filter @pressroom/render-engine add -D playwright && pnpm exec playwright install chromium',
      { cause }
    )
  }
  if (!mod.chromium) {
    throw new Error('playwright 模块中没有 chromium，无法渲染')
  }
  return mod
}

function resolveFileName(fileName: string | undefined, format: RenderFormat): string {
  const fallback = `render.${format}`
  const trimmed = fileName?.trim()
  if (!trimmed) return fallback
  return trimmed.toLowerCase().endsWith(`.${format}`) ? trimmed : `${trimmed}.${format}`
}

export async function renderProject(request: RenderRequest): Promise<RenderResult> {
  const { format, outDir } = request
  const scale = request.scale ?? 1
  const document = buildRenderedDocument(request.project)
  const { width, height } = document

  await mkdir(outDir, { recursive: true })
  const filePath = join(outDir, resolveFileName(request.fileName, format))

  const { chromium } = await loadPlaywright()
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ deviceScaleFactor: scale })
    page.setViewportSize({ width, height })
    await page.setContent(document.html, { waitUntil: 'load' })
    if (format === 'pdf') {
      await page.pdf({
        path: filePath,
        width: `${width}px`,
        height: `${height}px`,
        printBackground: true
      })
    } else {
      await page.screenshot({ path: filePath, fullPage: false })
    }
  } finally {
    await browser.close()
  }

  const info = await stat(filePath)
  return {
    format,
    filePath,
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    bytes: info.size,
    renderedAt: new Date().toISOString()
  }
}
