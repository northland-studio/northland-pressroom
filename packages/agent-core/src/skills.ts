/**
 * 排版 Skill：把「版式知识」做成可扩展的模块。
 *
 * - 内置 skill 提供开箱可用的报纸 / 杂志版式规范；
 * - 外部 skill 由主进程从用户目录读取（markdown + frontmatter），与内置同等对待；
 * - skill 既注入系统提示，也通过 LayoutHint 影响 create_layout_plan 的字号与栏数。
 */
import { DEFAULT_LAYOUT_HINT } from '@pressroom/agent-tools'
import type { LayoutHint } from '@pressroom/agent-tools'

export interface AgentSkill {
  id: string
  name: string
  description: string
  /** 注入系统提示的版式规范（Markdown 文本） */
  instructions: string
  /** 字号阶梯：字号 = 画布宽度 ÷ 系数；缺省沿用 DEFAULT_LAYOUT_HINT */
  typeScale?: Partial<LayoutHint['typeScale']>
  /** 默认栏数 */
  columns?: number
  /** builtin：内置；external：用户目录里的 skill 文件 */
  source?: 'builtin' | 'external'
}

const NEWSPAPER_SKILL: AgentSkill = {
  id: 'newspaper',
  name: '报纸版式',
  description: '报头 + 头条 + 多栏正文 + 页脚，适合周报 / 日报',
  source: 'builtin',
  typeScale: { headline: 20, subhead: 38, body: 62, caption: 78 },
  columns: 2,
  instructions: `## 版式规范：报纸
- 字号由 create_layout_plan 按画布宽度自动推导，不要手写小字号；任何文字的字号都不得小于「画布宽度 ÷ 80」。
- 分区固定：报头区只放报名与刊号；头条区放主标题 + 导语 + 主图；主体区用 2–3 栏排正文；页脚只放程序字段。
- 每个 Agent 工作区的元素覆盖面积必须 ≥ 25%：先放大字号与图片，再增加栏数与条目，最后才考虑减页。
- 图文比：每页至少 1 张图；没有可用素材时用色块、分隔线、引语框补足视觉重量，禁止留大片空白。
- 条目顺序：最重要的新闻放头条区，其余按重要性递减排入主体区，每条都要有标题与正文。
- 素材不足时：先用 retrieve_rag / search_assets 补充；仍不足就减少页数或放大字号并补装饰元素，不许把两页撑成空壳。
- 结束前必须运行 run_programmatic_check，出现 text_too_small / sparse_region 时先修正再 finish。`
}

const MAGAZINE_SKILL: AgentSkill = {
  id: 'magazine',
  name: '杂志版式',
  description: '大标题 + 大图 + 宽松留白，适合专题 / 特刊',
  source: 'builtin',
  typeScale: { headline: 14, subhead: 30, body: 55, caption: 70 },
  columns: 1,
  instructions: `## 版式规范：杂志
- 标题要大：主标题字号约为画布宽度的 1/14，正文约为 1/55，图注约为 1/70。
- 单栏为主、留白充足：正文块之间至少留一个正文行高，图片占比可以超过正文。
- 每个 Agent 工作区的元素覆盖面积必须 ≥ 25%；宁可减少条目、放大字号与图片，也不要塞满小字。
- 结束前必须运行 run_programmatic_check，出现 text_too_small / sparse_region 时先修正再 finish。`
}

export const BUILTIN_SKILLS: readonly AgentSkill[] = [NEWSPAPER_SKILL, MAGAZINE_SKILL]

/** 按 id 选出启用的 skill，保持传入顺序；未知的 id 忽略 */
export function selectSkills(all: readonly AgentSkill[], ids: readonly string[]): AgentSkill[] {
  const byId = new Map(all.map((skill) => [skill.id, skill] as const))
  const selected: AgentSkill[] = []
  for (const id of ids) {
    const skill = byId.get(id)
    if (skill && !selected.includes(skill)) selected.push(skill)
  }
  return selected
}

/** 汇总 skill 的字号阶梯与栏数：后面的 skill 覆盖前面的同名项 */
export function resolveLayoutHint(skills: readonly AgentSkill[]): LayoutHint {
  const hint: LayoutHint = {
    typeScale: { ...DEFAULT_LAYOUT_HINT.typeScale },
    columns: DEFAULT_LAYOUT_HINT.columns
  }
  for (const skill of skills) {
    if (skill.typeScale) hint.typeScale = { ...hint.typeScale, ...skill.typeScale }
    if (skill.columns !== undefined) hint.columns = skill.columns
  }
  return hint
}

/** 拼进系统提示的 skill 段落；没有启用 skill 时返回空串 */
export function renderSkillPrompt(skills: readonly AgentSkill[]): string {
  if (skills.length === 0) return ''
  return skills
    .map((skill) => `### Skill：${skill.name}（${skill.id}）\n${skill.instructions.trim()}`)
    .join('\n\n')
}
