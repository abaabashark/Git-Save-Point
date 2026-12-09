# Git Save Point 前端重设计 + Agent 智能协同设计稿

## 1. 背景与目标
本设计合并两项核心升级：
1. **前端主菜单大厅架构（方案 A）**：解决当前右侧边栏单页堆叠 8 层控件、找不到重点的问题。首页改为游戏菜单式极简状态卡 + **按分类区分大小与颜色**的按键区；点击进入干净的独立专页（仅 1 行返回条 + 本页专属控件）。
2. **深度 Agent 双向协同（智能存档 / 多笔拆分 / 智能解冲突 / 审批联动）**：把插件从「单向报错转发」升级为「**插件派发上下文任务 → Agent 分析并回推结构化方案 → 面板实时弹出交互审批卡 → 用户一键确认执行**」的闭环。

## 2. 方案对比与决策
- **导航结构**：选 **方案 A（任务大厅首页 → 独立专页）**，首屏零干扰、主次分明，天然给「AI 智能存档」「AI 提议审批卡」「AI 改码护栏」留出清晰视觉锚点。
- **Agent 协同架构**：选 **统一结构化提议队列（`proposals` + `hub.bump('proposal')`）**，通过现有 `waitChange` 长轮询毫秒级刷新面板，用户可直接在卡片内编辑提交说明、勾选分组、预览融合代码并一键执行。

## 3. 架构约束与红线
- **零外部运行时依赖**：`lib/*.cjs` 保持 CommonJS，`index.js` 保持 ESM，`client.js` 仅用 `window.__ModuleLoader__.load` + `require('react')`，禁止 `require('@deepseek-ai/dsh-client-ui-primitives')`。
- **破坏性操作红线（user-only）**：Agent 永远不能静默执行 `discard` / `revert` / `rollback` / `resetHard` / `clean` / `delete_branch` / `force_push` / `stashDrop` 或直接覆盖冲突文件；所有写操作方案均需用户在面板点击确认，并在批量提交或写回冲突文件前自动创建安全恢复点。
- **宿主兼容**：`tools`、`agents`、`systemPrompt`、`ctx.on` 一律通过 `optional()` 可选探测，老宿主/测试桩无这些服务时降级可用（无 Agent 时降级为复制 Prompt 到剪贴板）。
- **主题与双语**：所有新增样式必须走 `--gsp-*`（映射 `--dsw-alias-*`）主题变量，禁止在样式体中写裸 `#hex`；`DICTS.zh` 与 `DICTS.en` 键 100% 对齐，双模式（`自然语言` / `Git 命令`）文案完整覆盖；保持 `h(GSPStyles), head, dirPanel,` 渲染顺序与 `PendingBanner` 单行定高结构（兼容全部既有测试）。

---

## 4. 前端交互设计（方案 A：主菜单大厅 + 独立专页）

### 4.1 全局固定顶栏（始终 1 行）、跨面提醒与按需浮层
- **固定顶栏 (`head`)**：`[盾牌] Git Save Point · <branch>` ｜ `[更换代码仓▾] [自然语言|Git命令] [刷新]`
- **Composer 底部单行提示条 (`PendingBanner`)**：保持 30px 单行定高与 3 档宽度策略不变；增强一条：当 `proposals.length > 0` 时，即使 `changed === 0` 也显示单行提醒（如 `✨ AI 有 N 条待确认方案` + `查看` 按钮），点击打开右侧栏 Git Save Point 面板（不强抢焦点自动弹窗）。
- **面板顶部按需浮层（平时 0 占位）**：
  1. `dirPanel`：点「更换代码仓」展开的 `RepoPicker`
  2. **`AgentProposalTray`（新增，紫色强调边框）**：当 `proposals.length > 0` 时自动置顶展示 Agent 推回的待处理方案卡片（智能存档拆分方案 / 智能冲突建议 / 敏感操作审批卡）
  3. `ActionCard`：需填写说明/二次确认时的操作卡片
  4. `RunResult`：执行结果、错误白话与「发给 AI 诊断」
  5. `echoBar`：白话模式执行后 12 秒轻提示

