# GSP CLI 参考

`node scripts/gsp.cjs <command> [args] [flags]`。输出单个 JSON；`ok:true` → exit 0，否则 exit 1。
通用 flags：`--cwd <目录>`（默认当前目录）、`--pretty`（缩进输出）。

## 命令

| 命令 | 参数 | 说明 |
| --- | --- | --- |
| `status` | — | 完整快照：`snapshot`（branch/head/headState/entries/stats/summary/remotes/aheadBehind）+ `latestAgentRecovery` |
| `init` | — | git init + .gitignore 模板；已是仓库返回 `already:true` |
| `checkpoint` | `--label L --source manual\|agent\|auto` | 创建恢复点（无副作用快照）；干净工作区返回 `recovery:null, reason:"nothing-to-save"` |
| `recoveries` | — | `recoveries` 列表（最多 20 条，新的在后）+ `latestAgentRecovery` |
| `recovery-detail` | `<id>` | 恢复点包含的文件变更（path/adds/dels/state） |
| `restore` | `<id> --confirm` | 应用恢复点。不带 `--confirm` 返回 `needConfirm:true` + `confirm` 文案；执行时先自动保护当前进度（`protectedId`） |
| `plan` | `<action> --input '<JSON>'` | 预览计划：`plan.steps/scripts/confirm/danger/destructive`，不执行 |
| `exec` | `<action> --input '<JSON>' --confirm` | 执行计划。高危未确认 → `needConfirm:true`；破坏性先建恢复点（失败自动取消）；失败返回 `failedStep/error/hint/raw/needsConfig` |
| `intent` | `"<自然语言>"` | 口语 → 动作计划；复合指令返回 `delegateAI:true` |
| `scan` | — | 存档前安检：`safe` + `warnings[{path,reason,category,sizeBytes}]` |
| `save` | `--message M --force` | 安检闸门 + 存档；`blocked:true` 时未提交，需用户同意后 `--force` |
| `log` | `--limit N --scope all\|branch` | 提交历史（不含插件内部 ref） |
| `diff` | `<path> --mode worktree\|staged` | 单文件 diff（hunks 结构化） |
| `compare` | `<from> <to>` | 两次存档的文件级对比 |
| `commit-detail` | `<hash>` | 单次存档详情 |
| `stash-list` | — | 草稿箱列表 |
| `config` | — | 提交身份（needsIdentity）与远程列表 |

## 动作目录（plan / exec 的 `<action>`）

`--input` 为 JSON 对象；路径一律用仓库相对路径。

| action | input 字段 | 破坏性 | 说明 |
| --- | --- | --- | --- |
| `save` | `message?` | 否 | 存档；staged=0 时自动 add -A |
| `revert` / `restore` | `paths?`（默认 `["."]`） | 是 | 文件回到上次存档；未跟踪新文件会被删除 |
| `discard` | `paths?`（默认全部改动） | 是 | 丢弃未存档修改 |
| `unstage` | `paths?` | 否 | 移出暂存清单 |
| `stage` | `paths`（必填） | 否 | 加入暂存清单 |
| `rollback` | `hash`（必填） | 是 | 历史存档的文件树放回工作区，历史不动 |
| `rollbackSave` | `hash`, `message?` | 是 | 回档并立即记为新存档 |
| `branch` | `branchName`, `hash?` | 否 | 创建并切换新分支 |
| `switchBranch` | `branchName`, `mode?: carry\|stash\|save` | 否 | 切分支；carry 会带走未存档改动 |
| `merge` | `branchName` | 否 | 合并分支（可能冲突） |
| `branchDelete` | `branchName`, `force?` | force 时是 | 删分支；-d 安全 / -D 强制 |
| `sync` | `force?` | force 时是 | pull --rebase + push；首次发布自动 -u |
| `push` / `pull` | `force?`（push） | force 时是 | 上传 / 拉取 |
| `stash` | `message?`, `paths?` | 否 | 收草稿（-u 含新文件） |
| `stashPop` / `stashApply` | `ref?`（默认 stash@{0}） | 否 | 取回草稿 |
| `stashDrop` | `ref?` | 否（需确认） | 删除草稿 |
| `resetHard` | `hash?`（默认 HEAD） | 是 | 硬回档（高危） |
| `clean` | `dirs?` | 是 | 删除未跟踪文件（高危） |
| `continueMidway` / `abortMidway` | `mode: merging\|rebasing\|cherry-picking` | abort 是 | 继续/取消未完成的合并等 |
| `setIdentity` | `name`, `email` | 否 | 设置提交身份 |
| `setRemote` | `url`, `name?`（默认 origin） | 否 | 绑定/更新远程地址 |

## 恢复点机制

- 快照用临时 `GIT_INDEX_FILE` + `git add -A` → `write-tree` → `commit-tree` → `update-ref refs/git-save-point/recoveries/<id>`。
  不碰工作区、用户暂存区、refs/stash；快照被 ref 引用，不会被 gc 回收。
- 清单：`.git/git-save-point-recoveries.json`（上限 20 条，保留最新）。
- `source`：`agent` = AI 改码前自动保护点；`manual` = 用户主动；`auto` = 破坏性操作前兜底。
- `latestAgentRecovery` 判定：24 小时内、快照父提交仍等于当前 HEAD（之后没有新提交）。

## 错误字段

失败 JSON 通用字段：`error`（机器码）、`plain`（白话）、`hint`（建议）、`commands`（可复制命令）、`raw`（原始 stderr）、`needsConfig`（`{fields:["user.name","user.email"]}` 或 `{kind:"upstream"}`）。
`exec` 失败另有 `failedStep`（失败命令）、`executed`（已成功步数）、`recoveryId`（已建的保护点）。