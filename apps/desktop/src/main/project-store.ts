import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  parseProject,
  serializeProject,
  type PublicationProject
} from '@pressroom/publication-schema'

export interface LoadResult {
  project: PublicationProject
  filePath: string
}

/** 读取 .xpress 项目文件 */
export async function loadProjectFile(filePath: string): Promise<LoadResult> {
  const text = await readFile(filePath, 'utf8')
  const parsed = parseProject(text)
  if (!parsed.ok) throw new Error(`项目文件无法解析：${parsed.error}`)
  return { project: parsed.value, filePath }
}

/**
 * 原子保存：先写临时文件再 rename，避免崩溃导致项目损坏。
 * 同时保留一份 .bak，便于人工恢复。
 */
export async function saveProjectFile(
  project: PublicationProject,
  filePath: string
): Promise<void> {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })

  const tmp = join(dir, `.${randomUUID()}.tmp`)
  const bak = `${filePath}.bak`

  await writeFile(tmp, serializeProject(project), 'utf8')
  try {
    await rename(filePath, bak)
  } catch {
    // 首次保存时目标文件不存在，忽略
  }
  await rename(tmp, filePath)
}
