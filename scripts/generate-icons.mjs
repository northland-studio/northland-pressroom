/**
 * 应用图标流水线。
 *
 * 输入：一张 AI 生成的方形图标源图（默认 apps/desktop/build/icon-source.jpg）
 * 处理：用 Playwright 在浏览器里检测图标主体包围盒 → 裁成正方形 → 留少量透明边距
 * 输出：apps/desktop/build/icon-{size}.png、icon.png(512)、icon.ico（16/24/32/48/64/128/256）
 *
 * 用法：pnpm exec node scripts/generate-icons.mjs [源图路径]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..')
const buildDir = resolve(repoRoot, 'apps/desktop/build')
const sourcePath = resolve(process.argv[2] ?? resolve(buildDir, 'icon-source.jpg'))
const SIZES = [16, 24, 32, 48, 64, 128, 256]
const MARGIN = 0.02

const sourceBuffer = await readFile(sourcePath)
const dataUrl = `data:image/${sourcePath.endsWith('.png') ? 'png' : 'jpeg'};base64,${sourceBuffer.toString('base64')}`

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent('<canvas id="c"></canvas>')

  const pngs = await page.evaluate(
    async ({ dataUrl: url, sizes, margin }) => {
      const image = new Image()
      image.src = url
      await image.decode()

      /**
       * 从四个角开始做 Flood Fill，把与角落连通的近白色背景抠成透明。
       * 只会影响圆角图标外的白底，不会动图标内部的白色图形。
       */
      function clearCornerBackground(ctx, size) {
        const imageData = ctx.getImageData(0, 0, size, size)
        const data = imageData.data
        const visited = new Uint8Array(size * size)
        const isBackground = (index) => {
          const alpha = data[index * 4 + 3]
          // 已透明的边距像素也要能穿过，否则填充到不了图标外侧的白底
          if (alpha === 0) return true
          const r = data[index * 4]
          const g = data[index * 4 + 1]
          const b = data[index * 4 + 2]
          const chroma = Math.max(r, g, b) - Math.min(r, g, b)
          // 近白或浅灰、且几乎无色相 → 视为图标外的背景
          return r > 200 && g > 200 && b > 200 && chroma < 30
        }

        const stack = [0, size - 1, (size - 1) * size, size * size - 1]
        while (stack.length > 0) {
          const index = stack.pop()
          if (index < 0 || index >= size * size || visited[index]) continue
          visited[index] = 1
          if (!isBackground(index)) continue
          data[index * 4 + 3] = 0
          const x = index % size
          const y = Math.floor(index / size)
          if (x > 0) stack.push(index - 1)
          if (x < size - 1) stack.push(index + 1)
          if (y > 0) stack.push(index - size)
          if (y < size - 1) stack.push(index + size)
        }
        ctx.putImageData(imageData, 0, 0)
      }

      const probe = document.createElement('canvas')
      probe.width = image.naturalWidth
      probe.height = image.naturalHeight
      const pctx = probe.getContext('2d')
      pctx.drawImage(image, 0, 0)
      const { data, width, height } = pctx.getImageData(0, 0, probe.width, probe.height)

      // 主体 = 明显有色（高色度）或明显偏暗的像素；浅灰/白背景与暗角不算
      const columnHits = new Uint32Array(width)
      const rowHits = new Uint32Array(height)
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4
          const r = data[i]
          const g = data[i + 1]
          const b = data[i + 2]
          const a = data[i + 3]
          if (a < 16) continue
          const chroma = Math.max(r, g, b) - Math.min(r, g, b)
          const luminance = 0.299 * r + 0.587 * g + 0.114 * b
          if (chroma < 40 && luminance > 110) continue
          columnHits[x] += 1
          rowHits[y] += 1
        }
      }

      // 用「该列/行命中数超过阈值」过滤掉边缘细线与噪点
      const columnThreshold = Math.round(height * 0.05)
      const rowThreshold = Math.round(width * 0.05)
      let minX = width
      let minY = height
      let maxX = 0
      let maxY = 0
      for (let x = 0; x < width; x += 1) {
        if (columnHits[x] < columnThreshold) continue
        if (x < minX) minX = x
        if (x > maxX) maxX = x
      }
      for (let y = 0; y < height; y += 1) {
        if (rowHits[y] < rowThreshold) continue
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      minX = Math.max(0, minX - 2)
      minY = Math.max(0, minY - 2)
      maxX = Math.min(width - 1, maxX + 2)
      maxY = Math.min(height - 1, maxY + 2)

      // 扩成正方形并居中
      const boxWidth = maxX - minX + 1
      const boxHeight = maxY - minY + 1
      const side = Math.max(boxWidth, boxHeight)
      const originX = Math.round(minX - (side - boxWidth) / 2)
      const originY = Math.round(minY - (side - boxHeight) / 2)

      const results = []
      for (const size of sizes) {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        const pad = Math.round(size * margin)
        ctx.drawImage(image, originX, originY, side, side, pad, pad, size - pad * 2, size - pad * 2)
        clearCornerBackground(ctx, size)
        results.push({ size, base64: canvas.toDataURL('image/png').split(',')[1] })
      }
      return { results, crop: { originX, originY, side } }
    },
    { dataUrl, sizes: [...SIZES, 512], margin: MARGIN }
  )

  await mkdir(buildDir, { recursive: true })
  const buffers = new Map()
  for (const { size, base64 } of pngs.results) {
    const buffer = Buffer.from(base64, 'base64')
    buffers.set(size, buffer)
    await writeFile(resolve(buildDir, `icon-${size}.png`), buffer)
  }
  await writeFile(resolve(buildDir, 'icon.png'), buffers.get(512))

  const ico = buildIco(SIZES.map((size) => ({ size, data: buffers.get(size) })))
  await writeFile(resolve(buildDir, 'icon.ico'), ico)

  console.warn(`crop: ${JSON.stringify(pngs.crop)}`)
  console.warn(`wrote ${SIZES.length} png + icon.png(512) + icon.ico (${ico.length} bytes)`)
} finally {
  await browser.close()
}

/** ICO 容器：Vista 之后允许直接内嵌 PNG 数据 */
function buildIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  const directory = Buffer.alloc(16 * entries.length)
  let offset = header.length + directory.length
  entries.forEach((entry, index) => {
    const base = index * 16
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base)
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base + 1)
    directory.writeUInt8(0, base + 2)
    directory.writeUInt8(0, base + 3)
    directory.writeUInt16LE(1, base + 4)
    directory.writeUInt16LE(32, base + 6)
    directory.writeUInt32LE(entry.data.length, base + 8)
    directory.writeUInt32LE(offset, base + 12)
    offset += entry.data.length
  })

  return Buffer.concat([header, directory, ...entries.map((entry) => entry.data)])
}
