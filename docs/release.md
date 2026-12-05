# 发布与工程治理

> 仓库：`northland-studio/northland-pressroom`；GitHub 操作使用 `gh` CLI
> 分支：`main`（普适版）、`xuanjian-version`（玄剑版）、`feature/*`、`fix/*`、`refactor/*`
> 治理约定见 [architecture.md](./architecture.md) 第十三节

---

## 一、版本号

- 遵循 SemVer：`v0.1.0` / `v0.2.0` / `v1.0.0`。当前根 `package.json` 与 `apps/desktop/package.json` 均为 `0.1.0`。
- 正式版本以 **git tag `vX.Y.Z`** 触发发布，`.github/workflows/release.yml` 只监听 `push.tags: ['v*.*.*']`。
- tag 名含 `-`（如 `v0.2.0-rc.1`）时，`release.yml` 会把 Release 标记为 **prerelease**（`prerelease: ${{ contains(github.ref_name, '-') }}`）；不含 `-` 即为正式版。
- 发版前需同步根 `package.json` 与 `apps/desktop/package.json` 的 `version`（electron-builder 的 `${version}` 取自 `apps/desktop/package.json`）。

---

## 二、工作流

所有工作流统一使用 Node.js `22` 与 pnpm `10.33.2`（`pnpm/action-setup@v4` + `actions/setup-node@v4`，`cache: pnpm`），安装命令均为 `pnpm install --frozen-lockfile`。

