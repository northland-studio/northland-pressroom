/**
 * Agent 运行与审批日志（JSON 文件，与状态库同目录）。
 *
 * Mastra 的 storage 负责执行快照与挂起状态；这里补齐 storage 里没有的两类信息：
 * - 每次运行属于哪种模式、目标是什么（重启后据此判断哪些运行可以恢复）；
 * - 工具内部 `ctx.requestApproval` 的审批记录（Mastra 不知道这条通路）。
 *
 * 写入一律「临时文件 + rename」，异常退出不会留下半截文件。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const JOURNAL_VERSION = 1
export const JOURNAL_FILE_NAME = 'journal.json'

const MAX_RUNS = 20
const MAX_APPROVALS = 100

export type JournalApprovalKind = 'tool' | 'context' | 'review'
export type JournalRunStatus =
  | 'running'
  | 'waiting_human'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'cancelled'
  | 'interrupted'

export interface JournalApproval {
  id: string
  kind: JournalApprovalKind
  runId: string
  toolCallId?: string
  toolName: string
  detail?: string
  status: 'pending' | 'approved' | 'declined'
  createdAt: string
  decidedAt?: string
  reason?: string
}

export interface JournalRun {
  runId: string
  mode: 'agent' | 'workflow'
  goal: string
  status: JournalRunStatus
  createdAt: string
  updatedAt: string
}

export interface JournalData {
  version: number
  runs: JournalRun[]
  approvals: JournalApproval[]
}

/** 日志文件来自更新的应用版本：不能覆盖，交给调用方降级处理 */
export class JournalVersionError extends Error {
  constructor(readonly found: number) {
    super(`Agent 日志版本 ${found} 高于当前应用支持的 ${JOURNAL_VERSION}`)
    this.name = 'JournalVersionError'
  }
}

function emptyData(): JournalData {
  return { version: JOURNAL_VERSION, runs: [], approvals: [] }
}

function nowIso(): string {
  return new Date().toISOString()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function normalize(raw: unknown): JournalData {
  if (!isRecord(raw)) return emptyData()
  const runs = Array.isArray(raw['runs']) ? (raw['runs'] as JournalRun[]) : []
  const approvals = Array.isArray(raw['approvals'])
    ? (raw['approvals'] as JournalApproval[])
    : []
  return { version: JOURNAL_VERSION, runs, approvals }
}

export class AgentJournal {
  private constructor(
    private readonly filePath: string,
    private data: JournalData,
    /** 读取时发现损坏并隔离的旧文件 */
    readonly quarantined: string[]
  ) {}

  /**
   * 打开日志；文件不存在则新建。
   * 损坏 → 隔离后从空日志开始；版本更高 → 抛 JournalVersionError（不破坏用户数据）。
   */
  static open(dir: string, fileName: string = JOURNAL_FILE_NAME): AgentJournal {
    mkdirSync(dir, { recursive: true })
    const filePath = join(dir, fileName)
    if (!existsSync(filePath)) return new AgentJournal(filePath, emptyData(), [])

    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
    } catch {
      const target = `${filePath}.corrupt-${nowIso().replace(/[:.]/g, '-')}`
      try {
        renameSync(filePath, target)
        return new AgentJournal(filePath, emptyData(), [target])
      } catch {
        return new AgentJournal(filePath, emptyData(), [])
      }
    }

    const version = isRecord(raw) && typeof raw['version'] === 'number' ? raw['version'] : 0
    if (version > JOURNAL_VERSION) throw new JournalVersionError(version)
    // version 0 → 1：补齐缺省字段；后续版本在这里按版本号逐级迁移
    return new AgentJournal(filePath, normalize(raw), [])
  }

  get runs(): readonly JournalRun[] {
    return this.data.runs
  }

  get approvals(): readonly JournalApproval[] {
    return this.data.approvals
  }

  recordRun(run: Omit<JournalRun, 'createdAt' | 'updatedAt'>): void {
    const at = nowIso()
    const existing = this.data.runs.find((item) => item.runId === run.runId)
    if (existing) {
      existing.mode = run.mode
      existing.goal = run.goal
      existing.status = run.status
      existing.updatedAt = at
    } else {
      this.data.runs.push({ ...run, createdAt: at, updatedAt: at })
    }
    this.prune()
    this.persist()
  }

  updateRun(runId: string, status: JournalRunStatus): void {
    const run = this.data.runs.find((item) => item.runId === runId)
    if (!run) return
    run.status = status
    run.updatedAt = nowIso()
    this.persist()
  }

  recordApproval(approval: Omit<JournalApproval, 'status' | 'createdAt'>): void {
    if (this.data.approvals.some((item) => item.id === approval.id)) return
    this.data.approvals.push({ ...approval, status: 'pending', createdAt: nowIso() })
    this.prune()
    this.persist()
  }

  resolveApproval(id: string, approved: boolean, reason?: string): void {
    const approval = this.data.approvals.find((item) => item.id === id)
    if (!approval) return
    approval.status = approved ? 'approved' : 'declined'
    approval.decidedAt = nowIso()
    approval.reason = reason
    this.persist()
  }

  pendingApprovals(): JournalApproval[] {
    return this.data.approvals.filter((item) => item.status === 'pending')
  }

  /** 上次进程在运行中退出：标记为中断，返回被标记的运行 */
  markInterruptedRuns(): JournalRun[] {
    const interrupted = this.data.runs.filter((item) => item.status === 'running')
    if (interrupted.length === 0) return []
    const at = nowIso()
    for (const run of interrupted) {
      run.status = 'interrupted'
      run.updatedAt = at
    }
    this.persist()
    return interrupted
  }

  /** 丢弃运行记录：用于放弃无法恢复的挂起运行 */
  forgetRun(runId: string): void {
    this.data.runs = this.data.runs.filter((item) => item.runId !== runId)
    this.data.approvals = this.data.approvals.filter((item) => item.runId !== runId)
    this.persist()
  }

  private prune(): void {
    if (this.data.runs.length > MAX_RUNS) {
      this.data.runs = this.data.runs.slice(-MAX_RUNS)
    }
    if (this.data.approvals.length > MAX_APPROVALS) {
      const pending = this.data.approvals.filter((item) => item.status === 'pending')
      const decided = this.data.approvals.filter((item) => item.status !== 'pending')
      this.data.approvals = [...decided.slice(-(MAX_APPROVALS - pending.length)), ...pending]
    }
  }

  private persist(): void {
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8')
    renameSync(tmp, this.filePath)
  }
}
