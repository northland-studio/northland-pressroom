import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AgentJournal, JOURNAL_FILE_NAME, JournalVersionError } from './journal'
import { AGENT_STATE_DB_NAME, assertLocalStorageUrl, openAgentStorage, toLocalFileUrl } from './storage'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'pressroom-storage-'))
}

describe('Agent 状态库', () => {
  it('只接受本地文件地址，拒绝任何远端库', () => {
    expect(() => assertLocalStorageUrl('file:C:/state/agent-state.db')).not.toThrow()
    expect(() => assertLocalStorageUrl(':memory:')).not.toThrow()
    expect(() => assertLocalStorageUrl('libsql://db.example.com')).toThrow(/只允许本地文件/)
    expect(() => assertLocalStorageUrl('https://db.example.com')).toThrow(/只允许本地文件/)
    expect(toLocalFileUrl('C:/state/agent-state.db')).toBe('file:C:/state/agent-state.db')
  })

  it('在给定目录创建数据库文件，并可重复打开', async () => {
    const dir = tempDir()
    const first = await openAgentStorage({ dir })
    expect(existsSync(join(dir, AGENT_STATE_DB_NAME))).toBe(true)
    expect(first.quarantined).toEqual([])
    await first.close()

    const second = await openAgentStorage({ dir })
    expect(second.url).toBe(first.url)
    await second.close()
  })

  it('数据库文件损坏时保留取证副本并换用新库', async () => {
    const dir = tempDir()
    const file = join(dir, AGENT_STATE_DB_NAME)
    writeFileSync(file, '这不是一个 sqlite 文件', 'utf8')

    const handle = await openAgentStorage({ dir })
    expect(handle.quarantined.length).toBeGreaterThan(0)
    expect(handle.quarantined[0]).toContain('.corrupt-')
    expect(existsSync(handle.quarantined[0] as string)).toBe(true)
    // 换用的新库不再是损坏的原文件
    expect(handle.url).not.toBe(`file:${file}`)
    await handle.close()

    // 后续启动沿用新库，不再重复隔离
    const next = await openAgentStorage({ dir })
    expect(next.quarantined).toEqual([])
    expect(next.url).toBe(handle.url)
    await next.close()
  })
})

describe('Agent 运行日志', () => {
  it('记录运行与审批，并在重启后保持', () => {
    const dir = tempDir()
    const journal = AgentJournal.open(dir)
    journal.recordRun({ runId: 'run-1', mode: 'workflow', goal: '排版', status: 'running' })
    journal.recordApproval({
      id: 'review:run-1',
      kind: 'review',
      runId: 'run-1',
      toolName: '人工审阅'
    })

    const reopened = AgentJournal.open(dir)
    expect(reopened.runs.map((run) => run.runId)).toEqual(['run-1'])
    expect(reopened.pendingApprovals().map((item) => item.id)).toEqual(['review:run-1'])

    reopened.resolveApproval('review:run-1', true, '通过')
    expect(AgentJournal.open(dir).pendingApprovals()).toEqual([])
  })

  it('把上次仍在运行的运行标记为中断', () => {
    const dir = tempDir()
    const journal = AgentJournal.open(dir)
    journal.recordRun({ runId: 'run-1', mode: 'agent', goal: '排版', status: 'running' })
    journal.recordRun({ runId: 'run-2', mode: 'agent', goal: '排版', status: 'completed' })

    const interrupted = AgentJournal.open(dir).markInterruptedRuns()
    expect(interrupted.map((run) => run.runId)).toEqual(['run-1'])
    expect(AgentJournal.open(dir).runs.find((run) => run.runId === 'run-1')?.status).toBe(
      'interrupted'
    )
  })

  it('日志文件损坏时隔离并从空日志开始', () => {
    const dir = tempDir()
    const file = join(dir, JOURNAL_FILE_NAME)
    writeFileSync(file, '{ 不是 JSON', 'utf8')

    const journal = AgentJournal.open(dir)
    expect(journal.quarantined.length).toBe(1)
    expect(journal.runs).toEqual([])
    expect(existsSync(journal.quarantined[0] as string)).toBe(true)
  })

  it('日志版本高于当前应用时拒绝覆盖', () => {
    const dir = tempDir()
    const file = join(dir, JOURNAL_FILE_NAME)
    writeFileSync(file, JSON.stringify({ version: 99, runs: [], approvals: [] }), 'utf8')

    expect(() => AgentJournal.open(dir)).toThrow(JournalVersionError)
    // 原文件必须原样保留
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 99 })
  })
})
