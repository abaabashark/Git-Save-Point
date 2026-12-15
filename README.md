# Git Save Point

**Git Save Point** —— 面向 Git 新手的 **DeepSeek Harness（DSH）** 可视化 Git 助手插件。

*A beginner-friendly visual Git assistant for DeepSeek Harness. In the Workspace’s **Smart save panel**, choose **AI smart save** to review suggested commits and their messages, or **Quick save** to make a single commit. Explore branch history in **Time machine** and find drafts and recovery points in the **Vault**.*

让代码版本管理像**游戏存档**一样直观安全：AI 动手改码前自动拍下保护点，随时一键「退回改码前」；配合右侧三视图可视化工作台、聊天框上方实时提醒条与严格的人机确认边界，既能享受 AI 智能提交与解冲突的效率，又不必担心仓库历史被意外破坏。

> **🚀 Antigravity (AGY) 版本现已上线！** 
> 如果你使用的是 **Google Antigravity (AGY)**，欢迎前往兄弟仓库查看完整移植版：**[abaabashark/AGY-Git-Save-Point](https://github.com/abaabashark/AGY-Git-Save-Point)**（基于 MCP Server + MCP App + Lifecycle Hooks + Rules 构建）。

---

## ✨ 为什么选择 Git Save Point？

- **AI 改码不再提心吊胆**：每轮 AI 首次调用写入类工具前自动拍下安全恢复点（完整保存磁盘原始字节与独立暂存区快照），智能存档面板与提醒条实时点亮 **「退回改码前」**。
- **告别繁琐 Git 命令**：在右侧边栏即可完成 AI 分组提交、逐行 Diff 查看、逐块冲突解决、多分支地铁图浏览与单文件历史还原；顶栏支持 **「自然 / Git」** 一键切换，新手用白话，进阶随时对照真实 Git 命令。
- **人机协作的安全边界**：AI 可自由读取仓库状态与历史，但涉及**提交、丢弃修改、回档、删除分支、强推**等变更或高危操作时，必须先生成待确认方案，由你在面板中亲手确认后执行。
- **零第三方依赖，开箱即用**：只需 Node.js ≥ 22 与本机 `git`，无需 `npm install`，加载即用。

---

## 🎯 核心功能

### 1. 三视图可视化工作台 + 聊天提醒条
- **聊天输入框上方提醒条**：实时显示改动文件数与增删行数，支持一键快速存档、撤回 AI 改码或展开侧栏；有待审 AI 方案时直接提示数量。
- **工作区（Workspace）**
  - **智能存档面板**：支持 **AI 智能存档**（自动按语义分组并起草提交说明，可合并/拆细/逐组勾选提交）、**快速存档**，以及自适应识别「存档说明 / 操作指令 / 问 AI」的**统一输入框**。
  - **变更与冲突处理**：清晰标明已暂存 / 未暂存 / 部分暂存状态，支持逐行 Diff 与可视化**逐块冲突解决**（保留我的 / 保留对方的 / 两边都留 / AI 融合）。
- **时光机（Time Machine）**
  - **多分支提交 DAG 地铁图**：竖向拓扑直观展示分支、分叉与合并，支持搜说明、搜代码、折叠连续历史与版本对比。
  - **历史操作**：单文件历史还原、读档 / 读档并新建存档、并入最近存档（`amend`）、撤回最近存档（保留代码）及打标签（Tag）。
- **保险箱（Vault）**
  - **草稿箱（Stash）**：临时收起做到一半的改动，支持预览、放回工作区或保留备份。
  - **安全恢复点**：集中管理 AI 自动保护、高危操作前备份与手动拍点，支持一键还原。

### 2. AI 改码前自动保护点
- 默认开启。通过 `agent/pre-step` 与 `tools/pre-execute` 钩子，在每轮 AI 首次执行写入类操作前，自动创建专属 Git 引用 `refs/git-save-point/recoveries/<id>`。
- 即使工作区原本干净，也会记录本轮起点；还原前会先备份当前进度，防止误操作覆盖。

### 3. AI 协作与工具权限边界（`git_save_point`）

| 权限级别 | 对应 `action` | 行为边界 |
| :--- | :--- | :--- |
| **AI 可直接调用**（只读 / 安全） | `snapshot`、`log`、`diff`、`branches`、`conflicts`、`recoveries`、`stashList`、`graph`、`compare`、`suggest_message`、`checkpoint`、`create_branch` | 读取状态、差异、历史与冲突，或创建恢复点与新分支 |
| **提交待确认方案** | `propose_commits`、`propose_conflict_resolution`、`propose_action` | 将存档方案、冲突建议或操作步骤送回面板，由你审阅并确认执行 |
| **必须人工确认** | `discard`、`revert`、`restore`、`rollback`、`resetHard`、`clean`、`delete_branch`、`force_push`、`stashDrop` | 返回带 `requiresUserConfirmation` 的操作计划，必须在面板确认后执行 |

### 4. 存档安检与提交规范
- **存档安检**：提交前自动检查疑似密钥（如 `.env`、`*.pem`、`id_rsa`）、超过 10 MiB 的大文件与构建产物，并支持一键写入精确的 `.gitignore` 规则。
- **5 种提交风格预设**：支持 **中文摘要（默认）**、`Conventional (英文)`、`Conventional (中文)`、`Emoji 前缀` 与自定义格式，AI 起草与重写说明会自动遵循当前配置。

---

## 🚀 快速开始

### 环境要求
- **Node.js ≥ 22**
- 本机已安装并配置好 **`git`**
- **DeepSeek Harness（DSH）**（第三方运行时依赖为零，无需 `npm install`）

### 安装与部署

#### 🤖 方式一：AI 辅助安装（推荐）

把下面这段提示词直接发给你的 DSH AI 助手（如需使用本地目录，将仓库地址替换为你的本地路径即可）：

```text
请帮我安装 DSH 插件 dsh-git-save-point（仓库地址或本地路径：https://github.com/abaabashark/Git-Save-Point.git）：
1. 如果我提供的是远程仓库地址，先把它 git clone 到一个长期保留的本地目录（不要放在临时目录）；如果已经是本地目录，先确认目录里直接包含 package.json、index.js、client.js 和 cordis.patch.yml。
2. 检查本机是否满足 Node.js >= 22 且已安装 git（该插件没有第三方运行时依赖，不需要执行 npm install）。
3. 在插件目录运行 `node --test`，确认测试全部通过。
4. 检查当前 DSH 环境是否支持由你直接添加并启用本地插件；如果支持请直接帮我安装并启用，如果不支持，请把插件目录的完整路径发给我，并指导我在 DSH 的「插件」→「添加插件」中选择该目录完成加载。
```

#### 💻 方式二：手动安装

1. 下载或克隆本仓库到本地，确认目录内直接包含 `package.json`。
2. 打开 DSH 的 **「插件」→「添加插件」**，选择该本地目录完成加载。
3. 打开右侧边栏的 **「Git Save Point」** 页签（或点击聊天框上方提醒条的 **「展开」**）即可进入工作区。

> 如果当前目录还没有 Git 仓库，面板会显示目录选择器，可选择子目录或点击 **「在这里开启版本保护」** 一键初始化仓库。

---

## 📖 进阶使用与详细说明

<details>
<summary>🧭 工作台顶栏、统一输入框与 AI 智能存档操作指南</summary>

- **统一顶栏**：左侧盾牌显示仓库状态，点仓库名可更换目录，点分支名可切换、新建、合并或删除分支；右侧云端同步按钮显示领先/落后提交数，旁边是 **「自然 / Git」** 模式开关与 **「保护设置」** 齿轮。
- **AI 智能存档**：点击工作区最左侧「AI 智能存档」生成分组方案 → 点击「查看存档方案」逐组核对、改说明或调整分组（「合并成一笔」「再拆细一点」）→ 点击「按顺序一键提交已选 N 笔」，插件会先创建恢复点并使用独立暂存区逐笔提交。
- **统一输入框（第二按钮随输入自动切换）**：

| 输入示例 | 按钮状态 | 行为 |
| :--- | :--- | :--- |
| 留空 | 快速存档 | 运行安检后用默认说明提交（优先已暂存内容，暂存区为空时提交全部） |
| `修复登录状态校验` | 按说明存档 | 运行安检后以输入内容作为提交说明 |
| `开个实验分支叫 test-ui` | 执行指令 | 生成分支操作确认卡，核对命令后执行 |
| `解释这轮改了啥` | 问 AI | 携带当前分支与文件上下文向 AI 提问 |

</details>

<details>
<summary>🔄 自然语言与 Git 命令对照表</summary>

界面支持中文和英文。顶栏 **「自然 / Git」** 开关可切换术语风格；在「保护设置」内切换可设为全局默认。

| 常见操作 | 从哪里打开 | 对应的 Git 操作 |
| :--- | :--- | :--- |
| 保存当前进度 | 工作区 → 快速存档 | 有暂存内容时提交暂存版本；暂存区为空时先在私有索引执行 `git add -A` |
| 恢复已跟踪文件 | 工作区 → 勾选文件 → 恢复旧版 | `git --literal-pathspecs restore --source=HEAD --staged --worktree -- <路径>` |
| 创建实验分支 | 顶栏分支名 → 新建分支 | `git checkout -b <分支名>` |
| 切换分支 | 顶栏分支名 → 目标分支 | `git checkout <分支名>`（有改动时可选收进草稿箱 / 先存档 / 带着改动切换） |
| 合并或删除分支 | 顶栏分支名 → 目标分支旁操作 | `git merge <分支名>` 或 `git branch -d <分支名>` |
| 同步到远程 | 顶栏云端同步按钮 | 推送/拉取上游分支；强推使用带租约校验的 `--force-with-lease` |
| 收起未完成改动 | 保险箱 → 草稿箱 | `git stash push -u` |
| 读取某个存档 | 时光机 → 存档详情 | 「读档」恢复工作区；「读档并新建存档」将恢复结果记为新提交 |
| 打标签 | 时光机 → 存档详情 → 创建里程碑 | `git tag <名称> <hash>` |

</details>

<details>
<summary>🛡️ 存档安检、异常状态与写回保护机制</summary>

- **写回与清理并发保护**：读档、历史单文件还原或保险箱还原时若检测到编辑器正在修改文件，被替换或清理的原件会先移入 Git 管理目录保留；若路径在过程中发生新变化，插件会中止后续写入并提示路径。详见 [恢复点格式与写回说明](docs/recovery-format.md)。
- **异常状态急救条**：位于工作区顶部。处于游离 `HEAD` 时可「新建分支接管当前进度」；处于合并 / 变基 / 拣选中途时可直接继续处理冲突或「发给 AI 诊断」。
- **退回 AI 改码前**：仅在工作区有改动且能确认当前会话、轮次起点与分支时在底部展示快捷入口；若宿主重载或无法确认轮次，仍可在「保险箱 → 安全恢复点」逐一检查并还原。
- **自动补全配置**：缺少 `user.name` / `user.email` 或远程仓库地址时，可直接点击报错卡片内输入框补全并重试。

</details>

<details>
<summary>🎨 提交规范偏好配置（commitStyle）</summary>

偏好保存在当前工作树 Git 管理目录下的 `git-save-point-config.json` 中：

| 预设 | 配置值 (`commitStyle`) | 格式说明 | 示例 |
| :--- | :--- | :--- | :--- |
| 中文摘要（默认） | `zh-summary` | 纯中文短句 | `修复登录状态校验` |
| Conventional (英文) | `conventional-en` | `<type>(<scope>): <summary>` | `feat(auth): validate refresh token` |
| Conventional (中文) | `conventional-zh` | 英文 type 前缀 + 中文摘要 | `feat(登录): 新增令牌刷新` |
| Emoji 前缀 | `gitmoji` | Emoji 分类前缀 + 中文摘要 | `✨ 新增导出功能` |
| 自定义规范 | `custom` | 固定前缀或规则（`commitStyleCustom`，最长 300 字） | `[前端] 修复登录状态校验` |

</details>

---

## 🛠️ 开发者参考

### 运行测试

在包含 `package.json` 的插件根目录执行：

```bash
node --test
```

<details>
<summary>📁 核心目录结构与宿主能力说明（点击展开）</summary>

- `index.js`：DSH 宿主端插件入口、HTTP API、文件/Agent 事件监听与 `git_save_point` 工具注册
- `client.js`：右侧三视图工作台、聊天输入框提醒条与中英文界面词条（使用宿主 React，跟随 DSH 主题）
- `cordis.patch.yml` / `package.json`：DSH 插件清单与挂载配置
- `lib/git-exec.cjs`：Git 子进程安全执行层与报错白话翻译
- `lib/git-model.cjs`：`git status -z` / `numstat` / `log` 解析与文件树构建
- `lib/git-graph.cjs`：提交 DAG 地铁图布局计算（轨道分配、贝塞尔连线、未存档虚拟节点）
- `lib/repository.cjs` / `lib/service.cjs`：仓库快照、Diff、历史、版本对比与草稿箱服务
- `lib/intent.cjs`：自然语言意图映射、操作计划生成、高危拦截与无副作用恢复点
- `lib/recovery-bytes.cjs`：无过滤采集、逐路径证据校验与原始字节写回（详见 [docs/recovery-format.md](docs/recovery-format.md)）
- `lib/agent-protection.cjs`：会话与轮次识别及撤回起点校验
- `lib/conflict.cjs`：冲突块解析与结构化写回
- `lib/proposals.cjs`：AI 提议规范化校验与受限上下文 Prompt 构建
- `lib/save-plan.cjs` / `lib/safety-scan.cjs` / `lib/commit-group.cjs`：候选树预演、存档安检、确认校验与独立索引提交
- `lib/commit-style.cjs` / `lib/commit-message.cjs`：提交规范偏好与按风格格式化提交说明
- `lib/hub.cjs` / `lib/watcher.cjs`：版本号防抖中枢与长轮询等待（可设 `GIT_SAVE_POINT_NO_WATCH=1` 关闭 `fs.watch`）

| 宿主能力 | 说明与降级策略 |
| :--- | :--- |
| `tools.register`（`git_save_point`） | AI 通过此工具读取仓库并送回待审方案；不可用时仍可快速存档或手填说明 |
| 当前会话 `session.prompt` | AI 智能存档通过当前会话派发；无法投递时自动生成可复制提示词 |
| `agent/pre-step` / `tools/pre-execute` | 识别当前轮次，首次写入前自动备份，失败不阻断 Agent 运行 |
| `ctx.on('tools/result')` / `agent/turn-stopping` | 配合递归 `fs.watch` 触发 250ms 防抖长轮询刷新（8 秒轮询兜底） |
| `ctx.agents.currentInitiator().followup()` | 「发给 AI 诊断」优先直达会话，失败降级为剪贴板 / 可复制文本框 |

**已知限制**：
- 修改宿主侧代码（`index.js` / `lib/*.cjs`）后，需在 DSH 插件管理中关闭再重新启用插件；仅修改 `client.js` 时刷新页面即可生效。
- 「并入这笔存档」仅支持当前分支最新一笔、未推送且非合并提交的存档；已推送提交需在命令行处理。

</details>
