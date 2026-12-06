'use strict'
// dsh-git-guard host plugin (DeepSeek Harness).
//
// Phase 3 — deeper host integration:
//   · change hubs (lib/hub.cjs) + fs watching + agent events replace the old
//     8-second dead polling; clients long-poll `waitChange` instead;
//   · auto checkpoints before an agent writes files (source: 'agent'), so a
//     bad AI round can be rolled back losslessly;
//   · conflict parsing/resolution routes (lib/conflict.cjs);
//   · a `git_guard` agent tool that allows read-only / safe actions but can
//     never silently run destructive ones (user-only operations);
//   · `diagnose` pushes a ready-to-use prompt into the live session.
//
// Everything host-specific is optional: without ctx.on / ctx.tools the plugin
// still serves the HTTP API and every node:test mock keeps working.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createGitExecutor } = require('./lib/git-exec.cjs')
const { createRepository } = require('./lib/repository.cjs')
const { createGitGuardService } = require('./lib/service.cjs')
const { createVersionHub } = require('./lib/hub.cjs')
const GINTENT = require('./lib/intent.cjs')
const GMSG = require('./lib/commit-message.cjs')
const GCONFLICT = require('./lib/conflict.cjs')

export const name = 'git-guard'
export const inject = ['connection', 'sessions', 'workingDirectory']

const API_PATH = '/api/git-guard'

// Agent tools that may touch the workspace. A checkpoint is taken before the
// first such tool of a burst, never once per tool call.
const WRITE_TOOL_RE = /^(write|write_file|writefile|edit|edit_file|editfile|apply_patch|applypatch|create_file|createfile|str_replace|strreplace|multi_edit|multiedit|fs_write|bash|shell|run_code|runcode|exec|execute_command|terminal)$/i

// Destructive actions an agent may *plan* but must never *run* silently.
const DESTRUCTIVE_ACTIONS = new Set([
  'discard', 'revert', 'restore', 'rollback', 'resetHard', 'clean',
  'delete_branch', 'branchDelete', 'force_push', 'push_force', 'stashDrop',
])
const SAFE_TOOL_ACTIONS = new Set([
  'snapshot', 'log', 'diff', 'branches', 'history', 'checkpoint', 'create_branch',
  'suggest_message', 'status', 'stashList', 'conflicts', 'recoveries',
])

const CHECKPOINT_COOLDOWN_MS = 20000
const FALLBACK_POLL_MS = 8000
// `.git/**` 是自激噪声源（每一次 status/write-tree 都会写 objects）：整体忽略。
// 真正的 ref/index 变化会伴随工作区变化，且还有 agent 事件与低频兜底轮询。
const WATCH_IGNORE_RE = /(^|[\\/])\.git([\\/]|$)/

function messageOf(err) {
  if (err instanceof Error) return err.message
  return typeof err === 'string' ? err : JSON.stringify(err)
}

function within(root, target) {
  const r = path.resolve(root)
  const t = path.resolve(r, target)
  return t === r ? null : t.startsWith(r + path.sep) ? t : null
}

