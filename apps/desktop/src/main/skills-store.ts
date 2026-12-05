import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import { BUILTIN_SKILLS, type AgentSkill } from '@pressroom/agent-core'

const DIR = 'skills'
const MAX_FILES = 50
const MAX_INSTRUCTIONS = 20_000

/** 外部 skill 目录：userData/skills/*.md */
export function skillsDir(): string {
  return join(app.getPath('userData'), DIR)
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

async function readExternalSkills(): Promise<AgentSkill[]> {
  const dir = skillsDir()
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
      const skill = parseSkill(file, await readFile(join(dir, file), 'utf8'))
      if (!skill || seen.has(skill.id)) continue
      seen.add(skill.id)
      skills.push(skill)
    } catch {
      // 单个文件读取失败不影响其它 skill
    }
  }
  return skills
}

/** 内置 + 外部 skill；同 id 时外部覆盖内置 */
export async function listSkills(): Promise<AgentSkill[]> {
  const external = await readExternalSkills()
  const externalIds = new Set(external.map((skill) => skill.id))
  return [...BUILTIN_SKILLS.filter((skill) => !externalIds.has(skill.id)), ...external]
}
