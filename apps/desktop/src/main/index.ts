import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, screen, shell } from 'electron'
import { registerIpcHandlers } from './ipc'

const __dirname = dirname(fileURLToPath(import.meta.url))

function resolvePreload(): string {
  const candidates = ['../preload/index.mjs', '../preload/index.js', '../preload/index.cjs']
  for (const candidate of candidates) {
    const full = join(__dirname, candidate)
    if (existsSync(full)) return full
  }
  throw new Error('preload 构建产物缺失')
}

function createWindow(): BrowserWindow {
  const { width: workWidth, height: workHeight } = screen.getPrimaryDisplay().workAreaSize
  const window = new BrowserWindow({
    width: Math.min(1440, workWidth - 80),
    height: Math.min(900, workHeight - 80),
    minWidth: Math.min(1200, workWidth - 40),
    minHeight: Math.min(720, workHeight - 40),
    title: 'Northland Pressroom',
    backgroundColor: '#F5F8FC',
    show: false,
    webPreferences: {
      preload: resolvePreload(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true
    }
  })

  window.once('ready-to-show', () => window.show())

  if (process.env['PRESSROOM_SMOKE'] === '1') {
    window.webContents.on('did-finish-load', () => {
      void window.webContents
        .executeJavaScript(
          'JSON.stringify({ root: document.querySelector("#root")?.children.length ?? -1, title: document.title, hasApi: typeof window.pressroom })'
        )
        .then((result: string) => console.warn('[smoke] renderer', result))
        .catch((error: Error) => console.error('[smoke] failed', error.message))
    })
    window.webContents.on('console-message', (_event, level, message) => {
      console.warn(`[renderer:${level}] ${message}`)
    })
    window.webContents.on('render-process-gone', (_event, details) => {
      console.error('[smoke] render process gone', JSON.stringify(details))
    })
  }

  // 外部链接一律交给系统浏览器（OAuth 授权走这里）
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

app.whenReady().then(() => {
  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
