// lunar-javascript 没有类型声明，这里做一次类型收口，避免把 any 泄漏给使用方
// @ts-expect-error 第三方库未提供类型声明
import lunarJs from 'lunar-javascript'

interface JieQiLike {
  getName(): string
  getSolar(): { getMonth(): number; getDay(): number }
}

interface LunarLike {
  getYearInGanZhi(): string
  getYearShengXiao(): string
  getMonthInChinese(): string
  getDayInChinese(): string
  getJieQi(): string
  getPrevJieQi(): JieQiLike | null
  getNextJieQi(): JieQiLike | null
  getFestivals(): string[]
}

interface SolarLike {
  getLunar(): LunarLike
}

const { Solar } = lunarJs as { Solar: { fromDate(date: Date): SolarLike } }

/**
 * 程序字段模板（program_field）。
 *
 * 字段内容是一段模板串，渲染 / 导出 / 预览时用当前上下文解析：
 *   {YYYY}年{MM}月 → 2026年06月
 *   {DD}           → 20
 *   {dddd}         → 星期六
 *   {lunar}        → 丙午马年 五月初六
 *   {edition}      → 20260620版
 *
 * 未知 token 原样保留，方便用户写花括号文本。
 */

export interface FieldContext {
  /** 日期来源：metadata.date（'YYYY-MM-DD HH:mm:ss' 或 ISO）或当前时间 */
  date: Date | string
  title?: string
  issue?: string
  page?: number
  pageCount?: number
  version?: number
  status?: string
  publisher?: string
}

export interface FieldToken {
  token: string
  label: string
  example: string
}

export const FIELD_TOKENS: FieldToken[] = [
  { token: '{YYYY}', label: '年份', example: '2026' },
  { token: '{MM}', label: '月份（两位）', example: '06' },
  { token: '{DD}', label: '日期（两位）', example: '20' },
  { token: '{HH}', label: '小时', example: '09' },
  { token: '{mm}', label: '分钟', example: '30' },
  { token: '{dddd}', label: '星期（长）', example: '星期六' },
  { token: '{ddd}', label: '星期（短）', example: '周六' },
  { token: '{lunar}', label: '农历（年+月+日）', example: '丙午马年 五月初六' },
  { token: '{lunarYear}', label: '农历年', example: '丙午马年' },
  { token: '{lunarMonth}', label: '农历月', example: '五月' },
  { token: '{lunarDay}', label: '农历日', example: '初六' },
  { token: '{shengxiao}', label: '生肖', example: '马' },
  { token: '{jieqi}', label: '当前节气', example: '芒种' },
  { token: '{nextJieqi}', label: '下一节气', example: '夏至 06-21' },
  { token: '{festival}', label: '传统节日', example: '端午节' },
  { token: '{title}', label: '刊物名', example: '玄剑周报' },
  { token: '{issue}', label: '期号', example: 'issue-086' },
  { token: '{edition}', label: '版次', example: '20260620版' },
  { token: '{page}', label: '页码', example: '1' },
  { token: '{pageOf}', label: '页码/总页数', example: '1/4' },
  { token: '{version}', label: '版本号', example: '3' },
  { token: '{status}', label: '发布状态', example: 'draft' },
  { token: '{publisher}', label: '发布方', example: '北域工作室' }
]

function toDate(value: Date | string): Date {
  if (value instanceof Date) return value
  const normalized = value.trim().replace(' ', 'T')
  const parsed = new Date(normalized)
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function formatDate(date: Date, pattern: string): string {
  return pattern
    .replace('YYYY', String(date.getFullYear()))
    .replace('MM', pad(date.getMonth() + 1))
    .replace('DD', pad(date.getDate()))
    .replace('HH', pad(date.getHours()))
    .replace('mm', pad(date.getMinutes()))
}

function weekday(date: Date, style: 'long' | 'short'): string {
  return new Intl.DateTimeFormat('zh-CN', { weekday: style }).format(date)
}

interface LunarParts {
  lunarYear: string
  lunarMonth: string
  lunarDay: string
  shengxiao: string
  jieqi: string
  nextJieqi: string
  festival: string
}

function lunarParts(date: Date): LunarParts {
  const solar = Solar.fromDate(date)
  const lunar = solar.getLunar()

  const prev = lunar.getPrevJieQi()
  const next = lunar.getNextJieQi()
  const festivals = lunar.getFestivals()

  return {
    lunarYear: `${lunar.getYearInGanZhi()}${lunar.getYearShengXiao()}年`,
    lunarMonth: `${lunar.getMonthInChinese()}月`,
    lunarDay: lunar.getDayInChinese(),
    shengxiao: lunar.getYearShengXiao(),
    jieqi: lunar.getJieQi() || prev?.getName() || '',
    nextJieqi: next
      ? `${next.getName()} ${pad(next.getSolar().getMonth())}-${pad(next.getSolar().getDay())}`
      : '',
    festival: festivals.length > 0 ? festivals.join(' ') : ''
  }
}

/** 解析模板串，未知 token 原样返回 */
export function resolveFieldTemplate(template: string, context: FieldContext): string {
  if (!template.includes('{')) return template

  const date = toDate(context.date)
  const lunar = lunarParts(date)
  const page = context.page ?? 1
  const pageCount = context.pageCount ?? 1

  const values: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    DD: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    dddd: weekday(date, 'long'),
    ddd: weekday(date, 'short'),
    lunar: `${lunar.lunarYear} ${lunar.lunarMonth}${lunar.lunarDay}`,
    lunarYear: lunar.lunarYear,
    lunarMonth: lunar.lunarMonth,
    lunarDay: lunar.lunarDay,
    shengxiao: lunar.shengxiao,
    jieqi: lunar.jieqi,
    nextJieqi: lunar.nextJieqi,
    festival: lunar.festival,
    title: context.title ?? '',
    issue: context.issue ?? '',
    edition: `${formatDate(date, 'YYYYMMDD')}版`,
    page: String(page),
    pageOf: `${page}/${pageCount}`,
    version: context.version === undefined ? '' : String(context.version),
    status: context.status ?? '',
    publisher: context.publisher ?? ''
  }

  return template.replace(/\{([A-Za-z]+)\}/g, (match, token: string) => {
    const value = values[token]
    return value === undefined ? match : value
  })
}

/** 是否包含可解析的 token（用于判断元素是否需要程序填充） */
export function hasFieldToken(template: string): boolean {
  return /\{[A-Za-z]+\}/.test(template)
}
