## What changed

<!-- 变更内容 -->

## Why

<!-- 背景与动机，关联 Issue：Closes # -->

## How tested

<!-- 测试方式与结果 -->

- [ ] `pnpm lint`
- [ ] `pnpm -r typecheck`
- [ ] `pnpm test`
- [ ] `pnpm build`

## Potential risks

<!-- 风险与回滚方式 -->

## Screenshots

<!-- UI 变更必须附截图 -->

## 专项检查（涉及以下模块时必填）

- [ ] Agent：状态机迁移、Tool 失败重试、HITL 暂停/恢复行为
- [ ] Layout：Region 边界、锁定区域不被修改、Undo/Redo 记录
- [ ] Publishing：发布前校验（PNG/PDF、Metadata、Checks、Source refs）
- [ ] Authentication：PKCE、state 校验、令牌刷新与吊销、密钥不落盘