| 工作流                   | 触发                                                                                                    | Runner           | 做什么                                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`（CI）           | push：`main`、`xuanjian-version`、`feature/**`、`fix/**`、`refactor/**`；PR：`main`、`xuanjian-version` | `ubuntu-latest`  | `pnpm lint` → `pnpm -r --if-present typecheck` → `pnpm test` → `pnpm build`；`concurrency: ci-${{ github.ref }}`，`cancel-in-progress: true`                                                                                                                            |
| `build.yml`（Build）     | push / PR：`main`、`xuanjian-version`；`workflow_dispatch`                                              | `windows-latest` | `pnpm --filter @pressroom/desktop build` → `pnpm --filter @pressroom/desktop package` → 上传 artifact `pressroom-windows-unpacked`（`apps/desktop/release/win-unpacked`，保留 7 天，`if-no-files-found: error`）                                                        |
| `release.yml`（Release） | push tag `v*.*.*`                                                                                       | `windows-latest` | `permissions: contents: write`；`pnpm lint` / `pnpm -r --if-present typecheck` / `pnpm test` → `build` → `package` → 用 `git log` 生成 release notes（从上一个 tag 到 `HEAD`，取不到则回退最近 20 条）→ `softprops/action-gh-release@v2` 创建 Release（`draft: false`） |
| `codeql.yml`（CodeQL）   | push / PR：`main`、`xuanjian-version`；`schedule: cron '0 3 * * 1'`（每周一 03:00 UTC）                 | `ubuntu-latest`  | `github/codeql-action`（init / autobuild / analyze），语言 `javascript-typescript`；权限 `contents: read` + `security-events: write`                                                                                                                                    |
| `dependency-review.yml`  | PR：`main`、`xuanjian-version`                                                                          | `ubuntu-latest`  | `actions/dependency-review-action@v4`，`fail-on-severity: high`                                                                                                                                                                                                         |
| `.github/dependabot.yml` | 每周                                                                                                    | —                | npm 生态（根目录，`open-pull-requests-limit: 10`，label `dependencies`）；github-actions 生态（label `dependencies`、`ci`）                                                                                                                                             |

`release.yml` 上传的 Release 附件：

```text
apps/desktop/release/*.exe
apps/desktop/release/*.yml
apps/desktop/release/*.blockmap
```

---

## 三、产物

| 来源          | 产物                                                                                                                                    | 用途                                         |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `build.yml`   | artifact `pressroom-windows-unpacked` = `apps/desktop/release/win-unpacked/`（未打包目录）                                              | 验证打包链路，**不是正式分发物**，7 天后过期 |
| `release.yml` | GitHub Release 附件：NSIS 安装包 `Northland Pressroom-${version}-${arch}.exe`、electron-builder 生成的 `*.yml` 更新元数据、`*.blockmap` | 正式分发                                     |

`apps/desktop/electron-builder.yml`：`appId: top.xuanjian.pressroom`、`productName: Northland Pressroom`、`asar: true`、`directories.output: release`；Windows target `nsis`（`oneClick: false`、`allowToChangeInstallationDirectory: true`、`perMachine: false`）；macOS target `dmg`；Linux target `AppImage`。当前只有 Windows 工作流，macOS / Linux 目标尚无对应 workflow。

> **已知缺口**：`apps/desktop/package.json` 的 `package` 脚本是 `electron-vite build && electron-builder --dir`，`--dir` 只产出 `release/win-unpacked/`，**不会生成 NSIS 安装包、`*.yml` 与 `*.blockmap`**，因此 `release.yml` 的 `files` 匹配不到文件。正式发版前必须先把打包命令改为不带 `--dir`（或新增独立的 `dist` 脚本并让 `release.yml` 调用）。

---

## 四、如何发一个版本

```bash
# 1. 本地全量验证（与 CI 一致）
pnpm install --frozen-lockfile
pnpm lint
pnpm -r --if-present typecheck
pnpm test
pnpm build

# 2. 更新版本号：根 package.json 与 apps/desktop/package.json 保持一致

# 3. 提交并打 tag
git add -A
git commit -m "chore(release): v0.2.0"
git tag v0.2.0

# 4. 推送分支与 tag（tag 推送即触发 release.yml）
git push origin main
git push origin v0.2.0
```

发版后确认：`release.yml` 全绿 → GitHub Release 已创建且附件齐全 → tag 名与 `apps/desktop/package.json` 的 `version` 一致。

**正式 Release 一律由 `release.yml` 构建并创建，不手工上传任何正式 Release 资产。** 也不绕过 CI 直接推 tag。

---

## 五、Secrets

当前所有 workflow **均未引用任何自定义 secret**（`ci.yml` / `build.yml` / `release.yml` / `codeql.yml` / `dependency-review.yml` 中没有 `secrets.*` 引用）：

- `release.yml` 只依赖 GitHub 默认的 `GITHUB_TOKEN`（`permissions: contents: write`），用于创建 Release。
- 未配置 Windows / macOS 代码签名证书，因此产物**未签名**；若将来引入签名，需要新增对应 secret 并在 `electron-builder.yml` 中启用。
- 禁止把模型 API Key、OAuth 令牌、`client_secret` 写入仓库、CI artifact 或日志（见 [api.md](./api.md) 安全模型）。

---

## 六、需要人工确认的高风险操作

以下操作必须先获得人工确认，不得由 Agent 或脚本自动执行：

| 操作                       | 说明                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| force push                 | 尤其 `main` / `xuanjian-version`；禁止绕过 hook 或强推受保护分支                                                    |
| 删除 Release / 分支 / 仓库 | 删 Release、删生产分支、删仓库、改关键权限                                                                          |
| 发布生产出版物             | `publish:issue`（渲染整版 PNG + `POST /api/posts`，`type='daily'` 会向全体用户发通知）；UI 侧已有二次确认           |
| 下架生产出版物             | `publish:unpublish` / `site:unpublish` → `DELETE /api/posts/:id`，站点侧为**物理删除、不可撤销**；UI 侧已有二次确认 |
| 删除项目 / 资产            | 本地 `.xpress` 与资产删除                                                                                           |
| 改锁定区域                 | `static` / `program_field` / `human_locked` / `locked` 区域的变更                                                   |

对应的高风险确认点在桌面端已落地为 `window.confirm`（发布前、下架前），见 `apps/desktop/src/renderer/src/store/workbench.ts`。
