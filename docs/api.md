# API 契约

本文档只描述 **桌面端 IPC 契约**（Renderer ↔ Main）。**本构建没有任何远端集成**：不登录、不接任何站点、不投稿、不检索知识库、不上传资产、不发布到任何服务器；除模型调用（DeepSeek）外不产生任何网络请求。总体边界见 [architecture.md](./architecture.md)。

---

## 一、桌面端 IPC

契约定义在 `apps/desktop/src/shared/ipc.ts`（`PressroomApi` + `IPC`），主进程实现在 `apps/desktop/src/main/ipc.ts`，Renderer 只通过 `apps/desktop/src/preload/index.ts` 暴露的 `window.pressroom` 调用。

### 1.1 通道一览

方向：`→` = Renderer → Main（`ipcRenderer.invoke` / `ipcMain.handle`）；`←` = Main → Renderer（`webContents.send` / `ipcRenderer.on`）。

#### project

| 通道（`IPC` 键）     | 通道名                 | 方向 | 载荷                                                         | 返回                                                   | 状态   |
| -------------------- | ---------------------- | ---- | ------------------------------------------------------------ | ------------------------------------------------------ | ------ |
| `projectCreate`      | `project:create`       | →    | `{ publicationType: string; title: string; issue?: string }` | `ProjectFile`（取消保存对话框时实际返回 `null`）       | 已实现 |
| `projectOpen`        | `project:open`         | →    | —                                                            | `ProjectFile \| null`（取消对话框返回 `null`）         | 已实现 |
| `projectOpenPath`    | `project:open-path`    | →    | `filePath: string`                                           | `ProjectFile`                                          | 已实现 |
| `projectSave`        | `project:save`         | →    | `project: PublicationProject, filePath?: string`             | `ProjectFile`（未给路径且取消对话框时实际返回 `null`） | 已实现 |
| `projectExportPng`   | `project:export-png`   | →    | `project: PublicationProject`                                | `{ filePath: string } \| null`                         | 已实现 |
| `projectExportPdf`   | `project:export-pdf`   | →    | `project: PublicationProject`                                | `{ filePath: string } \| null`                         | 已实现 |
| `projectPreviewHtml` | `project:preview-html` | →    | `project: PublicationProject`                                | `{ html: string; width: number; height: number }`      | 已实现 |

`ProjectFile = { filePath: string; project: PublicationProject }`。导出与预览走 `@pressroom/render-engine`：`projectPreviewHtml` 用 `buildRenderedDocument(project)`（不落盘），导出用 `renderProject({ project, format, outDir, fileName })`（Playwright chromium 真实渲染 PNG/PDF）。

#### settings

| 通道（`IPC` 键）      | 通道名                   | 方向 | 载荷             | 返回             | 状态   |
| --------------------- | ------------------------ | ---- | ---------------- | ---------------- | ------ |
| `settingsGetProvider` | `settings:get-provider`  | →    | —                | `ProviderConfig` | 已实现 |
| `settingsSetApiKey`   | `settings:set-api-key`   | →    | `apiKey: string` | `void`           | 已实现 |
| `settingsClearApiKey` | `settings:clear-api-key` | →    | —                | `void`           | 已实现 |

`ProviderConfig = { provider: string; textModel: string; visionModel: string; hasApiKey: boolean }`；当前默认值 `deepseek` / `deepseek-chat` / `deepseek-flash`。`settingsSetApiKey` 对空字符串抛 `API Key 不能为空`。**只返回 `hasApiKey` 布尔值，密钥本身永不通过 IPC 回到 Renderer。**

#### agent

| 通道（`IPC` 键） | 通道名          | 方向 | 载荷                                        | 返回                            | 状态              |
| ---------------- | --------------- | ---- | ------------------------------------------- | ------------------------------- | ----------------- |
| `agentStart`     | `agent:start`   | →    | `project: PublicationProject, goal: string` | `{ runId: string }`             | 尚未实现          |
| `agentPause`     | `agent:pause`   | →    | —                                           | `void`                          | 尚未实现          |
| `agentResume`    | `agent:resume`  | →    | `project: PublicationProject`               | `void`                          | 尚未实现          |
| `agentStop`      | `agent:stop`    | →    | —                                           | `void`                          | 尚未实现          |
| `agentApprove`   | `agent:approve` | →    | `requestId: string, approved: boolean`      | `void`                          | 尚未实现          |
| `agentEvent`     | `agent:event`   | ←    | `AgentTimelineEvent`                        | —（`onEvent` 返回取消订阅函数） | 仅 preload 侧订阅 |

五个 `agent:*` 请求通道在 `ipc.ts` 中用 `notImplemented(channel)` 注册，调用即抛 `[pressroom] <channel> 尚未实现`（Agent Runtime 属于后续 Phase）。`agent:event` 是推送通道：preload 的 `agent.onEvent(listener)` 已实现订阅与退订，但主进程目前没有任何地方发送该事件——`emitToRenderer()` 已定义却未被调用（`void emitToRenderer`）。

`AgentTimelineEvent = { id; at; kind: 'step' | 'tool' | 'model' | 'error' | 'approval' | 'state'; title; detail?; status?: 'pending' | 'running' | 'done' | 'skipped' | 'failed'; raw? }`。

#### checks

| 通道（`IPC` 键）        | 通道名                    | 方向 | 载荷                          | 返回            | 状态   |
| ----------------------- | ------------------------- | ---- | ----------------------------- | --------------- | ------ |
| `checksRunProgrammatic` | `checks:run-programmatic` | →    | `project: PublicationProject` | `CheckResult[]` | 已实现 |

直接调用 `runProgrammaticChecks(project)`，详见 [layout-engine.md](./layout-engine.md)。无网络 I/O。

本构建**没有** `site:*` 与 `publish:*` 通道：Renderer 无法登录、检索投稿 / 知识库、上传资产或发布到任何服务器，出版物只能导出为 PNG / PDF / `.xpress` 落到本地磁盘。

### 1.2 安全模型

- **进程隔离**：`BrowserWindow` 的 `webPreferences` 为 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`、`webSecurity: true`；Renderer 不获得 Node.js 权限，文件系统、密钥、网络、渲染全部经 IPC。
- **preload 白名单**：`preload/index.ts` 只用 `contextBridge.exposeInMainWorld('pressroom', api)` 暴露 `PressroomApi` 中列出的方法，不暴露 `ipcRenderer` 本身，因此 Renderer 无法调用未列出的通道。preload 产物由 `resolvePreload()` 在 `../preload/index.{mjs,js,cjs}` 中定位，缺失则启动失败。
- **外链**：`setWindowOpenHandler` 一律 `deny` 并改用 `shell.openExternal(url)` 交给系统浏览器。
- **密钥**：模型 API Key 写入 `app.getPath('userData')/secrets.json`，值为 `safeStorage.encryptString(...)` 的 base64 密文；`safeStorage.isEncryptionAvailable()` 为 `false` 时抛 `系统安全存储不可用，无法保存 API Key`，拒绝明文落盘。API Key 不写日志、不写项目文件、不上传任何服务器。
- **项目文件原子写入**：`saveProjectFile()` 在目标同目录写 `.{uuid}.tmp` → 把现有文件 `rename` 为 `<file>.bak`（首次保存时目标不存在，忽略失败）→ 把临时文件 `rename` 覆盖目标，避免崩溃损坏项目；`loadProjectFile()` 用 `parseProject()` 校验，失败抛 `项目文件无法解析：<原因>`。
