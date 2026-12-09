import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app, BrowserWindow, ipcMain, Menu, screen, shell } from 'electron'
import { openAgentStorage } from '@pressroom/agent-mastra'
import { setPlaywrightModulePath } from '@pressroom/render-engine'
import { IPC } from '../shared/ipc'
import { registerIpcHandlers } from './ipc'
import { configureLibsqlRuntime } from './libsql-runtime'
import { createLogger } from './logger'

const __dirname = dirname(fileURLToPath(import.meta.url))
const log = createLogger('main')

/**
 * 打包后 playwright、Chromium 与 LibSQL 运行时随 extraResources 携带：
 * 必须在任何渲染 / Agent 状态库访问之前把运行时指向 resources/runtime。
 */
function configurePackagedRuntime(): void {
  if (!app.isPackaged) return
  const runtime = join(process.resourcesPath, 'runtime')
  const browsers = join(runtime, 'browsers')
  const playwrightEntry = join(runtime, 'node_modules', 'playwright', 'index.js')
  if (existsSync(browsers)) process.env['PLAYWRIGHT_BROWSERS_PATH'] = browsers
  if (existsSync(playwrightEntry)) setPlaywrightModulePath(pathToFileURL(playwrightEntry).href)
  configureLibsqlRuntime(process.resourcesPath)
}

function resolvePreload(): string {
  const candidates = ['../preload/index.mjs', '../preload/index.js', '../preload/index.cjs']
  for (const candidate of candidates) {
    const full = join(__dirname, candidate)
    if (existsSync(full)) return full
  }
  throw new Error('preload 构建产物缺失')
}

/** 开发态窗口图标（打包后由可执行文件图标接管） */
function resolveWindowIcon(): string | undefined {
  const candidates = [
    join(__dirname, '../../build/icon.png'),
    join(__dirname, '../../../build/icon.png')
  ]
  return candidates.find((candidate) => existsSync(candidate))
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: 'Northland Pressroom',
    backgroundColor: '#1b1d21',
    show: false,
    // 完全自绘标题栏：Windows/Linux 去掉系统边框；macOS 保留系统红绿灯但隐藏标题栏
    frame: process.platform === 'darwin',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    icon: resolveWindowIcon(),
    webPreferences: {
      preload: resolvePreload(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true
    }
  })

  window.once('ready-to-show', () => {
    // 按窗口所在显示器的工作区自适应尺寸并居中，避免在高 DPI / 多屏环境下超出屏幕
    const displays = [screen.getDisplayMatching(window.getBounds()), screen.getPrimaryDisplay()]
    const workWidth = Math.min(...displays.map((display) => display.workAreaSize.width))
    const workHeight = Math.min(...displays.map((display) => display.workAreaSize.height))
    window.setSize(
      Math.max(900, Math.min(1440, Math.floor(workWidth * 0.92))),
      Math.max(600, Math.min(900, Math.floor(workHeight * 0.92)))
    )
    window.center()
    window.show()
  })

  const sendMaximized = (): void => {
    window.webContents.send(IPC.windowMaximizedChanged, window.isMaximized())
  }
  window.on('maximize', sendMaximized)
  window.on('unmaximize', sendMaximized)

  // 外部链接一律交给系统浏览器（OAuth 授权走这里）
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['PRESSROOM_SMOKE'] === '1') {
    // 冒烟：真实打开本地 Agent 状态库，确认打包后 LibSQL 运行时可用
    void openAgentStorage({ dir: join(app.getPath('userData'), 'agent-state') })
      .then(async (handle) => {
        console.warn('[smoke] agent-storage', JSON.stringify({ url: handle.url }))
        await handle.close()
      })
      .catch((error: Error) => console.error('[smoke] agent-storage failed', error.message))

    window.webContents.on('did-finish-load', () => {
      void window.webContents
        .executeJavaScript(
          `JSON.stringify({
            root: document.querySelector('#root')?.children.length ?? -1,
            title: document.title,
            hasApi: typeof window.pressroom,
            viewport: [window.innerWidth, window.innerHeight],
            docScroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
            app: (() => { const el = document.querySelector('.app'); return el ? [el.offsetWidth, el.scrollWidth] : null })(),
            body: (() => { const el = document.querySelector('.app-body'); return el ? [el.offsetWidth, el.scrollWidth] : null })(),
            docks: [...document.querySelectorAll('.dock')].map((el) => [el.className, el.offsetWidth, el.getBoundingClientRect().right]),
            titlebar: (() => { const el = document.querySelector('.titlebar'); return el ? [el.offsetWidth, el.scrollWidth] : null })()
          })`
        )
        .then((result: string) => console.warn('[smoke] renderer', result))
        .catch((error: Error) => console.error('[smoke] failed', error.message))

      // 冒烟：点击第一个菜单，确认下拉能打开且没有被裁掉
      window.webContents
        .executeJavaScript(
          `(async () => {
            const label = document.querySelector('.menu-label');
            if (!label) return 'no-menu';
            label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 250));
            const popup = document.querySelector('.menu-popup');
            if (!popup) return 'menu-not-open';
            const rect = popup.getBoundingClientRect();
            return JSON.stringify({
              items: popup.querySelectorAll('.menu-item').length,
              top: Math.round(rect.top),
              bottom: Math.round(rect.bottom),
              viewportHeight: window.innerHeight
            });
          })()`
        )
        .then((result: string) => console.warn('[smoke] menu', result))
        .catch((error: Error) => console.error('[smoke] menu failed', error.message))
    })
    window.webContents.on('console-message', (_event, level, message) => {
      console.warn(`[renderer:${level}] ${message}`)
    })
    window.webContents.on('render-process-gone', (_event, details) => {
      console.error('[smoke] render process gone', JSON.stringify(details))
    })
  }

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

function registerWindowHandlers(): void {
  ipcMain.handle(IPC.windowMinimize, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.handle(IPC.windowToggleMaximize, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return window.isMaximized()
  })
  ipcMain.handle(IPC.windowClose, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
  ipcMain.handle(IPC.windowIsMaximized, (event) => {
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false
  })
}

// 主进程兜底：未捕获异常 / Promise 拒绝默认会直接带走进程，
// 这里记录到 stderr 并保持应用存活，避免「切个面板就整个应用消失」
process.on('unhandledRejection', (reason) => {
  log.error('unhandledRejection', { reason })
})
process.on('uncaughtException', (error) => {
  log.error('uncaughtException', error)
})

app.whenReady().then(() => {
  log.info('应用启动', {
    version: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform
  })
  // 自绘菜单栏，不使用系统默认菜单
  Menu.setApplicationMenu(null)
  configurePackagedRuntime()
  registerIpcHandlers()
  registerWindowHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('render-process-gone', (_event, contents, details) => {
  log.error('render-process-gone', { url: contents.getURL(), details })
})
