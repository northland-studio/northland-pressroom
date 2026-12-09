import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app } from 'electron'
import { BUILTIN_SKILLS, type AgentSkill } from '@pressroom/agent-core'
import type { SkillImportResult } from '../shared/ipc'

const DIR = 'skills'
const MAX_FILES = 50
const MAX_INSTRUCTIONS = 20_000

/** 外部 skill 目录：userData/skills/*.md（用户可写） */
export function skillsDir(): string {
  return join(app.getPath('userData'), DIR)
}

/** 安装目录随包携带的只读补充 skill 目录 */
export function bundledSkillsDir(): string | null {
  const candidate = app.isPackaged
    ? join(process.resourcesPath, 'skills')
    : join(app.getAppPath(), 'resources', 'skills')
  return existsSync(candidate) ? candidate : null
}

export function ensureSkillsDir(): void {
  if (!existsSync(skillsDir())) {
    void mkdir(skillsDir(), { recursive: true })
  }
}

interface Frontmatter {
  id?: string
  name?: string
  description?: string
  columns?: number
  typeScale?: { headline?: number; subhead?: number; body?: number; caption?: number }
}

/**
 * 解析带 frontmatter 的 markdown：
 *
 * ```
 * ---
 * id: poster
 * name: 海报版式
 * description: 大标题 + 满版图
 * columns: 1
 * typeScale: { headline: 10, body: 55 }
 * ---
 * 正文即 instructions
 * ```
 */
function parseSkill(fileName: string, text: string): AgentSkill | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!match) return null
  const [, rawMeta = '', body = ''] = match

  const meta: Frontmatter = {}
  for (const line of rawMeta.split(/\r?\n/)) {
    const separator = line.indexOf(':')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    if (key === 'id') meta.id = value
    else if (key === 'name') meta.name = value
    else if (key === 'description') meta.description = value
    else if (key === 'columns') {
      const columns = Number(value)
      if (Number.isInteger(columns) && columns >= 1 && columns <= 4) meta.columns = columns
    } else if (key === 'typeScale') {
      const scale: NonNullable<Frontmatter['typeScale']> = {}
      for (const pair of value.replace(/[{}]/g, '').split(',')) {
        const [name, raw] = pair.split(':').map((part) => part?.trim())
        const divisor = Number(raw)
        if (name === undefined || !Number.isFinite(divisor) || divisor <= 0) continue
        if (name === 'headline' || name === 'subhead' || name === 'body' || name === 'caption') {
          scale[name] = divisor
        }
      }
      if (Object.keys(scale).length > 0) meta.typeScale = scale
    }
  }

  const instructions = body.trim().slice(0, MAX_INSTRUCTIONS)
  const id = meta.id?.trim() || fileName.replace(/\.md$/i, '')
  if (id.length === 0 || instructions.length === 0) return null

  return {
    id,
    name: meta.name?.trim() || id,
    description: meta.description?.trim() || '外部 skill',
    instructions,
    typeScale: meta.typeScale,
    columns: meta.columns,
    source: 'external'
  }
}

async function readSkillsIn(dir: string, source: 'external' | 'builtin'): Promise<AgentSkill[]> {
  if (!existsSync(dir)) return []
  let files: string[]
  try {
    files = (await readdir(dir))
      .filter((name) => name.toLowerCase().endsWith('.md'))
      .slice(0, MAX_FILES)
  } catch {
    return []
  }

  const skills: AgentSkill[] = []
  const seen = new Set<string>()
  for (const file of files) {
    try {
      const parsed = parseSkill(file, await readFile(join(dir, file), 'utf8'))
      if (!parsed || seen.has(parsed.id)) continue
      seen.add(parsed.id)
      skills.push({ ...parsed, source })
    } catch {
      // 单个文件读取失败不影响其它 skill
    }
  }
  return skills
}

/**
 * 内置 + 用户目录 + 安装目录只读补充。
 * 优先级：内置 < 安装目录 < userData，同 id 时后者覆盖前者。
 */
export async function listSkills(): Promise<AgentSkill[]> {
  const bundled = bundledSkillsDir()
  const supplements = bundled ? await readSkillsIn(bundled, 'builtin') : ([] as AgentSkill[])
  const external = await readSkillsIn(skillsDir(), 'external')

  const externalIds = new Set(external.map((skill) => skill.id))
  const supplementIds = new Set(supplements.map((skill) => skill.id))
  return [
    ...BUILTIN_SKILLS.filter((skill) => !supplementIds.has(skill.id) && !externalIds.has(skill.id)),
    ...supplements.filter((skill) => !externalIds.has(skill.id)),
    ...external
  ]
}

/** 导入 skill 文件到 userData/skills；校验 frontmatter 与正文有效 */
export async function importSkillFiles(paths: string[]): Promise<SkillImportResult> {
  await mkdir(skillsDir(), { recursive: true })
  const failed: string[] = []
  let imported = 0

  for (const source of paths) {
    try {
      if (!source.toLowerCase().endsWith('.md')) throw new Error('仅支持 .md 文件')
      const text = await readFile(source, 'utf8')
      const skill = parseSkill(basename(source), text)
      if (!skill) throw new Error('缺少 frontmatter 或正文为空')
      await copyFile(source, join(skillsDir(), basename(source)))
      imported += 1
    } catch {
      failed.push(basename(source))
    }
  }

  return { imported, failed }
}

/** 删除 userData 下的外部 skill（内置与安装目录补充不可删） */
export async function deleteSkill(id: string): Promise<void> {
  const dir = skillsDir()
  if (!existsSync(dir)) return
  const files = (await readdir(dir)).filter((name) => name.toLowerCase().endsWith('.md'))
  for (const file of files) {
    try {
      const skill = parseSkill(file, await readFile(join(dir, file), 'utf8'))
      if (skill?.id === id) {
        await unlink(join(dir, file))
        return
      }
    } catch {
      // 忽略无法解析的文件
    }
  }
}
