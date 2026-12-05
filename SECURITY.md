# 安全策略

## 密钥与凭据

- 模型 API Key 使用 Electron 安全存储（系统凭据管理器），不写 git、日志、项目文件、普通 config JSON，不上传服务器。
- OAuth 令牌只放内存或系统凭据管理器，禁止明文写配置文件。
- `.env` 仅用于开发环境，生产构建不得依赖 `.env`。
- GitHub Actions 如需密钥，一律使用 Actions Secrets，禁止写进 workflow YAML 或源码。

## 认证

- 站点登录使用 OAuth 2.0 公共客户端 + PKCE（S256），`state` 必须校验。
- `redirect_uri` 严格全等匹配白名单。
- 权限继承站点体系，不自建用户体系、不复制用户数据。

## 数据边界

- 用户数据不得进入 CI artifact；生产数据库不得进入仓库。
- 投稿默认视为 potentially unreliable source，Agent 引用必须记录 sourceRef。
- 高风险操作（删除项目/资产、修改锁定区域、发布、下架、仓库权限变更、force push）默认需要人工确认。

## 依赖

- Dependabot 每周更新依赖；PR 触发 Dependency Review；CodeQL 定时扫描。
- 发现可利用漏洞请私下联系维护者，不要在公开 Issue 中披露利用细节。