### 4.2 首页主菜单 (`view === 'home'`，默认视图)
1. **极简状态卡 (`gsp-hero`)**：
   - 第一行：当前仓库短路径（如 `default-workspace/dsh-git-save-point`）+ 当前分支徽标 + 领先/落后/冲突 chips
   - 第二行：核心摘要（`5 个文件有变动  +42 / -8` 或 `当前很干净，暂无待存档改动`）
   - 第三行（条件显示）：仅当 `latestAgentRecovery` 满足有效性规则（见 5.4）且当前有未提交变动时，显示柔和绿色护栏条：`🛡 AI 改码前已自动备份（时间） · [↩ 退回 AI 改码前]`；点击后展开**1 步确认条**（标明保护点名称与「还原前会先备份当前状态」），确认后才调用 `restoreRecovery`，防误触。
2. **冲突急救条（仅 `summary.conflicts > 0` 时置顶）**：
   - **L 大号警示红按钮**：`发现 N 个冲突文件 · 进入处理`（进入 `files` 专页）
   - 并排 **L/M 紫色按钮**：`✨ 让 AI 分析冲突并给选项`（发起 `agentTask: smartConflict`）
3. **按键大小 × 颜色分类矩阵**：

| 分组 | 尺寸等级 | 语义色变量 | 按钮入口与交互类型 |
|---|---|---|---|
| **核心存档** | **L 大号**（主视觉置顶） | **实心绿 `--gsp-success`** / **强调紫 `--gsp-purple`** / **主色蓝 `--gsp-accent`** | ① **一键快速存档**（L 超大实心绿，直接执行保存，带变动数；无改动置灰）<br>② **✨ AI 智能存档**（L 大号强调紫，调用 `agentTask: smartSave` 让 AI 写简介并判断是否拆多笔提交；无改动置灰）<br>③ **写说明存档**（L/M 蓝框，打开 `save` 确认卡：支持分类标签 + 本地建议 + `✨ 让 AI 看代码写简介`） |
| **查看与时光机** | **M 中号**（2 列卡片网格） | **蓝 `--gsp-accent`** / **紫 `--gsp-purple`** | ① **改动文件**（蓝，右上角变动数角标）→ 进入 `files` 专页<br>② **版本树 / 历史读档**（紫，副标题「时间线与读档」）→ 进入 `history` 专页 |
| **分支与云端** | **M 中号**（2 列卡片网格） | **青 `--gsp-teal`** / **蓝 `--gsp-accent`** | ① **分支管理**（青，显示当前分支 + 分支数）→ 进入 `branches` 专页<br>② **同步远程**（蓝，显示 `↑N ↓M` 或「拉取并上传」）→ **直接打开 `sync` `ActionCard`** |
| **AI 助手** | **M 中号**（2 列卡片网格） | **紫 `--gsp-purple`** | ① **AI 一句话操作**（紫描边）→ 进入 `nl` 专页<br>② **AI 审查改动**（紫描边，有改动时亮起）→ 调用 `agentTask: reviewChanges` |
| **辅助与安全网** | **S 小号**（底部紧凑 4 键） | **琥珀 `--gsp-warn`** / **绿 `--gsp-success`** / **红 `--gsp-danger`** / **灰 `--gsp-text2`** | ① **草稿箱**（琥珀）→ 进入 `stash` 专页<br>② **安全恢复点**（绿）→ 进入 `recovery` 专页<br>③ **撤回改动**（**红字红框高危警示**，提示仅恢复已跟踪文件，丢弃未跟踪新文件请到「改动文件」勾选）→ **直接打开 `revert` 高危 `ActionCard`**<br>④ **保护设置**（灰，附自动保护开关圆点）→ 进入 `settings` 专页 |

