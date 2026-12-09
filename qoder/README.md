# Git Save Point（Qoder 版）

AI 改码前自动 Git 保护点 + 白话存档/回档工作流。

**来源**：移植自 [abaabashark/Git-Save-Point](https://github.com/abaabashark/Git-Save-Point)（DSH / DeepSeek Harness 的 cordis 插件，v0.1.0，MIT）。原插件面向 DSH 宿主，无法直接装进 Qoder；本版本保留其全部 Git 核心逻辑，重写宿主接入层为 Qoder 插件（Skill + CLI + PreToolUse hook）。

## 组件

| 组件 | 位置 | 说明 |
| --- | --- | --- |
| Skill `git-save-point` | `skills/git-save-point/SKILL.md` | 存档/回档/分支/草稿箱工作流与安全契约 |
| CLI | `skills/git-save-point/scripts/gsp.cjs` | 24 种 Git 动作：计划预览 → 确认 → 恢复点 → 执行 |
| 自动保护点 hook | `hooks/hooks.json` + `scripts/auto-checkpoint.cjs` | Write/Edit/NotebookEdit/MultiEdit/Bash 执行前拍快照；20 秒冷却；任何失败都不阻断工具 |
| 会话侧边栏面板（MCP App） | `.mcp.json` + `app/server.cjs` + `app/panel.html` + `app/panel.js` | 会话右侧「Git 面板」标签页：状态/改动 diff/恢复点回档/存档记录；写操作仅面板可见，回档与强制存档页内二次确认 |
| Git 核心库（原样复用） | `skills/git-save-point/scripts/lib/` | git-exec / git-model / git-graph / repository / service / intent / safety-scan / storage-names |

## 复用与重写

- **原样复用（8 个文件）**：`lib/*.cjs` 中与宿主无关的 Git 核心——安全子进程执行与报错白话翻译、状态解析、只读快照编排、意图→命令计划、恢复点簿记（临时索引 + write-tree + commit-tree + 独立 ref 命名空间）、存档前安检。
- **重写**：DSH 宿主接入层（`index.js` 的 cordis 服务注入、HTTP API、工具权限分级）→ Qoder 的 Skill 指令 + CLI + PreToolUse hook；原网页面板 `client.js` → Qoder MCP App 会话侧边栏面板（`app/`，薄协议适配层，每次调用复用已测试的 CLI，安全闸门不变）。
- **刻意省略**：
  - hub/watcher 实时推送（MCP App 面板用手动刷新代替）；
  - proposals 队列与 `commit-message.cjs` / `commit-style.cjs`（Qoder 中 Agent 本身就是 AI，智能提交分组由 Skill 引导 Agent 直接完成）；
  - `conflict.cjs`（冲突解决由 Agent 直接读文件处理，Skill 已给出流程）。

## 环境要求

- `git` 在 PATH 中。
- `node` ≥ 22 在 PATH 中（hook 与 CLI 均用 `node` 启动；找不到 node 时 hook 静默跳过，不阻断工具）。
- MCP App 面板服务用 Qoder 内置 Node（`${QODER_NODE_RUNTIME}`）启动，不依赖 PATH；面板内每次操作再用同一运行时拉起 CLI。
- 无第三方依赖，无需 npm install。

## 打开面板

会话右侧应用菜单（+）→ **Git Save Point** → 「Git 面板」，作为右侧标签页打开。
面板提供：仓库状态与改动清单（点开看 diff）、恢复点列表（AI/自动/手动徽标，一键退回 AI 改码前）、存档记录、存档（含安检拦截与强制确认）、手动保护点、非仓库目录一键开启版本保护。
回档与强制存档都在页内二次确认，且执行前自动另存当前进度；写操作工具对模型不可见（`visibility:["app"]`），模型侧仍走 Skill + CLI。

## 数据与隐私

- 恢复点存于仓库自身：`refs/git-save-point/recoveries/*`（git 对象）+ `.git/git-save-point-recoveries.json`（清单，上限 20 条）。
- hook 冷却状态：`.git/git-save-point/checkpoint-state.json`。
- 快照遵守 `.gitignore`；不上传任何数据到网络；不读取凭据。
- 自动保护点只在仓库内进行；非仓库目录静默跳过。

## 已知限制

- hook 只覆盖 Qoder 内置文件编辑工具与 Bash；MCP 工具的写入不在匹配范围。
- 首次在大仓库上拍快照可能较慢（hook 超时 30 秒后放行工具，不阻断）。
- 恢复点清单上限 20 条，超出丢弃最旧的（ref 仍可通过 `git show-ref` 找回）。

## 许可

MIT，与原插件一致。Git 核心逻辑版权归原作者 abaabashark；Qoder 宿主接入层为本移植新增。