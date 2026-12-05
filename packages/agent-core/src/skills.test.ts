import { describe, expect, it } from 'vitest'
import {
  BUILTIN_SKILLS,
  renderSkillPrompt,
  resolveLayoutHint,
  selectSkills,
  type AgentSkill
} from './skills'

const custom: AgentSkill = {
  id: 'poster',
  name: '海报版式',
  description: '外部 skill',
  instructions: '## 版式规范：海报\n- 主标题占满宽度',
  typeScale: { headline: 10 },
  columns: 1,
  source: 'external'
}

describe('agent skills', () => {
  it('内置 skill 覆盖报纸与杂志', () => {
    expect(BUILTIN_SKILLS.map((skill) => skill.id)).toEqual(['newspaper', 'magazine'])
    expect(BUILTIN_SKILLS.every((skill) => skill.source === 'builtin')).toBe(true)
  })

  it('selectSkills 按 id 选取并忽略未知 id', () => {
    const all = [...BUILTIN_SKILLS, custom]
    expect(selectSkills(all, ['poster', 'missing']).map((skill) => skill.id)).toEqual(['poster'])
    expect(selectSkills(all, ['magazine', 'newspaper']).map((skill) => skill.id)).toEqual([
      'magazine',
      'newspaper'
    ])
    expect(selectSkills(all, [])).toEqual([])
  })

  it('resolveLayoutHint 合并字号阶梯，后面的 skill 覆盖前面的', () => {
    const newspaper = BUILTIN_SKILLS.find((skill) => skill.id === 'newspaper')!
    const hint = resolveLayoutHint([newspaper, custom])
    expect(hint.typeScale.headline).toBe(10)
    expect(hint.typeScale.body).toBe(newspaper.typeScale?.body)
    expect(hint.columns).toBe(1)

    // 没有 skill 时回落到默认阶梯
    const fallback = resolveLayoutHint([])
    expect(fallback.typeScale.body).toBe(62)
    expect(fallback.columns).toBe(1)
  })

  it('renderSkillPrompt 拼出可注入系统提示的段落', () => {
    expect(renderSkillPrompt([])).toBe('')
    const prompt = renderSkillPrompt([custom])
    expect(prompt).toContain('Skill：海报版式（poster）')
    expect(prompt).toContain('主标题占满宽度')
  })
})