### 4.3 独立专页（共 8 个专页，统一 1 行 `SubpageBar`：`← 主菜单` + 标题 + 本页专属动作）
- **`files`（改动文件）**：右侧 `[只看改动 | 全部]`；页内紧凑上下文条：未勾选文件时展示小号 `快速存档` / `✨ AI 智能存档` / `存草稿`，勾选文件后切换为彩色批量条（绿 `加入待存档`、灰 `移出`、橙 `恢复旧版`、红 `丢弃改动`）；下方全高度文件树；点文件进入 `diff`。
- **`diff`（单文件差异 & 冲突解决）**：返回回到 `files`；冲突卡片新增 **「✨ 让 AI 给出解决选项」**（发起 `agentTask: smartConflict`）；收到该文件的 `conflict` 提议后，每个冲突块内展示 **AI 推荐徽章 + 白话理由**（若为 `custom` 融合代码则展示可展开的代码预览），提供 `[ ✔ 采纳此块 ]` 与卡片顶部的 `[ ✔ 一键采纳全部 AI 建议 ]`。
- **`history`（版本树 / 历史读档）**：全高度 `CommitGraph`；`SaveDrawer` 行动区新增 **「✨ 让 AI 讲讲这次存档」**（调用 `agentTask: explainCommit`）。
- **`branches`（分支管理）**：当前分支信息卡 + 其余分支一键切换列表 + 分色按钮（绿 `新建分支`、蓝 `合并分支`、红 `删除分支`）。
- **`nl`（AI 一句话操作）**：自然语言输入框 + 4 个快捷口语胶囊（点击即填入并预览：`存个档` / `新建分支` / `同步远程` / `先存草稿`）+ `nlCard` 预览与「发给 AI 处理」。
- **`stash`（草稿箱）**：右侧 `[+ 存草稿]` + `StashPanel`。
- **`recovery`（安全恢复点）**：右侧 `[+ 拍保护点]`（调用 `checkpoint` 路由）+ `RecoveryPanel`。
- **`settings`（保护设置）**：`AI 改文件前自动拍保护点` 开关与说明 + 快捷配置按钮（设置提交身份 `setIdentity`、设置远程地址 `setRemote`、更换代码仓）。

---

## 5. 插件 ↔ Agent 双向协同协议

### 5.1 仓库路径对齐（修复 `agentCwd` 不同步）
- `index.js` 维护会话级 `dirSelections` 以及最近一次用户选中的有效仓库 `lastSelectedDir`（在 `selectRepo` / `initRepo` 时更新）。
- `git_save_point` 工具的 `execute(args, execCtx)` 按优先级解析仓库路径：
  1. `execCtx?.sessionId || execCtx?.session?.id` 对应的 `rootOf(sessionId)`
  2. 若无 sessionId 且 `lastSelectedDir` 存在、仍是目录且在 `ctx.workingDirectory?.defaultDirectory` 边界内，则使用 `lastSelectedDir`
  3. 回退到 `ctx.workingDirectory?.defaultDirectory ?? process.cwd()`

### 5.2 插件 → Agent 任务派发路由 (`action: 'agentTask'`)
保留原 `diagnose` 路由不变，新增 `agentTask` 路由（通过 `agents.currentInitiator().followup(...)` 注入对话，无 Agent 时降级返回 `{ ok: true, injected: false, note: 'no-agent', prompt }` 供前端复制）：
- 辅助模块 **`lib/proposals.cjs`**（纯函数 CommonJS）负责构建受限 Prompt 与校验/规范化提议数据。
- 检测特殊 Git 状态：`isMerging = fs.existsSync(path.join(cwd, '.git', 'MERGE_HEAD'))`（以及 `REBASE_HEAD` / `CHERRY_PICK_HEAD`）。
- 4 种任务 `kind`：
  1. **`smartSave`**（智能存档：简介 + 单笔/多笔拆分 + 建议排除）：采集仓库路径、分支、是否处于 `MERGE_HEAD`、未忽略改动清单（最多 50 项含增删行）与紧凑 diff 节选（总计 ≤ 6000 字符）。若 `isMerging`，明确告知 Agent「当前是合并提交，不能拆成多笔，必须输出 1 组」；否则要求 Agent 判断应合为 1 笔还是按职责拆成多笔，标出应排除的临时文件，并**必须调用 `git_save_point(action: 'propose_commits')`** 推回面板。
  2. **`smartConflict`**（智能冲突选项）：按 `path`（若未传则自动取快照里首个冲突文件）读取冲突块详情与上下各 8 行上下文（总计 ≤ 16000 字符），要求 Agent 逐块给出 `ours` / `theirs` / `both` / `base` / `custom`（附 `customText` 融合代码）及一句中文理由，并**必须调用 `git_save_point(action: 'propose_conflict_resolution')`** 推回面板。
  3. **`reviewChanges`**（审查当前改动）：采集改动列表与紧凑 diff，请 Agent 指出潜在 Bug、不该提交的临时文件及建议拆分方案。
  4. **`explainCommit`**（讲解历史存档）：采集 `commitDetail(hash)` 文件清单与紧凑 diff，用白话解释该次提交的目的与影响范围。

