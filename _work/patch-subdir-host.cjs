'use strict'
// 阶段 3 补丁：允许在“工作区根目录不是仓库”时，下钻选择子目录仓库。
const fs = require('node:fs')
const path = require('node:path')

const file = path.join(__dirname, '..', 'index.js')
let s = fs.readFileSync(file, 'utf8')

function must(haystack, anchor, label) {
  if (!haystack.includes(anchor)) throw new Error('anchor not found: ' + label)
  return haystack
}

// ── 1. rootOf → allowedRoot + 记忆用户选中的目录 ────────────────────────────
const oldRoot = `  /** cwd -> { service, executor, repository, hub, stopWatch, pollTimer, lastCheckpointAt, configPath } */
  const entries = new Map()

  function rootOf(sessionId) {
    const live = ctx.sessions?.get?.(sessionId)
    const cwd = live?.header?.cwd
    if (typeof cwd === 'string' && cwd.length > 0) return cwd
    return ctx.workingDirectory?.defaultDirectory ?? process.cwd()
  }`
const newRoot = `  /** cwd -> { service, executor, repository, hub, stopWatch, pollTimer, lastCheckpointAt, configPath } */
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
  }`
s = must(s, oldRoot, 'rootOf')
s = s.replace(oldRoot, newRoot)

// ── 2. 新增 browse / selectRepo 路由 ───────────────────────────────────────
const anchor = `      case 'snapshot': {`
const routes = `      case 'browse': {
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
        if (!isRepoDir(target) && !raw) {
          return { ok: false, cwd, error: 'not-repo', message: '这个目录还不是 Git 仓库' }
        }
        if (samePath(target, sessionRoot)) dirSelections.delete(key)
        else dirSelections.set(key, target)
        const next = rootOf(sessionId)
        const snapshot = await entryFor(next).service.snapshot()
        return { ok: true, cwd: next, selected: samePath(target, sessionRoot) ? null : target, snapshot }
      }
      case 'snapshot': {`
s = must(s, anchor, 'snapshot case')
s = s.replace(anchor, routes)

fs.writeFileSync(file, s)
console.log('index.js patched')