export function apply(ctx, config = {}) {
  const settings = {
    autoCheckpointBeforeAgent: config.autoCheckpointBeforeAgent !== false,
  }

  // 可选服务：优先 ctx.get（Cordis 的非守卫查询），拿不到再退回直接属性。
  // 直接读 ctx.tools 在真实宿主里会被注入守卫抛错（cannot get property "tools"
  // without inject），把可选服务写进 inject 又会让缺服务的宿主完全装不起来。
  function optional(name) {
    if (typeof ctx.get === 'function') {
      try {
        const found = ctx.get(name)
        if (found) return found
      } catch {
        /* 守卫拒绝时忽略，走下面的兜底 */
      }
    }
    try {
      return ctx[name]
    } catch {
      return undefined
    }
  }

  /** cwd -> { service, executor, repository, hub, stopWatch, pollTimer, lastCheckpointAt, configPath } */
  const entries = new Map()

  /** 用户手动选中的仓库目录（会话级）：sessionId -> 绝对路径 */
  const dirSelections = new Map()

  /** 会话的“工作区根”，也就是允许下钻的边界（不含用户选择）。 */
  function allowedRoot(sessionId) {
    const live = ctx.sessions?.get?.(sessionId)
    const cwd = live?.header?.cwd
    if (typeof cwd === 'string' && cwd.length > 0) return cwd
    return ctx.workingDirectory?.defaultDirectory ?? process.cwd()
  }

  function samePath(a, b) {
    return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  }

  function insidePath(root, target) {
    const r = path.resolve(root)
    const t = path.resolve(target)
    if (samePath(r, t)) return true
    const withSep = r.endsWith(path.sep) ? r : r + path.sep
    return t.toLowerCase().startsWith(withSep.toLowerCase())
  }

  function isRepoDir(dir) {
    try {
      fs.statSync(path.join(dir, '.git'))
      return true
    } catch {
      return false
    }
  }

  function rootOf(sessionId) {
    const key = sessionId || ''
    const picked = dirSelections.get(key)
    if (picked) {
      try {
        if (fs.statSync(picked).isDirectory()) return picked
      } catch {
        /* 目录被删了就退回默认根 */
      }
      dirSelections.delete(key)
    }
    return allowedRoot(sessionId)
  }

  function readConfig(cwd) {
    const file = path.join(cwd, '.git', 'git-guard-config.json')
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw && typeof raw === 'object') return raw
    } catch {
      /* 没有配置文件就是默认值 */
    }
    return {}
  }

  function writeConfig(cwd, patch) {
    const dir = path.join(cwd, '.git')
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      return false
    }
    const next = { ...readConfig(cwd), ...patch }
    const file = path.join(dir, 'git-guard-config.json')
    const tmp = `${file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
      fs.renameSync(tmp, file)
      return true
    } catch {
      try { fs.rmSync(tmp, { force: true }) } catch { /* best effort */ }
      return false
    }
  }

  function configFor(cwd) {
    const saved = readConfig(cwd)
    return {
      autoCheckpointBeforeAgent:
        typeof saved.autoCheckpointBeforeAgent === 'boolean'
          ? saved.autoCheckpointBeforeAgent
          : settings.autoCheckpointBeforeAgent,
    }
  }

  function startWatching(entry, cwd) {
    if (process.env.GIT_GUARD_NO_WATCH === '1') return
    // Recursive fs.watch is supported on Windows and macOS. Linux falls back
    // to the low-frequency poll below; the agent events still give us speed.
    try {
      const watcher = fs.watch(cwd, { recursive: true, persistent: false }, (_event, filename) => {
        const rel = typeof filename === 'string' ? filename : ''
        if (rel && WATCH_IGNORE_RE.test(rel)) return
        entry.hub.touch('fs')
      })
      watcher.on?.('error', () => { /* 目录被删/权限变化：靠兜底轮询 */ })
      entry.stopWatch = () => {
        try { watcher.close() } catch { /* best effort */ }
      }
    } catch {
      entry.stopWatch = null
    }
    entry.pollTimer = setInterval(() => entry.hub.touch('poll'), FALLBACK_POLL_MS)
    entry.pollTimer.unref?.()
  }

  function entryKey(cwd) {
    const resolved = path.resolve(cwd)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }

  function entryFor(cwd) {
    const resolved = path.resolve(cwd)
    const key = entryKey(resolved)
    let entry = entries.get(key)
    if (entry) return entry
    // 防止 git 越过当前选定目录向上爬到上级目录的 .git（导致界面仍显示更高一级目录的文件）。
    const parent = path.dirname(resolved)
    const ceilingEnv = parent && parent !== resolved ? { GIT_CEILING_DIRECTORIES: parent } : undefined
    const executor = createGitExecutor({ cwd: resolved, env: ceilingEnv })
    const repository = createRepository({ executor })
    const service = createGitGuardService({ executor, repository })
    const hub = createVersionHub({ debounceMs: 250 })
    entry = { cwd: resolved, service, executor, repository, hub, stopWatch: null, pollTimer: null, lastCheckpointAt: 0 }
    entries.set(key, entry)
    if (typeof ctx.on === 'function') startWatching(entry, resolved)
    return entry
  }

  /** 新建一条「AI 改码前自动保护点」，带节流，避免每个工具调用都拍一张。 */
  async function ensureAgentCheckpoint(cwd, label) {
    const entry = entryFor(cwd)
    if (!configFor(cwd).autoCheckpointBeforeAgent) return { ok: true, skipped: 'disabled' }
    const now = Date.now()
    if (now - entry.lastCheckpointAt < CHECKPOINT_COOLDOWN_MS) return { ok: true, skipped: 'cooldown' }
    entry.lastCheckpointAt = now
    const result = await GINTENT.makeRecovery(entry.executor, {
      label: label || 'AI 改码前自动保护点',
      source: 'agent',
    })
    if (result?.recovery) entry.hub.bump('checkpoint')
    return result
  }

  function touchAll(reason) {
    for (const entry of entries.values()) entry.hub.touch(reason)
  }

  function bumpAll(reason) {
    for (const entry of entries.values()) entry.hub.bump(reason)
  }

  function disposeEntries() {
    for (const entry of entries.values()) {
      try { entry.stopWatch?.() } catch { /* best effort */ }
      if (entry.pollTimer) clearInterval(entry.pollTimer)
      try { entry.service.dispose() } catch { /* best effort */ }
      try { entry.hub.dispose() } catch { /* best effort */ }
    }
    entries.clear()
  }

  // ── Host events (all optional) ───────────────────────────────────────────

  function onHostEvent(event, handler) {
    if (typeof ctx.on !== 'function') return null
    try {
      const off = ctx.on(event, handler)
      return typeof off === 'function' ? off : null
    } catch {
      return null
    }
  }

  const teardown = []

  // 工具跑完了：工作区很可能变了。
  {
    const off = onHostEvent('tools/result', () => touchAll('tools'))
    if (off) teardown.push(off)
  }

  // 一轮对话结束：即便没有任何工具事件，也刷一次（兜底 + 让"这一轮改了什么"立刻可见）。
  {
    const off = onHostEvent('agent/turn-stopping', () => touchAll('agent'))
    if (off) teardown.push(off)
  }

  // Agent 准备写文件：先做检查点，再放行。失败不阻断写入，只记录。
  {
    const off = onHostEvent('tools/pre-execute', async (exec, next) => {
      try {
        const toolName = String(exec?.toolName || exec?.name || exec?.tool?.name || '')
        if (WRITE_TOOL_RE.test(toolName)) {
          const cwd = rootOf(exec?.sessionId || exec?.session?.id || '')
          await ensureAgentCheckpoint(cwd)
        }
      } catch {
        /* 检查点失败绝不阻断 Agent */
      }
      return typeof next === 'function' ? next() : undefined
    })
    if (off) teardown.push(off)
  }

  // ── Conflict helpers ────────────────────────────────────────────────────

  function readWorkspaceFile(cwd, relPath) {
    const abs = within(cwd, relPath)
    if (!abs) return { ok: false, error: 'bad-path', message: '这个路径不在仓库里，已忽略。' }
    try {
      const stat = fs.statSync(abs)
      if (!stat.isFile()) return { ok: false, error: 'not-file', message: '这不是一个文件。' }
      if (stat.size > 2 * 1024 * 1024) {
        return { ok: false, error: 'too-large', message: '文件太大了（超过 2MB），冲突工具只处理普通源码文件。' }
      }
      const text = fs.readFileSync(abs, 'utf8')
      return { ok: true, path: relPath, abs, text }
    } catch (err) {
      return { ok: false, error: 'read', message: messageOf(err) }
    }
  }

  function writeWorkspaceFile(abs, text) {
    const tmp = `${abs}.gg-${process.pid}.tmp`
    try {
      fs.writeFileSync(tmp, text, 'utf8')
      fs.renameSync(tmp, abs)
      return { ok: true }
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* best effort */ }
      return { ok: false, error: messageOf(err) }
    }
  }

  // ── Agent tool ──────────────────────────────────────────────────────────

  function agentCwd() {
    return ctx.workingDirectory?.defaultDirectory ?? process.cwd()
  }

  function planFor(actionKey, input, snapshot) {
    return GINTENT.buildPlan(actionKey, input, snapshot)
  }

  const toolDefinition = {
    name: 'git_guard',
    description:
      'Inspect and protect the git workspace of the current project. Read-only actions ' +
      '(snapshot, log, diff, branches, conflicts, recoveries, stashList) and safe actions ' +
      '(checkpoint, create_branch, suggest_message) may run directly. Destructive actions ' +
      '(discard, revert, restore, rollback, resetHard, clean, delete_branch, force push, stashDrop) ' +
      'are user-only: this tool never executes them, it only returns the plan so the human can ' +
      'confirm in the Git Guard panel.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description: 'snapshot | log | diff | branches | conflicts | recoveries | stashList | checkpoint | create_branch | suggest_message, or a destructive action to preview.',
          enum: [
            'snapshot', 'log', 'diff', 'branches', 'conflicts', 'recoveries', 'stashList',
            'checkpoint', 'create_branch', 'suggest_message',
            'discard', 'revert', 'restore', 'rollback', 'resetHard', 'clean', 'delete_branch', 'force_push', 'stashDrop',
          ],
        },
        path: { type: 'string', description: 'File path for diff / conflicts.' },
        paths: { type: 'array', items: { type: 'string' }, description: 'Paths for destructive previews.' },
        branch: { type: 'string', description: 'Branch name for create_branch / delete_branch.' },
        limit: { type: 'number', description: 'How many commits to return for log.' },
        message: { type: 'string', description: 'Commit message hint for suggest_message.' },
        label: { type: 'string', description: 'Label for checkpoint.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args) {
      const action = String(args?.action || '')
      const cwd = agentCwd()
      const { service, executor } = entryFor(cwd)

      if (DESTRUCTIVE_ACTIONS.has(action)) {
        const snapshot = await service.snapshot()
        const actionKey = action === 'delete_branch' ? 'branchDelete' : action === 'force_push' ? 'push' : action
        const input = action === 'delete_branch'
          ? { branchName: String(args?.branch || ''), force: true }
          : action === 'force_push'
            ? { force: true }
            : { paths: Array.isArray(args?.paths) ? args.paths : undefined, hash: String(args?.hash || '') }
        const plan = planFor(actionKey, input, snapshot)
        return {
          ok: false,
          requiresUserConfirmation: true,
          reason: 'user-only',
          message: '这是破坏性操作，Agent 不能直接执行。请在 Git Guard 面板里由你确认。',
          plan,
        }
      }

      switch (action) {
      case 'snapshot': {
          const snapshot = await service.snapshot()
          return { ok: true, cwd, snapshot }
        }
        case 'log': {
          const log = await service.log(args?.limit, 'all')
          return { ok: true, cwd, log }
        }
        case 'diff': {
          const diff = await service.fileDiff(String(args?.path || ''), 'worktree')
          return { ok: !diff.error, cwd, diff }
        }
        case 'branches': {
          const snapshot = await service.snapshot()
          return {
            ok: true,
            cwd,
            current: snapshot.branch,
            detached: snapshot.detached,
            branches: snapshot.branches,
            aheadBehind: snapshot.aheadBehind,
          }
        }
        case 'conflicts': {
          const file = readWorkspaceFile(cwd, String(args?.path || ''))
          if (!file.ok) return file
          const parsed = GCONFLICT.parseConflicts(file.text)
          return { ok: true, cwd, path: file.path, count: parsed.count, blocks: GCONFLICT.summarize(file.text).blocks }
        }
        case 'recoveries': {
          const list = await GINTENT.loadRecoveries(executor)
          return { ok: true, cwd, list }
        }
        case 'stashList': {
          const stashes = await service.stashList()
          return { ok: true, cwd, stashes }
        }
        case 'checkpoint': {
          const result = await GINTENT.makeRecovery(executor, {
            label: String(args?.label || 'Agent 主动存档'),
            source: 'agent',
          })
          if (result?.recovery) entryFor(cwd).hub.bump('checkpoint')
          return { ok: true, cwd, checkpoint: result?.recovery || null, reason: result?.reason || null }
        }
        case 'create_branch': {
          const snapshot = await service.snapshot()
          const plan = planFor('branch', { branchName: String(args?.branch || '') }, snapshot)
          if (!plan.ok) return { ok: false, cwd, needInput: true, missing: plan.missing || [], error: plan.error }
          const result = await GINTENT.executePlan(executor, plan, { confirmed: true })
          return { ok: result.ok, cwd, result, plan }
        }
        case 'suggest_message': {
          const snapshot = await service.snapshot()
          const suggestion = GMSG.generateCommitMessage(snapshot)
          return { ok: true, cwd, suggestion }
        }
        default:
          return { ok: false, error: 'unknown-action', message: `不认识的 action：${action}`, allowed: [...SAFE_TOOL_ACTIONS] }
      }
    },
  }

  // 可选服务一律走 ctx.get：直接读 ctx.tools 会被 Cordis 的注入守卫拦下，
  // 把可选能力写进 inject 又会让整个插件在缺服务的宿主上装不起来。
  const tools = optional('tools')
  if (tools && typeof tools.register === 'function') {
    try {
      const dispose = tools.register(toolDefinition, {})
      if (typeof dispose === 'function') teardown.push(dispose)
    } catch {
      /* 老宿主没有 tools 服务：面板功能不受影响 */
    }
  }

  // ── HTTP API ────────────────────────────────────────────────────────────

  async function handleApi(body) {
    const action = typeof body?.action === 'string' ? body.action : ''
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    const cwd = rootOf(sessionId)
    const entry = entryFor(cwd)
    const { service, executor, hub } = entry
    switch (action) {
      case 'browse': {
        const sessionRoot = allowedRoot(sessionId)
        const target = body && typeof body.dir === 'string' && body.dir ? path.resolve(body.dir) : path.resolve(rootOf(sessionId))
        if (!insidePath(sessionRoot, target)) {
          return { ok: false, cwd, error: 'outside-root', message: '只能在工作区目录里选择仓库' }
        }
        let stat = null
        try {
          stat = fs.statSync(target)
        } catch {
          return { ok: false, cwd, error: 'missing', message: '目录不存在或没有权限' }
        }
        if (!stat.isDirectory()) return { ok: false, cwd, error: 'not-dir', message: '这不是一个目录' }
        const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.idea', '.vscode', 'dist', 'build', 'out', '.next', 'target'])
        let names = []
        try {
          names = fs.readdirSync(target, { withFileTypes: true })
            .filter(d => d.isDirectory() && !SKIP.has(d.name))
            .map(d => d.name)
            .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
        } catch {
          return { ok: false, cwd, error: 'unreadable', message: '这个目录读不了（权限不足）' }
        }
        const LIMIT = 200
        const dirs = names.slice(0, LIMIT).map(name => {
          const abs = path.join(target, name)
          return { name, path: abs, isRepo: isRepoDir(abs) }
        })
        const parent = samePath(target, sessionRoot) ? null : path.dirname(target)
        return {
          ok: true,
          cwd,
          dir: target,
          root: path.resolve(sessionRoot),
          parent,
          isRepo: isRepoDir(target),
          dirs,
          repos: dirs.filter(d => d.isRepo),
          truncated: names.length > LIMIT,
          selected: dirSelections.get(sessionId || '') || null,
          rel: path.relative(sessionRoot, target).split(path.sep).filter(Boolean),
        }
      }
      case 'selectRepo': {
        const sessionRoot = allowedRoot(sessionId)
        const key = sessionId || ''
        const raw = body && typeof body.dir === 'string' ? body.dir : ''
        const target = raw ? path.resolve(raw) : path.resolve(sessionRoot)
        if (!insidePath(sessionRoot, target)) {
          return { ok: false, cwd, error: 'outside-root', message: '只能在工作区目录里选择仓库' }
        }
        const backToRoot = samePath(target, sessionRoot)
        if (!backToRoot && !isRepoDir(target)) {
          return { ok: false, cwd, error: 'not-repo', message: '这个目录还不是 Git 仓库，请先开启版本保护' }
        }
        if (backToRoot) dirSelections.delete(key)
        else dirSelections.set(key, target)
        const next = rootOf(sessionId)
        if (!samePath(cwd, next)) entry.hub.bump('switch-repo')
        const nextEntry = entryFor(next)
        const snapshot = await nextEntry.service.snapshot()
        return {
          ok: true, cwd: next, selected: backToRoot ? null : target, snapshot,
          version: nextEntry.hub.version(), config: configFor(next),
        }
      }
      case 'snapshot': {
        const snapshot = await service.snapshot()
        return { ok: true, cwd, snapshot, version: hub.version(), config: configFor(cwd) }
      }
      case 'waitChange': {
        const waited = await hub.wait(body.version, body.timeoutMs)
        return { ok: true, cwd, ...waited, config: configFor(cwd) }
      }
      case 'config': {
        if (typeof body.autoCheckpointBeforeAgent === 'boolean') {
          writeConfig(cwd, { autoCheckpointBeforeAgent: body.autoCheckpointBeforeAgent })
          settings.autoCheckpointBeforeAgent = body.autoCheckpointBeforeAgent
        }
        return { ok: true, cwd, config: configFor(cwd) }
      }
      case 'expandDir': {
        const result = await service.expandDir(String(body.dir ?? ''))
        return { ok: true, cwd, result }
      }
      case 'fileDiff': {
        const filePath = String(body.path ?? '')
        const mode = body.mode === 'staged' ? 'staged' : 'worktree'
        const diff = await service.fileDiff(filePath, mode)
        return { ok: true, cwd, diff }
      }
      case 'conflicts': {
        const file = readWorkspaceFile(cwd, String(body.path ?? ''))
        if (!file.ok) return { ok: false, cwd, ...file }
        const summary = GCONFLICT.summarize(file.text)
        return {
          ok: true, cwd, path: file.path, ...summary,
          // 冲突原文（截断）给「发给 AI 诊断」用，前端不再自己读文件。
          text: file.text.length > 20000 ? file.text.slice(0, 20000) : file.text,
          truncated: file.text.length > 20000,
        }
      }
      case 'resolveConflict': {
        const file = readWorkspaceFile(cwd, String(body.path ?? ''))
        if (!file.ok) return { ok: false, cwd, ...file }
        const resolved = GCONFLICT.resolveBlock(file.text, body.blockId, String(body.choice || 'ours'))
        if (!resolved.ok) return { ok: false, cwd, error: resolved.reason }
        const written = writeWorkspaceFile(file.abs, resolved.text)
        if (!written.ok) return { ok: false, cwd, error: 'write', message: written.error }
        if (resolved.remaining === 0) await executor.runSafe(['add', '--', file.path])
        hub.bump('conflict')
        return { ok: true, cwd, path: file.path, remaining: resolved.remaining, resolved: resolved.resolved }
      }
      case 'resolveAllConflicts': {
        const file = readWorkspaceFile(cwd, String(body.path ?? ''))
        if (!file.ok) return { ok: false, cwd, ...file }
        const all = GCONFLICT.resolveAll(file.text, String(body.choice || 'ours'))
        const written = writeWorkspaceFile(file.abs, all.text)
        if (!written.ok) return { ok: false, cwd, error: 'write', message: written.error }
        if (all.remaining === 0) await executor.runSafe(['add', '--', file.path])
        hub.bump('conflict')
        return { ok: true, cwd, path: file.path, remaining: all.remaining, rounds: all.rounds }
      }
      case 'checkpoint': {
        const result = await GINTENT.makeRecovery(executor, {
          label: String(body.label || '手动存档'),
          source: 'manual',
        })
        if (result?.recovery) hub.bump('checkpoint')
        return { ok: result.ok !== false, cwd, ...result }
      }
      case 'diagnose': {
        const kind = body.kind === 'conflict' ? 'conflict' : body.kind === 'nl' ? 'nl' : 'error'
        let prompt = ''
        if (kind === 'conflict') {
          prompt = GCONFLICT.buildDiagnosisPrompt({
            path: String(body.path || ''),
            count: Number(body.count || 0),
            text: String(body.text || ''),
          })
        } else if (kind === 'nl') {
          const snap = await service.snapshot()
          const changed = ((snap && snap.entries) || []).filter(e => e && !e.ignored).slice(0, 30)
          const fileLines = changed.length
            ? changed.map(e => `- [${e.state}] ${e.path}`).join('\n')
            : '（当前没有未提交变更）'
          prompt = [
            '我在 Git Guard 自然语言指令栏输入了一句需要你帮忙判断和处理的 Git 需求：',
            `用户指令：${String(body.text || '').trim()}`,
            `当前代码仓：${cwd}`,
            snap && snap.branch ? `当前分支：${snap.branch}` : '',
            `当前待处理文件（共 ${((snap && snap.summary && snap.summary.changed) || 0)} 项，最多列出前 30 项）：`,
            fileLines,
            '请结合仓库现状帮我完成（如需排除临时/无关文件，请先合理更新 .gitignore 或按需暂存再存档）；涉及删除文件、重置历史或强推等高风险操作前请先向我确认。',
          ].filter(Boolean).join('\n')
        } else {
          prompt = [
            '我在用 Git Guard 操作 Git 时遇到报错，需要你帮我判断原因并给出修复步骤。',
            body.raw ? `原始报错：${String(body.raw).slice(0, 2000)}` : '',
            body.plain ? `白话解释：${String(body.plain)}` : '',
            body.action ? `我当时想做的事：${String(body.action)}` : '',
            '请用中文说明：①为什么失败 ②最稳妥的修复步骤 ③以后怎么避免。',
          ].filter(Boolean).join('\n')
        }
        let injected = false
        let note = ''
        try {
          const agents = optional('agents')
          const agent = agents && typeof agents.currentInitiator === 'function' ? agents.currentInitiator() : null
          if (agent && typeof agent.followup === 'function') {
            agent.followup({ role: 'user', content: [{ type: 'text', text: prompt }] })
            injected = true
          } else {
            note = 'no-agent'
          }
        } catch (err) {
          note = messageOf(err)
        }
        return { ok: true, cwd, injected, note, prompt }
      }
      case 'log': {
        const log = await service.log(body.limit, body.scope === 'current' ? 'current' : 'all')
        return { ok: true, cwd, log }
      }
      case 'graph': {
        const graph = await service.graph(body.limit, body.scope === 'current' ? 'current' : 'all')
        return { ok: !graph.error, cwd, graph }
      }
      case 'compareCommits': {
        const compare = await service.compareCommits(body.from, body.to)
        return { ok: !compare.error, cwd, compare }
      }
      case 'compareFile': {
        const file = await service.compareFile(body.from, body.to, String(body.path ?? ''))
        return { ok: !file.error, cwd, file }
      }
      case 'restoreFile': {
        const hash = String(body.hash ?? '')
        const filePath = String(body.path ?? '')
        const protect = await GINTENT.makeRecovery(executor, { label: '还原文件前：' + filePath })
        const restored = await service.restoreFile(hash, filePath)
        hub.bump('restore-file')
        const fresh = await service.snapshot()
        return {
          ok: !!restored.ok, cwd, restored, snapshot: fresh,
          recoveryId: protect && protect.recovery ? protect.recovery.id : null,
        }
      }
      case 'createTag': {
        const tag = await service.createTag(String(body.hash ?? ''), String(body.name ?? ''))
        hub.bump('tag')
        return { ok: !!tag.ok, cwd, tag }
      }
      case 'deleteTag': {
        const tag = await service.deleteTag(String(body.name ?? ''))
        hub.bump('untag')
        return { ok: !!tag.ok, cwd, tag }
      }
      case 'commitDetail': {
        const detail = await service.commitDetail(String(body.hash ?? ''))
        return { ok: true, cwd, detail }
      }
      case 'suggestMessage': {
        const snapshot = await service.snapshot()
        const suggestion = GMSG.generateCommitMessage(snapshot)
        return { ok: true, cwd, suggestion }
      }
      case 'nlIntent': {
        const text = String(body.text ?? '')
        const classified = GINTENT.classifyIntent(text)
        if (!classified) return { ok: true, cwd, classified: null, needsAI: true, complex: false, text }
        if (classified.action === 'delegateAI') {
          return { ok: true, cwd, classified: null, needsAI: true, complex: true, text }
        }
        const snapshot = await service.snapshot()
        const input = { ...body.input, ...classified.params }
        const plan = GINTENT.buildPlan(classified.action, input, snapshot)
        return {
          ok: true, cwd,
          classified,
          plan,
          danger: GINTENT.isDangerous(classified.action, input),
          tutor: GINTENT.GIT_TUTOR[classified.action] || null,
        }
      }
      case 'plan': {
        const actionKey = String(body.actionKey ?? '')
        const input = body.input && typeof body.input === 'object' ? body.input : {}
        const snapshot = await service.snapshot()
        const plan = GINTENT.buildPlan(actionKey, input, snapshot)
        return {
          ok: true, cwd, plan,
          needInput: !plan.ok,
          missing: plan.missing || [],
          danger: plan.danger || GINTENT.isDangerous(actionKey, input),
          tutor: GINTENT.GIT_TUTOR[actionKey] || null,
        }
      }
      case 'execute': {
        const actionKey = String(body.actionKey ?? '')
        const input = body.input && typeof body.input === 'object' ? body.input : {}
        const confirmed = body.confirmed === true
        const snapshot = await service.snapshot()
        const plan = GINTENT.buildPlan(actionKey, input, snapshot)
        if (!plan.ok) {
          return {
            ok: false, cwd, needInput: true, missing: plan.missing || [],
            error: plan.error || 'bad-plan', plan,
          }
        }
        const logs = []
        const result = await GINTENT.executePlan(executor, plan, {
          confirmed,
          onStep(step) { logs.push(step) },
        })
        hub.bump('execute')
        const fresh = await service.snapshot()
        return {
          ok: result.ok, cwd, result, logs, plan, snapshot: fresh,
          needConfirm: result.needConfirm === true,
          danger: plan.danger || result.danger || null,
        }
      }
      case 'recoveries': {
        const list = await GINTENT.loadRecoveries(executor)
        return { ok: true, cwd, list, config: configFor(cwd) }
      }
      case 'recoveryDetail': {
        const id = String(body.id ?? '')
        const list = await GINTENT.loadRecoveries(executor)
        const recovery = list.find(x => x.id === id) || null
        if (!recovery) return { ok: false, cwd, error: '找不到这个恢复点（可能已被清理）' }
        const detail = await GINTENT.recoveryDetail(executor, recovery)
        return { ok: detail.ok, cwd, detail }
      }
      case 'restoreRecovery': {
        const id = String(body.id ?? '')
        const list = await GINTENT.loadRecoveries(executor)
        const recovery = list.find(x => x.id === id) || null
        if (!recovery) return { ok: false, cwd, error: '找不到这个恢复点（可能已被清理）' }
        const applied = await GINTENT.applyRecovery(executor, recovery)
        hub.bump('recovery')
        const fresh = await service.snapshot()
        return { ok: applied.ok, cwd, applied, snapshot: fresh }
      }
      case 'stashList': {
        const stashes = await service.stashList()
        return { ok: true, cwd, stashes }
      }
      case 'stashDetail': {
        const detail = await service.stashDetail(String(body.ref ?? 'stash@{0}'))
        return { ok: !detail.error, cwd, detail }
      }
      case 'repoConfig': {
        const repoConfig = await service.repoConfig()
        return { ok: true, cwd, config: repoConfig }
      }
      case 'branchSwitchHint': {
        const hint = await service.branchSwitchHint(String(body.branchName ?? ''))
        return { ok: true, cwd, hint }
      }
      case 'initRepo': {
        // 允许在选中的子目录里初始化：执行器换到那个目录，面板随之切过去。
        const wantDir = body && typeof body.dir === 'string' && body.dir ? path.resolve(body.dir) : ''
        if (wantDir && !insidePath(allowedRoot(sessionId), wantDir)) {
          return { ok: false, cwd, error: 'outside-root', message: '只能在工作区目录里初始化仓库' }
        }
        const targetCwd = wantDir || cwd
        const targetEntry = wantDir ? entryFor(targetCwd) : entry
        const r = await GINTENT.initRepo(targetEntry.executor)
        if (r.ok && wantDir) {
          dirSelections.set(sessionId || '', targetCwd)
          if (!samePath(cwd, targetCwd)) entry.hub.bump('switch-repo')
          targetEntry.hub.bump('init')
        } else {
          hub.bump('init')
        }
        const fresh = await targetEntry.service.snapshot()
        const finalCwd = r.ok && wantDir ? targetCwd : cwd
        return {
          ok: r.ok, cwd: finalCwd, result: r, snapshot: fresh,
          version: targetEntry.hub.version(), config: configFor(finalCwd),
        }
      }
      default:
        throw new Error('未知操作：' + (action || '(空)'))
    }
  }

  const disposer = ctx.connection.fetch.register({
    path: API_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      let body = {}
      try {
        body = await request.json()
      } catch {
        body = {}
      }
      let result
      try {
        result = await handleApi(body)
      } catch (err) {
        result = {
          ok: false,
          error: {
            code: 'git-guard/failed',
            message: messageOf(err),
          },
        }
      }
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        },
      })
    },
  })

  ctx.effect(() => {
    return () => {
      try { disposer?.() } catch { /* best effort */ }
      for (const off of teardown) {
        try { off() } catch { /* best effort */ }
      }
      disposeEntries()
    }
  }, 'git-guard: registrations')
}