### 5.3 Agent → 插件回推提议（扩展 `git_save_point` 工具）
在 `index.js` 的 `toolDefinition` 中扩展以下动作（所有提议存入 `entry.proposals`，单仓上限 10 条，每次变更调用 `entry.hub.bump('proposal')`）：
1. **`propose_commits`**
   - 参数：`{ summary: string, splitRecommended?: boolean, groups: [{ message: string, reason?: string, paths: string[] }], exclude?: [{ path: string, reason?: string, gitignore?: boolean }] }`
   - 校验：至少 1 个 group，每组有非空 `message` 与合法仓库内相对路径 `paths`（拒绝对外越界 `..`）；跨组重复路径自动去重并附 `warnings`；若 `isMerging` 且 `groups.length > 1`，直接返回错误提示只能给 1 组。
   - 覆盖同仓旧的未处理 `'commits'` 提议。
2. **`propose_conflict_resolution`**
   - 参数：`{ path: string, summary?: string, decisions: [{ blockId: number, choice: 'ours'|'theirs'|'both'|'base'|'custom', customText?: string, reason?: string }] }`
   - 校验：`readWorkspaceFile(cwd, path)` 有效、每个 `blockId` 对应 `parseConflicts` 真实冲突块、`choice === 'custom'` 必须带字符串 `customText`。按 `path` 覆盖旧的同文件冲突提议。
3. **`propose_action`** + **破坏性动作自动入队**
   - `propose_action` 参数：`{ actionKey: string, input?: object, reason?: string }`，允许 `GINTENT.NL_ACTIONS` 中任意合法动作键，调用 `GINTENT.buildPlan` 生成计划并入队（类型 `'action'`，`danger` 与 `needInput`/`missing` 均保留）。
   - 既有破坏性工具动作（`discard`/`revert`/`rollback`/`resetHard`/`clean`/`delete_branch`/`force_push`/`stashDrop`）保持原有返回体 `{ ok: false, requiresUserConfirmation: true, reason: 'user-only', plan }` 100% 不变，同时把该待确认计划入队（若 `plan.ok === false`，标记 `needInput: true`，面板卡片按钮显示「去补充并确认」，点击打开预填好的 `ActionCard`）。
4. **新增只读动作**：`graph`（读取提交图摘要）、`compare`（对比 `from`/`to` 两次提交）。

### 5.4 面板执行提议的宿主路由（用户点击确认后执行）
- **`snapshot` 扩展返回**：附加
  - `proposals`：当前仓活跃提议列表
  - `latestAgentRecovery`：仅当存在 `source === 'agent'` 的恢复点、且其 `createdAt` **晚于最新一次提交时间**（或空仓库尚无提交）且在 **24 小时内** 时才返回，否则为 `null`（避免陈旧恢复点误导覆盖新提交）。
- **`applyCommitProposal`**：`{ id?, groups: [{ id?, message, paths }] }`
  1. 校验每组 `message` 与合法仓库内 `paths`。
  2. 检测 `MERGE_HEAD`：若处于合并中且 `groups.length > 1`，拒绝并返回 `'当前正在完成合并提交，不能拆分成多笔提交'`。
  3. 自动拍保护点：`GINTENT.makeRecovery(executor, { label: 'AI 智能存档前保护点', source: 'auto' })`。
  4. 逐组顺序执行：
     - 非合并态先清暂存区（不碰工作区）：有 `HEAD` 用 `git reset -q`，无 `HEAD`（空仓库）用 `git rm -r --cached -q --ignore-unmatch -- .`；合并态跳过 reset 以保留 `MERGE_HEAD`！
     - 仅暂存本组路径：`git add -A -- ...group.paths`（合并态且单组时直接暂存本组路径）。
     - 检测暂存区有内容后再 `git commit -m <group.message>`（无变化则记 `skipped: 'nothing-to-commit'`）。
     - 任一组失败立即中止并返回已完成列表、失败步骤、原始/白话错误与 `needsConfig`。
  5. **队列更新规则**：仅从原提议中移除**已成功提交（或 skipped）**的组；若用户只勾选了部分组提交、或第 2 组因缺少 git 身份失败，剩余未提交组继续保留在提议卡片里方便重试/补提；全部组清空后自动移除整条提议。推进 `hub.bump('execute')`。
