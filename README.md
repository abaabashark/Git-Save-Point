# Git Guard

AI 友好型 Git 可视化守卫（DSH 插件）。Agent 改完代码后**事件驱动、毫秒级**感知工作区变更，用右栏面板让你决定要不要存档、回档、解决冲突或推送——完全不懂 Git 也能操作，进阶用户仍能用真实命令模式。

## 打开

- 右侧边栏页签「Git Guard」。
- 或点输入框上方的提醒条（有变更时出现，显示待处理文件数）。

## 两种模式，操作严格等价

| 自然语言（新手） | Git 命令（进阶） | 真实命令 |
|---|---|---|
| 保存当前进度（存档） | Stage + Commit | `git add -A` / `git commit`（可点「AI 生成说明」） |
| 撤销刚才的修改（回档） | Restore | `git restore --staged -- <path>` + `git restore -- <path>` |
| 创建实验分支（开副本） | Checkout -b | `git checkout -b <branch>` |
| 切换分支（切换世界线） | Checkout | `git checkout <branch>`（有改动时先存档 / 自动草稿 / 带着走） |
| 合并分支（把副本合入） | Merge | `git merge <branch>` |
| 删除废弃分支 | Branch -d / -D | `git branch -d <branch>`（高危二次确认） |
| 同步到远程（上传/拉取） | Pull / Push | `git pull --rebase` + `git push`（强推需勾选二次确认） |
| 暂存当前草稿 | Stash | `git stash push -u -m "…"`；草稿箱可预览 / 取回 / 清理 |
| 回滚到某个存档 | Reset / Checkout | `git checkout <hash> -- .` + 清理该存档之后新增的文件 |
| 打标签（钉住一个存档） | Tag | `git tag <name> <hash>` |

自然语言模式下可展开「即将执行的真实 Git 命令」；命令模式下逐步显示终端输出。

## 版本树（多分支地铁图）

历史页不是一列卡片，而是一张竖向地铁图：

- 左轨是真正的提交图：主干固定在 0 号轨，分叉各自一条轨，合并点画双环，`HEAD` 有一圈虚线"你在这里"。
- 右轨是存档条：`#序号`、彩色胶囊（✨新功能 / 🐛修问题 / 🧪做实验 / 🧹整理）、标题、迷你红绿条、时间。
- 顶部虚线环是「未存档改动」，点它就去勾选文件、快速存档；下方还能按分支筛选、搜索、折叠线性段。
- 点存档条展开抽屉：回档、开副本、看改动明细、单文件时光机、设基准对比、打标签。
- 所有图形都是内联 SVG + CSS 变量（`--dsw-alias-*`），浅色/深色主题都跟随，窄侧栏下自动收紧。

## 实时感知（不再 8 秒死轮询）

- 宿主侧：`fs.watch`（递归、忽略 `.git/**`，避免自己触发自己）+ Agent 事件（`tools/result`、`agent/turn-stopping`）。
- 前端：`waitChange` 长轮询接收版本号，变更后立刻刷新；8 秒轮询只作兜底。
- 连续写入被 250ms 防抖合并，一次保存只刷一次。

## AI 动刀前自动存档（Auto-Checkpoint）

- 默认开启，面板顶部可一键开关；也可写入 `<repo>/.git/git-guard-config.json`：
  ```json
  { "autoCheckpointBeforeAgent": true }
  ```
- Agent 每次发起写文件 / 跑命令类工具前（`tools/pre-execute`），插件先把当前工作区拍成快照，标记为「**AI 自动**」；手动存档标记「手动」，破坏性操作前的兜底标记「操作前」。
- 拍快照是**零副作用**的：临时索引 + `git write-tree` + `git commit-tree`，存到 `refs/git-guard/recoveries/<id>`，不碰工作区、暂存区和 `refs/stash`。
- 「AI 这一轮改坏了」→ 恢复点里点「恢复」即可无损撤回。

## 冲突可视化解决

- 冲突文件在 Diff 里逐块展示：**保留我的 / 保留对方的 / 两边都留**，也支持一键全部保留某一侧。
- 兼容 diff3 的 `|||||||` 共同祖先段；选完立刻写回文件，冲突标记清零后引导存档。
- 每张冲突卡片和每个 Git 报错卡片都有「**发给 AI 诊断**」：能注入当前会话就直接把上下文发过去，不能就复制提示词给你粘贴。

## 自然语言指令栏

面板顶部输入「存个档」「开个实验分支叫 test-ui」「撤销刚才的改动」，先给**计划预览 + 真实命令**，确认后再执行；高风险操作照样二次确认。

## 给 Agent 的工具（One operation, two callers）

暴露一个 `git_guard` 工具，`action` 参数区分权限：

