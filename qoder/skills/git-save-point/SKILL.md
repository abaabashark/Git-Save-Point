---
name: git-save-point
description: Git 存档与回档工作流。当用户要求存个档/保存进度/提交、退回 AI 改码前/撤销/回退/恢复文件、回档到历史存档、查看或对比改动、开分支/切分支/合并、收草稿/取草稿（stash）、丢弃修改、绑定远程或设置提交身份时使用。也用于存档前安全扫描与 Git 报错白话解释。
---

# Git Save Point · 存档与回档

让新手用户也能安全地用 Git：AI 改码前自动留保护点，任何破坏性操作先确认、先拍快照。
本 Skill 的 CLI 复用原 DSH 插件的全部核心逻辑（计划预览 → 确认 → 恢复点 → 执行）。

## 调用方式

本 Skill 加载时会给出 base directory。下文 `$GSP` 指：

```
node "<base directory>/scripts/gsp.cjs"
```

- 所有命令输出**单个 JSON 对象**；`ok:true` 成功，`ok:false` 读 `plain`/`error` 字段。
- 默认在当前工作目录的仓库上操作；跨目录时加 `--cwd <目录>`。
- 需要人类可读输出时加 `--pretty`。
- 完整命令与参数见 [references/cli-reference.md](references/cli-reference.md)。

## 安全契约（必须遵守）

1. **破坏性操作先征得用户同意**。`discard / revert / restore / rollback / rollbackSave / resetHard / clean / branchDelete(force) / stashDrop / restore <恢复点>` 都属此类：
   - 先 `plan`（或 `restore` 不带 `--confirm`）拿到 `confirm` 白话文案，**原样转述给用户**，等用户明确同意；
   - 同意后加 `--confirm` 执行。CLI 会自动先建恢复点再执行；恢复点创建失败时操作自动取消——此时不要绕过，向用户报告原因。
   - 绝不能因为用户说过一次"撤销"就连续执行多个破坏性动作；每个动作单独确认。
2. **存档前安检**。`save` 内置扫描（密钥/隐私文件、>10MB 大文件、构建垃圾）。返回 `blocked:true` 时：
   - 把 `warnings` 逐条（路径 + 原因）展示给用户，给出建议（密钥类默认建议加进 `.gitignore` 而不是提交）；
   - 只有用户明确说"仍要提交/忽略警告"后才用 `--force` 重试。
3. **双模式术语**：对用户说白话（存档=commit、回档=checkout/restore、草稿箱=stash、上传=push），展示命令时用 Git 术语。`plan.scripts` 里的命令可直接展示。
4. **报错白话化**：失败结果里的 `plain`（白话）、`hint`（建议）、`commands`（可复制命令）转述给用户，不要裸抛 stderr。`needsConfig` 表示缺配置：`user.name/user.email` → 引导 `exec setIdentity`；`upstream`/远程 → 引导 `exec setRemote`。
5. **不是仓库时**：先问用户是否开启版本保护，同意后 `init`（会生成 .gitignore 模板，不覆盖已有文件）。

## 常用工作流

### 存个档（保存当前进度）
```
$GSP save --message "用户的存档说明"
```
- 用户没给说明时，根据本轮改动内容拟一句中文说明（改了什么、为什么）。
- 已有暂存（staged>0）时只提交暂存内容；否则自动 `add -A`。
- 被 `blocked` 拦下 → 走安全契约第 2 条。

### 智能分组提交（用户要求"分开提交/按功能提交"）
Agent 自己就是 AI：用 `status` + `diff <path>` 阅读改动，按功能/模块分组，向用户展示分组方案（每组：文件清单 + 提交说明），确认后逐组执行：
```
$GSP exec stage --input '{"paths":["src/a.ts","src/b.ts"]}'
$GSP save --message "该组说明"
```
不要调用不存在的"智能提交"接口；分组判断由你完成。

### 退回 AI 改码前
```
$GSP recoveries
```
- 看 `latestAgentRecovery`（24 小时内、之后没有新提交的 AI 保护点）。为 null 时列出 `recoveries` 里 `source:"agent"` 的条目供用户挑选。
- 用 `recovery-detail <id>` 展示会回退哪些文件，向用户确认影响（未存档修改会被覆盖、之后新增文件会被清理，当前进度会先另存保护点）。
- 用户同意后：`$GSP restore <id> --confirm`

### 撤销/恢复某些文件
```
$GSP plan revert --input '{"paths":["src/a.ts"]}'
```
转述 `plan.confirm` → 用户同意 → `$GSP exec revert --input '{"paths":[...]}' --confirm`。
`discard`（丢弃全部未存档改动）同理。注意新建文件会被直接删除（计划里已说明）。

### 回档到历史存档
```
$GSP log --limit 20
$GSP plan rollback --input '{"hash":"<完整或短hash>"}'
```
确认后 `exec rollback --confirm`（历史不动，只回文件）；用户要"回档并记为新存档"用 `rollbackSave`。

### 查看改动 / 对比
- `$GSP status` — 分支、HEAD、改动清单、行统计。
- `$GSP diff <path>` — 单文件工作区 diff；`--mode staged` 看暂存。
- `$GSP compare <from> <to>`、`$GSP commit-detail <hash>`。

### 分支 / 草稿箱 / 同步
统一走 `plan` → 确认（如有 `confirm`）→ `exec`：
- 开分支：`exec branch --input '{"branchName":"experiment"}'`
- 切分支：`exec switchBranch --input '{"branchName":"main","mode":"save"}'`（mode: carry/stash/save，默认 carry 会带改动过去，建议 save 或 stash）
- 合并：`exec merge --input '{"branchName":"experiment"}'`；出现冲突时读冲突文件，向用户解释两边改动，经确认后手工编辑解决，再 `exec continueMidway --input '{"mode":"merging"}'`
- 草稿：`exec stash`、`exec stashPop`、`stash-list`
- 同步：`exec sync`（首次发布会提示确认）；身份/远程缺失按 `needsConfig` 引导。

### 自然语言直达
用户口语不确定映射时：`$GSP intent "把刚才的修改存个档"` → 返回 `plan` 预览。
返回 `delegateAI:true` 表示复合指令（筛选/排除类），由你直接理解并分步执行，不要整仓盲目提交。

## 自动保护点（无需操作）

插件 hook 会在 Write/Edit/Bash 等工具执行前自动创建 `source:"agent"` 的恢复点（20 秒冷却，失败不阻断）。
你不需要手动触发；只在用户要求"退回 AI 改码前"时按上面流程使用它。

## 可视化面板（用户侧）

插件附带会话侧边栏「Git 面板」（MCP App）：用户可在会话右侧应用菜单打开，查看状态/diff/恢复点/存档记录，并在页内确认回档与存档。
你仍按本 Skill 用 CLI 完成操作；面板的写操作工具对模型不可见，不要尝试经 MCP 触发存档/回档。用户问"界面/面板在哪"时，指引其打开会话右侧应用菜单中的 Git Save Point。