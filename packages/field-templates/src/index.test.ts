import { describe, expect, it } from 'vitest'
import { FIELD_TOKENS, hasFieldToken, resolveFieldTemplate } from './index'

const context = {
  date: '2026-06-20 09:30:00',
  title: '玄剑周报',
  issue: 'issue-086',
  page: 1,
  pageCount: 4,
  version: 3,
  status: 'draft',
  publisher: '北域工作室'
}

describe('field-templates', () => {
  it('解析公历与星期', () => {
    expect(resolveFieldTemplate('{YYYY}年{MM}月', context)).toBe('2026年06月')
    expect(resolveFieldTemplate('{DD}', context)).toBe('20')
    expect(resolveFieldTemplate('{dddd}', context)).toBe('星期六')
    expect(resolveFieldTemplate('{ddd}', context)).toBe('周六')
  })

  it('解析农历', () => {
    expect(resolveFieldTemplate('{lunar}', context)).toBe('丙午马年 五月初六')
    expect(resolveFieldTemplate('{lunarYear}', context)).toBe('丙午马年')
    expect(resolveFieldTemplate('{lunarMonth}{lunarDay}', context)).toBe('五月初六')
    expect(resolveFieldTemplate('{shengxiao}', context)).toBe('马')
  })

  it('解析版次与页码', () => {
    expect(resolveFieldTemplate('{edition}', context)).toBe('20260620版')
    expect(resolveFieldTemplate('第 {page} 页 / {pageOf}', context)).toBe('第 1 页 / 1/4')
  })

  it('解析刊物元数据', () => {
    expect(resolveFieldTemplate('{title} {issue} v{version} {status} {publisher}', context)).toBe(
      '玄剑周报 issue-086 v3 draft 北域工作室'
    )
  })

  it('未知 token 原样保留', () => {
    expect(resolveFieldTemplate('{unknown} {DD}', context)).toBe('{unknown} 20')
  })

  it('节气与节日不报错', () => {
    expect(typeof resolveFieldTemplate('{jieqi}', context)).toBe('string')
    expect(typeof resolveFieldTemplate('{nextJieqi}', context)).toBe('string')
    expect(typeof resolveFieldTemplate('{festival}', context)).toBe('string')
  })

  it('hasFieldToken', () => {
    expect(hasFieldToken('第 {page} 页')).toBe(true)
    expect(hasFieldToken('普通文本')).toBe(false)
  })

  it('FIELD_TOKENS 覆盖所有支持的 token', () => {
    const supported = new Set(FIELD_TOKENS.map((item) => item.token))
    for (const token of ['{YYYY}', '{lunar}', '{edition}', '{pageOf}']) {
      expect(supported.has(token)).toBe(true)
    }
  })
})