| 权限 | action |
|---|---|
| Agent 可自由调用 | `snapshot`、`log`、`diff`、`branches`、`conflicts`、`recoveries`、`stash_list`、`checkpoint`、`create_branch`、`suggest_message` |
| **必须用户确认（Agent 调用只会拿到计划，不会执行）** | `discard`、`revert`、`restore`、`rollback`、`reset_hard`、`clean`、`branch_delete`、`stash_drop`、`force_push` |

破坏性 action 被 Agent 调用时返回 `{ ok: false, requiresUserConfirmation: true, plan }`，前端据此弹确认卡；Agent 无法静默绕过。

## 新手安全网

- 撤销 / 回档 / 回滚 / 丢弃修改前，自动创建安全回退点，在「误操作恢复」里随时找回（即使误删了未跟踪的新文件也能还原）。
- 高危操作（强推、丢弃未存档修改、硬回档、删分支等）先弹白话二次确认，说明后果与补救。
- 目录还不是 Git 仓库时，不再只给一个「开启版本保护」按钮，而是直接给你一个**目录选择器**：
  - 点已经是仓库的目录 = 立即切过去（不用再点按钮）；普通目录点一下先选中，再按底部按钮就地开启；
  - 行尾「进入」用来逐层下钻；面包屑与「↑ 上一级」可回退，选中子目录后还能「回到工作区根」；
  - 选中已是仓库的子目录 → 「管理这个目录」，面板立刻切到那个仓库（记在当前会话里）；
  - 选中普通子目录 → 「在这里开启版本保护」，在那个目录里 `git init` 并切过去；
  - 面包屑 + 「上一级」可回退，不能越出当前工作区。
- 已经是仓库时，面板顶部多一个目录 chip（显示仓库目录名，悬停看完整路径），点它随时换到别的子目录仓库。
- 高危操作（强推、丢弃未存档修改、硬回档、删分支等）先弹白话二次确认，说明后果与补救。
- 没配 `user.name/email` 或没绑远程时，报错卡里直接内嵌小表单，填完自动重试。
- 没配 `user.name/email` 或没绑远程时，报错卡里直接内嵌小表单，填完自动重试。

## 开发

```bash
cd git-guard
node --test        # 221 个用例，7 个 suite
```

结构：

- `lib/git-exec.cjs` —— 子进程执行层、错误白话翻译（中文路径、空格路径、换行差异已覆盖）
- `lib/git-model.cjs` —— `git status -z` / numstat / log 解析、目录树构建
- `lib/git-graph.cjs` —— 提交 DAG 布局（轨道分配、贝塞尔边、WIP 虚拟节点）
- `lib/repository.cjs` / `lib/service.cjs` —— 快照、Diff、历史、对比、草稿箱
- `lib/intent.cjs` —— 自然语言 → Git 计划、高危拦截、无副作用恢复点
- `lib/conflict.cjs` —— 冲突块解析与结构化写回
- `lib/hub.cjs` —— 版本号中枢（防抖 + 长轮询等待）
- `lib/watcher.cjs` —— 旧的轮询型变更中枢（保留给独立使用）
- `lib/commit-message.cjs` —— 启发式双语提交说明
- `index.js` / `client.js` —— host 路由、工具注册、右栏 UI

测试：`git-exec` / `git-model` / `service` / `intent` / `intent-actions` / `recovery-purity` / `commit-message` / `git-graph` / `history-graph` / `hub` / `conflict` / `agent-tool` / `watcher-integration` / `client-entry` / `client-ui` / `client-p3` / `client-graph` / `host-entry` / `banner-layout`。

## 宿主对接与降级

| 宿主能力 | 状态 |
|---|---|
| `tools.register`（注册 `git_guard` 工具） | 已对接 |
| `ctx.on('tools/pre-execute')`（动码前检查点） | 已对接，失败绝不阻断 Agent |
| `ctx.on('tools/result')` / `agent/turn-stopping`（刷新信号） | 已对接 |
| `ctx.agents.currentInitiator().followup()`（发给 AI 诊断） | 已对接，失败降级为剪贴板 |
| `fs.watch` 递归监听 | 已对接（`GIT_GUARD_NO_WATCH=1` 可关） |
| `sessionProjections` 推送 | 未使用：当前 DSH 的 Projection 需要 wire 定义，风险高，改用版本号长轮询 |
| 轻量 LLM / 会话摘要 | 宿主未暴露 → 「AI 生成说明」仍是启发式规则，来源标注诚实地为 `heuristic` |

## 已知限制

- 提交说明为启发式生成（依据文件增删改与类型），不调用模型；面板会标注来源，可在输入框里补业务语义。
- 冲突解决是「选一边 / 两边都要」的逐块选择，不提供手工三方合并编辑器。
- 修改 host 侧代码后需在插件管理里关→开一次插件；client 侧改动刷新页面即可。

