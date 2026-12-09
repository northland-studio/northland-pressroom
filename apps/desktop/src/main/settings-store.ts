import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import { DEFAULT_SETTINGS, mergeSettings, type AppSettings } from '../shared/settings'

const FILE = 'settings.json'

function settingsPath(): string {
  return join(app.getPath('userData'), FILE)
}

export async function getSettings(): Promise<AppSettings> {
  const path = settingsPath()
  if (!existsSync(path)) return DEFAULT_SETTINGS
  try {
    return mergeSettings(JSON.parse(await readFile(path, 'utf8')))
  } catch {
    return DEFAULT_SETTINGS
  }
}

export async function setSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings()
  const next = mergeSettings({
    model: { ...current.model, ...patch.model },
    agent: { ...current.agent, ...patch.agent },
    ui: { ...current.ui, ...patch.ui },
    recentFiles: patch.recentFiles ?? current.recentFiles
  })
  await writeFile(settingsPath(), JSON.stringify(next, null, 2), 'utf8')
  return next
}

export async function resetSettings(): Promise<AppSettings> {
  await writeFile(settingsPath(), JSON.stringify(DEFAULT_SETTINGS, null, 2), 'utf8')
  return DEFAULT_SETTINGS
}
