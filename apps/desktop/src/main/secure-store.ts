import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'

const FILE = 'secrets.json'

interface SecretFile {
  version: 1
  /** base64(safeStorage.encryptString(明文)) */
  modelApiKey?: string
}

function secretsPath(): string {
  return join(app.getPath('userData'), FILE)
}

async function readSecrets(): Promise<SecretFile> {
  const path = secretsPath()
  if (!existsSync(path)) return { version: 1 }
  try {
    return JSON.parse(await readFile(path, 'utf8')) as SecretFile
  } catch {
    return { version: 1 }
  }
}

async function writeSecrets(secrets: SecretFile): Promise<void> {
  await writeFile(secretsPath(), JSON.stringify(secrets, null, 2), 'utf8')
}

function assertEncryptionAvailable(): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('系统安全存储不可用，无法保存 API Key')
  }
}

/** 模型 API Key 只存系统凭据管理器加密后的密文，不写日志、不写项目文件、不上传 */
export async function setModelApiKey(apiKey: string): Promise<void> {
  assertEncryptionAvailable()
  const secrets = await readSecrets()
  secrets.modelApiKey = safeStorage.encryptString(apiKey).toString('base64')
  await writeSecrets(secrets)
}

export async function getModelApiKey(): Promise<string | null> {
  const secrets = await readSecrets()
  if (!secrets.modelApiKey) return null
  assertEncryptionAvailable()
  return safeStorage.decryptString(Buffer.from(secrets.modelApiKey, 'base64'))
}

export async function clearModelApiKey(): Promise<void> {
  const secrets = await readSecrets()
  delete secrets.modelApiKey
  await writeSecrets(secrets)
}

export async function hasModelApiKey(): Promise<boolean> {
  const secrets = await readSecrets()
  return Boolean(secrets.modelApiKey)
}