- **`applyConflictProposal`**：`{ id?, path, decisions: [{ blockId, choice, customText? }] }`
  1. 校验文件，自动拍保护点 `AI 解决冲突前：<path>`。
  2. 调用 `lib/conflict.cjs` 新增的 `resolveBlocks(text, decisions)`（按 `blockId` 降序替换，支持 `'custom'` 融合代码，保证多块同时解决时行号不偏移）。
  3. 原子写回；若 `remaining === 0` 则自动 `git add -- <path>` 并移除该文件提议；否则从提议中剔除已解决的块。推进 `hub.bump('conflict')`。
- **`applyActionProposal`**：`{ id, input? }`
  1. 找到对应 `'action'` 提议，合并可选 `input`，实时调用 `GINTENT.buildPlan`（若缺参数返回 `needInput: true, missing`，前端转交 `ActionCard` 补全）。
  2. 调用 `GINTENT.executePlan(executor, plan, { confirmed: true })`，成功后移除该提议并推进 `hub.bump('execute')`。
- **`appendGitignore`**：`{ patterns: string[] }` -> 安全去重追加到 `<cwd>/.gitignore`（与提议里的 `exclude` 独立触发，绝不暗中篡改 `.gitignore`），推进 `hub`。
- **`dismissProposal`**：`{ id }` -> 移除提议并推进 `hub.bump('proposal')`。

### 5.5 可选 `systemPrompt` 守护提示（按真实 DSH 契约）
经核实 `dsh-system-prompt` 源码契约，`ctx.systemPrompt.section(section)` 签名如下：
```js
const sp = optional('systemPrompt')
if (sp && typeof sp.section === 'function') {
  try {
    const dispose = sp.section({
      name: 'plugin:git-save-point',
      order: 500,
      interpolate: false,
      text: '...', // 简短说明优先使用 git_save_point 工具、智能存档用 propose_commits、冲突用 propose_conflict_resolution、禁静默执行破坏性 git 命令
    })
    if (typeof dispose === 'function') teardown.push(dispose)
  } catch { /* 老宿主兼容 */ }
}
```

---

## 6. 主题色与样式策略
在 `GSP_CSS` 的 `.gsp-root` 新增 2 个带默认值的主题变量：
- `--gsp-purple: var(--dsw-alias-color-purple-primary, #8250df)`
- `--gsp-teal: var(--dsw-alias-color-cyan-primary, #0e7c86)`

新增 `GSP_HUB_CSS` 样式块（注入 `GSPStyles` 并导出到 `__test`）：
- **尺寸类**：`.gsp-tile-lg`（大号主按钮）、`.gsp-tile-md`（中号双列卡片按钮，含右上角徽标）、`.gsp-tile-sm`（小号紧凑辅助按钮）。
- **语义色类**：`.gsp-tone-save`（实心绿）、`.gsp-tone-ai`（强调紫）、`.gsp-tone-primary`（主色蓝）、`.gsp-tone-branch`（青色）、`.gsp-tone-warn`（琥珀）、`.gsp-tone-danger`（警示红）、`.gsp-tone-neutral`（中性灰）。浅色背景全部采用 `background: var(--gsp-bg1); background: color-mix(in srgb, var(--gsp-<color>) 12%, var(--gsp-bg1))`，零裸 `#hex`。

## 7. 验证范围
- 既有全部测试保持 100% 通过（含 `client-ui` 字典对齐、`client-dir` 顶栏顺序、`client-p3` 无裸色检查、`banner-layout` 单行定高、`agent-tool` 破坏性操作 user-only 红线）。
- 扩展 `test/conflict.test.cjs`：覆盖 `custom` 融合代码与 `resolveBlocks` 降序多块替换。
- 新增 `test/agent-smart.test.cjs`：覆盖 `propose_commits` / `applyCommitProposal`（单笔、多笔拆分、部分勾选/失败保留余组、空仓库、`MERGE_HEAD` 合并保护）、`propose_conflict_resolution` / `applyConflictProposal`（含 `customText`）、`propose_action` / `applyActionProposal`、`appendGitignore`、`agentTask`、`agentCwd` 仓库同步、`latestAgentRecovery` 时效过滤、`systemPrompt.section` 可选注册。
- 新增 `test/client-hub.test.cjs`：覆盖默认 `home` 视图、三档尺寸与分类颜色类名、无裸色值、`AgentProposalTray` 智能存档/冲突建议/操作审批渲染、各专页渲染与中英双模式字典对齐。
